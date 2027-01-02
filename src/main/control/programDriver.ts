/**
 * Steers a Windows program through UI Automation: it presses buttons and sets values inside the program itself, so the
 * mouse, the keyboard and the window in front stay with the person. It sees only windows that appeared after the test
 * started the program, never the ones the person had open. Runs in its own process (`programs.process.ts`), because
 * a hung program blocks the calls and a fault inside them must not end the whole application.
 */
import koffi from "koffi";
import type { ElementInfo } from "./page";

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
export type ActResult = "ok" | "waiting" | "disabled" | "password" | "unsupported" | "gone";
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
  pid: number;
  exe: string;
  /** Windows and processes from before the start: not ours. */
  windows: Set<number>;
  pids: Set<number>;
  /** Processes the first window of the program belongs to (some programs hand over to another process). */
  owners: Set<number>;
}

const S = {
  release: 2,
  automation: { fromHandleCached: 10, createCacheRequest: 20, putAutoSetFocus: 59, putConnectionTimeout: 61, putTransactionTimeout: 63 },
  cacheRequest: { addProperty: 3, putTreeScope: 7 },
  array: { length: 3, get: 4 },
  element: { cachedValue: 13, patternAs: 14, cachedChildren: 19, type: 53, name: 55, enabled: 60, help: 63, password: 67, hwnd: 68, currentRect: 43, offscreen: 70, rect: 75 },
  value: { set: 3, readOnly: 5 },
  expand: { expand: 3, collapse: 4 },
  text: { visible: 6 },
  range: { text: 12 },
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

const PROP = { rect: 30001, type: 30003, name: 30005, enabled: 30010, help: 30013, password: 30019, hwnd: 30020, offscreen: 30022, value: 30045, expanded: 30070, selected: 30079, toggle: 30086 } as const;

const ROLE: Record<number, string> = {
  50000: "button", 50002: "checkbox", 50003: "select", 50004: "text field", 50005: "link", 50007: "option", 50011: "menuitem", 50013: "radio",
  50015: "slider", 50016: "spinner", 50019: "tab", 50024: "treeitem", 50029: "row", 50030: "text field", 50031: "button", 50035: "column",
};
const TYPE = { button: 50000, link: 50005, menuItem: 50011, scrollBar: 50014, text: 50020, document: 50030, titleBar: 50037, thumb: 50027 } as const;
/** Kinds of places whose name tells where an element is. */
const PLACE = new Set([50008, 50009, 50010, 50017, 50018, 50021, 50023, 50026, 50028, 50029, 50032, 50033, 50036, 50037]);

const TITLE_BAR = "title bar";

const TIMED_OUT = 0x80131505 | 0;
const NOT_AVAILABLE = 0x80040201 | 0;
const NOT_ENABLED = 0x80040200 | 0;
/** Below the connection timeout set in the constructor. */
const SILENT_MS = 2_000;
const MAX_NODES = 5_000;
const MAX_ELEMENTS = 300;
const MAX_TEXT = 18_000;

const clean = (x: string) => x.replace(/\s+/g, " ").trim();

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
    IsHungAppWindow: user.func("__stdcall", "IsHungAppWindow", "int", ["intptr_t"]),
    GetWindowThreadProcessId: user.func("__stdcall", "GetWindowThreadProcessId", "uint32", ["intptr_t", "void *"]),
    GetWindowLongW: user.func("__stdcall", "GetWindowLongW", "int32", ["intptr_t", "int"]),
    GetWindowTextW: user.func("__stdcall", "GetWindowTextW", "int", ["intptr_t", "void *", "int"]),
    GetWindowRect: user.func("__stdcall", "GetWindowRect", "int", ["intptr_t", "void *"]),
    SetThreadDpiAwarenessContext: user.func("__stdcall", "SetThreadDpiAwarenessContext", "intptr_t", ["intptr_t"]),
    GetWindowDpiAwarenessContext: user.func("__stdcall", "GetWindowDpiAwarenessContext", "intptr_t", ["intptr_t"]),
    GetClassNameW: user.func("__stdcall", "GetClassNameW", "int", ["intptr_t", "void *", "int"]),
    GetForegroundWindow: user.func("__stdcall", "GetForegroundWindow", "intptr_t", []),
    SetForegroundWindow: user.func("__stdcall", "SetForegroundWindow", "int", ["intptr_t"]),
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
    intIntBuf: koffi.proto("__stdcall", null, "long", ["void *", "int", "int", "void *"]),
    intOut: koffi.proto("__stdcall", null, "long", ["void *", "int", this.n.PPV]),
    patternAs: koffi.proto("__stdcall", null, "long", ["void *", "int", "void *", this.n.PPV]),
    fromHandle: koffi.proto("__stdcall", null, "long", ["void *", "intptr_t", "void *", this.n.PPV]),
    activate: koffi.proto("__stdcall", null, "long", ["void *", "str16", "str16", "int", "void *"]),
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
    const [I4, BSTR, BOOL] = [3, 8, 11];
    const kind = v.readUInt16LE(0);
    if (kind === I4) return v.readInt32LE(8);
    if (kind === BOOL) return v.readInt16LE(8) !== 0;
    if (kind === BSTR) return this.bstr(koffi.decode(v, 8, "void *"));
    this.n.VariantClear(v);
    return undefined;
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
    for (const hwnd of windows) {
      const asked = Date.now();
      const root = this.out(this.automation, S.automation.fromHandleCached, this.P.fromHandle, hwnd, this.request);
      // one window that hangs means the whole program does, the rest would only take as long again
      if (!root && Date.now() - asked > SILENT_MS) break;
      if (!root) continue;
      read++;
      this.held.push(root);
      const title = this.titleOf(hwnd);
      if (title) lines.push(`[window] ${title}`);
      // a window behind an open dialog cannot be used, it can only be read
      this.walk(hwnd, hwnd, root, title, this.n.IsWindowEnabled(hwnd) !== 0, count, lines, elements);
    }
    if (!read) throw new Error("the program does not answer");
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
  act(i: number, action: ProgramAct, value = ""): ActResult {
    const found = this.shown[i];
    if (!found) return "gone";
    const { el, type } = found;
    const before = this.windows();
    const front = Number(this.n.GetForegroundWindow());
    this.front = front && !before.includes(front) ? { hwnd: front, input: this.lastInput() } : null;
    if (action === "type" && found.password) return "password";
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

  // --- the end ------------------------------------------------------------------------------------------

  /** Title of the window on top, read without asking the program. */
  title(): string {
    const [top] = this.windows();
    return top ? this.titleOf(top) : "";
  }

  /** Asks the windows of the test to close. */
  close(): void {
    const windows = this.windows();
    if (this.isSilent(windows)) return;
    for (const hwnd of windows) {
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
