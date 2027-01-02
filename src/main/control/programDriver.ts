/**
 * Steers a Windows program through UI Automation: it presses buttons and sets values inside the program itself, so the
 * mouse, the keyboard and the window in front stay with the person (the exceptions: typing into a web page, which takes a click, the step that moves the mouse, and a slow run that shows the program). It sees only windows that appeared after the test
 * started the program. The one exception: an allowed program that is already open and shows no new window is used as it
 * is (`attach`), and then the test never closes or ends it. Runs in its own process (`programs.process.ts`), because
 * a hung program blocks the calls and a fault inside them must not end the whole application.
 */
import koffi from "koffi";
import { trail, type Shape } from "./mouse";
import { titleOnly, type ElementInfo } from "./page";

export interface ProgramStart {
  /** Full path of the program file. */
  path?: string;
  /** Application id of a program from the Microsoft Store. */
  app?: string;
}
export interface ProgramView {
  title: string;
  text: string;
  elements: ElementInfo[];
}
export type ProgramAct = "click" | "open" | "type" | "expand" | "collapse";
/** `waiting`: a dialog opened and the program answers nobody until it is closed (Windows Forms does that). */
/** `untyped`: the text did not get into the field. */
export type ActResult = "ok" | "waiting" | "disabled" | "password" | "unsupported" | "gone" | "untyped";
/** What the person did in the tested program since the last question, for a recording. */
export type ProgramEvent =
  | { kind: "click"; role: string; name: string; window: string; button: "left" | "right"; double: boolean }
  /** Text typed into a field, once the person is done with it. */
  | { kind: "typed"; name: string; window: string; value: string; /** Sent with Enter. */ enter?: boolean }
  /** The person came to a password field. Its value cannot be read and no key is listened to. */
  | { kind: "password"; name: string; window: string }
  /** The mouse is over a password field. */
  | { kind: "sensitive"; name: string };

/** A mouse button that went down, in real pixels of the screen. */
export interface Press {
  point: bigint;
  button: "left" | "right";
}
export interface Picture {
  width: number;
  height: number;
  /** BGRA, rows from the top. */
  data: Uint8Array;
}

type Proto = ReturnType<typeof koffi.proto>;
interface Process {
  pid: number;
  parent: number;
  exe: string;
}
interface Session {
  start: ProgramStart;
  pid: number;
  exe: string;
  /** Windows and processes from before the start: not ours. */
  windows: Set<number>;
  pids: Set<number>;
  /** Processes the first window of the program belongs to (some programs hand over to another process). */
  owners: Set<number>;
}

const S = {
  addRef: 1,
  release: 2,
  automation: { compare: 3, fromPoint: 7, focused: 8, fromHandleCached: 10, walker: 14, createCacheRequest: 20, putAutoSetFocus: 59, putConnectionTimeout: 61, putTransactionTimeout: 63 },
  cacheRequest: { addProperty: 3, putTreeScope: 7 },
  array: { length: 3, get: 4 },
  element: { setFocus: 3, current: 10, cachedValue: 13, patternAs: 14, cachedChildren: 19, type: 53, name: 55, enabled: 60, help: 63, password: 67, hwnd: 68, currentRect: 43, offscreen: 70, rect: 75 },
  value: { set: 3, readOnly: 5 },
  expand: { expand: 3, collapse: 4 },
  text: { visible: 6, document: 7 },
  range: { text: 12, select: 16 },
  walker: { parent: 3, first: 4, next: 6 },
} as const;

const PATTERN = {
  invoke: [10000, "FB377FBE-8EA6-46D5-9C73-6499642D3059"],
  value: [10002, "A94CD8B1-0844-4CD6-9D2D-640537AB39E9"],
  expand: [10005, "619BE086-1F4E-4EE4-BAFA-210128738730"],
  window: [10009, "0FAEF453-9208-43EF-BBB2-3B485177864F"],
  selectionItem: [10010, "A8EFA66A-0FDA-421A-9194-38021F3578EA"],
  text: [10014, "32EBA289-3583-42C9-9C59-3B6D9A1E9B6A"],
  toggle: [10015, "94CF8058-9B8D-4AB9-8BFD-4CD0A33C8C70"],
  scrollItem: [10017, "B488300F-D015-4F19-9C29-BB595E3645EF"],
  legacy: [10018, "828055AD-355B-4435-86D5-3B51C14A9B1B"],
} as const;

const PROP = { rect: 30001, type: 30003, name: 30005, enabled: 30010, help: 30013, password: 30019, hwnd: 30020, offscreen: 30022, value: 30045, framework: 30024, focused: 30008, expanded: 30070, selected: 30079, toggle: 30086 } as const;

const ROLE: Record<number, string> = {
  50000: "button", 50002: "checkbox", 50003: "select", 50004: "text field", 50005: "link", 50007: "option", 50011: "menuitem", 50013: "radio",
  50015: "slider", 50016: "spinner", 50019: "tab", 50024: "treeitem", 50029: "row", 50030: "text field", 50031: "button", 50035: "column",
};
const TYPE = { button: 50000, edit: 50004, pane: 50033, window: 50032, link: 50005, menuItem: 50011, scrollBar: 50014, text: 50020, document: 50030, titleBar: 50037, thumb: 50027 } as const;
/** Kinds of places whose name tells where an element is. */
const PLACE = new Set([50008, 50009, 50010, 50017, 50018, 50021, 50023, 50026, 50028, 50029, 50032, 50033, 50036, 50037]);

/** Pane, document, group: what a place answers when nothing closer is known. */
const FRAME = new Set([50033, 50030, 50026]);

const TITLE_BAR = "title bar";

const TIMED_OUT = 0x80131505 | 0;
const NOT_AVAILABLE = 0x80040201 | 0;
const NOT_ENABLED = 0x80040200 | 0;
/** Below the connection timeout set in the constructor. */
const SILENT_MS = 2_000;
const MAX_NODES = 5_000;
const MAX_ELEMENTS = 300;
const MAX_TEXT = 18_000;

/** Two presses of a double click land almost on the same pixel. */
const near = (a: bigint, b: bigint) => [0, 32].every((shift) => Math.abs(Number(BigInt.asIntN(32, a >> BigInt(shift))) - Number(BigInt.asIntN(32, b >> BigInt(shift)))) <= 4);
const clean = (x: string) => x.replace(/\s+/g, " ").trim();
const [KEY_UP, UNICODE] = [0x0002, 0x0004];
const SWITCH_MS = 1_000;
/** For this many looks after a field emptied itself, what was in it still counts as typed. */
const SENT_BEATS = 3;
/** Looks (30 ms and more apart) a text stays the same before it is told. */
const REST_BEATS = 12;
const TYPE_ATTEMPTS = 3;
/** The driver has its own process and answers one question at a time, so it may simply wait. */
const sleep = (ms: number) => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function guid(s: string) {
  const b = Buffer.alloc(16);
  const h = s.replace(/-/g, "");
  b.writeUInt32LE(parseInt(h.slice(0, 8), 16), 0);
  b.writeUInt16LE(parseInt(h.slice(8, 12), 16), 4);
  b.writeUInt16LE(parseInt(h.slice(12, 16), 16), 6);
  Buffer.from(h.slice(16), "hex").copy(b, 8);
  return b;
}

