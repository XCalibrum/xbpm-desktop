import { createPrivateKey, createPublicKey, generateKeyPairSync, sign as signRaw, verify as verifyRaw } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { cleanHost, cleanHosts, cleanProgram, cleanPrograms, findProgram, hostAllowed } from "@shared/control";
import { parseApps } from "../control/installed";
import { TestMachine } from "../control/machine";
import type { ControlStatus } from "@shared/control";
import { defaults, sanitize } from "@shared/settings";
import { ControlChannel, type StepCommand } from "../control/channel";
import { Control, type ControlEvents } from "../control/control";
import { TO_MACHINE, TO_SERVER, fingerprint } from "../control/keys";
import { keyName, nameIn, sameName, type ElementInfo } from "../control/page";
import { AppError } from "../errors";

describe("allowed addresses", () => {
  it("takes a host out of what the person types", () => {
    expect(cleanHost(" https://App.Example.com/login?x=1 ")).toBe("app.example.com");
    expect(cleanHost("localhost:5180")).toBe("localhost:5180");
    expect(cleanHost("*.example.com")).toBe("*.example.com");
    for (const bad of ["", "*", "*.com", "a b", "user@host.com", "host:99999", "https://"]) expect(cleanHost(bad)).toBeNull();
    expect(cleanHosts(["a.pl", "a.pl", 3, "*"])).toEqual(["a.pl"]);
  });

  it("compares the whole host, not a part of it", () => {
    const list = ["app.example.com", "localhost:5180", "*.test.pl"];
    for (const ok of ["https://app.example.com/x", "http://app.example.com:8080", "http://localhost:5180/a", "https://a.b.test.pl"]) expect(hostAllowed(ok, list)).toBe(true);
    for (const no of [
      "https://app.example.com.evil.com",
      "https://evil.com/app.example.com",
      "https://app.example.com@evil.com",
      "http://localhost:8100",
      "https://test.pl",
      "https://eviltest.pl",
      "file:///c:/x",
      "javascript:alert(1)",
      "nic",
    ])
      expect(hostAllowed(no, list), no).toBe(false);
    expect(hostAllowed("http://[::1]:81/", ["[::1]:81"])).toBe(true);
  });

  it("is off with an empty list until the person changes it", () => {
    expect(defaults("pl")).toMatchObject({ control: false, controlHosts: [] });
    expect(sanitize({ control: "yes", controlHosts: ["a.pl", "x y"] }, defaults("pl"))).toMatchObject({ control: false, controlHosts: ["a.pl"] });
  });
});

describe("names of places", () => {
  const el = (role: string, name: string): ElementInfo => ({ role, name, near: "", state: "" });
  it("finds the only element with that name", () => {
    expect(nameIn("przycisk „Zapisz zmiany”")).toBe("Zapisz zmiany");
    expect(nameIn("pole Tytuł")).toBe("Tytuł");
    expect(nameIn("Polecenie")).toBe("Polecenie");
    expect(nameIn("Linkedin")).toBe("Linkedin");
    const page = [el("button", "Zapisz"), el("button", "Zapisz jako"), el("text field", "Tytuł *"), el("button", "Tytuł")];
    expect(sameName(page, "Zapisz", "click")).toEqual([0]);
    expect(sameName(page, "pole Tytuł", "type")).toEqual([2]);
    expect(sameName(page, "Usuń", "click")).toEqual([]);
  });
  it("writes keys the way the browser does", () => {
    expect(keyName("Ctrl + S")).toBe("Control+s");
    expect(keyName("enter")).toBe("Enter");
    expect(keyName("f5")).toBe("F5");
  });
});

/** The server side of the channel, as in the add-on. */
function fakeXbpm() {
  const make = () => generateKeyPairSync("ed25519").privateKey.export({ format: "jwk" });
  let key = make();
  const calls: { op?: string; number?: number }[] = [];
  let tamper = (x: string) => x;
  const seal = (nonce: string, body: object) => {
    const payload = JSON.stringify({ nonce, body });
    return { payload: tamper(payload), signature: signRaw(null, Buffer.from(TO_MACHINE + payload), createPrivateKey({ key, format: "jwk" })).toString("base64url") };
  };
  const request = async (_method: string, path: string, body?: unknown) => {
    const sent = (body ?? Object.fromEntries(new URL(path, "http://x").searchParams)) as { payload: string; signature: string };
    const data = JSON.parse(sent.payload) as { public_key?: string; nonce: string; op?: string; number?: number };
    if (data.public_key) machine = data.public_key;
    expect(verifyRaw(null, Buffer.from(TO_SERVER + sent.payload), createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: machine }, format: "jwk" }), Buffer.from(sent.signature, "base64url"))).toBe(true);
    calls.push(data);
    return seal(data.nonce, data.public_key ? { machine_id: "m1", status: "pending", server_key: key.x, number: 41 } : { status: "approved", command: null });
  };
  let machine = "";
  return { request: request as never, calls, newKey: () => (key = make()), tamper: (fn: (x: string) => string) => (tamper = fn) };
}

