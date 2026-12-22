import { describe, expect, it, vi } from "vitest";
import { WebBridge, WEB_CLIENT_ID, type WebEnv } from "./bridge";
import { detectPlatform } from "./pwa";
import { WebHistory, WebSettings, WebVault, type KeyValue } from "./storage";

const ORIGIN = "https://xbpm.example.com";
const HOME = `${ORIGIN}/desktop/`;

class Mem implements KeyValue {
  data = new Map<string, string>();
  getItem = (k: string) => this.data.get(k) ?? null;
  setItem = (k: string, v: string) => void this.data.set(k, v);
  removeItem = (k: string) => void this.data.delete(k);
}

const META = {
  issuer: ORIGIN,
  authorization_endpoint: `${ORIGIN}/oauth/authorize`,
  token_endpoint: `${ORIGIN}/api/ext/oauth/token`,
  revocation_endpoint: `${ORIGIN}/api/ext/oauth/revoke`,
  scopes_supported: ["processes.read", "runs.start", "runs.read", "tasks.read", "agents.chat"],
  code_challenge_methods_supported: ["S256"],
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

interface Call {
  url: string;
  init?: RequestInit;
}

function setup(routes: Record<string, (init?: RequestInit) => Response> = {}) {
  const local = new Mem();
  const session = new Mem();
  const calls: Call[] = [];
  const navigate = vi.fn();
  const go = vi.fn();
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.endsWith("/.well-known/oauth-authorization-server")) return json(META);
    const route = Object.entries(routes).find(([path]) => url.includes(path));
    return route ? route[1](init) : json({ error: { code: "not_found" } }, 404);
  }) as unknown as typeof fetch;
  const env: WebEnv = {
    origin: ORIGIN,
    home: HOME,
    local,
    session,
    locale: "pl-PL",
    version: "1.0.0",
    fetchFn,
    navigate,
    go,
    open: vi.fn(),
    hasFocus: () => true,
    copy: vi.fn(async () => undefined),
    pickFiles: async () => [],
    notifications: { permission: () => "default", request: async () => undefined, show: vi.fn() },
  };
  return { web: new WebBridge(env), env, local, session, calls, navigate, go };
}

describe("sign in (redirect flow with PKCE)", () => {
  it("leaves for XBPM with the web client, its own address as the way back and a remembered verifier", async () => {
    const { web, navigate, session } = setup();
    void web.signIn("ignored");
    await vi.waitFor(() => expect(navigate).toHaveBeenCalled());
    const url = new URL(navigate.mock.calls[0]![0] as string);
    expect(url.origin + url.pathname).toBe(`${ORIGIN}/oauth/authorize`);
    expect(url.searchParams.get("client_id")).toBe(WEB_CLIENT_ID);
    expect(url.searchParams.get("redirect_uri")).toBe(HOME);
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("scope")).toContain("agents.chat");
    const pending = JSON.parse(session.getItem("xbpm.web.login") ?? "{}") as { state: string; verifier: string };
    expect(pending.state).toBe(url.searchParams.get("state"));
    expect(pending.verifier.length).toBeGreaterThan(30);
  });

  it("exchanges the returned code, keeps the refresh token and knows the account", async () => {
    const tokens = { access_token: "acc", refresh_token: "ref", expires_in: 900 };
    let form = "";
    const { web, session, local } = setup({
      "/api/ext/oauth/token": (init) => {
        form = String(init?.body);
        return json(tokens);
      },
      "/api/ext/v1/me": () => json({ username: "anna", display_name: "Anna Nowak", features: { tasks: true, files: false } }),
    });
    session.setItem("xbpm.web.login", JSON.stringify({ server: ORIGIN, verifier: "ver", state: "st", meta: META }));
    await web.boot("?code=abc&state=st");
    const sent = new URLSearchParams(form);
    expect(sent.get("grant_type")).toBe("authorization_code");
    expect(sent.get("client_id")).toBe(WEB_CLIENT_ID);
    expect(sent.get("redirect_uri")).toBe(HOME);
    expect(sent.get("code_verifier")).toBe("ver");
    expect(local.getItem("xbpm.web.token")).toBe("ref");
    const state = await web.getState();
    expect(state.account?.display_name).toBe("Anna Nowak");
    expect(state.features.tasks).toBe(true);
    expect(session.getItem("xbpm.web.login")).toBeNull();
    expect(web.takeLoginError()).toBeNull();
  });

  it("refuses an answer with a foreign state and tells it was denied", async () => {
    const a = setup();
    a.session.setItem("xbpm.web.login", JSON.stringify({ server: ORIGIN, verifier: "v", state: "right", meta: META }));
    await a.web.boot("?code=abc&state=wrong");
    expect(a.web.takeLoginError()?.code).toBe("http");
    expect(a.local.getItem("xbpm.web.token")).toBeNull();
    expect(a.calls.some((c) => c.url.includes("/oauth/token"))).toBe(false);

    const b = setup();
    b.session.setItem("xbpm.web.login", JSON.stringify({ server: ORIGIN, verifier: "v", state: "s", meta: META }));
    await b.web.boot("?error=access_denied&state=s");
    expect(b.web.takeLoginError()?.code).toBe("denied");
  });
});