function native() {
  const ole32 = koffi.load("ole32.dll");
  const oleaut = koffi.load("oleaut32.dll");
  const user = koffi.load("user32.dll");
  const kernel = koffi.load("kernel32.dll");
  const gdi = koffi.load("gdi32.dll");
  const dwm = koffi.load("dwmapi.dll");
  const PPV = koffi.out(koffi.pointer("void *"));
  return {
    PPV,
    CoInitializeEx: ole32.func("__stdcall", "CoInitializeEx", "long", ["void *", "uint32"]),
    CoCreateInstance: ole32.func("__stdcall", "CoCreateInstance", "long", ["void *", "void *", "uint32", "void *", PPV]),
    SysAllocString: oleaut.func("__stdcall", "SysAllocString", "void *", ["str16"]),
    SysStringLen: oleaut.func("__stdcall", "SysStringLen", "uint32", ["void *"]),
    SysFreeString: oleaut.func("__stdcall", "SysFreeString", "void", ["void *"]),
    VariantClear: oleaut.func("__stdcall", "VariantClear", "long", ["void *"]),
    FindWindowExW: user.func("__stdcall", "FindWindowExW", "intptr_t", ["intptr_t", "intptr_t", "str16", "str16"]),
    IsWindowVisible: user.func("__stdcall", "IsWindowVisible", "int", ["intptr_t"]),
    IsWindowEnabled: user.func("__stdcall", "IsWindowEnabled", "int", ["intptr_t"]),
    IsIconic: user.func("__stdcall", "IsIconic", "int", ["intptr_t"]),
    ShowWindow: user.func("__stdcall", "ShowWindow", "int", ["intptr_t", "int"]),
    GetApplicationUserModelId: kernel.func("__stdcall", "GetApplicationUserModelId", "long", ["intptr_t", "void *", "void *"]),
    QueryFullProcessImageNameW: kernel.func("__stdcall", "QueryFullProcessImageNameW", "int", ["intptr_t", "uint32", "void *", "void *"]),
    IsHungAppWindow: user.func("__stdcall", "IsHungAppWindow", "int", ["intptr_t"]),
    GetWindowThreadProcessId: user.func("__stdcall", "GetWindowThreadProcessId", "uint32", ["intptr_t", "void *"]),
    GetWindowLongW: user.func("__stdcall", "GetWindowLongW", "int32", ["intptr_t", "int"]),
    GetWindowTextW: user.func("__stdcall", "GetWindowTextW", "int", ["intptr_t", "void *", "int"]),
    GetWindowRect: user.func("__stdcall", "GetWindowRect", "int", ["intptr_t", "void *"]),
    SetThreadDpiAwarenessContext: user.func("__stdcall", "SetThreadDpiAwarenessContext", "intptr_t", ["intptr_t"]),
    GetWindowDpiAwarenessContext: user.func("__stdcall", "GetWindowDpiAwarenessContext", "intptr_t", ["intptr_t"]),
    GetClassNameW: user.func("__stdcall", "GetClassNameW", "int", ["intptr_t", "void *", "int"]),
    GetForegroundWindow: user.func("__stdcall", "GetForegroundWindow", "intptr_t", []),
    SendInput: user.func("__stdcall", "SendInput", "uint32", ["uint32", "void *", "int"]),
    SetForegroundWindow: user.func("__stdcall", "SetForegroundWindow", "int", ["intptr_t"]),
    SetCursorPos: user.func("__stdcall", "SetCursorPos", "int", ["int", "int"]),
    GetLastInputInfo: user.func("__stdcall", "GetLastInputInfo", "int", ["void *"]),
    GetAncestor: user.func("__stdcall", "GetAncestor", "intptr_t", ["intptr_t", "uint32"]),
    SetWindowPos: user.func("__stdcall", "SetWindowPos", "int", ["intptr_t", "intptr_t", "int", "int", "int", "int", "uint32"]),
    PostMessageW: user.func("__stdcall", "PostMessageW", "int", ["intptr_t", "uint32", "intptr_t", "intptr_t"]),
    ScreenToClient: user.func("__stdcall", "ScreenToClient", "int", ["intptr_t", "void *"]),
    PrintWindow: user.func("__stdcall", "PrintWindow", "int", ["intptr_t", "intptr_t", "uint32"]),
    GetDC: user.func("__stdcall", "GetDC", "intptr_t", ["intptr_t"]),
    ReleaseDC: user.func("__stdcall", "ReleaseDC", "int", ["intptr_t", "intptr_t"]),
    DwmGetWindowAttribute: dwm.func("__stdcall", "DwmGetWindowAttribute", "long", ["intptr_t", "uint32", "void *", "uint32"]),
    CreateCompatibleDC: gdi.func("__stdcall", "CreateCompatibleDC", "intptr_t", ["intptr_t"]),
    CreateCompatibleBitmap: gdi.func("__stdcall", "CreateCompatibleBitmap", "intptr_t", ["intptr_t", "int", "int"]),
    SelectObject: gdi.func("__stdcall", "SelectObject", "intptr_t", ["intptr_t", "intptr_t"]),
    GetDIBits: gdi.func("__stdcall", "GetDIBits", "int", ["intptr_t", "intptr_t", "uint32", "uint32", "void *", "void *", "uint32"]),
    DeleteObject: gdi.func("__stdcall", "DeleteObject", "int", ["intptr_t"]),
    DeleteDC: gdi.func("__stdcall", "DeleteDC", "int", ["intptr_t"]),
    CreateProcessW: kernel.func("__stdcall", "CreateProcessW", "int", ["str16", "str16", "void *", "void *", "int", "uint32", "void *", "str16", "void *", "void *"]),
    CloseHandle: kernel.func("__stdcall", "CloseHandle", "int", ["intptr_t"]),
    OpenProcess: kernel.func("__stdcall", "OpenProcess", "intptr_t", ["uint32", "int", "uint32"]),
    TerminateProcess: kernel.func("__stdcall", "TerminateProcess", "int", ["intptr_t", "uint32"]),
    GetAsyncKeyState: user.func("__stdcall", "GetAsyncKeyState", "int16", ["int"]),
    WindowFromPoint: user.func("__stdcall", "WindowFromPoint", "intptr_t", ["int64"]),
    GetCursorPos: user.func("__stdcall", "GetCursorPos", "int", ["void *"]),
    GetDoubleClickTime: user.func("__stdcall", "GetDoubleClickTime", "uint32", []),
    CreateToolhelp32Snapshot: kernel.func("__stdcall", "CreateToolhelp32Snapshot", "intptr_t", ["uint32", "uint32"]),
    Process32FirstW: kernel.func("__stdcall", "Process32FirstW", "int", ["intptr_t", "void *"]),
    Process32NextW: kernel.func("__stdcall", "Process32NextW", "int", ["intptr_t", "void *"]),
  };
}

export class ProgramDriver {
  private readonly n = native();
  private readonly P = {
    none: koffi.proto("__stdcall", null, "long", ["void *"]),
    out: koffi.proto("__stdcall", null, "long", ["void *", this.n.PPV]),
    int: koffi.proto("__stdcall", null, "long", ["void *", "int"]),
    /** The answer goes to a buffer. */
    buf: koffi.proto("__stdcall", null, "long", ["void *", "void *"]),
    intBuf: koffi.proto("__stdcall", null, "long", ["void *", "int", "void *"]),
    intIntBuf: koffi.proto("__stdcall", null, "long", ["void *", "int", "int", "void *"]),
    intOut: koffi.proto("__stdcall", null, "long", ["void *", "int", this.n.PPV]),
    patternAs: koffi.proto("__stdcall", null, "long", ["void *", "int", "void *", this.n.PPV]),
    fromHandle: koffi.proto("__stdcall", null, "long", ["void *", "intptr_t", "void *", this.n.PPV]),
    activate: koffi.proto("__stdcall", null, "long", ["void *", "str16", "str16", "int", "void *"]),
    atPoint: koffi.proto("__stdcall", null, "long", ["void *", "int64", this.n.PPV]),
    parent: koffi.proto("__stdcall", null, "long", ["void *", "void *", this.n.PPV]),
    same: koffi.proto("__stdcall", null, "long", ["void *", "void *", "void *", "void *"]),
  };
  private readonly automation: unknown;
  private readonly request: unknown;
  private sessions: Session[] = [];
  /**
   * Windows that appeared with a dialog that silenced the program. Until they are closed the program must be left
   * alone: every question waits in vain, and Windows itself has crashed on them.
   */
  private silent: number[] = [];
  /** The window the person had in front before the last action, and when they last touched the mouse or keyboard. */
  private front: { hwnd: number; input: number } | null = null;
  /** A window lifted above the others for a double click. */
  private lifted = 0;
  /** What the last look kept alive, and the element behind every entry of its list. */
  private held: unknown[] = [];
  private shown: { el: unknown; hwnd: number; type: number; password: boolean; enabled: boolean }[] = [];
  /** Password fields on the screen, painted over on pictures. */
  private secrets: { hwnd: number; box: [number, number, number, number] }[] = [];

  constructor() {
    // real pixels everywhere, also on a scaled screen
    const PER_MONITOR_V2 = -4;
    this.n.SetThreadDpiAwarenessContext(PER_MONITOR_V2);
    const MULTITHREADED = 0;
    const init = this.n.CoInitializeEx(null, MULTITHREADED) as number;
    if (init < 0) throw new Error(`CoInitializeEx ${init}`);
    this.automation = this.create("E22AD333-B25F-460C-83D0-0581107395C9", "34723AFF-0C9D-49D0-9896-7AB52DF8CD8A", 1);
    // on by default: every press would bring the program to the front and take the keyboard away from the person
    if (this.call(this.automation, S.automation.putAutoSetFocus, this.P.int, 0) !== 0) throw new Error("AutoSetFocus");
    this.call(this.automation, S.automation.putConnectionTimeout, this.P.int, 3_000);
    this.call(this.automation, S.automation.putTransactionTimeout, this.P.int, 5_000);
    this.request = this.out(this.automation, S.automation.createCacheRequest, this.P.out);
    if (!this.request) throw new Error("CreateCacheRequest");
    for (const id of Object.values(PROP)) this.call(this.request, S.cacheRequest.addProperty, this.P.int, id);
    const SUBTREE = 7;
    this.call(this.request, S.cacheRequest.putTreeScope, this.P.int, SUBTREE);
  }

  // --- COM ----------------------------------------------------------------------------------------------

  private create(clsid: string, iid: string, where: number): unknown {
    const box: unknown[] = [null];
    const hr = this.n.CoCreateInstance(guid(clsid), null, where, guid(iid), box) as number;
    if (hr !== 0 || !box[0]) throw new Error(`CoCreateInstance ${hr}`);
    return box[0];
  }