const vault = () => {
  let value: string | null = null;
  return { load: () => value, save: (x: string | null) => void (value = x) };
};

describe("channel", () => {
  it("signs calls, counts them and remembers its keys and the key of XBPM", async () => {
    const xbpm = fakeXbpm();
    const store = vault();
    const channel = new ControlChannel(xbpm, store, "https://x");
    expect(await channel.register("PC")).toBe("pending");
    expect((await channel.next()).status).toBe("approved");
    await channel.hello();
    expect(xbpm.calls.map((c) => c.number)).toEqual([undefined, 42, 43]);
    const saved = JSON.parse(store.load()!) as { keys: { public: string } };
    expect(channel.fingerprint).toBe(fingerprint(saved.keys.public));
    expect(channel.fingerprint).toMatch(/^([0-9A-F]{4} ){5}[0-9A-F]{4}$/);
    expect(new ControlChannel(xbpm, store, "https://x").fingerprint).toBe(channel.fingerprint);
    // another XBPM cannot connect this computer with the first one
    expect(new ControlChannel(xbpm, store, "https://y").fingerprint).not.toBe(channel.fingerprint);
  });

  it("refuses an answer with another key or changed on the way", async () => {
    const xbpm = fakeXbpm();
    const store = vault();
    const channel = new ControlChannel(xbpm, store, "https://x");
    await channel.register("PC");
    xbpm.tamper((x) => x.replace("approved", "approvee"));
    await expect(channel.next()).rejects.toMatchObject({ code: "control.changed" });
    xbpm.tamper((x) => x);
    xbpm.newKey();
    await expect(channel.next()).rejects.toMatchObject({ code: "control.changed" });
    await expect(new ControlChannel(xbpm, store, "https://x").register("PC")).rejects.toMatchObject({ code: "control.changed" });
  });
});

const COMMAND: StepCommand = {
  run_id: "r1",
  token: "t1",
  test: "Formularz",
  started_by: "Ola",
  point: { id: "p", title: "Zapis", n: 1, of: 1 },
  step: { action: "click", target: "Zapisz", value: "", expected: "", url: "", n: 2, of: 3 },
};

function setup(over: { register?: () => Promise<never>; outcome?: () => Promise<object>; alive?: () => Promise<boolean>; report?: () => Promise<object> } = {}) {
  const waiting = () => new Promise<never>(() => {});
  const channel = {
    fingerprint: "AAAA",
    register: vi.fn(over.register ?? (async () => "approved" as const)),
    hello: vi.fn(async () => ({ status: "approved" as const })),
    next: vi.fn().mockResolvedValueOnce({ status: "approved", command: COMMAND }).mockImplementation(waiting),
    alive: vi.fn(over.alive ?? (async () => true)),
    find: vi.fn(),
    report: vi.fn(over.report ?? (async () => ({ go: true }))),
    stop: vi.fn(async () => {}),
    auto: vi.fn(async () => ({ go: true, run_id: "r", link: "/x" })),
  };
  const browser = { run: vi.fn(over.outcome ?? (async () => ({ result: "ok" }))), drop: vi.fn(async () => {}), release: vi.fn(), end: vi.fn(async () => {}), close: vi.fn(async () => {}) };
  const seen: ControlStatus[] = [];
  const started = vi.fn();
  const events: ControlEvents = { changed: () => seen.push(control.state().status), started, say: (k) => k, hosts: () => ["a.pl"] };
  const control: Control = new Control(async () => channel as never, browser as never, "PC", events);
  return { control, channel, browser, seen, started };
}

