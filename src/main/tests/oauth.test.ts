import { describe, expect, it, vi } from "vitest";
import { AppError } from "../errors";
import { apiBase, authorizeUrl, discover, login, type Metadata } from "../oauth";
import { challengeFor, createVerifier } from "../pkce";
import { isLocalHost, isOwnPage, isRunLink, isTrustedUrl, normalizeServer, serverCandidates } from "../server";

const META: Metadata = {
  issuer: "https://xbpm.example.com",
  authorization_endpoint: "https://xbpm.example.com/oauth/authorize",
  token_endpoint: "https://xbpm.example.com/api/ext/oauth/token",
  revocation_endpoint: "https://xbpm.example.com/api/ext/oauth/revoke",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("server address", () => {
  it("accepts https anywhere and http only on local hosts", () => {
    expect(normalizeServer("https://xbpm.example.com/")).toBe("https://xbpm.example.com");
    expect(normalizeServer("xbpm.example.com")).toBe("https://xbpm.example.com");
    expect(normalizeServer("localhost:5180")).toBe("http://localhost:5180");
    expect(normalizeServer("http://192.168.1.20:8100/xbpm/")).toBe("http://192.168.1.20:8100/xbpm");
    expect(normalizeServer("http://xbpm.example.com")).toBeNull();
    expect(normalizeServer("https://user:pw@xbpm.example.com")).toBeNull();
    expect(normalizeServer("https://xbpm.example.com/?x=1")).toBe("https://xbpm.example.com");
    expect(normalizeServer("https://xbpm.example.com/tasks/12#top")).toBe("https://xbpm.example.com/tasks/12");
    expect(normalizeServer("ftp://xbpm")).toBeNull();
    expect(normalizeServer("   ")).toBeNull();
  });

  it("tries the site root after an address copied from a page", () => {
    expect(serverCandidates("https://xbpm.example.com")).toEqual(["https://xbpm.example.com"]);
    expect(serverCandidates("https://xbpm.example.com/tasks/12")).toEqual(["https://xbpm.example.com/tasks/12", "https://xbpm.example.com"]);
    expect(serverCandidates("http://localhost:5180/processes")).toEqual(["http://localhost:5180/processes", "http://localhost:5180"]);
  });

  it("knows local hosts", () => {
    expect(isLocalHost("127.0.0.1")).toBe(true);
    expect(isLocalHost("[::1]")).toBe(true);
    expect(isLocalHost("172.20.0.5")).toBe(true);
    expect(isLocalHost("172.40.0.5")).toBe(false);
    expect(isLocalHost("intranet")).toBe(true);
    expect(isLocalHost("xbpm.lan")).toBe(true);
    expect(isLocalHost("8.8.8.8")).toBe(false);
    expect(isTrustedUrl("javascript:alert(1)")).toBe(false);
  });

  it("opens run links only on the XBPM the person signed in to", () => {
    const authorize = META.authorization_endpoint;
    expect(isRunLink("https://xbpm.example.com/runs/42", authorize)).toBe(true);
    expect(isRunLink("https://evil.example.com/runs/42", authorize)).toBe(false);
    expect(isRunLink("https://xbpm.example.com.evil.io/runs/42", authorize)).toBe(false);
    expect(isRunLink("http://xbpm.example.com/runs/42", authorize)).toBe(false);
    expect(isRunLink("file:///C:/Windows/system32/calc.exe", authorize)).toBe(false);
  });

  it("accepts IPC only from the app's own pages", () => {
    const file = "file:///C:/Program%20Files/XBPM/resources/app.asar/out/renderer/index.html";
    expect(isOwnPage(`${file}#panel`, undefined, file)).toBe(true);
    expect(isOwnPage(file.replace("C:", "c:"), undefined, file)).toBe(true);
    expect(isOwnPage("file:///C:/Users/x/Downloads/index.html", undefined, file)).toBe(false);
    expect(isOwnPage("file://share/out/renderer/index.html", undefined, file)).toBe(false);
    expect(isOwnPage("https://evil.example.com/", undefined, file)).toBe(false);
    expect(isOwnPage("http://localhost:5173/#octopus", "http://localhost:5173", file)).toBe(true);
    expect(isOwnPage("http://localhost:5173.evil.io/", "http://localhost:5173", file)).toBe(false);
    expect(isOwnPage("", undefined, file)).toBe(false);
  });
});

describe("PKCE", () => {
  it("makes an S256 challenge (RFC 7636 appendix B)", () => {
    expect(challengeFor("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    expect(createVerifier()).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});

describe("discover", () => {
  it("reads the metadata and the API address", async () => {
    const fetchFn = vi.fn(async () => json({ ...META, code_challenge_methods_supported: ["S256"] }));
    const meta = await discover("https://xbpm.example.com", fetchFn as typeof fetch);
    expect(fetchFn).toHaveBeenCalledWith("https://xbpm.example.com/.well-known/oauth-authorization-server", expect.anything());
    expect(apiBase(meta)).toBe("https://xbpm.example.com");
  });

  it("tells a turned off API from a server that is not XBPM", async () => {
    const off = async () => json({ error: { code: "not_found", message: "Nie ma takiego adresu." } }, 404);
    await expect(discover("https://x", off as typeof fetch)).rejects.toMatchObject({ code: "disabled" });
    const html = async () => new Response("<html>", { status: 200, headers: { "content-type": "text/html" } });
    await expect(discover("https://x", html as typeof fetch)).rejects.toMatchObject({ code: "notXbpm" });
    const down = async () => {
      throw new TypeError("fetch failed");
    };
    await expect(discover("https://x", down as typeof fetch)).rejects.toMatchObject({ code: "network" });
  });

  it("refuses endpoints tokens must not go to", async () => {
    const bad = async () =>
      json({ ...META, token_endpoint: "http://evil.example.com/api/ext/oauth/token", code_challenge_methods_supported: ["S256"] });
    await expect(discover("https://x", bad as typeof fetch)).rejects.toMatchObject({ code: "notXbpm" });
    const plain = async () => json({ ...META, code_challenge_methods_supported: ["plain"] });
    await expect(discover("https://x", plain as typeof fetch)).rejects.toMatchObject({ code: "notXbpm" });
  });
});

/** Plays the browser: reads the authorization URL and calls the loopback address like XBPM would redirect. */
function browser(answer: (url: URL) => Record<string, string>, extra?: (url: URL) => Promise<void>) {
  return async (href: string) => {
    const url = new URL(href);
    const redirect = url.searchParams.get("redirect_uri") as string;
    await extra?.(url);
    const back = new URL(redirect);
    back.search = new URLSearchParams(answer(url)).toString();
    void fetch(back);
  };
}

describe("login", () => {
  it("asks with PKCE on a loopback address and exchanges the code", async () => {
    let sent: URLSearchParams | null = null;
    let challenge = "";
    const fetchFn = vi.fn(async (_url: unknown, init?: RequestInit) => {
      sent = new URLSearchParams(String(init?.body));
      return json({ access_token: "a1", refresh_token: "r1", expires_in: 900 });
    });
    const tokens = await login(META, {
      lang: "pl",
      fetchFn: fetchFn as typeof fetch,
      openExternal: browser((url) => {
        challenge = url.searchParams.get("code_challenge") as string;
        expect(url.searchParams.get("code_challenge_method")).toBe("S256");
        expect(url.searchParams.get("client_id")).toBe("xbpm-desktop");
        expect(url.searchParams.get("redirect_uri")).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
        return { code: "c1", state: url.searchParams.get("state") as string };
      }),
    });
    expect(tokens.refresh_token).toBe("r1");
    expect(sent!.get("grant_type")).toBe("authorization_code");
    expect(sent!.get("code")).toBe("c1");
    expect(challengeFor(sent!.get("code_verifier") as string)).toBe(challenge);
  });

  it("ignores a callback with a wrong state and waits for the right one", async () => {
    const fetchFn = vi.fn(async () => json({ access_token: "a", refresh_token: "r", expires_in: 900 }));
    let forged = 0;
    const tokens = await login(META, {
      lang: "en",
      fetchFn: fetchFn as typeof fetch,
      openExternal: browser(
        (url) => ({ code: "good", state: url.searchParams.get("state") as string }),
        async (url) => {
          const back = new URL(url.searchParams.get("redirect_uri") as string);
          back.search = "code=evil&state=wrong";
          forged = (await fetch(back)).status;
        },
      ),
    });
    expect(forged).toBe(400);
    expect(tokens.access_token).toBe("a");
    const [, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(new URLSearchParams(String(init.body)).get("code")).toBe("good");
  });

  it("reports a refusal, a timeout and a cancel", async () => {
    const deny = login(META, {
      lang: "pl",
      openExternal: browser((url) => ({ error: "access_denied", state: url.searchParams.get("state") as string })),
    });
    await expect(deny).rejects.toMatchObject({ code: "denied" });

    await expect(login(META, { lang: "pl", timeoutMs: 50, openExternal: () => undefined })).rejects.toMatchObject({ code: "timeout" });

    const ctrl = new AbortController();
    const pending = login(META, { lang: "pl", signal: ctrl.signal, openExternal: () => undefined });
    ctrl.abort();
    await expect(pending).rejects.toBeInstanceOf(AppError);
    await expect(pending).rejects.toMatchObject({ code: "cancelled" });
  });

  it("builds the authorization URL from the metadata", () => {
    const url = new URL(authorizeUrl(META, "http://127.0.0.1:5000/callback", "s", "c"));
    expect(url.origin + url.pathname).toBe(META.authorization_endpoint);
    expect(url.searchParams.get("scope")).toBe("processes.read runs.start runs.read");
    // tasks only when the server offers them (an older XBPM refuses an unknown scope)
    const withTasks = new URL(authorizeUrl({ ...META, scopes_supported: ["processes.read", "tasks.read"] }, "http://127.0.0.1:5000/callback", "s", "c"));
    expect(withTasks.searchParams.get("scope")).toBe("processes.read runs.start runs.read tasks.read");
  });
});