  private call(obj: unknown, slot: number, proto: Proto, ...args: unknown[]): number {
    const table = koffi.decode(obj, "void *");
    return koffi.call(koffi.decode(table, slot * 8, "void *"), proto, obj, ...args) as number;
  }

  private out(obj: unknown, slot: number, proto: Proto, ...args: unknown[]): unknown {
    const box: unknown[] = [null];
    return this.call(obj, slot, proto, ...args, box) === 0 ? box[0] : null;
  }

  private addRef(obj: unknown): void {
    this.call(obj, S.addRef, this.P.none);
  }

  private release(obj: unknown): void {
    if (obj) this.call(obj, S.release, this.P.none);
  }

  private bstr(p: unknown): string {
    if (!p) return "";
    const length = this.n.SysStringLen(p) as number;
    const text = length ? (koffi.decode(p, "char16_t", Math.min(length, 20_000)) as string) : "";
    this.n.SysFreeString(p);
    return text;
  }

  private string(obj: unknown, slot: number): string {
    return this.bstr(this.out(obj, slot, this.P.out));
  }

  private int(obj: unknown, slot: number): number {
    const b = Buffer.alloc(8);
    return this.call(obj, slot, this.P.buf, b) === 0 ? b.readInt32LE(0) : 0;
  }

  /** A cached property of a pattern, undefined when the element does not have it. */
  private property(el: unknown, id: number): string | number | boolean | undefined {
    const v = Buffer.alloc(24);
    // without this a button would answer with the default state of a check box
    const IGNORE_DEFAULT = 1;
    if (this.call(el, S.element.cachedValue, this.P.intIntBuf, id, IGNORE_DEFAULT, v) !== 0) return undefined;
    return this.variant(v);
  }

  private variant(v: Buffer): string | number | boolean | undefined {
    const [I4, BSTR, BOOL] = [3, 8, 11];
    const kind = v.readUInt16LE(0);
    if (kind === I4) return v.readInt32LE(8);
    if (kind === BOOL) return v.readInt16LE(8) !== 0;
    if (kind === BSTR) return this.bstr(koffi.decode(v, 8, "void *"));
    this.n.VariantClear(v);
    return undefined;
  }

  /** A property as it is now, not as it was at the last look. */
  private current(el: unknown, id: number): string | number | boolean | undefined {
    const v = Buffer.alloc(24);
    if (this.call(el, S.element.current, this.P.intBuf, id, v) !== 0) return undefined;
    return this.variant(v);
  }

  /** Uses a pattern of an element, null when the element does not have it. */
  private pattern<T>(el: unknown, which: keyof typeof PATTERN, job: (p: unknown) => T): T | null {
    const [id, iid] = PATTERN[which];
    const p = this.out(el, S.element.patternAs, this.P.patternAs, id, guid(iid));
    if (!p) return null;
    try {
      return job(p);
    } finally {
      this.release(p);
    }
  }

  // --- processes and windows ----------------------------------------------------------------------------

  private processes(): Process[] {
    const SNAPPROCESS = 2;
    const snap = this.n.CreateToolhelp32Snapshot(SNAPPROCESS, 0) as number;
    const entry = Buffer.alloc(568);
    entry.writeUInt32LE(568, 0);
    const out: Process[] = [];
    for (let more = this.n.Process32FirstW(snap, entry); more; more = this.n.Process32NextW(snap, entry)) {
      const exe = entry.toString("utf16le", 44, 564);
      out.push({ pid: entry.readUInt32LE(8), parent: entry.readUInt32LE(32), exe: exe.slice(0, exe.indexOf("\0")).toLowerCase() });
    }
    this.n.CloseHandle(snap);
    return out;
  }

  private children(parent: number, name: string | null): number[] {
    const out: number[] = [];
    for (let h = 0; out.length < 5_000; out.push(h)) {
      h = Number(this.n.FindWindowExW(parent, h, name, null));
      if (!h) break;
    }
    return out;
  }

  private ownerOf(hwnd: number): number {
    const b = Buffer.alloc(4);
    this.n.GetWindowThreadProcessId(hwnd, b);
    return b.readUInt32LE(0);
  }

  /** Store programs live inside a frame that belongs to Windows, the program itself owns the window in it. */
  private pidOf(hwnd: number): number {
    const inner = Number(this.n.FindWindowExW(hwnd, 0, "Windows.UI.Core.CoreWindow", null));
    return this.ownerOf(inner || hwnd);
  }

  private visible(hwnd: number): boolean {
    if (!this.n.IsWindowVisible(hwnd)) return false;
    const CLOAKED = 14;
    const cloaked = Buffer.alloc(4);
    this.n.DwmGetWindowAttribute(hwnd, CLOAKED, cloaked, 4);
    if (cloaked.readUInt32LE(0)) return false;
    const [left, top, right, bottom] = this.rectOf(hwnd);
    return right > left && bottom > top;
  }

  private rectOf(hwnd: number): [number, number, number, number] {
    const b = Buffer.alloc(16);
    this.n.GetWindowRect(hwnd, b);
    return [b.readInt32LE(0), b.readInt32LE(4), b.readInt32LE(8), b.readInt32LE(12)];
  }

  private titleOf(hwnd: number): string {
    const b = Buffer.alloc(1024);
    const length = this.n.GetWindowTextW(hwnd, b, 512) as number;
    return b.toString("utf16le", 0, length * 2);
  }

  /** The started process, whoever took over from it, and everything they started. */
  private family(s: Session, all: Process[]): Set<number> {
    const out = new Set([s.pid, ...s.owners].filter(Boolean));
    for (let grew = true; grew; ) {
      grew = false;
      for (const p of all) {
        // numbers are reused, so an older process cannot be a child
        if (out.has(p.pid) || s.pids.has(p.pid) || !out.has(p.parent)) continue;
        out.add(p.pid);
        grew = true;
      }
    }
    return out;
  }

  /** Windows of the tested programs, the one on top first. */
  private windows(): number[] {
    if (!this.sessions.length) return [];
    const all = this.processes();
    const open = this.children(0, null).filter((h) => this.visible(h));
    const ours = new Set<number>();
    for (const s of this.sessions) {
      const fresh = open.filter((h) => !s.windows.has(h)).map((h) => ({ h, pid: this.pidOf(h) }));
      const family = this.family(s, all);
      let mine = fresh.filter((w) => family.has(w.pid));
      if (!mine.length && !s.owners.size && s.exe) {
        // the started file only handed over to another process of the same name
        const named = new Set(all.filter((p) => p.exe === s.exe).map((p) => p.pid));
        mine = fresh.filter((w) => named.has(w.pid));
      }
      for (const w of mine) {
        s.owners.add(w.pid);
        ours.add(w.h);
      }
    }
    return open.filter((h) => ours.has(h));
  }

  /** Starts the program without bringing it to the front. False when Windows refused. */
  launch(start: ProgramStart): boolean {
    const session: Session = {
      start,
      pid: 0,
      exe: start.path ? start.path.split(/[\\/]/).pop()!.toLowerCase() : "",
      windows: new Set(this.children(0, null).filter((h) => this.visible(h))),
      pids: new Set(this.processes().map((p) => p.pid)),
      owners: new Set(),
    };
    if (start.app) {
      const LOCAL_SERVER = 4;
      const manager = this.create("45BA127D-10A8-46EA-8AB7-56EA9078943C", "2E941141-7F97-4756-BA1D-9DECDE894A3D", LOCAL_SERVER);
      const pid = Buffer.alloc(4);
      const hr = this.call(manager, 3, this.P.activate, start.app, null, 0, pid);
      this.release(manager);
      if (hr !== 0) return false;
      session.pid = pid.readUInt32LE(0);
    } else {
      const path = start.path ?? "";
      const startup = Buffer.alloc(104);
      startup.writeUInt32LE(104, 0);
      const [USE_SHOW_WINDOW, SHOW_NO_ACTIVATE, DEFAULT_ERROR_MODE] = [1, 4, 0x04000000];
      startup.writeUInt32LE(USE_SHOW_WINDOW, 60);
      startup.writeUInt16LE(SHOW_NO_ACTIVATE, 64);
      const info = Buffer.alloc(24);
      const folder = path.replace(/[\\/][^\\/]*$/, "\\");
      if (!this.n.CreateProcessW(path, `"${path}"`, null, null, 0, DEFAULT_ERROR_MODE, null, folder, startup, info)) return false;
      this.n.CloseHandle(Number(info.readBigInt64LE(0)));
      this.n.CloseHandle(Number(info.readBigInt64LE(8)));
      session.pid = info.readUInt32LE(16);
    }
    this.sessions.push(session);
    return true;
  }