describe("signed in", () => {
  const signedIn = () => {
    const ctx = setup({
      "/api/ext/oauth/token": () => json({ access_token: "acc2", refresh_token: "ref2", expires_in: 900 }),
      "/api/ext/v1/me": () => json({ username: "anna", display_name: "Anna", features: { tasks: false, files: false, agents: false } }),
      "/api/ext/v1/processes": () => json({ items: [{ id: "p1", name: "Beta", description: "", input_key: "text", show_result: true, inputs: [] }, { id: "p2", name: "Alfa", description: "", input_key: "", show_result: false, inputs: [] }] }),
      "/api/ext/oauth/revoke": () => new Response(null, { status: 200 }),
    });
    ctx.local.setItem("xbpm.web.token", "ref1");
    return ctx;
  };

  it("lists processes with the recently used first and renews the access token from the vault", async () => {
    const { web, calls, local } = signedIn();
    await web.saveSettings({});
    const r = await web.listProcesses();
    expect(r.ok && r.value.map((p) => p.name)).toEqual(["Alfa", "Beta"]);
    const renewal = calls.find((c) => c.url.includes("/oauth/token"));
    expect(new URLSearchParams(String(renewal?.init?.body)).get("client_id")).toBe(WEB_CLIENT_ID);
    expect(local.getItem("xbpm.web.token")).toBe("ref2");
  });

  it("keeps the account when the server cannot be reached (offline) and forgets it on sign out", async () => {
    const first = signedIn();
    await first.web.boot("");
    await vi.waitFor(async () => expect((await first.web.getState()).account?.username).toBe("anna"));
    // a new page load without network
    const offline = setup({});
    offline.local.data = new Map(first.local.data);
    offline.local.setItem("xbpm.web.token", "ref2");
    const reloaded = new WebBridge({ ...offline.env, fetchFn: (async () => Promise.reject(new TypeError("offline"))) as unknown as typeof fetch });
    expect((await reloaded.getState()).account?.username).toBe("anna");

    await first.web.signOut();
    expect((await first.web.getState()).account).toBeNull();
    expect(first.local.getItem("xbpm.web.token")).toBeNull();
    expect(first.local.getItem("xbpm.web.account")).toBeNull();
  });

  it("navigates like windows: settings, tasks with a target, chat of an agent", async () => {
    const { web, go } = signedIn();
    web.openSettings();
    web.openTasks("t7");
    web.openChat("a1", "Redaktor");
    expect(go.mock.calls.map((c) => c[0])).toEqual(["settings", "tasks", "chat?agent=a1&name=Redaktor"]);
    expect(await web.takeTaskTarget()).toBe("t7");
    expect(await web.takeTaskTarget()).toBeNull();
  });
});

describe("storage", () => {
  it("settings are checked field by field and survive a reload", () => {
    const store = new Mem();
    store.setItem("xbpm.web.settings", JSON.stringify({ theme: "dark", historyLimit: "many", lang: "xx" }));
    const s = new WebSettings(store, "en-GB").get();
    expect(s.theme).toBe("dark");
    expect(s.historyLimit).toBe(100);
    expect(s.lang).toBe("en");
    new WebSettings(store, "en-GB").used("p1");
    expect(new WebSettings(store, "en-GB").get().recent).toEqual(["p1"]);
  });

  it("the vault keeps and drops the token", () => {
    const vault = new WebVault(new Mem());
    expect(vault.load()).toBeNull();
    vault.save("t");
    expect(vault.load()).toBe("t");
    vault.save(null);
    expect(vault.load()).toBeNull();
  });

  it("history is cut to the limit and an unfinished run is marked interrupted next time", () => {
    const store = new Mem();
    let limit = 2;
    const h = new WebHistory(store, () => limit);
    const entry = (id: string, status: string) => ({ id, processId: "p", name: id, status, input: "", result: "", error: null, url: "", startedAt: 1 });
    h.save(entry("a", "succeeded"));
    h.save(entry("b", "running"));
    h.save(entry("c", "succeeded"));
    expect(h.list().map((e) => e.id)).toEqual(["c", "b"]);
    expect(new WebHistory(store, () => limit).list().find((e) => e.id === "b")?.status).toBe("interrupted");
    limit = 0;
    h.save(entry("d", "succeeded"));
    expect(h.list().some((e) => e.id === "d")).toBe(false);
  });
});

describe("installing", () => {
  const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1";
  it("tells where the app is installed from", () => {
    expect(detectPlatform(IPHONE, 5, "iPhone")).toBe("ios-safari");
    expect(detectPlatform(IPHONE.replace("Version/17.0", "CriOS/120"), 5, "iPhone")).toBe("ios-other");
    expect(detectPlatform("Mozilla/5.0 (Linux; Android 14) Chrome/120", 5, "Linux")).toBe("android");
    expect(detectPlatform("Mozilla/5.0 (Windows NT 10.0) Chrome/120", 0, "Win32")).toBe("desktop");
  });
});