describe("control", () => {
  it("does a step, tells who started it and reports the result", async () => {
    const { control, channel, browser, started, seen } = setup();
    expect(control.on).toBe(false);
    await control.start();
    await vi.waitFor(() => expect(channel.report).toHaveBeenCalled());
    expect(browser.run.mock.calls[0]!.slice(0, 2)).toEqual([COMMAND, ["a.pl"]]);
    expect(channel.report).toHaveBeenCalledWith(COMMAND, { result: "ok", attempt: 1 });
    expect(started).toHaveBeenCalledWith(expect.objectContaining({ test: "Formularz", startedBy: "Ola" }));
    expect(seen).toContain("running");
    await control.stop();
    expect(control.state()).toMatchObject({ status: "off", run: null });
    expect(channel.stop).toHaveBeenCalled();
    expect(browser.close).toHaveBeenCalled();
  });

  it("step by step does a step only after the person says next", async () => {
    const { control, channel, browser } = setup();
    control.setStepping(true);
    await control.start();
    await vi.waitFor(() => expect(control.state().run?.waiting).toEqual({ action: "click", target: "Zapisz" }));
    expect(browser.run).not.toHaveBeenCalled();
    control.next();
    await vi.waitFor(() => expect(channel.report).toHaveBeenCalled());
    expect(control.state().run?.waiting).toBeUndefined();
    await control.stop();
  });

  it("a slow run counts down and then does the step by itself", async () => {
    const { control, channel, browser } = setup();
    control.setPace(2);
    await control.start();
    await vi.waitFor(() => expect(control.state().run?.waiting?.in).toBe(2));
    expect(browser.run).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(channel.report).toHaveBeenCalled(), { timeout: 5_000 });
    await control.stop();
  });

  it("a slow run is stopped during the countdown", async () => {
    const { control, browser } = setup();
    control.setPace(30);
    await control.start();
    await vi.waitFor(() => expect(control.state().run?.waiting?.in).toBe(30));
    await control.stopRun();
    await vi.waitFor(() => expect(control.state().run).toBeNull());
    expect(browser.run).not.toHaveBeenCalled();
    await control.stop();
  });

  it("does nothing more when a waiting step is stopped", async () => {
    const { control, channel, browser } = setup();
    control.setStepping(true);
    await control.start();
    await vi.waitFor(() => expect(control.state().run?.waiting).toBeDefined());
    await control.stopRun();
    await vi.waitFor(() => expect(control.state().run).toBeNull());
    expect(browser.run).not.toHaveBeenCalled();
    expect(channel.report).not.toHaveBeenCalled();
    await control.stop();
  });

  it("takes the sign off the screen as soon as the last step is done", async () => {
    const { control, browser, started } = setup({ report: async () => ({ go: true, finished: true }) });
    await control.start();
    await vi.waitFor(() => expect(started).toHaveBeenCalled());
    await vi.waitFor(() => expect(control.state()).toMatchObject({ status: "ready", run: null }));
    expect(browser.release).toHaveBeenCalled();
    await vi.waitFor(() => expect(browser.end).toHaveBeenCalledTimes(1));
    await control.stop();
  });

  it("hands over what the person wants tested and keeps how it ended", async () => {
    const summary = { status: "failed", counts: { passed: 1, failed: 1, blocked: 0, open: 0 }, note: "", link: "/addons/tester/t/run/r" };
    const { control, channel } = setup({ report: async () => ({ go: true, finished: true, summary }) });
    await expect(control.auto("Sprawdź", { url: "http://a.pl" })).rejects.toMatchObject({ code: "control.notReady" });
    await control.start();
    await vi.waitFor(() => expect(control.state().last).toEqual({ test: "Formularz", ...summary }));
    await control.auto("Sprawdź", { url: "http://a.pl" });
    expect(channel.auto).toHaveBeenCalledWith("Sprawdź", { url: "http://a.pl" });
    expect(control.state().last).toBeNull();
    await control.stop();
  });

  it("looks again when XBPM asks for it", async () => {
    vi.useFakeTimers();
    const report = vi.fn().mockResolvedValueOnce({ go: true, again: true }).mockResolvedValue({ go: true });
    const { control, channel } = setup({ report: report as never });
    await control.start();
    await vi.advanceTimersByTimeAsync(1_600);
    vi.useRealTimers();
    expect(channel.report.mock.calls.map((c) => (c as unknown as [unknown, { attempt: number }])[1].attempt)).toEqual([1, 2]);
    await control.stop();
  });

  it("drops the page at once when the test is stopped here or in XBPM", async () => {
    vi.useFakeTimers();
    for (const where of ["here", "xbpm"]) {
      const { control, channel, browser } = setup({ outcome: () => new Promise(() => {}), alive: async () => where !== "xbpm" });
      await control.start();
      await vi.advanceTimersByTimeAsync(1_000);
      expect(browser.drop).not.toHaveBeenCalled();
      if (where === "here") await control.stopRun();
      await vi.advanceTimersByTimeAsync(1_500);
      expect(browser.drop).toHaveBeenCalled();
      expect(browser.end).not.toHaveBeenCalled();
      expect(channel.report).not.toHaveBeenCalled();
      expect(control.on).toBe(true);
      expect(control.state()).toMatchObject({ status: "ready", run: null });
      await control.stop();
    }
    vi.useRealTimers();
  });

  it("says what the person has to do", async () => {
    for (const [code, params, status] of [
      ["scope", {}, "consent"],
      ["control.changed", {}, "changed"],
      ["server.message", { code: "not_found", message: "x" }, "missing"],
      ["network", {}, "offline"],
    ] as const) {
      const { control } = setup({ register: () => Promise.reject(new AppError(code, params)) });
      control.resume();
      await vi.waitFor(() => expect(control.state().status).toBe(status));
      await control.stop();
    }
  });
});

