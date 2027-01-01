/**
 * Windows keyboard helpers through `user32.dll` (koffi, no PowerShell and no keyboard hook): which window was in
 * front and which program owns it, bring it back, wait until the shortcut keys are released and press Ctrl+C,
 * Ctrl+V or Escape in it.
 */

export type WindowHandle = unknown;

export interface WindowApp {
  pid: number;
  /** Full path of the program file, empty when Windows does not tell. */
  exe: string;
}

export interface Keyboard {
  foreground(): WindowHandle | null;
  focus(hwnd: WindowHandle): boolean;
  /** True when both handles name the same window. */
  same(a: WindowHandle | null, b: WindowHandle | null): boolean;
  /** Program that owns the window. */
  appOf(hwnd: WindowHandle): WindowApp;
  /** True when the window's thread shows a menu (a classic context menu). */
  menuOpen(hwnd: WindowHandle): boolean;
  copy(): Promise<void>;
  paste(): Promise<void>;
  escape(): Promise<void>;
  /** Ctrl+V while the person may still hold Ctrl and V (answer to their own Ctrl+V). */
  pasteHeld(): Promise<void>;
  /** Number that changes with every write to the clipboard. */
  clipboardSequence(): number;
  /** True when the clipboard content is marked to be left alone by clipboard tools (password managers). */
  clipboardConcealed(): boolean;
}

export interface User32 {
  GetForegroundWindow(): WindowHandle | null;
  SetForegroundWindow(hwnd: WindowHandle): boolean;
  IsWindow(hwnd: WindowHandle): boolean;
  GetAsyncKeyState(vk: number): number;
  keybd_event(vk: number, scan: number, flags: number, extra: number): void;
  /** Number behind a window handle (handles are new objects on every call). */
  address(hwnd: WindowHandle): bigint;
  /** Thread id of the window, the process id goes to `pid[0]`. */
  GetWindowThreadProcessId(hwnd: WindowHandle, pid: number[]): number;
  /** Menu flags of a thread (`GUITHREADINFO.flags`), 0 when unknown. */
  threadMenuFlags(thread: number): number;
  /** Full program path of a process, empty when it cannot be read. */
  processPath(pid: number): string;
  GetClipboardSequenceNumber(): number;
  /** True when the clipboard carries the named format. */
  hasClipboardFormat(name: string): boolean;
}

export const VK = { SHIFT: 0x10, CONTROL: 0x11, MENU: 0x12, ESCAPE: 0x1b, LWIN: 0x5b, RWIN: 0x5c, C: 0x43, V: 0x56 } as const;
const KEYUP = 0x0002;
const HELD = [VK.CONTROL, VK.MENU, VK.SHIFT, VK.LWIN, VK.RWIN];
const GUI_INMENUMODE = 0x4;
const GUI_POPUPMENUMODE = 0x10;

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function createKeyboard(u: User32, opts: { releaseMs?: number; step?: number } = {}): Keyboard {
  const releaseMs = opts.releaseMs ?? 800;
  const step = opts.step ?? 15;
  const down = (vk: number) => (u.GetAsyncKeyState(vk) & 0x8000) !== 0;

  /**
   * The shortcut fires while Ctrl and Alt are still down, and Ctrl+C sent now would reach the app as Ctrl+Alt+C.
   * Waits for the person to let go, and after the limit lifts the keys that are still held.
   */
  async function released(): Promise<void> {
    for (let waited = 0; waited < releaseMs; waited += step) {
      if (!HELD.some(down)) return;
      await pause(step);
    }
    for (const vk of HELD) if (down(vk)) u.keybd_event(vk, 0, KEYUP, 0);
  }

  async function chord(key: number): Promise<void> {
    await released();
    u.keybd_event(VK.CONTROL, 0, 0, 0);
    u.keybd_event(key, 0, 0, 0);
    u.keybd_event(key, 0, KEYUP, 0);
    u.keybd_event(VK.CONTROL, 0, KEYUP, 0);
  }

  return {
    foreground: () => u.GetForegroundWindow(),
    focus: (hwnd) => u.IsWindow(hwnd) && u.SetForegroundWindow(hwnd),
    same: (a, b) => a !== null && b !== null && u.address(a) === u.address(b),
    appOf: (hwnd) => {
      const pid = [0];
      u.GetWindowThreadProcessId(hwnd, pid);
      const id = pid[0] ?? 0;
      return { pid: id, exe: id ? u.processPath(id) : "" };
    },
    menuOpen: (hwnd) => {
      const thread = u.GetWindowThreadProcessId(hwnd, [0]);
      return thread !== 0 && (u.threadMenuFlags(thread) & (GUI_INMENUMODE | GUI_POPUPMENUMODE)) !== 0;
    },
    pasteHeld: async () => {
      // lifting a Ctrl the person holds would turn their next V into a plain letter
      const held = down(VK.CONTROL);
      if (!held) u.keybd_event(VK.CONTROL, 0, 0, 0);
      u.keybd_event(VK.V, 0, KEYUP, 0);
      u.keybd_event(VK.V, 0, 0, 0);
      u.keybd_event(VK.V, 0, KEYUP, 0);
      if (!held) u.keybd_event(VK.CONTROL, 0, KEYUP, 0);
    },
    clipboardSequence: () => u.GetClipboardSequenceNumber(),
    clipboardConcealed: () => u.hasClipboardFormat("ExcludeClipboardContentFromMonitorProcessing"),
    copy: () => chord(VK.C),
    paste: () => chord(VK.V),
    escape: async () => {
      await released();
      u.keybd_event(VK.ESCAPE, 0, 0, 0);
      u.keybd_event(VK.ESCAPE, 0, KEYUP, 0);
    },
  };
}