  /** Whether the process is the program: the same application id, or the same file. */
  private isProgram(pid: number, start: ProgramStart): boolean {
    const QUERY_LIMITED_INFORMATION = 0x1000;
    const handle = this.n.OpenProcess(QUERY_LIMITED_INFORMATION, 0, pid) as number;
    if (!handle) return false;
    try {
      const text = Buffer.alloc(2048);
      const length = Buffer.alloc(4);
      length.writeUInt32LE(1024, 0);
      const found = start.app
        ? this.n.GetApplicationUserModelId(handle, length, text) === 0
        : this.n.QueryFullProcessImageNameW(handle, 0, text, length) !== 0;
      // the application id is counted with its closing zero, the path without
      const value = found ? text.toString("utf16le", 0, length.readUInt32LE(0) * 2).replace(/\0+$/, "") : "";
      return value !== "" && value.toLowerCase() === (start.app ?? start.path ?? "").toLowerCase();
    } finally {
      this.n.CloseHandle(handle);
    }
  }

  /** Takes the windows the program already had open. False when it has none. */
  attach(): boolean {
    const s = this.sessions.at(-1);
    if (!s) return false;
    const found = this.children(0, null).filter((h) => this.visible(h) && this.isProgram(this.pidOf(h), s.start));
    for (const hwnd of found) {
      s.windows.delete(hwnd);
      s.owners.add(this.pidOf(hwnd));
      const SHOW_NO_ACTIVATE = 4;
      if (this.n.IsIconic(hwnd)) this.n.ShowWindow(hwnd, SHOW_NO_ACTIVATE);
    }
    return found.length > 0;
  }

  /** Whether the process ran before the test started the program: it is the person's, not the test's. */
  private wasRunning(pid: number): boolean {
    return this.sessions.some((s) => s.pids.has(pid));
  }

  // --- reading and acting -------------------------------------------------------------------------------

  private forget(): void {
    for (const obj of this.held.reverse()) this.release(obj);
    this.held = [];
    this.shown = [];
    this.secrets = [];
  }

  private isSilent(windows: number[]): boolean {
    this.silent = this.silent.filter((h) => windows.includes(h));
    return this.silent.length > 0;
  }

  private lastInput(): number {
    const b = Buffer.alloc(8);
    b.writeUInt32LE(8, 0);
    return this.n.GetLastInputInfo(b) ? b.readUInt32LE(4) : 0;
  }

  /** Above everything or back among the others, never active. */
  private lift(hwnd: number, up: boolean): void {
    const [TOPMOST, NOT_TOPMOST, NO_SIZE_MOVE_ACTIVATE] = [-1, -2, 0x0013];
    this.n.SetWindowPos(hwnd, up ? TOPMOST : NOT_TOPMOST, 0, 0, 0, 0, NO_SIZE_MOVE_ACTIVATE);
    this.lifted = up ? hwnd : 0;
  }

  /**
   * When nobody has touched the computer for a few minutes Windows lets a program come to the front by itself, for
   * example after its dialog is closed. The person gets their window back, unless they have chosen this one themselves.
   */
  private giveBack(windows: number[]): void {
    if (this.lifted) this.lift(this.lifted, false);
    if (!this.front || !windows.includes(Number(this.n.GetForegroundWindow()))) return;
    if (this.front.input === this.lastInput()) this.n.SetForegroundWindow(this.front.hwnd);
  }

  /** What the windows show now, null when the program has none. */
  look(): ProgramView | null {
    const windows = this.windows();
    this.giveBack(windows);
    if (this.isSilent(windows)) throw new Error("the program waits for a dialog");
    this.forget();
    if (!windows.length) return null;
    const lines: string[] = [];
    const elements: ElementInfo[] = [];
    const count = { nodes: 0 };
    let read = 0;
    // the outer window of a WinUI program with a web page gives nothing and takes seconds to say so
    const web = windows.some((h) => this.classOf(h).startsWith("Chrome_WidgetWin"));
    for (const hwnd of windows) {
      if (this.mute.has(hwnd) || (web && this.classOf(hwnd) === "WinUIDesktopWin32WindowClass")) continue;
      const asked = Date.now();
      const root = this.out(this.automation, S.automation.fromHandleCached, this.P.fromHandle, hwnd, this.request);
      // one window that hangs means the whole program does, the rest would only take as long again. A window that only
      // does not give its content (the outer window of WhatsApp) says nothing about the ones inside it.
      if (!root && Date.now() - asked > SILENT_MS && this.n.IsHungAppWindow(hwnd)) break;
      if (!root) {
        if (Date.now() - asked > SILENT_MS && windows.length > 1) this.mute.add(hwnd);
        continue;
      }
      read++;
      this.held.push(root);
      const title = this.titleOf(hwnd);
      if (title) lines.push(`[window] ${title}`);
      // a window behind an open dialog cannot be used, it can only be read
      this.walk(hwnd, hwnd, root, title, this.n.IsWindowEnabled(hwnd) !== 0, count, lines, elements);
    }
    if (!read) {
      this.mute.clear();
      throw new Error("the program does not answer");
    }
    const fields = elements.filter((e) => e.state).map((e) => `${e.role} "${e.name}": ${e.state}`);
    const text = lines.join("\n").slice(0, MAX_TEXT) + (fields.length ? `\n[fields]\n${fields.join("\n")}` : "");
    return { title: this.titleOf(this.main(windows)), text, elements };
  }

  /** `hwnd` is the whole window, `parent` the nearest window an element lies in (every control of Windows Forms is one). */
  private walk(hwnd: number, parent: number, el: unknown, near: string, usable: boolean, count: { nodes: number }, lines: string[], elements: ElementInfo[]): void {
    if (++count.nodes > MAX_NODES) return;
    const type = this.int(el, S.element.type);
    if (type === TYPE.scrollBar || type === TYPE.thumb) return;
    const handle = Buffer.alloc(8);
    const own = this.call(el, S.element.hwnd, this.P.buf, handle) === 0 ? Number(handle.readBigInt64LE(0)) || parent : parent;
    const name = clean(this.string(el, S.element.name));
    const rect = Buffer.alloc(16);
    this.call(el, S.element.rect, this.P.buf, rect);
    const box = [0, 4, 8, 12].map((i) => rect.readInt32LE(i)) as [number, number, number, number];
    const offscreen = this.int(el, S.element.offscreen) !== 0;
    const hidden = offscreen && (box[2] <= box[0] || box[3] <= box[1]);
    const role = ROLE[type];
    if (!hidden) {
      const password = this.int(el, S.element.password) !== 0;
      if (password) this.secrets.push({ hwnd, box });
      const raw = role && !password ? this.property(el, PROP.value) : undefined;
      let value = typeof raw === "string" ? raw : "";
      if (!value && type === TYPE.document && !password) value = this.documentText(el);
      // a label and its field have the same name, once is enough
      if (name && type !== TYPE.titleBar && near !== TITLE_BAR && lines.at(-1) !== name) lines.push(name);
      if (value && clean(value) !== name) lines.push(value.slice(0, 6_000));
      if (role && usable && elements.length < MAX_ELEMENTS) {
        const enabled = this.int(el, S.element.enabled) !== 0;
        this.shown.push({ el, hwnd: own, type, password, enabled });
        elements.push({
          role: password ? "password field" : role,
          name: (name || clean(this.string(el, S.element.help))).slice(0, 120),
          near: near.slice(0, 80),
          state: this.state(el, enabled, offscreen, clean(value)),
        });
      }
    }
    const inside = PLACE.has(type) ? (type === TYPE.titleBar ? TITLE_BAR : name || near) : near;
    const children = this.out(el, S.element.cachedChildren, this.P.out);
    if (!children) return;
    const length = this.int(children, S.array.length);
    for (let i = 0; i < length && count.nodes < MAX_NODES; i++) {
      const child = this.out(children, S.array.get, this.P.intOut, i);
      if (!child) continue;
      this.held.push(child);
      this.walk(hwnd, own, child, inside, usable, count, lines, elements);
    }
    this.release(children);
  }

  private state(el: unknown, enabled: boolean, offscreen: boolean, value: string): string {
    const out: string[] = [];
    if (!enabled) out.push("disabled");
    const toggle = this.property(el, PROP.toggle);
    if (typeof toggle === "number") out.push(["not checked", "checked", "partly checked"][toggle] ?? "");
    if (this.property(el, PROP.selected) === true) out.push("selected");
    if (this.property(el, PROP.expanded) === 1) out.push("expanded");
    if (offscreen) out.push("out of view");
    if (value) out.push(`value: ${value.slice(0, 80)}`);
    return out.filter(Boolean).join(", ");
  }

  /** The part of a document that is on the screen. */
  private documentText(el: unknown): string {
    return (
      this.pattern(el, "text", (p) => {
        const ranges = this.out(p, S.text.visible, this.P.out);
        if (!ranges) return "";
        const parts: string[] = [];
        const length = Math.min(this.int(ranges, S.array.length), 500);
        for (let i = 0; i < length; i++) {
          const range = this.out(ranges, S.array.get, this.P.intOut, i);
          if (!range) continue;
          parts.push(this.bstr(this.out(range, S.range.text, this.P.intOut, 6_000)));
          this.release(range);
        }
        this.release(ranges);
        return parts.join("\n");
      }) ?? ""
    );
  }

  private classOf(hwnd: number): string {
    const b = Buffer.alloc(512);
    const length = this.n.GetClassNameW(hwnd, b, 256) as number;
    return b.toString("utf16le", 0, length * 2);
  }

