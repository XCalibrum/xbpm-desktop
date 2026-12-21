import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Lang } from "@shared/types";
import { translate } from "@shared/i18n";
import { AppError, serverMessage } from "./errors";
import { challengeFor, createState, createVerifier } from "./pkce";
import { isTrustedUrl } from "./server";

/**
 * Sign in to XBPM with OAuth 2.0 Authorization Code and PKCE (RFC 8252 for native apps): the browser shows the
 * XBPM sign in and consent pages, the code comes back to a one time server on 127.0.0.1 with a random port.
 */

export const CLIENT_ID = "xbpm-desktop";
export const SCOPES = "processes.read runs.start runs.read";
/** Asked for only when the server offers it (an older XBPM refuses an unknown scope). */
export const TASKS_SCOPE = "tasks.read";
/** Approving and rejecting tasks, attaching files to a prompt: asked for together with `tasks.read`, when XBPM knows them. */
export const EXTRA_SCOPES = ["tasks.decide", "files.write", "agents.chat"] as const;
export const LOGIN_TIMEOUT_MS = 5 * 60_000;
const TOKEN_PATH = "/api/ext/oauth/token";

export type FetchFn = typeof fetch;

export interface Metadata {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  revocation_endpoint?: string;
  scopes_supported?: string[];
}

export interface Tokens {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  scope?: string;
}

