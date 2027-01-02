import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import koffi from "koffi";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Ask } from "../control/browser";
import type { StepCommand } from "../control/channel";
import type { Picture } from "../control/programDriver";
import type { Driver } from "../control/programProcess";
import { TestPrograms } from "../control/programs";

const CSC = "C:/Windows/Microsoft.NET/Framework64/v4.0.30319/csc.exe";

// shows a real window for a few seconds (without taking the focus), so only on request: XBPM_UIA=1
describe.skipIf(process.env.XBPM_UIA !== "1" || !existsSync(CSC))("test programs (a real window)", () => {
  const folder = mkdtempSync(join(tmpdir(), "xbpm-program-"));
  const exe = join(folder, "Faktury.exe");
  const other = join(folder, "Pytanie.exe");
  let programs: TestPrograms;
  let last: Picture | null = null;
  const asked: string[][] = [];
  const nobody: Ask = async (_t, elements) => {
    asked.push(elements.map((e) => `${e.role}|${e.name}|${e.near}|${e.state}`));
    return { i: null };
  };
  const step = (action: string, target = "", value = "", program = "") =>
    programs.run(
      { run_id: "r", token: "t", test: "T", started_by: "A", point: { title: "P", n: 1, of: 1 }, step: { action, target, value, expected: "", url: "", program, n: 2, of: 9 } } as StepCommand,
      nobody,
      (b) => b.key || (b.params.why ?? ""),
    );
  const front = koffi.load("user32.dll").func("__stdcall", "GetForegroundWindow", "intptr_t", []) as () => number;
  const owner = koffi.load("user32.dll").func("__stdcall", "GetWindowThreadProcessId", "uint32", ["intptr_t", "void *"]);
  const frontPid = () => {
    const b = Buffer.alloc(4);
    owner(front(), b);
    return b.readUInt32LE(0);
  };
  const testPids = () =>
    execFileSync("tasklist", ["/fi", "imagename eq Faktury.exe", "/fo", "csv", "/nh"], { encoding: "latin1" })
      .split("\n")
      .filter((l) => l.startsWith('"Faktury'))
      .map((l) => Number(l.split('","')[1]));

  beforeAll(async () => {
    execFileSync(CSC, ["/nologo", "/target:winexe", "/codepage:65001", `/out:${exe}`, join(__dirname, "program/Faktury.cs")]);
    const wpf = ["PresentationFramework", "PresentationCore", "WindowsBase", "System.Xaml"].map((x) => `/r:${x}.dll`);
    execFileSync(CSC, ["/nologo", "/target:winexe", "/codepage:65001", `/lib:${CSC.replace("csc.exe", "WPF")}`, ...wpf, `/out:${other}`, join(__dirname, "program/Pytanie.cs")]);
    const { ProgramDriver } = await import("../control/programDriver");
    const real = new ProgramDriver();
    const driver = new Proxy({} as Driver, {
      get: (_t, name: string) => (name === "then" ? undefined : name === "dispose" ? () => {} : async (...args: unknown[]) => (real as unknown as Record<string, (...a: unknown[]) => unknown>)[name]!(...args)),
    });
    programs = new TestPrograms({
      driver: () => driver,
      allowed: () => [{ name: "Faktury", path: exe }, { name: "Pytanie", path: other }],
      exists: existsSync,
      encode: (p) => {
        last = p;
        return "jpeg";
      },
    });
  }, 60_000);
  afterAll(async () => {
    await programs?.reset();
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }, 30_000);

  it("refuses a program that is not on the list", async () => {
    expect(await step("open", "Kalkulator", "", "Kalkulator")).toMatchObject({ result: "blocked", note: "control.note.programRefused" });
  });

  it("goes through a path and never takes the focus", async () => {
    expect(await step("open", "", "", "program „Faktury”")).toEqual({ result: "ok", shot: "jpeg" });
    const pids = testPids();
    expect(pids).toHaveLength(1);
    const ours = () => pids.includes(frontPid());
    expect(ours()).toBe(false);
// the password field is painted over on the picture, and nothing else is
    const grey = Array.from({ length: last!.width * last!.height }, (_, i) => i).filter((i) => last!.data[i * 4] === 128 && last!.data[i * 4 + 1] === 128 && last!.data[i * 4 + 2] === 128);
    const rows = grey.map((i) => Math.floor(i / last!.width));
    expect(grey.length).toBeGreaterThan(2_000);
    expect(rows.filter((y) => y > last!.height * 0.3 && y < last!.height * 0.45).length / rows.length).toBeGreaterThan(0.95);

    const look = await step("look");
    expect(look.page!.url).toContain("Faktury");
    expect(look.elements!.map((e) => e.name)).toEqual(expect.arrayContaining(["Numer faktury", "Zapisz"]));
    expect(await step("type", "Numer faktury", "FV/1/2027")).toMatchObject({ result: "ok" });
    expect(await step("select", "Stawka VAT", "8%")).toMatchObject({ result: "ok" });
    expect(await step("click", "Opłacona")).toMatchObject({ result: "ok" });
    expect(await step("click", "przycisk „Zapisz”")).toMatchObject({ result: "ok" });
    const seen = await step("expect");
    expect(seen.page).toMatchObject({ url: "Faktury", title: "Faktury testowe" });
    expect(seen.page!.text).toContain("Zapisano FV/1/2027, VAT 8%, opłacona");
    expect(seen.page!.text).not.toContain("sekret");
    expect(ours()).toBe(false);

    expect(await step("type", "Hasło", "x")).toMatchObject({ result: "blocked", note: "control.note.programPassword" });
    expect(await step("click", "Wyślij")).toMatchObject({ result: "blocked", note: "control.note.programDisabled" });
    expect(await step("key", "", "Ctrl+S")).toMatchObject({ result: "blocked", note: "control.note.programByHand" });
  }, 90_000);

  it("uses menus and dialogs of Windows Forms without the focus", async () => {
    const ours = () => testPids().includes(frontPid());
    const text = async () => (await step("expect")).page?.text ?? "";
    expect(await step("click", "Plik > Wyczyść")).toMatchObject({ result: "ok" });
    expect(await text()).toContain("Wyczyszczono");
    for (const [action, target, shown] of [
      ["click", "Usuń", "Usunąć fakturę?"],
      ["click", "Plik > Archiwum", "Archiwum faktur"],
      ["double_click", "FV/2/2026", "Podgląd FV/2/2026"],
    ] as const) {
      expect(await step(action, target), target).toMatchObject({ result: "ok" });
      expect(await text()).toContain(shown);
      expect(ours(), target).toBe(false);
      expect(await step("click", "Tak, usuń")).toMatchObject({ result: "ok" });
      expect(await text()).not.toContain("Potwierdzenie");
    }
    expect(ours()).toBe(false);
  }, 60_000);

  it("names a dialog that silences the program", async () => {
    expect(await step("click", "Blokada")).toMatchObject({ result: "ok" });
    expect(await step("expect")).toEqual({ result: "blocked", note: "control.note.programDialog", shot: "jpeg" });
  }, 60_000);

  it("ends the silent program and works with a dialog of another one", async () => {
    await programs.reset();
    expect(testPids()).toEqual([]);
    expect(await step("open", "", "", "Pytanie.exe")).toMatchObject({ result: "ok" });
    expect(await step("click", "Usuń")).toMatchObject({ result: "ok" });
    expect((await step("expect")).page!.text).toContain("Potwierdzenie");
    expect(await step("click", "Tak, usuń")).toMatchObject({ result: "ok" });
  }, 60_000);

  it("closes the program it started", async () => {
    await programs.reset();
    expect(testPids()).toEqual([]);
    expect((await step("expect")).page!.text).toContain("control.note.programGone");
  }, 30_000);
});
