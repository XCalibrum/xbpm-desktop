import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BrowserContext } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TestBrowser } from "../control/browser";
import type { StepCommand } from "../control/channel";
import { Recorder } from "../control/recorder";

const CHROME = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/google-chrome", "/opt/google/chrome/chrome", "/Applications/Google Chrome.app"];
const PAGE = `<!doctype html><meta charset="utf-8"><title>Logowanie</title><h1>Panel</h1>
<form onsubmit="event.preventDefault();out.textContent='Witaj, '+u.value+' / '+h.value.length;localStorage.setItem('in','1')">
<label>Użytkownik <input id="u"></label><label>Hasło <input id="h" type="password"></label>
<label>Rola <select id="r"><option>Klient</option><option>Admin</option></select></label>
<label><input type="checkbox" id="c"> Zapamiętaj</label>
<button><span>Zaloguj</span></button></form><p id="out"></p>`;

const make = (browser: TestBrowser) =>
  new Recorder({
    browser,
    driver: () => {
      throw new Error("no programs here");
    },
    programs: () => [{ name: "Faktury", path: "C:\\x\\Faktury.exe" }],
    hosts: () => [],
    pointName: (n) => `Punkt ${n}`,
    changed: () => {},
  });

describe("recording by hand", () => {
  const short = (r: Recorder) => r.view()!.points.map((p) => p.steps.map((s) => `${s.action} ${s.target} ${s.value}${s.expected}`.trim()));

  it("joins what a person calls one action and asks for a password of a program", () => {
    const r = make({} as TestBrowser);
    (r as unknown as { reset(k: string, p: string): void }).reset("program", "Faktury");
    r.heard({ kind: "password", name: "Hasło", window: "Logowanie" });
    expect(() => r.payload("T", "")).toThrow();
    const id = r.view()!.points[0]!.steps[0]!.id;
    r.edit(0, id, { value: "tajne" });
    expect(r.view()!.points[0]!.steps[0]).toMatchObject({ value: "••••••", missing: false });
    r.heard({ kind: "click", role: "select", name: "Rola", window: "", button: "left", double: false });
    r.heard({ kind: "click", role: "option", name: "Admin", window: "", button: "left", double: false });
    r.heard({ kind: "click", role: "row", name: "Faktura 1", window: "", button: "left", double: false });
    r.heard({ kind: "click", role: "row", name: "Faktura 1", window: "", button: "left", double: true });
    r.heard({ kind: "typed", name: "PESEL", window: "", value: "90010112345" });
    expect(short(r)).toEqual([["type „Hasło” ••••••", "select „Rola” Admin", "double_click „Faktura 1”", "type „PESEL” ••••••"]]);
    expect(r.payload("T", "").points[0]!.steps[0]).toMatchObject({ value: "tajne", secret: true, where: "Faktury" });
    r.remove(0, id);
    expect(r.payload("T", "").points[0]!.steps).toHaveLength(3);
  });

  describe.skipIf(!CHROME.some((x) => existsSync(x)))("in the test browser (real Chrome, no window)", () => {
    let server: Server;
    let address = "";
    let host = "";
    const profile = mkdtempSync(join(tmpdir(), "xbpm-record-"));
    const browser = new TestBrowser(profile, { headless: true });

    beforeAll(async () => {
      server = createServer((_q, a) => {
        a.setHeader("Content-Type", "text/html; charset=utf-8");
        a.end(PAGE);
      });
      await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
      host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
      address = `http://${host}/`;
    }, 30_000);
    afterAll(async () => {
      await browser.close();
      server.close();
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }, 30_000);

    it("records clicks, text, a password and a check, and a test can repeat them", async () => {
      const r = make(browser);
      await r.startWeb(address, true);
      const page = (browser as unknown as { context: BrowserContext }).context.pages()[0]!;
      await page.getByLabel("Użytkownik").pressSequentially("jan");
      await page.getByLabel("Hasło").hover();
      await page.getByLabel("Hasło").pressSequentially("Sekret123");
      await page.getByLabel("Rola").selectOption("Admin");
      await page.getByText("Zapamiętaj").click();
      await page.getByText("Zaloguj").click();
      await r.pick();
      await page.locator("#out").click();
      await expect.poll(() => r.view()!.points[0]!.steps.at(-1)!.action).toBe("expect");
      expect(r.view()!.sensitive).toBe("„Hasło”");
      expect(JSON.stringify(r.view())).not.toContain("Sekret123");
      await r.stop();
      expect(short(r)[0]).toEqual([
        `open ${address}`,
        "type „Użytkownik” jan",
        "type „Hasło” ••••••",
        "select „Rola” Admin",
        "click „Zapamiętaj”",
        "click „Zaloguj”",
        "expect  Widać „Witaj, jan / 9”",
      ]);
      const steps = r.payload("Logowanie", "").points[0]!.steps;
      expect(steps[2]).toMatchObject({ secret: true, value: "Sekret123", where: host });

      // what XBPM hands back to the machine
      const run = (n: number, over: Partial<StepCommand["step"]>) =>
        browser.run(
          { run_id: "r", token: "t", test: "T", started_by: "O", point: { id: "p", title: "P", n: 1, of: 1 }, step: { url: "", ...over, n, of: steps.length } } as StepCommand,
          [host],
          async () => ({ i: null }),
          (b) => b.key || (b.params.why ?? ""),
        );
      let text = "";
      for (const [i, s] of steps.entries()) {
        const done = await run(i + 1, { ...s, ...(i === 0 ? { url: s.target, fresh: true } : {}), ...(s.secret ? { secret_where: s.where } : {}) });
        if (s.action === "expect") text = done.page!.text;
        else expect([s.action, done.result, done.note]).toEqual([s.action, "ok", undefined]);
      }
      expect(text).toContain("Witaj, jan / 9");

      // the password does not go to another host
      await run(1, { action: "open", target: address, value: "", expected: "", url: address });
      expect(await run(2, { action: "type", target: "Hasło", value: "Sekret123", expected: "", secret_where: "example.com" })).toMatchObject({ result: "blocked", note: "control.note.secretPlace" });
    }, 60_000);
  });
});
