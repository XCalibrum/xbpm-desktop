import { describe, expect, it, vi } from "vitest";
import { MAX_ASSET_BYTES, isImageType, planAsset, toDataUri } from "../assets";
import { XbpmClient, type TokenVault } from "../client";
import { scopesFor, type Metadata } from "../oauth";

const ORIGIN = "https://x.example.com";
const FID = "0b9f2a4e-1c3d-4e5f-8a6b-7c8d9e0f1a2b";

describe("planAsset", () => {
  it("fetches XBPM files with the token and nothing else of XBPM", () => {
    expect(planAsset(`/api/ext/v1/files/${FID}`, ORIGIN)).toEqual({ kind: "xbpm", path: `/api/ext/v1/files/${FID}` });
    expect(planAsset(`${ORIGIN}/api/ext/v1/files/${FID}`, ORIGIN)).toEqual({ kind: "xbpm", path: `/api/ext/v1/files/${FID}` });
    expect(planAsset(`/api/ext/v1/files/${FID}?x=1`, ORIGIN)).toBeNull();
    expect(planAsset("/api/users", ORIGIN)).toBeNull();
    expect(planAsset("/api/ext/oauth/revoke", ORIGIN)).toBeNull();
  });

  it("fetches the public image library of XBPM without credentials", () => {
    expect(planAsset(`/api/images/${FID}/file`, ORIGIN)).toEqual({ kind: "public", url: `${ORIGIN}/api/images/${FID}/file` });
  });

  it("allows https pictures from outside and refuses local networks, http and odd schemes", () => {
    expect(planAsset("https://cdn.example.org/a.png", ORIGIN)).toEqual({ kind: "public", url: "https://cdn.example.org/a.png" });
    expect(planAsset("http://cdn.example.org/a.png", ORIGIN)).toBeNull();
    expect(planAsset("https://192.168.0.5/a.png", ORIGIN)).toBeNull();
    expect(planAsset("https://localhost/a.png", ORIGIN)).toBeNull();
    expect(planAsset("https://intranet/a.png", ORIGIN)).toBeNull();
    expect(planAsset("file:///C:/secret.png", ORIGIN)).toBeNull();
    expect(planAsset("javascript:alert(1)", ORIGIN)).toBeNull();
    expect(planAsset("https://user:pw@cdn.example.org/a.png", ORIGIN)).toBeNull();
  });

  it("passes small inline raster pictures and refuses inline SVG", () => {
    const png = "data:image/png;base64,iVBORw0KGgo=";
    expect(planAsset(png, ORIGIN)).toEqual({ kind: "inline", src: png });
    expect(planAsset("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=", ORIGIN)).toBeNull();
    expect(planAsset("data:text/html;base64,PGI+", ORIGIN)).toBeNull();
  });

  it("knows raster image types only and builds a data address", () => {
    expect(isImageType("image/png")).toBe(true);
    expect(isImageType("image/svg+xml")).toBe(false);
    expect(isImageType("text/html")).toBe(false);
    expect(toDataUri("image/png", new Uint8Array([1, 2, 3]))).toBe("data:image/png;base64,AQID");
    expect(MAX_ASSET_BYTES).toBe(5 * 1024 * 1024);
  });
});

describe("scopesFor", () => {
  const meta = (scopes?: string[]): Metadata => ({
    issuer: ORIGIN,
    authorization_endpoint: `${ORIGIN}/oauth/authorize`,
    token_endpoint: `${ORIGIN}/api/ext/oauth/token`,
    ...(scopes ? { scopes_supported: scopes } : {}),
  });
  it("asks only for what the server knows", () => {
    expect(scopesFor(meta())).toBe("processes.read runs.start runs.read");
    expect(scopesFor(meta(["tasks.read"]))).toBe("processes.read runs.start runs.read tasks.read");
    expect(scopesFor(meta(["tasks.read", "tasks.decide", "files.write", "data.read"]))).toBe(
      "processes.read runs.start runs.read tasks.read tasks.decide files.write",
    );
    expect(scopesFor(meta(["tasks.read", "agents.chat"]))).toBe("processes.read runs.start runs.read tasks.read agents.chat");
    expect(scopesFor(meta(["pilots.use"]))).toBe("processes.read runs.start runs.read pilots.use");
  });
});

class MemoryVault implements TokenVault {
  token: string | null = "r0";
  load() {
    return this.token;
  }
  save(t: string | null) {
    this.token = t;
  }
}

describe("XbpmClient tasks and files", () => {
  const META: Metadata = {
    issuer: ORIGIN,
    authorization_endpoint: `${ORIGIN}/oauth/authorize`,
    token_endpoint: `${ORIGIN}/api/ext/oauth/token`,
  };
  function client(handler: (url: string, init?: RequestInit) => Response) {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetchFn = vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/oauth/token")) {
        return new Response(JSON.stringify({ access_token: "a1", refresh_token: "r1", expires_in: 900, token_type: "Bearer" }), { status: 200, headers: { "content-type": "application/json" } });
      }
      calls.push({ url, ...(init ? { init } : {}) });
      return handler(url, init);
    });
    return { c: new XbpmClient(META, new MemoryVault(), fetchFn as unknown as typeof fetch), calls };
  }
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  it("reads a task and sends a decision with the Bearer token", async () => {
    const { c, calls } = client((url) => (url.endsWith("/decision") ? json({ id: "t1", status: "done" }) : json({ id: "t1", title: "Zatwierdź", body: "# Ok" })));
    expect((await c.task("t1")).body).toBe("# Ok");
    await c.decide("t1", { decision: "reject", text: "Zła kwota" });
    expect(calls[0]!.url).toBe(`${ORIGIN}/api/ext/v1/tasks/t1`);
    expect(calls[1]!.url).toBe(`${ORIGIN}/api/ext/v1/tasks/t1/decision`);
    expect(calls[1]!.init?.method).toBe("POST");
    expect(JSON.parse(String(calls[1]!.init?.body))).toEqual({ decision: "reject", text: "Zła kwota" });
    expect((calls[1]!.init?.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
  });

  it("uploads a file as multipart without forcing a content type", async () => {
    const { c, calls } = client(() => json({ id: "f1", name: "a.png", content_type: "image/png", size: 3 }, 201));
    const ref = await c.upload({ name: "a.png", type: "image/png", data: new Uint8Array([1, 2, 3]) });
    expect(ref.id).toBe("f1");
    const init = calls[0]!.init!;
    expect(init.body).toBeInstanceOf(FormData);
    expect((init.headers as Record<string, string>)["Content-Type"]).toBeUndefined();
    const file = (init.body as FormData).get("file") as File;
    expect(file.name).toBe("a.png");
    expect(file.size).toBe(3);
  });

  it("fetches a task image from the ext path and reports its type", async () => {
    const { c, calls } = client(() => new Response(new Uint8Array([9, 8]), { status: 200, headers: { "content-type": "image/png; charset=x" } }));
    const a = await c.asset(`/api/ext/v1/files/${FID}`);
    expect(a.type).toBe("image/png");
    expect(Array.from(a.bytes)).toEqual([9, 8]);
    expect(calls[0]!.url).toBe(`${ORIGIN}/api/ext/v1/files/${FID}`);
  });

  it("turns a missing scope into the sign in again message", async () => {
    const { c } = client(() => json({ error: { code: "ext.scope", message: "x" } }, 403));
    await expect(c.decide("t1", { text: "" })).rejects.toMatchObject({ code: "scope" });
  });
});
