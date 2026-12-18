/**
 * UI Automation thread (Windows): reads the selected text of the focused element through `TextPattern`, without the
 * clipboard and without keys. COM calls go through the interface tables with koffi. Short UI Automation timeouts
 * keep a hung app from blocking the thread for long.
 */
import { parentPort } from "node:worker_threads";
import koffi from "koffi";

/** `pid`: process of the focused element (the caller checks it is the app in front). */
export type Selection = { status: "text"; text: string; pid: number; editable: "yes" | "no" | "unknown" } | { status: "none" } | { status: "unknown" };
export type UiaMessage = { type: "ready"; ok: boolean } | { type: "result"; id: number; selection: Selection };

const MAX_TEXT = 20_000;
const UIA_ValuePatternId = 10002;
const UIA_TextPatternId = 10014;
const CLSID_CUIAutomation8 = "E22AD333-B25F-460C-83D0-0581107395C9";
const IID_IUIAutomation2 = "34723AFF-0C9D-49D0-9896-7AB52DF8CD8A";
const IID_IUIAutomationTextPattern = "32EBA289-3583-42C9-9C59-3B6D9A1E9B6A";
const IID_IUIAutomationValuePattern = "A94CD8B1-0844-4CD6-9D2D-640537AB39E9";

// vtable slots (IUnknown takes 0 to 2)
const RELEASE = 2;
const AUTOMATION_GET_FOCUSED = 8;
const AUTOMATION2_PUT_CONNECTION_TIMEOUT = 61;
const AUTOMATION2_PUT_TRANSACTION_TIMEOUT = 63;
const ELEMENT_GET_CURRENT_PATTERN_AS = 14;
const ELEMENT_GET_CURRENT_PROCESS_ID = 20;
const ELEMENT_GET_CURRENT_IS_PASSWORD = 35;
const TEXT_PATTERN_GET_SELECTION = 5;
const VALUE_PATTERN_GET_IS_READ_ONLY = 5;
const RANGE_ARRAY_GET_LENGTH = 3;
const RANGE_ARRAY_GET_ELEMENT = 4;
const RANGE_GET_TEXT = 12;

type Proto = ReturnType<typeof koffi.proto>;

const post = (m: UiaMessage) => parentPort?.postMessage(m);

function guid(s: string) {
  const h = s.replace(/-/g, "");
  return {
    d1: parseInt(h.slice(0, 8), 16),
    d2: parseInt(h.slice(8, 12), 16),
    d3: parseInt(h.slice(12, 16), 16),
    d4: Array.from({ length: 8 }, (_, i) => parseInt(h.slice(16 + i * 2, 18 + i * 2), 16)),
  };
}

