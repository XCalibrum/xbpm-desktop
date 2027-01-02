import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TestBrowser, type Ask } from "../control/browser";
import type { StepCommand } from "../control/channel";

const CHROME = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/google-chrome", "/opt/google/chrome/chrome", "/Applications/Google Chrome.app"];
const PAGE = `<!doctype html><title>Zgłoszenia</title><h1>Nowe zgłoszenie</h1>
<form onsubmit="event.preventDefault();setTimeout(()=>{out.textContent='Zapisano: '+t.value+' ('+p.value+')'},400)">
<label>Tytuł <input id="t"></label><label>Priorytet <select id="p"><option>Niski</option><option>Wysoki</option></select></label>
<label>Hasło <input type="password" value="tajne"></label><button>Zapisz</button><button type="button" onclick="alert('Uwaga')">Pokaż</button></form>
<p id="out"></p><section><h2>Kosz</h2><button type="button">Usuń</button></section><section><h2>Lista</h2><button type="button" onclick="out.textContent='Lista pusta'">Usuń</button></section>
<a href="http://127.0.0.2:1/">Na zewnątrz</a><a href="/skok">Przekierowanie</a>`;

describe.skipIf(!CHROME.some((x) => existsSync(x)))("test browser (real Chrome, no window)", () => {
  let server: Server;
  let other: Server;
  let host = "";
  const profile = mkdtempSync(join(tmpdir(), "xbpm-control-"));
  const browser = new TestBrowser(profile, { headless: true });
  const asked: string[][] = [];
  const pick =
    (i: number | null, why = ""): Ask =>
    async (_title, elements) => {
      asked.push(elements.map((e) => `${e.name}/${e.near}`));
      return { i, why };
    };
  const never: Ask = async () => {
    throw new Error("the name is clear, XBPM should not be asked");
  };
  const step = (action: string, target = "", value = "", over: Partial<StepCommand["step"]> = {}) =>
    ({ run_id: "r", token: "t", test: "T", started_by: "O", point: { id: "p", title: "P", n: 1, of: 1 }, step: { action, target, value, expected: "", url: "", n: 2, of: 9, ...over } }) as StepCommand;
  const run = (c: StepCommand, ask: Ask = never) => browser.run(c, [host], ask, (b) => (b.key ? `${b.key}${JSON.stringify(b.params)}` : b.params.why!));

  beforeAll(async () => {
    const listen = (s: Server) => new Promise<number>((done) => s.listen(0, "127.0.0.1", () => done((s.address() as AddressInfo).port)));
    other = createServer((_q, a) => a.end("<h1>Obca strona</h1>"));
    const outside = await listen(other);
    server = createServer((q, a) => {
      if (q.url === "/skok") return void a.writeHead(302, { Location: `http://127.0.0.1:${outside}/` }).end();
      a.setHeader("Content-Type", "text/html; charset=utf-8");
      a.end(PAGE);
    });
    host = `127.0.0.1:${await listen(server)}`;
  }, 30_000);
  afterAll(async () => {
    await browser.close();
    server.close();
    other.close();
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }, 30_000);

  it("goes through a path and reads what came out of it", async () => {
    expect(await run(step("open", "", "", { n: 1, url: `http://${host}/` }))).toMatchObject({ result: "ok" });
    expect(await run(step("type", "pole Tytuł", "Drukarka"))).toMatchObject({ result: "ok" });
    expect(await run(step("select", "Priorytet", "Wysoki"))).toMatchObject({ result: "ok" });
    const clicked = await run(step("click", "przycisk „Zapisz”"));
    expect(clicked.result).toBe("ok");
    expect(Buffer.from(clicked.shot!, "base64").subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    await run(step("click", "Pokaż"));
    const checked = await run(step("expect"));
    expect(checked.page!.text).toContain("Zapisano: Drukarka (Wysoki)");
    expect(checked.page!.text).toContain("[dialog] Uwaga");
    expect(checked.page!.text).toContain('select "Priorytet"');
    expect(JSON.stringify(checked.page)).not.toContain("tajne");
    expect(checked.page!.title).toBe("Zgłoszenia");
  }, 40_000);

  it("moves the mouse of the page along a shape, over an element or over the middle", async () => {
    await run(step("open", "", "", { n: 1, url: `http://${host}/` }));
    expect(await run(step("move_mouse", "Zapisz", "circle"))).toMatchObject({ result: "ok" });
    for (const shape of ["star", "left_right", "up_down", "zigzag"]) expect(await run(step("move_mouse", "", shape))).toMatchObject({ result: "ok" });
    expect(await run(step("move_mouse", "", "spirala"))).toMatchObject({ result: "blocked", note: expect.stringContaining("control.note.shape") });
  }, 40_000);

  it("shows AI the screen: what can be used, what can be chosen, and no password", async () => {
    const seen = await run(step("look", "", "", { n: 1, url: `http://${host}/` }));
    expect(seen.result).toBeUndefined();
    expect(seen.page).toMatchObject({ title: "Zgłoszenia" });
    expect(seen.elements!.map((e) => e.name)).toEqual(expect.arrayContaining(["Tytuł", "Zapisz", "Pokaż"]));
    expect(seen.elements!.find((e) => e.name === "Priorytet")!.options).toBe("Niski | Wysoki");
    expect(JSON.stringify(seen)).not.toContain("tajne");
    expect((await run(step("look", "", "", { n: 1, url: "http://127.0.0.2:1/" }))).result).toBe("blocked");
  }, 40_000);

  it("asks XBPM when the name is not clear and gives up when nothing fits", async () => {
    await run(step("open", "", "", { n: 1, url: `http://${host}/` }));
    asked.length = 0;
    expect((await run(step("click", "Usuń"), pick(6))).result).toBe("ok");
    expect(asked[0]!.slice(5, 7)).toEqual(["Usuń/Kosz", "Usuń/Lista"]);
    expect((await run(step("expect"))).page!.text).toContain("Lista pusta");
    expect(await run(step("click", "Wyślij"), pick(null, "Nie ma takiego przycisku."))).toMatchObject({ result: "blocked", note: "Nie ma takiego przycisku." });
  }, 40_000);

  it("never types a password and never leaves the allowed hosts", async () => {
    await run(step("open", "", "", { n: 1, url: `http://${host}/` }));
    expect((await run(step("type", "Hasło", "abc"))).note).toContain("control.note.password");
    expect(await run(step("click", "Na zewnątrz"))).toMatchObject({ result: "blocked", note: 'control.note.host{"host":"127.0.0.2:1"}' });
    await run(step("open", "", "", { n: 1, url: `http://${host}/` }));
    expect((await run(step("click", "Przekierowanie"))).note).toContain("control.note.host");
    expect((await run(step("open", "", "", { n: 1, url: "http://example.invalid/" }))).note).toContain("control.note.host");
    expect((await run(step("open", "", "", { n: 1, url: "file:///c:/windows/win.ini" }))).note).toContain("control.note.noAddress");
    expect((await run(step("click", "Zapisz", "", { n: 1 }))).note).toContain("control.note.noAddress");
  }, 40_000);
});