/** The real `user32.dll` (with three calls from `kernel32.dll`), or null outside Windows or when it cannot be loaded. */
export async function loadUser32(): Promise<User32 | null> {
  if (process.platform !== "win32") return null;
  try {
    const koffi = (await import("koffi")).default;
    const lib = koffi.load("user32.dll");
    const kernel = koffi.load("kernel32.dll");
    const HWND = koffi.pointer(koffi.opaque());
    const RECT = koffi.struct({ left: "long", top: "long", right: "long", bottom: "long" });
    const GUITHREADINFO = koffi.struct({
      cbSize: "uint32",
      flags: "uint32",
      hwndActive: "void *",
      hwndFocus: "void *",
      hwndCapture: "void *",
      hwndMenuOwner: "void *",
      hwndMoveSize: "void *",
      hwndCaret: "void *",
      rcCaret: RECT,
    });
    const GetWindowThreadProcessId = lib.func("__stdcall", "GetWindowThreadProcessId", "uint32", [HWND, koffi.out(koffi.pointer("uint32"))]);
    const GetGUIThreadInfo = lib.func("__stdcall", "GetGUIThreadInfo", "bool", ["uint32", koffi.inout(koffi.pointer(GUITHREADINFO))]);
    const OpenProcess = kernel.func("__stdcall", "OpenProcess", "void *", ["uint32", "bool", "uint32"]);
    const QueryFullProcessImageNameW = kernel.func("__stdcall", "QueryFullProcessImageNameW", "bool", [
      "void *",
      "uint32",
      "void *",
      koffi.inout(koffi.pointer("uint32")),
    ]);
    const CloseHandle = kernel.func("__stdcall", "CloseHandle", "bool", ["void *"]);
    const RegisterClipboardFormatW = lib.func("__stdcall", "RegisterClipboardFormatW", "uint32", ["str16"]);
    const IsClipboardFormatAvailable = lib.func("__stdcall", "IsClipboardFormatAvailable", "bool", ["uint32"]);
    const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
    const infoSize = koffi.sizeof(GUITHREADINFO);
    const empty = { left: 0, top: 0, right: 0, bottom: 0 };
    return {
      GetForegroundWindow: lib.func("__stdcall", "GetForegroundWindow", HWND, []),
      SetForegroundWindow: lib.func("__stdcall", "SetForegroundWindow", "bool", [HWND]),
      IsWindow: lib.func("__stdcall", "IsWindow", "bool", [HWND]),
      GetAsyncKeyState: lib.func("__stdcall", "GetAsyncKeyState", "short", ["int"]),
      keybd_event: lib.func("__stdcall", "keybd_event", "void", ["uint8_t", "uint8_t", "uint32_t", "uintptr_t"]),
      address: (hwnd) => koffi.address(hwnd),
      GetClipboardSequenceNumber: lib.func("__stdcall", "GetClipboardSequenceNumber", "uint32", []),
      hasClipboardFormat: (name) => Boolean(IsClipboardFormatAvailable(RegisterClipboardFormatW(name))),
      GetWindowThreadProcessId: (hwnd, pid) => GetWindowThreadProcessId(hwnd, pid) as number,
      threadMenuFlags: (thread) => {
        const info = {
          cbSize: infoSize,
          flags: 0,
          hwndActive: null,
          hwndFocus: null,
          hwndCapture: null,
          hwndMenuOwner: null,
          hwndMoveSize: null,
          hwndCaret: null,
          rcCaret: empty,
        };
        return GetGUIThreadInfo(thread, info) ? info.flags : 0;
      },
      processPath: (pid) => {
        const handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
        if (!handle) return "";
        try {
          const buf = Buffer.alloc(2048);
          const size = [1024];
          if (!QueryFullProcessImageNameW(handle, 0, buf, size)) return "";
          return buf.toString("utf16le", 0, (size[0] ?? 0) * 2);
        } finally {
          CloseHandle(handle);
        }
      },
    };
  } catch {
    return null;
  }
}