  /**
   * A click sent as a message to the window of the tested program. Windows Forms answers a press through UI Automation
   * only after the dialog it opened is closed, a message does not wait. The real mouse does not move. False when it
   * cannot be done this way.
   */
  private message(found: { el: unknown; hwnd: number; type: number }, double: boolean): boolean {
    const { el, type } = found;
    let { hwnd } = found;
    if (!hwnd || !this.classOf(hwnd).startsWith("WindowsForms")) return false;
    const BM_CLICK = 0x00f5;
    if (type === TYPE.button && !double && /\.button\./i.test(this.classOf(hwnd))) return this.n.PostMessageW(hwnd, BM_CLICK, 0, 0) !== 0;
    if (!double && type !== TYPE.menuItem && type !== TYPE.link && type !== TYPE.button) return false;
    const rect = Buffer.alloc(16);
    if (this.call(el, S.element.currentRect, this.P.buf, rect) !== 0) return false;
    const [l, t, r, b] = [0, 4, 8, 12].map((i) => rect.readInt32LE(i)) as [number, number, number, number];
    if (r <= l || b <= t) return false;
    const [x, y] = [(l + r) / 2, (t + b) / 2];
    const holds = (h: number) => {
      const box = this.rectOf(h);
      return x >= box[0] && x < box[2] && y >= box[1] && y < box[3];
    };
    if (!holds(hwnd)) {
      // an open menu is a window of its own, above the one its entries are listed in
      const menu = type === TYPE.menuItem ? this.windows().find(holds) : undefined;
      if (!menu || !this.classOf(menu).startsWith("WindowsForms")) return false;
      hwnd = menu;
    }
    const real = this.rectOf(hwnd);
    // the program counts in its own pixels, which differ on a scaled screen
    const context = this.n.SetThreadDpiAwarenessContext(this.n.GetWindowDpiAwarenessContext(hwnd));
    try {
      const drawn = this.rectOf(hwnd);
      const scale = (real[2] - real[0]) / Math.max(1, drawn[2] - drawn[0]);
      const point = Buffer.alloc(8);
      point.writeInt32LE(Math.round(drawn[0] + (x - real[0]) / scale), 0);
      point.writeInt32LE(Math.round(drawn[1] + (y - real[1]) / scale), 4);
      if (!this.n.ScreenToClient(hwnd, point)) return false;
      const place = ((point.readInt32LE(4) & 0xffff) << 16) | (point.readInt32LE(0) & 0xffff);
      const [DOWN, UP, DOUBLE, LEFT] = [0x0201, 0x0202, 0x0203, 1];
      if (double) {
        // lists take a double click only when nothing covers them
        const ROOT = 2;
        this.lift(Number(this.n.GetAncestor(hwnd, ROOT)), true);
      }
      const events = double ? [DOWN, UP, DOUBLE, UP] : [DOWN, UP];
      return events.every((m) => this.n.PostMessageW(hwnd, m, m === UP ? 0 : LEFT, place) !== 0);
    } finally {
      this.n.SetThreadDpiAwarenessContext(context);
    }
  }

  /** Acts on an element of the last look. */
  act(i: number, action: ProgramAct, value = "", secret = false): ActResult {
    const found = this.shown[i];
    if (!found) return "gone";
    const { el, type } = found;
    const before = this.windows();
    const front = Number(this.n.GetForegroundWindow());
    this.front = front && !before.includes(front) ? { hwnd: front, input: this.lastInput() } : null;
    if (action === "type" && found.password && !secret) return "password";
    if (!found.enabled) return "disabled";
    this.pattern(el, "scrollItem", (p) => this.call(p, 3, this.P.none));

    const done = (hr: number | null): ActResult | null => {
      if (hr === null) return null;
      // a button that opens a dialog may answer only after the dialog is closed, one that closes its window never
      if (hr === TIMED_OUT) {
        this.silent = this.windows().filter((h) => !before.includes(h));
        return this.silent.length ? "waiting" : "ok";
      }
      if (hr >= 0 || hr === NOT_AVAILABLE) return "ok";
      return hr === NOT_ENABLED ? "disabled" : null;
    };
    const plain = (which: keyof typeof PATTERN, slot = 3) => done(this.pattern(el, which, (p) => this.call(p, slot, this.P.none)));

    // editors of programs built on Chromium (Teams, Slack) do not notice a value set from outside
    if (action === "type" && this.current(el, PROP.framework) === "Chrome") return this.typeByKeys(found, value, secret);
    if (action === "type") {
      const result = this.pattern(el, "value", (p) => {
        if (this.int(p, S.value.readOnly)) return "disabled" as const;
        const text = this.n.SysAllocString(value);
        const hr = this.call(p, S.value.set, this.P.buf, text);
        this.n.SysFreeString(text);
        return hr >= 0 ? ("ok" as const) : hr === NOT_ENABLED ? ("disabled" as const) : hr === NOT_AVAILABLE ? ("gone" as const) : ("unsupported" as const);
      });
      return result ?? "unsupported";
    }
    if (action === "expand") return plain("expand", S.expand.expand) ?? plain("legacy", 4) ?? "unsupported";
    if (action === "collapse") return plain("expand", S.expand.collapse) ?? "unsupported";
    // what a double click does: opens the entry
    if (action === "open" && this.message(found, true)) return "ok";
    if (action === "open") return plain("legacy", 4) ?? plain("invoke") ?? "unsupported";

    const [MENU_ITEM, SELECT] = [50011, 50003];
    const LEAF = 3;
    const expanded = this.property(el, PROP.expanded);
    const opens = typeof expanded === "number" && expanded !== LEAF;
    if (opens && (type === MENU_ITEM || type === SELECT)) {
      const result = plain("expand", expanded === 1 ? S.expand.collapse : S.expand.expand);
      if (result) return result;
    }
    if (this.message(found, false)) return "ok";
    const order: (keyof typeof PATTERN)[] = ROLE[type] === "button" || ROLE[type] === "link" ? ["invoke", "toggle"] : ["toggle", "selectionItem", "invoke"];
    for (const which of order) {
      const result = plain(which);
      if (result) return result;
    }
    return (opens ? plain("expand", expanded === 1 ? S.expand.collapse : S.expand.expand) : null) ?? plain("legacy", 4) ?? "unsupported";
  }

  /**
   * Enter in a field, for a path where the person recorded it. Only when that field really has the keyboard.
   */
  enter(i: number): ActResult {
    const found = this.shown[i];
    if (!found) return "gone";
    const ROOT = 2;
    const window = Number(this.n.GetAncestor(found.hwnd, ROOT));
    const before = Number(this.n.GetForegroundWindow());
    const ready = () =>
      this.programInFront() && this.current(found.el, PROP.focused) === true;
    try {
      if (!this.takeKeyboard(found, window, before, 0)) return "untyped";
      for (let n = 0; n < 10 && !ready(); n++) sleep(100);
      if (!ready()) return "untyped";
      this.keys([[0x0d, 0, 0], [0x0d, 0, KEY_UP]]);
      sleep(300);
      return "ok";
    } finally {
      if (before && !this.isProgramWindow(before)) this.n.SetForegroundWindow(before);
    }
  }

  /** Selects all text of an element of the last look and gives it back, null for a password. */
  read(i: number): string | null {
    const found = this.shown[i];
    if (!found || found.password) return null;
    const selected = this.pattern(found.el, "text", (p) => {
      const range = this.out(p, S.text.document, this.P.out);
      if (!range) return "";
      this.call(range, S.range.select, this.P.none);
      const text = this.bstr(this.out(range, S.range.text, this.P.intOut, 4_000));
      this.release(range);
      return text;
    });
    const value = this.current(found.el, PROP.value);
    return (selected || (typeof value === "string" && value) || this.nameOf(found.el)).trim().slice(0, 2000);
  }

  /** Brings the program in front and leaves it there, for a person who watches the test. */
  show(): void {
    const windows = this.windows();
    if (!windows.length) return;
    const window = this.main(windows);
    if (Number(this.n.GetForegroundWindow()) === window) return;
    this.keys([[0x12, 0, 0], [0x12, 0, KEY_UP]]);
    this.n.SetForegroundWindow(window);
  }