describe("allowed programs", () => {
  const list = cleanPrograms([
    { name: "Faktury 2000", path: "C:\\Program Files\\Fakt\\FktMain.exe" },
    { name: "Kalkulator", app: "Microsoft.WindowsCalculator_8wekyb3d8bbwe!App" },
    { name: "Faktury 2000", path: "c:\\program files\\fakt\\fktmain.exe" },
  ]);

  it("takes a program file or a store program, never a command line or a system tool", () => {
    expect(list).toHaveLength(2);
    for (const path of ["C:\\Windows\\System32\\cmd.exe", "C:\\x\\PowerShell.exe", "notepad.exe", "\\\\serwer\\x.exe", "C:\\x\\a.bat", 'C:\\x" & calc\\a.exe'])
      expect(cleanProgram({ name: "X", path })).toBeNull();
    expect(cleanProgram({ name: "Terminal", app: "Microsoft.WindowsTerminal_8wekyb3d8bbwe!App" })).toBeNull();
    expect(cleanProgram({ name: "", path: "C:\\a\\b.exe" })).toBeNull();
    expect(sanitize({ controlPrograms: [{ name: "X", path: "C:\\x\\cmd.exe" }, list[0]] }, defaults("pl")).controlPrograms).toEqual([list[0]]);
  });

  it("finds the program a step asks for", () => {
    for (const wanted of ["Faktury 2000", "fktmain.exe", "D:\\build\\FktMain.exe", "program „Faktury 2000”"]) expect(findProgram(wanted, list)?.name).toBe("Faktury 2000");
    expect(findProgram("Kalkulator", list)?.app).toContain("Calculator");
    for (const wanted of ["Faktury", "Kalkulatorek", "cmd.exe", ""]) expect(findProgram(wanted, list)).toBeNull();
    expect(findProgram("Kalkulator i Faktury 2000", list)).toBeNull();
  });

  it("reads the list of store programs", () => {
    expect(parseApps('[{"Name":"Notatnik","AppID":"Microsoft.WindowsNotepad_8wekyb3d8bbwe!App"},{"Name":"Inny","AppID":"x.lnk"},{"Name":"Faktury","Path":"C:\\\\a\\\\F.exe"},{"Name":"Odinstaluj Faktury","Path":"C:\\\\a\\\\unins000.exe"}]')).toEqual([{ name: "Faktury", path: "C:\\a\\F.exe" }, { name: "Notatnik", app: "Microsoft.WindowsNotepad_8wekyb3d8bbwe!App" }]);
    expect(parseApps("")).toEqual([]);
  });

  it("sends steps to what the path opened last", async () => {
    const went: string[] = [];
    const part = (name: string) => ({
      run: async (c: { step: { action: string; n: number } }) => (went.push(`${name}:${c.step.action}:${c.step.n}`), {}),
      drop: async () => {},
      close: async () => {},
      release: () => {},
      reset: async () => void went.push("reset"),
    });
    const machine = new TestMachine(part("www") as never, part("program") as never);
    const step = (n: number, action: string, more = {}) => machine.run({ step: { n, action, target: "", value: "", expected: "", url: "", ...more } } as never, [], async () => ({}), () => "");
    await step(1, "open", { program: "Faktury" });
    await step(2, "click");
    await step(3, "open", { url: "https://a.pl" });
    await step(4, "click");
    await step(1, "click");
    expect(went).toEqual(["reset", "program:open:1", "program:click:2", "www:open:1", "www:click:4", "reset", "www:click:1"]);
    await machine.end();
    expect(went.at(-1)).toBe("reset");
  });
});
