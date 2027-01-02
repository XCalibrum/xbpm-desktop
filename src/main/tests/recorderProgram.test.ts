import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { Press, ProgramEvent } from "../control/programDriver";

const CSC = "C:/Windows/Microsoft.NET/Framework64/v4.0.30319/csc.exe";
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// shows a real window for a few seconds (without taking the focus or moving the mouse), only on request: XBPM_UIA=1
describe.skipIf(process.env.XBPM_UIA !== "1" || !existsSync(CSC))("recording in a program (a real window)", () => {
  const folder = mkdtempSync(join(tmpdir(), "xbpm-record-program-"));
  const exe = join(folder, "Faktury.exe");
  let end: (() => void) | null = null;
  afterAll(async () => {
    end?.();
    await pause(500);
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }, 30_000);

  it("reads what was clicked and typed, and knows a password field", async () => {
    execFileSync(CSC, ["/nologo", "/target:winexe", "/codepage:65001", `/out:${exe}`, join(__dirname, "program/Faktury.cs")]);
    const { ProgramDriver } = await import("../control/programDriver");

    // the presses and the focus are made up: the mouse and the keyboard of the person stay untouched
    class Probe extends ProgramDriver {
      pressed: Press | null = null;
      mouse: bigint = 0n;
      focus: bigint | null = null;
      protected override press(): Press | null {
        const now = this.pressed;
        this.pressed = null;
        return now;
      }
      protected override cursor(): bigint {
        return this.mouse;
      }
      protected override focusedElement(): unknown {
        return this.focus === null ? null : this.elementAt(this.focus);
      }
    }
    const driver = new Probe();
    const inner = driver as unknown as {
      shown: { el: unknown }[];
      call(o: unknown, slot: number, proto: unknown, b: Buffer): number;
      P: { buf: unknown };
      windows(): number[];
      lift(hwnd: number, up: boolean): void;
    };
    end = () => driver.end();
    expect(driver.launch({ path: exe })).toBe(true);
    for (let i = 0; i < 80 && !driver.isOpen(); i++) await pause(250);
    const view = driver.look()!;
    /** The middle of an element, from where it really is on the screen. */
    const at = (role: string, name: string): bigint => {
      const i = view.elements.findIndex((e) => e.role === role && e.name === name);
      expect(i, `${role} ${name}`).toBeGreaterThanOrEqual(0);
      const rect = Buffer.alloc(16);
      expect(inner.call(inner.shown[i]!.el, 43, inner.P.buf, rect)).toBe(0);
      const x = Math.round((rect.readInt32LE(0) + rect.readInt32LE(8)) / 2);
      const y = Math.round((rect.readInt32LE(4) + rect.readInt32LE(12)) / 2);
      return (BigInt(y) << 32n) | BigInt.asUintN(32, BigInt(x));
    };
    const save = at("button", "Zapisz");
    const number = at("text field", "Numer faktury");
    const secret = at("password field", "Hasło");
    inner.lift(inner.windows()[0]!, true);
    await pause(300);

    driver.watch();
    const events: ProgramEvent[] = [];
    const sample = (n = 1) => {
      for (let i = 0; i < n; i++) events.push(...driver.sample());
    };
    driver.focus = number;
    sample(4);
    expect(driver.act(view.elements.findIndex((e) => e.name === "Numer faktury"), "type", "FV/7/2027")).toBe("ok");
    driver.pressed = { point: save, button: "left" };
    sample();
    driver.focus = secret;
    driver.mouse = secret;
    sample(16);
    inner.lift(inner.windows()[0]!, false);

    expect(events.filter((e) => e.kind !== "sensitive")).toEqual([
      { kind: "typed", name: "Numer faktury", window: "Faktury testowe", value: "FV/7/2027" },
      expect.objectContaining({ kind: "click", role: "button", name: "Zapisz", button: "left", double: false }),
      { kind: "password", name: "Hasło", window: "Faktury testowe" },
    ]);
    expect(events).toContainEqual({ kind: "sensitive", name: "Hasło" });
    expect(JSON.stringify(events)).not.toContain("sekret");
  }, 60_000);
});