  /**
   * Takes the real mouse along a shape, over an element of the last look or over the window, and puts it back. The
   * window comes in front, otherwise the mouse would go over whatever covers it.
   */
  move(i: number | null, shape: Shape): ActResult {
    const found = i === null ? null : this.shown[i];
    if (i !== null && !found) return "gone";
    this.show();
    sleep(300);
    const context = this.n.SetThreadDpiAwarenessContext(-4);
    const before = this.cursor();
    try {
      let area;
      if (found) {
        const rect = Buffer.alloc(16);
        if (this.call(found.el, S.element.currentRect, this.P.buf, rect) !== 0) return "gone";
        const [left, top, right, bottom] = [0, 4, 8, 12].map((at) => rect.readInt32LE(at)) as [number, number, number, number];
        area = { x: left, y: top, width: right - left, height: bottom - top };
      } else {
        const windows = this.windows();
        if (!windows.length) return "gone";
        const r = this.rectOf(this.main(windows));
        const [left, top, right, bottom] = r;
        area = { x: left + (right - left) * 0.2, y: top + (bottom - top) * 0.2, width: (right - left) * 0.6, height: (bottom - top) * 0.6 };
      }
      if (area.width <= 0 || area.height <= 0) return "unsupported";
      const [first, ...rest] = trail(shape, area);
      let from = first!;
      this.n.SetCursorPos(Math.round(from.x), Math.round(from.y));
      for (const to of rest) {
        for (let step = 1; step <= 20; step++) {
          this.n.SetCursorPos(Math.round(from.x + ((to.x - from.x) * step) / 20), Math.round(from.y + ((to.y - from.y) * step) / 20));
          sleep(15);
        }
        from = to;
      }
      sleep(200);
      return "ok";
    } finally {
      this.n.SetCursorPos(Number(BigInt.asIntN(32, before)), Number(BigInt.asIntN(32, before >> 32n)));
      this.n.SetThreadDpiAwarenessContext(context);
    }
  }

  /**
   * Types with the keyboard, for fields that take nothing else. The window comes to the front for this moment and the
   * person gets theirs back. Nothing is typed unless the field really has the keyboard, and Enter is never pressed:
   * in a chat it would send the message.
   */
  private typeByKeys(found: { el: unknown; hwnd: number }, value: string, secret = false): ActResult {
    const ROOT = 2;
    const window = Number(this.n.GetAncestor(found.hwnd, ROOT));
    const before = Number(this.n.GetForegroundWindow());
    // an embedded browser (Teams) reports its own inner window as the one in front, so the window above it counts
    const ready = () =>
      this.programInFront() && this.current(found.el, PROP.focused) === true;
    const [CONTROL, SHIFT, ENTER, A, DELETE] = [0x11, 0x10, 0x0d, 0x41, 0x2e];
    const wanted = clean(value);
    const there = () => {
      const now = this.current(found.el, PROP.value) ?? this.documentText(found.el);
      return typeof now !== "string" || clean(now).includes(wanted);
    };
    try {
      for (let attempt = 0; attempt < TYPE_ATTEMPTS; attempt++) {
        if (!this.takeKeyboard(found, window, before, attempt)) return "untyped";
        for (let i = 0; i < 10 && !ready(); i++) sleep(100);
        if (!ready()) return "untyped";
        // what is there goes first, so another attempt never types the text twice
        this.keys([[CONTROL, 0, 0], [A, 0, 0], [A, 0, KEY_UP], [CONTROL, 0, KEY_UP], [DELETE, 0, 0], [DELETE, 0, KEY_UP]]);
        for (const char of value.replace(/\r\n?/g, "\n").replace(/\t/g, " ")) {
          // the person clicked elsewhere meanwhile: not a single key goes there
          if (!ready()) return "untyped";
          if (char === "\n") this.keys([[SHIFT, 0, 0], [ENTER, 0, 0], [ENTER, 0, KEY_UP], [SHIFT, 0, KEY_UP]]);
          else for (let i = 0; i < char.length; i++) this.keys([[0, char.charCodeAt(i), UNICODE], [0, char.charCodeAt(i), UNICODE | KEY_UP]]);
        }
        // a password cannot be read back
        if (secret) return "ok";
        for (let i = 0; i < 10 && !there(); i++) sleep(100);
        if (there()) return "ok";
      }
      return "untyped";
    } finally {
      if (before && !this.isProgramWindow(before)) this.n.SetForegroundWindow(before);
    }
  }

  /**
   * Whether a window belongs to the program. A WinUI program with a web page (WhatsApp) has two windows of its own, and
   * either of them may be the one Windows calls in front.
   */
  private isProgramWindow(hwnd: number): boolean {
    const ROOT = 2;
    return hwnd !== 0 && this.windows().includes(Number(this.n.GetAncestor(hwnd, ROOT)));
  }

  private programInFront(): boolean {
    return this.isProgramWindow(Number(this.n.GetForegroundWindow()));
  }

  /**
   * Puts the keyboard into a field the way a person does: brings the window and clicks the field. Setting the focus from
   * outside leaves a web page inside a program (Teams, WhatsApp) deaf although it says the field has the keyboard. False
   * when the person took another window meanwhile.
   */
  private takeKeyboard(found: { el: unknown }, window: number, before: number, attempt: number): boolean {
    // Windows lets a program in the background bring a window forward only after a key, Alt alone does nothing
    const forward = () => {
      this.keys([[0x12, 0, 0], [0x12, 0, KEY_UP]]);
      this.n.SetForegroundWindow(window);
      sleep(SWITCH_MS);
    };
    if (!this.programInFront()) {
      if (attempt && Number(this.n.GetForegroundWindow()) !== before) return false;
      forward();
    }
    if (!this.click(found.el)) this.call(found.el, S.element.setFocus, this.P.none);
    // a page takes a moment to show where the click put the cursor, longer each time it did not
    sleep(200 * (attempt + 1));
    return true;
  }

  /** A real click in the middle of an element, the mouse goes back where it was. False when something covers it. */
  private click(el: unknown): boolean {
    const context = this.n.SetThreadDpiAwarenessContext(-4);
    const before = this.cursor();
    try {
      const rect = Buffer.alloc(16);
      if (this.call(el, S.element.currentRect, this.P.buf, rect) !== 0) return false;
      const [left, top, right, bottom] = [0, 4, 8, 12].map((at) => rect.readInt32LE(at)) as [number, number, number, number];
      if (right <= left || bottom <= top) return false;
      const [x, y] = [Math.round((left + right) / 2), Math.round((top + bottom) / 2)];
      const point = BigInt.asIntN(64, BigInt.asUintN(32, BigInt(x)) | (BigInt(y) << 32n));
      if (!this.isProgramWindow(Number(this.n.WindowFromPoint(point)))) return false;
      this.n.SetCursorPos(x, y);
      // the left button down and up
      for (const flags of [0x0002, 0x0004]) {
        const input = Buffer.alloc(40);
        input.writeUInt32LE(flags, 20);
        this.n.SendInput(1, input, 40);
        sleep(40);
      }
      return true;
    } finally {
      this.n.SetCursorPos(Number(BigInt.asIntN(32, before)), Number(BigInt.asIntN(32, before >> 32n)));
      this.n.SetThreadDpiAwarenessContext(context);
    }
  }

  /** Key events: virtual key, character, flags. */
  private keys(events: [number, number, number][]): void {
    const SIZE = 40;
    const inputs = Buffer.alloc(SIZE * events.length);
    events.forEach(([key, char, flags], i) => {
      const at = i * SIZE;
      inputs.writeUInt32LE(1, at);
      inputs.writeUInt16LE(key, at + 8);
      inputs.writeUInt16LE(char, at + 10);
      inputs.writeUInt32LE(flags, at + 12);
    });
    this.n.SendInput(events.length, inputs, SIZE);
    sleep(8);
  }

  /** The window a person would call the program: with a title bar, the one on top. */
  private main(windows: number[]): number {
    const [STYLE, CAPTION] = [-16, 0x00c00000];
    return windows.find((h) => ((this.n.GetWindowLongW(h, STYLE) as number) & CAPTION) === CAPTION) ?? windows[0]!;
  }

  /** Only the window of the program, also when something covers it. */
  shot(): Picture | null {
    const windows = this.windows();
    if (!windows.length) return null;
    const hwnd = this.main(windows);
    if (this.n.IsIconic(hwnd) || this.n.IsHungAppWindow(hwnd)) return null;
    const real = this.rectOf(hwnd);
    // a program that knows nothing about scaling draws itself smaller than it is on the screen
    const own = this.n.SetThreadDpiAwarenessContext(this.n.GetWindowDpiAwarenessContext(hwnd));
    try {
      const drawn = this.rectOf(hwnd);
      const scale = (real[2] - real[0]) / Math.max(1, drawn[2] - drawn[0]);
      return this.picture(hwnd, drawn[2] - drawn[0], drawn[3] - drawn[1], ([l, t, r, b]) => [
        Math.floor((l - real[0]) / scale),
        Math.floor((t - real[1]) / scale),
        Math.ceil((r - real[0]) / scale),
        Math.ceil((b - real[1]) / scale),
      ]);
    } finally {
      this.n.SetThreadDpiAwarenessContext(own);
    }
  }