/** Reads the authorization server metadata (RFC 8414) of the XBPM the user typed. */
export async function discover(server: string, fetchFn: FetchFn = fetch): Promise<Metadata> {
  let res: Response;
  try {
    res = await fetchFn(`${server}/.well-known/oauth-authorization-server`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new AppError("network", { server });
  }
  if (res.status === 404) {
    const err = await serverMessage(res);
    throw new AppError(err?.code === "not_found" ? "disabled" : "notXbpm");
  }
  if (!res.ok || !(res.headers.get("content-type") ?? "").includes("json")) throw new AppError("notXbpm");
  const meta = (await res.json()) as Partial<Metadata> & { code_challenge_methods_supported?: string[] };
  const supported = Array.isArray(meta.scopes_supported)
    ? meta.scopes_supported.filter((x): x is string => typeof x === "string").slice(0, 50)
    : undefined;
  const endpoints = [meta.authorization_endpoint, meta.token_endpoint];
  if (
    !endpoints.every((u): u is string => typeof u === "string" && isTrustedUrl(u)) ||
    !meta.token_endpoint?.endsWith(TOKEN_PATH) ||
    !(meta.code_challenge_methods_supported ?? []).includes("S256")
  ) {
    throw new AppError("notXbpm");
  }
  const revocation = meta.revocation_endpoint && isTrustedUrl(meta.revocation_endpoint) ? meta.revocation_endpoint : undefined;
  return {
    issuer: String(meta.issuer ?? ""),
    authorization_endpoint: meta.authorization_endpoint as string,
    token_endpoint: meta.token_endpoint,
    revocation_endpoint: revocation,
    scopes_supported: supported,
  };
}

/** Scopes the app asks for: tasks too when this XBPM knows them. */
export function scopesFor(meta: Metadata): string {
  const known = meta.scopes_supported ?? [];
  const wanted = [TASKS_SCOPE, ...EXTRA_SCOPES].filter((s) => known.includes(s));
  return [SCOPES, ...wanted].join(" ");
}

/** Address of the XBPM API: the token endpoint without its path (through the bridge it is the public address). */
export function apiBase(meta: Metadata): string {
  return meta.token_endpoint.slice(0, -TOKEN_PATH.length);
}

async function tokenCall(meta: Metadata, form: Record<string, string>, fetchFn: FetchFn): Promise<Tokens> {
  let res: Response;
  try {
    res = await fetchFn(meta.token_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams(form).toString(),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new AppError("network", { server: new URL(meta.token_endpoint).host });
  }
  if (!res.ok) {
    const err = await serverMessage(res);
    if (err?.code === "invalid_grant" || res.status === 401) throw new AppError("signedOut");
    if (res.status === 404) throw new AppError("disabled");
    throw new AppError("http", { status: String(res.status) });
  }
  const body = (await res.json()) as Partial<Tokens>;
  if (typeof body.access_token !== "string" || typeof body.refresh_token !== "string") {
    throw new AppError("notXbpm");
  }
  return {
    access_token: body.access_token,
    refresh_token: body.refresh_token,
    expires_in: Number(body.expires_in) || 900,
    scope: body.scope,
  };
}

export function refresh(meta: Metadata, refreshToken: string, fetchFn: FetchFn = fetch): Promise<Tokens> {
  return tokenCall(meta, { grant_type: "refresh_token", refresh_token: refreshToken, client_id: CLIENT_ID }, fetchFn);
}

/** Tells XBPM to forget the refresh token (sign out). Errors are ignored: the token is dropped locally anyway. */
export async function revoke(meta: Metadata, refreshToken: string, fetchFn: FetchFn = fetch): Promise<void> {
  if (!meta.revocation_endpoint) return;
  try {
    await fetchFn(meta.revocation_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: refreshToken, client_id: CLIENT_ID }).toString(),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    // offline: the grant can still be removed in XBPM, Connected apps
  }
}

export interface LoginOptions {
  openExternal: (url: string) => Promise<void> | void;
  lang: Lang;
  fetchFn?: FetchFn;
  timeoutMs?: number;
  signal?: AbortSignal;
}

function page(lang: Lang, ok: boolean): string {
  const text = translate(lang, ok ? "callback.ok" : "callback.fail");
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>XBPM</title>
<style>body{font:16px system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;margin:0;background:#06283d;color:#e8f4fb}p{max-width:28rem;text-align:center;line-height:1.5}</style>
</head><body><p>${text}</p></body></html>`;
}

/** The authorization URL the browser opens. */
export function authorizeUrl(meta: Metadata, redirectUri: string, state: string, challenge: string): string {
  const url = new URL(meta.authorization_endpoint);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: CLIENT_ID,
    redirect_uri: redirectUri,
    scope: scopesFor(meta),
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  }).toString();
  return url.href;
}

/**
 * Full sign in: loopback server, browser, code, token exchange. Requests with a wrong `state` are refused and the
 * wait goes on (another local program cannot end the sign in), the server closes after the first valid answer.
 */
export async function login(meta: Metadata, opts: LoginOptions): Promise<Tokens> {
  const verifier = createVerifier();
  const state = createState();
  const fetchFn = opts.fetchFn ?? fetch;

  let finish: (result: { code: string } | { error: string }) => void = () => {};
  const answered = new Promise<{ code: string } | { error: string }>((resolve) => (finish = resolve));

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const reply = (status: number, ok: boolean) => {
      res.writeHead(status, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
        "Referrer-Policy": "no-referrer",
      });
      res.end(page(opts.lang, ok));
    };
    if (req.method !== "GET" || url.pathname !== "/callback" || url.searchParams.get("state") !== state) {
      reply(400, false);
      return;
    }
    const code = url.searchParams.get("code");
    const error = url.searchParams.get("error");
    reply(code ? 200 : 400, Boolean(code));
    finish(code ? { code } : { error: error || "invalid_request" });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const port = (server.address() as AddressInfo).port;
  const redirectUri = `http://127.0.0.1:${port}/callback`;

  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new AppError("timeout")), opts.timeoutMs ?? LOGIN_TIMEOUT_MS);
  });
  const aborted = new Promise<never>((_, reject) => {
    if (opts.signal?.aborted) reject(new AppError("cancelled"));
    opts.signal?.addEventListener("abort", () => reject(new AppError("cancelled")), { once: true });
  });

  try {
    await opts.openExternal(authorizeUrl(meta, redirectUri, state, challengeFor(verifier)));
    const answer = await Promise.race([answered, timeout, aborted]);
    if ("error" in answer) throw new AppError(answer.error === "access_denied" ? "denied" : "http", { status: answer.error });
    return await tokenCall(
      meta,
      {
        grant_type: "authorization_code",
        code: answer.code,
        redirect_uri: redirectUri,
        client_id: CLIENT_ID,
        code_verifier: verifier,
      },
      fetchFn,
    );
  } finally {
    clearTimeout(timer);
    server.close();
    server.closeAllConnections();
  }
}
