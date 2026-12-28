import { describe, expect, it, vi } from "vitest";
import { XbpmClient, type TokenVault } from "../client";
import type { Metadata } from "../oauth";

const META: Metadata = {
  issuer: "https://x.example.com",
  authorization_endpoint: "https://x.example.com/oauth/authorize",
  token_endpoint: "https://x.example.com/api/ext/oauth/token",
  revocation_endpoint: "https://x.example.com/api/ext/oauth/revoke",
};

class MemoryVault implements TokenVault {
  constructor(public token: string | null = "r0") {}
  load() {
    return this.token;
  }
  save(token: string | null) {
    this.token = token;
  }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A small fake XBPM: rotating refresh tokens (reuse is refused) and one valid access token at a time. */
function fakeServer() {
  let refresh = "r0";
  let access = "";
  let n = 0;
  let noTasksScope = false;
  const calls: string[] = [];
  const fetchFn = vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/oauth/token")) {
      const form = new URLSearchParams(String(init?.body));
      calls.push(`token ${form.get("refresh_token")}`);
      if (form.get("refresh_token") !== refresh) return json({ error: "invalid_grant" }, 400);
      n += 1;
      refresh = `r${n}`;
      access = `a${n}`;
      await new Promise((r) => setTimeout(r, 5));
      return json({ access_token: access, refresh_token: refresh, expires_in: 900 });
    }
    if (url.endsWith("/oauth/revoke")) {
      calls.push("revoke");
      return new Response(null, { status: 200 });
    }
    const auth = new Headers(init?.headers).get("authorization");
    calls.push(`${init?.method ?? "GET"} ${url.replace("https://x.example.com/api/ext/v1", "")}`);
    if (auth !== `Bearer ${access}`) return json({ error: { code: "ext.unauthorized", message: "Zaloguj się ponownie" } }, 401);
    if (url.endsWith("/processes")) return json({ items: [{ id: "p1", name: "Popraw angielski" }] });
    if (url.endsWith("/runs")) return json({ error: { code: "ext.channel", message: "Proces nie jest dostępny." } }, 404);
    if (url.endsWith("/tasks") && noTasksScope)
      return json({ error: { code: "ext.scope", message: "Aplikacja nie ma zgody na tę operację." } }, 403);
    if (url.endsWith("/tasks")) return json({ items: [{ id: "t1", title: "Zatwierdź umowę", url: "https://x.example.com/tasks?task=t1" }] });
    return json({ username: "anna", display_name: "Anna Nowak" });
  });
  return {
    fetchFn: fetchFn as unknown as typeof fetch,
    calls,
    revokeAll: () => {
      access = "";
      refresh = "gone";
    },
    dropTasksScope: () => {
      noTasksScope = true;
    },
    expireAccess: () => {
      access = "fresh-only-after-refresh";
    },
  };
}