  /** `inside` turns a place on the screen into a place on the picture. */
  private picture(hwnd: number, width: number, height: number, inside: (box: [number, number, number, number]) => [number, number, number, number]): Picture | null {
    if (width <= 0 || height <= 0 || width * height > 40_000_000) return null;
    const screen = this.n.GetDC(0);
    const dc = this.n.CreateCompatibleDC(screen);
    const bitmap = this.n.CreateCompatibleBitmap(screen, width, height);
    const before = this.n.SelectObject(dc, bitmap);
    const RENDER_FULL_CONTENT = 2;
    const printed = this.n.PrintWindow(hwnd, dc, RENDER_FULL_CONTENT);
    this.n.SelectObject(dc, before);
    const header = Buffer.alloc(44);
    header.writeUInt32LE(40, 0);
    header.writeInt32LE(width, 4);
    header.writeInt32LE(-height, 8);
    header.writeUInt16LE(1, 12);
    header.writeUInt16LE(32, 14);
    let data = Buffer.alloc(width * height * 4);
    const rows = printed ? this.n.GetDIBits(dc, bitmap, 0, height, data, header, 0) : 0;
    this.n.DeleteObject(bitmap);
    this.n.DeleteDC(dc);
    this.n.ReleaseDC(0, screen);
    if (!rows) return null;
    for (let i = 3; i < data.length; i += 4) data[i] = 255;
    for (const secret of this.secrets) {
      if (secret.hwnd !== hwnd) continue;
      const [l, t, r, b] = inside(secret.box);
      const [x0, x1] = [Math.max(0, l), Math.min(width, r)];
      for (let y = Math.max(0, t); x1 > x0 && y < Math.min(height, b); y++) {
        for (let x = x0; x < x1; x++) data.writeUInt32LE(0xff808080, (y * width + x) * 4);
      }
    }
    // Windows counts the invisible edges for resizing as part of the window
    const FRAME = 9;
    const frame = Buffer.alloc(16);
    if (this.n.DwmGetWindowAttribute(hwnd, FRAME, frame, 16) !== 0) return { width, height, data };
    const [x, y, x1, y1] = inside([0, 4, 8, 12].map((i) => frame.readInt32LE(i)) as [number, number, number, number]);
    const [w, h] = [Math.min(x1, width) - x, Math.min(y1, height) - y];
    if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > width || y + h > height) return { width, height, data };
    data = Buffer.concat(Array.from({ length: h }, (_, row) => data.subarray(((y + row) * width + x) * 4, ((y + row) * width + x + w) * 4)));
    return { width: w, height: h, data };
  }

  // --- recording ----------------------------------------------------------------------------------------

  /** The field the person is in, until they leave it. */
  private editors: unknown[] = [];
  private editorsDue = 0;
  /** Windows that never give their content (the outer window of WhatsApp), so nobody waits for them twice. */
  private mute = new Set<number>();
  private watched: { el: unknown; name: string; window: string; start: string; last: string; password: boolean; /** The text already told, and the one that waits to rest. */ told?: string; resting?: { value: string; since: number }; /** Since which look the field is empty again. */ emptied?: number } | null = null;
  private walker: unknown = null;
  private held_down = { left: false, right: false };
  private lastPress: { at: number; point: bigint } | null = null;
  /** Windows of the tested program at the last look around. */
  private mine = new Set<number>();
  private beat = 0;
  private hovered = "";

  /** Starts listening. What was pressed before does not count. */
  watch(): void {
    this.unwatch();
    this.walker ??= this.out(this.automation, S.automation.walker, this.P.out);
    for (const key of [0x01, 0x02, 0x0d]) this.n.GetAsyncKeyState(key);
    this.held_down = { left: false, right: false };
    this.lastPress = null;
    this.beat = 0;
    this.editorsDue = 0;
    this.hovered = "";
  }

  unwatch(): void {
    this.forgetEditors();
    this.editorsDue = 0;
    if (this.watched) this.release(this.watched.el);
    this.watched = null;
  }

  private ours(): void {
    this.mine = new Set(this.windows());
  }

  /**
   * By the window and not by the process: Teams and other programs built on WebView2 draw their content in another
   * process, inside their own window.
   */
  private inOurWindow(hwnd: number): boolean {
    const [ROOT, ROOT_OWNER] = [2, 3];
    return hwnd !== 0 && [ROOT, ROOT_OWNER].some((kind) => this.mine.has(Number(this.n.GetAncestor(hwnd, kind))));
  }

  /** The nearest window around an element, for the focus, which has no place on the screen to ask about. */
  protected owns(el: unknown): boolean {
    let current = el;
    for (let up = 0; current && up < 60; up++) {
      const hwnd = Number(this.current(current, PROP.hwnd));
      const parent = hwnd ? null : this.out(this.walker, S.walker.parent, this.P.parent, current);
      if (current !== el) this.release(current);
      if (hwnd) return this.inOurWindow(hwnd);
      current = parent;
    }
    return false;
  }

  protected cursor(): bigint {
    const b = Buffer.alloc(8);
    this.n.GetCursorPos(b);
    return b.readBigInt64LE(0);
  }

  /** The button that went down since the last question. */
  protected press(): Press | null {
    let found: Press | null = null;
    for (const [button, key] of [["left", 0x01], ["right", 0x02]] as const) {
      const state = this.n.GetAsyncKeyState(key) as number;
      const down = (state & 0x8000) !== 0;
      if ((state & 1) !== 0 || (down && !this.held_down[button])) found = { point: this.cursor(), button };
      this.held_down[button] = down;
    }
    return found;
  }

  private nameOf(el: unknown): string {
    return clean(String(this.current(el, PROP.name) || this.current(el, PROP.help) || "")).slice(0, 120);
  }

  private windowName(): string {
    const windows = this.windows();
    return windows.length ? this.titleOf(this.main(windows)).slice(0, 80) : "";
  }

  protected elementAt(point: bigint): unknown {
    if (!this.inOurWindow(Number(this.n.WindowFromPoint(point)))) return null;
    return this.out(this.automation, S.automation.fromPoint, this.P.atPoint, point);
  }

  private valueOf(el: unknown): string {
    // an editor of a web page often has an empty value and keeps its text as a document
    const value = this.current(el, PROP.value);
    return (typeof value === "string" && value) || this.documentText(el);
  }

  /** What is in the watched field now, and the step when it changed and the person is done with it. */
  private taken(events: ProgramEvent[], done: boolean, enter = false): void {
    const field = this.watched;
    if (!field || field.password) return;
    const now = this.valueOf(field.el);
    // sending empties the field (or brings its hint back) before it is read again: what was typed a moment ago counts
    const emptied = !now.trim() || now === field.start;
    if (emptied && field.last !== field.start && field.emptied === undefined) field.emptied = this.beat;
    if (!emptied) field.emptied = undefined;
    const sent = emptied && field.emptied !== undefined && this.beat - field.emptied <= SENT_BEATS;
    // a window that closed answers with nothing, and an emptied field is not yet a deleted text
    if (now && !emptied) field.last = now;
    else if (now && !sent && !done) [field.last, field.emptied] = [now, undefined];
    // the step shows while the person still writes, once the text has rested for a moment; the next ones replace it
    if (!done && !emptied && field.last !== field.start && field.last !== field.told) {
      if (field.last !== field.resting?.value) field.resting = { value: field.last, since: this.beat };
      else if (this.beat - field.resting.since >= REST_BEATS) {
        field.told = field.last;
        if (field.last.trim()) events.push({ kind: "typed", name: field.name, window: field.window, value: field.last.trim().slice(0, 1000) });
      }
    }
    if (!done || field.last === field.start) return;
    const value = field.last.trim();
    // after sending, the field is what it is now, and the next message starts from there
    field.start = field.last = emptied && now ? now : field.last;
    field.emptied = undefined;
    if (value) events.push({ kind: "typed", name: field.name, window: field.window, value: value.slice(0, 1000), ...(enter ? { enter: true } : {}) });
  }

  protected focusedElement(): unknown {
    return this.out(this.automation, S.automation.focused, this.P.out);
  }

  private drop(): void {
    if (this.watched) this.release(this.watched.el);
    this.watched = null;
  }

  /** The text fields of the web pages inside the program's windows, read again now and then. */
  private readEditors(): void {
    this.forgetEditors();
    for (const hwnd of this.mine) {
      if (!this.classOf(hwnd).startsWith("Chrome_WidgetWin")) continue;
      const root = this.out(this.automation, S.automation.fromHandleCached, this.P.fromHandle, hwnd, this.request);
      if (root) this.collectEditors(root, 0);
    }
  }

  private collectEditors(el: unknown, depth: number): void {
    const keep = this.int(el, S.element.type) === TYPE.edit;
    const children = depth < 60 ? this.out(el, S.element.cachedChildren, this.P.out) : null;
    if (children) {
      const length = this.int(children, S.array.length);
      for (let i = 0; i < length; i++) {
        const child = this.out(children, S.array.get, this.P.intOut, i);
        if (child) this.collectEditors(child, depth + 1);
      }
      this.release(children);
    }
    if (keep) this.editors.push(el);
    else this.release(el);
  }

  private forgetEditors(): void {
    for (const el of this.editors) this.release(el);
    this.editors = [];
  }

  /**
   * The element with the keyboard. A WinUI program with a web page inside (WhatsApp) answers with an empty pane of its
   * own, while the field on the page says it has the keyboard, so the fields are asked.
   */
  private keyboardElement(): unknown {
    const el = this.focusedElement();
    if (!el || Number(this.current(el, PROP.type)) !== TYPE.pane || !this.owns(el)) return el;
    const field = this.editors.find((e) => this.current(e, PROP.focused) === true);
    if (!field) return el;
    this.release(el);
    // one more reference, the caller releases it as it does the focused element
    this.addRef(field);
    return field;
  }

  private follow(events: ProgramEvent[]): void {
    const el = this.keyboardElement();
    if (!el) return;
    const same = Buffer.alloc(4);
    if (this.watched && this.call(this.automation, S.automation.compare, this.P.same, this.watched.el, el, same) === 0 && same.readInt32LE(0)) return this.release(el);
    const type = Number(this.current(el, PROP.type));
    const editor = (type === TYPE.edit || type === TYPE.document) && this.owns(el);
    // focus on a button or elsewhere: the field before it is finished
    this.taken(events, true);
    this.drop();
    if (!editor) return this.release(el);
    const password = this.current(el, PROP.password) === true;
    const value = password ? "" : this.valueOf(el);
    this.watched = { el, name: this.nameOf(el), window: this.windowName(), start: value, last: value, password };
    if (password) events.push({ kind: "password", name: this.watched.name, window: this.watched.window });
  }

  /** The innermost control of the web pages in the program at a point of the screen, with its own reference. */
  private onPage(point: bigint): unknown {
    if (!this.inOurWindow(Number(this.n.WindowFromPoint(point)))) return null;
    const x = Number(BigInt.asIntN(32, point));
    const y = Number(BigInt.asIntN(32, point >> 32n));
    let found: unknown = null;
    let nodes = 0;
    const visit = (el: unknown, depth: number) => {
      const rect = Buffer.alloc(16);
      this.call(el, S.element.rect, this.P.buf, rect);
      const [left, top, right, bottom] = [0, 4, 8, 12].map((i) => rect.readInt32LE(i)) as [number, number, number, number];
      // later and deeper ones lie on top
      if (ROLE[this.int(el, S.element.type)] && x >= left && x < right && y >= top && y < bottom) {
        this.release(found);
        this.addRef(el);
        found = el;
      }
      const children = depth < 60 && nodes < MAX_NODES ? this.out(el, S.element.cachedChildren, this.P.out) : null;
      if (children) {
        const length = this.int(children, S.array.length);
        for (let i = 0; i < length; i++) {
          const child = this.out(children, S.array.get, this.P.intOut, i);
          if (child) {
            nodes++;
            visit(child, depth + 1);
          }
        }
        this.release(children);
      }
      this.release(el);
    };
    for (const hwnd of this.mine) {
      if (!this.classOf(hwnd).startsWith("Chrome_WidgetWin")) continue;
      const root = this.out(this.automation, S.automation.fromHandleCached, this.P.fromHandle, hwnd, this.request);
      if (root) visit(root, 0);
    }
    return found;
  }

  private clicked(events: ProgramEvent[], press: Press): void {
    // the overlay a WinUI program lays over its title bar is not something the person meant
    if (this.classOf(Number(this.n.WindowFromPoint(press.point))) === "InputNonClientPointerSource") return;
    let el = this.elementAt(press.point);
    // a web page answers the first question about a place with the frame around it, and only then with what is there
    for (let again = 0; el && again < 3 && FRAME.has(Number(this.current(el, PROP.type))); again++) {
      this.release(el);
      sleep(40);
      el = this.elementAt(press.point);
    }
    // some places never answer with more than the frame, then the page is searched for what lies under the mouse
    if (!el || FRAME.has(Number(this.current(el, PROP.type)))) {
      const found = this.onPage(press.point);
      if (found) {
        this.release(el);
        el = found;
      }
    }
    if (!el) return;
    let type = Number(this.current(el, PROP.type));
    // the text or picture inside a button is not the button
    for (let up = 0; up < 5 && !ROLE[type]; up++) {
      const parent = this.out(this.walker, S.walker.parent, this.P.parent, el);
      if (!parent) break;
      if (!ROLE[Number(this.current(parent, PROP.type))]) {
        this.release(parent);
        break;
      }
      this.release(el);
      el = parent;
      type = Number(this.current(el, PROP.type));
    }
    const name = (ROLE[type] === "row" && this.current(el, PROP.framework) === "Chrome" ? this.rowTitle(el) : "") || this.nameOf(el);
    this.release(el);
    const now = Date.now();
    const double = press.button === "left" && this.lastPress !== null && now - this.lastPress.at < (this.n.GetDoubleClickTime() as number) && near(this.lastPress.point, press.point);
    this.lastPress = press.button === "left" ? { at: now, point: press.point } : null;
    // a click into a field only puts the cursor there, the typed text is the step
    if (type === TYPE.edit || type === TYPE.document || type === TYPE.window || type === TYPE.scrollBar || type === TYPE.thumb || !name) return;
    events.push({ kind: "click", role: ROLE[type] ?? "element", name, window: this.windowName(), button: press.button, double });
  }

  /**
   * The title of a row of a list on a web page (a conversation in WhatsApp). The click may land on any cell of it, for
   * one on the last message, so this goes up to the whole row and then down along the names it begins with.
   */
  private rowTitle(el: unknown): string {
    const [DATA_ITEM, GROUP] = [50029, 50026];
    const got: unknown[] = [];
    const take = (obj: unknown) => (obj && got.push(obj), obj);
    let row = el;
    let up = el;
    for (let i = 0; i < 8; i++) {
      up = take(this.out(this.walker, S.walker.parent, this.P.parent, up));
      const type = up ? Number(this.current(up, PROP.type)) : 0;
      if (type === DATA_ITEM) row = up;
      else if (type !== GROUP) break;
    }
    // the first named thing inside, through the groups that have no name
    const inside = (from: unknown, depth: number): unknown => {
      let child = depth < 4 ? take(this.out(this.walker, S.walker.first, this.P.parent, from)) : null;
      for (let i = 0; child && i < 12; i++) {
        const found = this.nameOf(child) ? child : inside(child, depth + 1);
        if (found) return found;
        child = take(this.out(this.walker, S.walker.next, this.P.parent, child));
      }
      return null;
    };
    let name = this.nameOf(row);
    let current = row;
    for (let i = 0; i < 6; i++) {
      const child = inside(current, 0);
      const title = child ? this.nameOf(child) : "";
      // a row without a name of its own is called by the first thing in it
      if (!title || (name && !name.startsWith(title))) break;
      [current, name] = [child, title];
    }
    for (const obj of got) this.release(obj);
    return titleOnly(name);
  }

  /** What happened since the last call. Call it often: a click is read from what is under the mouse now. */
  sample(): ProgramEvent[] {
    const events: ProgramEvent[] = [];
    if (!this.sessions.length) return events;
    const press = this.press();
    if (press || this.beat % 12 === 0) this.ours();
    this.beat++;
    // Shift with Enter is a new line, not a send
    const enter = ((this.n.GetAsyncKeyState(0x0d) as number) & 1) !== 0 && ((this.n.GetAsyncKeyState(0x10) as number) & 0x8000) === 0;
    // a click may open another field, so they are read again a moment after it, and now and then anyway
    if (press) this.editorsDue = this.beat + 10;
    if (this.beat >= this.editorsDue) {
      this.readEditors();
      this.editorsDue = this.beat + 60;
    }
    this.taken(events, enter || press !== null, enter);
    if (press) this.clicked(events, press);
    if (press || this.beat % 4 === 0) this.follow(events);
    if (this.beat % 8 === 0) {
      const el = this.elementAt(this.cursor());
      const name = el && this.current(el, PROP.password) === true ? this.nameOf(el) || this.windowName() : "";
      if (el) this.release(el);
      if (name && name !== this.hovered) events.push({ kind: "sensitive", name });
      this.hovered = name;
    }
    return events;
  }

  // --- the end ------------------------------------------------------------------------------------------

  /** Title of the window on top, read without asking the program. */
  title(): string {
    const [top] = this.windows();
    return top ? this.titleOf(top) : "";
  }

  /** Asks the windows of the test to close, the ones of a program that was already open stay. */
  close(): void {
    const windows = this.windows();
    if (this.isSilent(windows)) return;
    for (const hwnd of windows) {
      if (this.wasRunning(this.pidOf(hwnd))) continue;
      const root = this.out(this.automation, S.automation.fromHandleCached, this.P.fromHandle, hwnd, this.request);
      if (!root) return;
      this.pattern(root, "window", (p) => this.call(p, 3, this.P.none));
      this.release(root);
    }
  }

  isOpen(): boolean {
    return this.windows().length > 0;
  }

  /** Ends what is left, but only processes that the test itself started. */
  end(): void {
    this.forget();
    const all = this.processes();
    for (const s of this.sessions) {
      // what an already open program starts later belongs to the person too
      if ([s.pid, ...s.owners].some((pid) => s.pids.has(pid))) continue;
      for (const pid of this.family(s, all)) {
        if (s.pids.has(pid) || !all.some((p) => p.pid === pid)) continue;
        const TERMINATE = 1;
        const handle = this.n.OpenProcess(TERMINATE, 0, pid) as number;
        if (!handle) continue;
        this.n.TerminateProcess(handle, 1);
        this.n.CloseHandle(handle);
      }
    }
    this.sessions = [];
    this.silent = [];
  }
}
