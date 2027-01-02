import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Lang } from "@shared/types";
import { translate } from "@shared/i18n";
import { AppError } from "./errors";
import { CLIENT_ID, LOGIN_TIMEOUT_MS, authorizeUrl, tokenCall, type FetchFn, type Metadata, type Tokens } from "./oauthCore";
import { challengeFor, createState, createVerifier } from "./pkce";

export * from "./oauthCore";

/**
 * Sign in to XBPM with OAuth 2.0 Authorization Code and PKCE (RFC 8252 for native apps): the browser shows the
 * XBPM sign in and consent pages, the code comes back to a one time server on 127.0.0.1 with a random port.
 */

export interface LoginOptions {
  openExternal: (url: string) => Promise<void> | void;
  lang: Lang;
  fetchFn?: FetchFn;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** OAuth client of this build (the VS Code extension has its own). */
  clientId?: string;
  /** Scopes beyond the usual ones, asked for when a person turns something on. */
  scopes?: readonly string[];
}

function page(lang: Lang, ok: boolean): string {
  const text = translate(lang, ok ? "callback.ok" : "callback.fail");
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>XBPM</title>
<style>body{font:16px system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;margin:0;background:#06283d;color:#e8f4fb}p{max-width:28rem;text-align:center;line-height:1.5}</style>
</head><body><p>${text}</p></body></html>`;
}

/**
 * Full sign in: loopback server, browser, code, token exchange. Requests with a wrong `state` are refused and the
 * wait goes on (another local program cannot end the sign in), the server closes after the first valid answer.
 */
export async function login(meta: Metadata, opts: LoginOptions): Promise<Tokens> {
  const verifier = createVerifier();
  const state = createState();
  const fetchFn = opts.fetchFn ?? fetch;
  const clientId = opts.clientId ?? CLIENT_ID;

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
    await opts.openExternal(authorizeUrl(meta, redirectUri, state, challengeFor(verifier), clientId, opts.scopes));
    const answer = await Promise.race([answered, timeout, aborted]);
    if ("error" in answer) throw new AppError(answer.error === "access_denied" ? "denied" : "http", { status: answer.error });
    return await tokenCall(
      meta,
      {
        grant_type: "authorization_code",
        code: answer.code,
        redirect_uri: redirectUri,
        client_id: clientId,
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