describe("XbpmClient", () => {
  it("renews once for many parallel calls (a rotated token is never sent twice)", async () => {
    const server = fakeServer();
    const vault = new MemoryVault();
    const client = new XbpmClient(META, vault, server.fetchFn);
    const [a, b, c] = await Promise.all([client.me(), client.processes(), client.me()]);
    expect(a.username).toBe("anna");
    expect(b[0]?.name).toBe("Popraw angielski");
    expect(c.display_name).toBe("Anna Nowak");
    expect(server.calls.filter((x) => x.startsWith("token"))).toEqual(["token r0"]);
    expect(vault.token).toBe("r1");
  });

  it("renews before the access token runs out", async () => {
    const server = fakeServer();
    let now = 0;
    const client = new XbpmClient(META, new MemoryVault(), server.fetchFn, () => now);
    await client.me();
    now = 850_000; // 50 s before the end of 900 s
    await client.me();
    expect(server.calls.filter((x) => x.startsWith("token"))).toEqual(["token r0", "token r1"]);
  });

  it("retries once after 401 and signs out when XBPM took the access back", async () => {
    const server = fakeServer();
    const vault = new MemoryVault();
    const client = new XbpmClient(META, vault, server.fetchFn);
    await client.me();
    server.expireAccess();
    await expect(client.me()).resolves.toMatchObject({ username: "anna" });

    server.revokeAll();
    await expect(client.me()).rejects.toMatchObject({ code: "signedOut" });
    expect(vault.token).toBeNull();
    expect(client.signedIn).toBe(false);
  });

  it("passes the XBPM error message on", async () => {
    const server = fakeServer();
    const client = new XbpmClient(META, new MemoryVault(), server.fetchFn);
    await expect(client.start({ process_id: "p9", text: "", values: {} })).rejects.toMatchObject({
      code: "server.message",
      params: { message: "Proces nie jest dostępny." },
    });
  });

  it("signs out: revokes on the server and forgets the token", async () => {
    const server = fakeServer();
    const vault = new MemoryVault();
    const client = new XbpmClient(META, vault, server.fetchFn);
    await client.signOut();
    expect(server.calls).toContain("revoke");
    expect(vault.token).toBeNull();
  });

  it("reads open tasks and tells a missing consent apart", async () => {
    const server = fakeServer();
    const client = new XbpmClient(META, new MemoryVault(), server.fetchFn);
    await expect(client.tasks()).resolves.toMatchObject([{ id: "t1", title: "Zatwierdź umowę" }]);
    server.dropTasksScope();
    await expect(client.tasks()).rejects.toMatchObject({ code: "scope" });
  });

  it("without a token asks to sign in", async () => {
    const client = new XbpmClient(META, new MemoryVault(null), fakeServer().fetchFn);
    await expect(client.me()).rejects.toMatchObject({ code: "signedOut" });
  });
});

describe("claiming a task", () => {
  it("takes, takes over and releases with the right calls, and passes the error code on", async () => {
    const calls: { method: string; url: string; body: unknown }[] = [];
    let refuse = false;
    const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url === META.token_endpoint) return new Response(JSON.stringify({ access_token: "A", refresh_token: "R2", expires_in: 900 }), { status: 200 });
      calls.push({ method: init?.method ?? "GET", url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (refuse) return new Response(JSON.stringify({ error: { code: "human.claimed", message: "Zadanie ma teraz: Jan." } }), { status: 409 });
      return new Response(JSON.stringify({ id: "t 1", claim: init?.method === "DELETE" ? null : { user_id: "u1" } }), { status: 200 });
    }) as typeof fetch;
    const client = new XbpmClient(META, { load: () => "R1", save: () => undefined }, fetchFn);

    expect(await client.claim("t 1")).toEqual({ user_id: "u1" });
    await client.claim("t 1", "u2");
    expect(await client.release("t 1")).toBeNull();
    const path = `${calls[0]!.url.split("/tasks/")[0]}/tasks/t%201/claim`;
    expect(calls).toEqual([
      { method: "POST", url: path, body: {} },
      { method: "POST", url: path, body: { take_from: "u2" } },
      { method: "DELETE", url: path, body: undefined },
    ]);
    client.language = "en";
    await client.renewClaim("t 1");
    expect(calls.at(-1)).toEqual({ method: "POST", url: `${path}/renew`, body: {} });
    refuse = true;
    await expect(client.claim("t 1")).rejects.toMatchObject({ code: "server.message", params: { code: "human.claimed" } });
  });
});

describe("knowledge behind a result", () => {
  it("comes from the address of the run and is null on an XBPM without it", async () => {
    const answer = { documents: [], relations: [{ kind: "issue", title: "DEMO-7", source: "S", note: "", url: null }] };
    const urls: string[] = [];
    let status = 200;
    const fetchFn = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url === META.token_endpoint) return new Response(JSON.stringify({ access_token: "A", refresh_token: "R2", expires_in: 900 }), { status: 200 });
      urls.push(url);
      return new Response(JSON.stringify(status === 200 ? answer : { error: { code: "http_error", message: "Nie znaleziono." } }), { status });
    }) as typeof fetch;
    const client = new XbpmClient(META, { load: () => "R1", save: () => undefined }, fetchFn);
    expect(await client.runKnowledge("r 1")).toEqual(answer);
    expect(urls[0]).toMatch(/\/runs\/r%201\/knowledge$/);
    status = 404;
    expect(await client.runKnowledge("r 1")).toBeNull();
  });
});
