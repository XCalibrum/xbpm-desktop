/**
 * Mouse hook thread (Windows): a low level mouse hook only (no keyboard hook) with its own message loop, so a busy
 * main thread never slows the mouse down for the whole system. The hook callback only copies the event and passes
 * it on. Input injected by programs is ignored.
 *
 * `workerData.control` is an `Int32Array` view of shared memory: [0] = 1 stops the thread, [1] = 1 sends moves.
 */
import { parentPort, workerData } from "node:worker_threads";
import koffi from "koffi";
import type { MouseEvt } from "./gesture";

export type MouseMessage = { type: "ready"; ok: boolean; error?: string } | { type: "event"; event: MouseEvt };

const WH_MOUSE_LL = 14;
const WM = { MOVE: 0x200, LDOWN: 0x201, LUP: 0x202, RDOWN: 0x204, RUP: 0x205, MDOWN: 0x207, MUP: 0x208 } as const;
const LLMHF_INJECTED = 0x1;
const VK_CONTROL = 0x11;
const IDC_IBEAM = 32513;
const MOVE_EVERY_MS = 30;

const control = new Int32Array(workerData.control as SharedArrayBuffer);
const post = (m: MouseMessage) => parentPort?.postMessage(m);

function run(): void {
  const user32 = koffi.load("user32.dll");
  const kernel32 = koffi.load("kernel32.dll");
  const POINT = koffi.struct({ x: "long", y: "long" });
  const MSLL = koffi.struct({ pt: POINT, mouseData: "uint32", flags: "uint32", time: "uint32", extra: "uintptr_t" });
  const MSG = koffi.struct({
    hwnd: "void *",
    message: "uint32",
    wParam: "uintptr_t",
    lParam: "intptr_t",
    time: "uint32",
    pt: POINT,
    priv: "uint32",
  });
  const CURSORINFO = koffi.struct({ cbSize: "uint32", flags: "uint32", hCursor: "void *", pt: POINT });
  const HookProc = koffi.proto("__stdcall", null, "intptr_t", ["int", "uintptr_t", koffi.pointer(MSLL)]);

  const SetWindowsHookExW = user32.func("__stdcall", "SetWindowsHookExW", "void *", ["int", koffi.pointer(HookProc), "void *", "uint32"]);
  const CallNextHookEx = user32.func("__stdcall", "CallNextHookEx", "intptr_t", ["void *", "int", "uintptr_t", koffi.pointer(MSLL)]);
  const UnhookWindowsHookEx = user32.func("__stdcall", "UnhookWindowsHookEx", "bool", ["void *"]);
  const GetMessageW = user32.func("__stdcall", "GetMessageW", "int", [koffi.out(koffi.pointer(MSG)), "void *", "uint32", "uint32"]);
  const SetTimer = user32.func("__stdcall", "SetTimer", "uintptr_t", ["void *", "uintptr_t", "uint32", "void *"]);
  const GetAsyncKeyState = user32.func("__stdcall", "GetAsyncKeyState", "short", ["int"]);
  const GetCursorInfo = user32.func("__stdcall", "GetCursorInfo", "bool", [koffi.inout(koffi.pointer(CURSORINFO))]);
  const LoadCursorW = user32.func("__stdcall", "LoadCursorW", "void *", ["void *", "uintptr_t"]);
  const GetModuleHandleW = kernel32.func("__stdcall", "GetModuleHandleW", "void *", ["void *"]);

  const ibeam = koffi.address(LoadCursorW(null, IDC_IBEAM));
  const cursorSize = koffi.sizeof(CURSORINFO);
  const overText = (): boolean => {
    const info = { cbSize: cursorSize, flags: 0, hCursor: null, pt: { x: 0, y: 0 } };
    if (!GetCursorInfo(info) || !info.hCursor) return false;
    return koffi.address(info.hCursor) === ibeam;
  };

  let hook: unknown = null;
  let lastMove = 0;
  const onMouse = (code: number, wParam: number, info: unknown) => {
    try {
      if (code >= 0) {
        const m = koffi.decode(info, MSLL) as { pt: { x: number; y: number }; flags: number; time: number };
        if (!(m.flags & LLMHF_INJECTED)) {
          let kind: MouseEvt["kind"] | null = null;
          let button: MouseEvt["button"] = null;
          if (wParam === WM.MOVE) {
            if (Atomics.load(control, 1) === 1 && m.time - lastMove >= MOVE_EVERY_MS) {
              lastMove = m.time;
              kind = "move";
            }
          } else if (wParam === WM.LDOWN || wParam === WM.RDOWN || wParam === WM.MDOWN) {
            kind = "down";
          } else if (wParam === WM.LUP || wParam === WM.RUP || wParam === WM.MUP) {
            kind = "up";
          }
          if (wParam === WM.LDOWN || wParam === WM.LUP) button = "left";
          else if (wParam === WM.RDOWN || wParam === WM.RUP) button = "right";
          else if (wParam === WM.MDOWN || wParam === WM.MUP) button = "middle";
          if (kind) {
            post({
              type: "event",
              event: {
                kind,
                button,
                x: m.pt.x,
                y: m.pt.y,
                t: m.time,
                ctrl: kind !== "move" && (GetAsyncKeyState(VK_CONTROL) & 0x8000) !== 0,
                ibeam: kind === "down" && button === "left" && overText(),
              },
            });
          }
        }
      }
    } catch {
      // never break the mouse of the whole system
    }
    return CallNextHookEx(hook, code, wParam, info);
  };
  const callback = koffi.register(onMouse, koffi.pointer(HookProc));
  hook = SetWindowsHookExW(WH_MOUSE_LL, callback, GetModuleHandleW(null), 0);
  if (!hook) {
    koffi.unregister(callback);
    post({ type: "ready", ok: false, error: "SetWindowsHookExW" });
    return;
  }
  post({ type: "ready", ok: true });
  // a thread timer wakes the loop up now and then to check the stop flag
  SetTimer(null, 0, 200, null);
  const msg = {};
  while (Atomics.load(control, 0) === 0 && GetMessageW(msg, null, 0, 0) > 0) {
    // the hook runs inside GetMessageW, nothing to dispatch
  }
  UnhookWindowsHookEx(hook);
  koffi.unregister(callback);
}

try {
  run();
} catch (err) {
  post({ type: "ready", ok: false, error: err instanceof Error ? err.message : String(err) });
}
