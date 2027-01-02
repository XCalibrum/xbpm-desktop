import { AppError, serverMessage } from "./errors";
import { isTrustedUrl } from "./server";

/**
 * OAuth 2.0 Authorization Code and PKCE, the part both builds share (the Electron app and the browser app):
 * discovery, token calls and the authorization address. The loopback sign in of the desktop app is in `oauth.ts`.
 */

export const CLIENT_ID = "xbpm-desktop";
export const SCOPES = "processes.read runs.start runs.read";
/** Asked for only when the server offers it (an older XBPM refuses an unknown scope). */
export const TASKS_SCOPE = "tasks.read";
/** Approving and rejecting tasks, attaching files to a prompt: asked for together with `tasks.read`, when XBPM knows them. */
export const EXTRA_SCOPES = ["tasks.decide", "files.write", "agents.chat", "pilots.use"] as const;
/** Running tests on this computer: asked for only when the person turns Control on. */
export const CONTROL_SCOPE = "tester.control";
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
export function scopesFor(meta: Metadata, more: readonly string[] = []): string {
  const known = meta.scopes_supported ?? [];
  const wanted = [TASKS_SCOPE, ...EXTRA_SCOPES, ...more].filter((s) => known.includes(s));
  return [SCOPES, ...wanted].join(" ");
}

/** Address of the XBPM API: the token endpoint without its path (through the bridge it is the public address). */
export function apiBase(meta: Metadata): string {
  return meta.token_endpoint.slice(0, -TOKEN_PATH.length);
}

export async function tokenCall(meta: Metadata, form: Record<string, string>, fetchFn: FetchFn): Promise<Tokens> {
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

export function refresh(meta: Metadata, refreshToken: string, fetchFn: FetchFn = fetch, clientId: string = CLIENT_ID): Promise<Tokens> {
  return tokenCall(meta, { grant_type: "refresh_token", refresh_token: refreshToken, client_id: clientId }, fetchFn);
}

/** Tells XBPM to forget the refresh token (sign out). Errors are ignored: the token is dropped locally anyway. */
export async function revoke(meta: Metadata, refreshToken: string, fetchFn: FetchFn = fetch, clientId: string = CLIENT_ID): Promise<void> {
  if (!meta.revocation_endpoint) return;
  try {
    await fetchFn(meta.revocation_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: refreshToken, client_id: clientId }).toString(),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    // offline: the grant can still be removed in XBPM, Connected apps
  }
}

/** The authorization URL the browser opens. */
export function authorizeUrl(meta: Metadata, redirectUri: string, state: string, challenge: string, clientId: string = CLIENT_ID, more: readonly string[] = []): string {
  const url = new URL(meta.authorization_endpoint);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: scopesFor(meta, more),
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  }).toString();
  return url.href;
}