function setup(): () => Selection {
  const ole32 = koffi.load("ole32.dll");
  const oleaut = koffi.load("oleaut32.dll");
  const GUID = koffi.struct({ d1: "uint32", d2: "uint16", d3: "uint16", d4: koffi.array("uint8", 8) });
  const PPV = koffi.out(koffi.pointer("void *"));
  const CoInitializeEx = ole32.func("__stdcall", "CoInitializeEx", "long", ["void *", "uint32"]);
  const CoCreateInstance = ole32.func("__stdcall", "CoCreateInstance", "long", [koffi.pointer(GUID), "void *", "uint32", koffi.pointer(GUID), PPV]);
  const SysStringLen = oleaut.func("__stdcall", "SysStringLen", "uint32", ["void *"]);
  const SysFreeString = oleaut.func("__stdcall", "SysFreeString", "void", ["void *"]);

  const P = {
    release: koffi.proto("__stdcall", null, "uint32", ["void *"]),
    out: koffi.proto("__stdcall", null, "long", ["void *", PPV]),
    putUint: koffi.proto("__stdcall", null, "long", ["void *", "uint32"]),
    patternAs: koffi.proto("__stdcall", null, "long", ["void *", "int", koffi.pointer(GUID), PPV]),
    length: koffi.proto("__stdcall", null, "long", ["void *", koffi.out(koffi.pointer("int"))]),
    int: koffi.proto("__stdcall", null, "long", ["void *", koffi.out(koffi.pointer("int"))]),
    element: koffi.proto("__stdcall", null, "long", ["void *", "int", PPV]),
    text: koffi.proto("__stdcall", null, "long", ["void *", "int", PPV]),
  };

  /** Calls method `slot` of a COM object. */
  const call = (obj: unknown, slot: number, proto: Proto, ...args: unknown[]): number => {
    const table = koffi.decode(obj, "void *");
    const fn = koffi.decode(table, slot * 8, "void *");
    return koffi.call(fn, proto, obj, ...args) as number;
  };
  const release = (obj: unknown) => {
    if (obj) call(obj, RELEASE, P.release);
  };

  const COINIT_MULTITHREADED = 0;
  const CLSCTX_INPROC_SERVER = 1;
  const init = CoInitializeEx(null, COINIT_MULTITHREADED);
  if (init < 0) throw new Error(`CoInitializeEx ${init}`);
  const out: unknown[] = [null];
  const hr = CoCreateInstance(guid(CLSID_CUIAutomation8), null, CLSCTX_INPROC_SERVER, guid(IID_IUIAutomation2), out);
  if (hr !== 0 || !out[0]) throw new Error(`CoCreateInstance ${hr}`);
  const automation = out[0];
  call(automation, AUTOMATION2_PUT_CONNECTION_TIMEOUT, P.putUint, 500);
  call(automation, AUTOMATION2_PUT_TRANSACTION_TIMEOUT, P.putUint, 500);
  const textPatternIid = guid(IID_IUIAutomationTextPattern);
  const valuePatternIid = guid(IID_IUIAutomationValuePattern);

  return () => {
    const held: unknown[] = [];
    const get = (obj: unknown, slot: number, proto: Proto, ...args: unknown[]): unknown => {
      const box: unknown[] = [null];
      const result = call(obj, slot, proto, ...args, box);
      if (result !== 0 || !box[0]) return null;
      held.push(box[0]);
      return box[0];
    };
    try {
      const element = get(automation, AUTOMATION_GET_FOCUSED, P.out);
      if (!element) return { status: "unknown" };
      // a password field is never read, whatever the app says about its selection
      const password = [1];
      if (call(element, ELEMENT_GET_CURRENT_IS_PASSWORD, P.int, password) !== 0 || password[0] !== 0) return { status: "none" };
      const pid = [0];
      if (call(element, ELEMENT_GET_CURRENT_PROCESS_ID, P.int, pid) !== 0) return { status: "unknown" };
      const pattern = get(element, ELEMENT_GET_CURRENT_PATTERN_AS, P.patternAs, UIA_TextPatternId, textPatternIid);
      if (!pattern) return { status: "unknown" };
      const ranges = get(pattern, TEXT_PATTERN_GET_SELECTION, P.out);
      if (!ranges) return { status: "unknown" };
      const count = [0];
      if (call(ranges, RANGE_ARRAY_GET_LENGTH, P.length, count) !== 0) return { status: "unknown" };
      const parts: string[] = [];
      let left = MAX_TEXT;
      for (let i = 0; i < (count[0] ?? 0) && left > 0; i++) {
        const range = get(ranges, RANGE_ARRAY_GET_ELEMENT, P.element, i);
        if (!range) continue;
        const box: unknown[] = [null];
        if (call(range, RANGE_GET_TEXT, P.text, left, box) !== 0 || !box[0]) continue;
        const len = SysStringLen(box[0]);
        const part = len ? (koffi.decode(box[0], "char16_t", len) as string) : "";
        SysFreeString(box[0]);
        parts.push(part);
        left -= part.length;
      }
      const text = parts.join("\n").slice(0, MAX_TEXT);
      if (!text.trim()) return { status: "none" };
      // the value pattern tells a field that takes typing from a read only text (a page, a label); many apps do not
      // offer it, then the answer stays unknown
      let editable: "yes" | "no" | "unknown" = "unknown";
      const value = get(element, ELEMENT_GET_CURRENT_PATTERN_AS, P.patternAs, UIA_ValuePatternId, valuePatternIid);
      if (value) {
        const readOnly = [1];
        if (call(value, VALUE_PATTERN_GET_IS_READ_ONLY, P.int, readOnly) === 0) editable = readOnly[0] === 0 ? "yes" : "no";
      }
      return { status: "text", text, pid: pid[0] ?? 0, editable };
    } catch {
      return { status: "unknown" };
    } finally {
      for (const obj of held.reverse()) release(obj);
    }
  };
}

let read: (() => Selection) | null = null;
try {
  read = setup();
  post({ type: "ready", ok: true });
} catch {
  post({ type: "ready", ok: false });
}

parentPort?.on("message", (m: { id: number }) => {
  post({ type: "result", id: m.id, selection: read ? read() : { status: "unknown" } });
});
