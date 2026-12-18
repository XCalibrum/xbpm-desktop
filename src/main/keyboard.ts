/**
 * Windows keyboard helpers through `user32.dll` (koffi, no PowerShell and no keyboard hook): which window was in
 * front, bring it back, wait until the shortcut keys are released and press Ctrl+C or Ctrl+V in it.
 */

export type WindowHandle = unknown;

export interface Keyboard {
  foreground(): WindowHandle | null;
  focus(hwnd: WindowHandle): boolean;
  copy(): Promise<void>;
  paste(): Promise<void>;
}

export interface User32 {
  GetForegroundWindow(): WindowHandle | null;
  SetForegroundWindow(hwnd: WindowHandle): boolean;
  IsWindow(hwnd: WindowHandle): boolean;
  GetAsyncKeyState(vk: number): number;
  keybd_event(vk: number, scan: number, flags: number, extra: number): void;
}

export const VK = { SHIFT: 0x10, CONTROL: 0x11, MENU: 0x12, LWIN: 0x5b, RWIN: 0x5c, C: 0x43, V: 0x56 } as const;
const KEYUP = 0x0002;
const HELD = [VK.CONTROL, VK.MENU, VK.SHIFT, VK.LWIN, VK.RWIN];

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
    copy: () => chord(VK.C),
    paste: () => chord(VK.V),
  };
}

/** The real `user32.dll`, or null outside Windows or when the library cannot be loaded. */
export async function loadUser32(): Promise<User32 | null> {
  if (process.platform !== "win32") return null;
  try {
    const koffi = (await import("koffi")).default;
    const lib = koffi.load("user32.dll");
    const HWND = koffi.pointer("HWND", koffi.opaque());
    return {
      GetForegroundWindow: lib.func("__stdcall", "GetForegroundWindow", HWND, []),
      SetForegroundWindow: lib.func("__stdcall", "SetForegroundWindow", "bool", [HWND]),
      IsWindow: lib.func("__stdcall", "IsWindow", "bool", [HWND]),
      GetAsyncKeyState: lib.func("__stdcall", "GetAsyncKeyState", "short", ["int"]),
      keybd_event: lib.func("__stdcall", "keybd_event", "void", ["uint8_t", "uint8_t", "uint32_t", "uintptr_t"]),
    };
  } catch {
    return null;
  }
}
