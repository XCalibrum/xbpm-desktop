/**
 * Server address rules. Tokens travel to the server, so a plain http:// address is accepted only on this computer
 * or on a local network (private IPv4, `.local`, `.lan`, single label host names).
 */

const PRIVATE_V4 = [/^10\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^127\./, /^169\.254\./];

export function isLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host === "::1") return true;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return PRIVATE_V4.some((re) => re.test(host));
  if (host.endsWith(".local") || host.endsWith(".lan") || host.endsWith(".internal")) return true;
  return !host.includes(".") && !host.includes(":");
}

/** An http(s) address that may carry tokens: https anywhere, http only for local hosts. */
export function isTrustedUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.username || url.password) return false;
  if (url.protocol === "https:") return true;
  return url.protocol === "http:" && isLocalHost(url.hostname);
}

/**
 * Address typed by the user, normalised: no trailing slash, and the query and fragment of an address copied from
 * the browser are dropped. Without a scheme https:// is assumed, except for this computer. Returns null for an
 * address tokens must not be sent to.
 */
export function normalizeServer(raw: string): string | null {
  let text = raw.trim();
  if (!text) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    const host = text.split(/[/:]/)[0] ?? "";
    text = `${/^(localhost|127\.)/i.test(host) ? "http" : "https"}://${text}`;
  }
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (!isTrustedUrl(url.href)) return null;
  return `${url.origin}${url.pathname}`.replace(/\/+$/, "");
}

/**
 * Addresses to try for a normalised server: the address itself and, when it has a path, the site root as well.
 * People often paste the address of the page they have open (for example `https://xbpm.example.com/tasks/12`),
 * while XBPM usually lives at the root.
 */
export function serverCandidates(server: string): string[] {
  const root = new URL(server).origin;
  return root === server ? [server] : [server, root];
}

/** Link to a run opened in the browser: only a trusted address on the XBPM the person signed in to. */
export function isRunLink(raw: string, authorizeEndpoint: string): boolean {
  if (!isTrustedUrl(raw)) return false;
  try {
    return new URL(raw).origin === new URL(authorizeEndpoint).origin;
  } catch {
    return false;
  }
}

/**
 * IPC sender is one of the app's own pages: the dev server origin, or the packaged renderer file (any view in
 * the hash). Another local file or page gets nothing.
 */
export function isOwnPage(senderUrl: string, rendererUrl: string | undefined, rendererFileUrl: string): boolean {
  try {
    const url = new URL(senderUrl);
    if (rendererUrl) return url.origin === new URL(rendererUrl).origin;
    const own = new URL(rendererFileUrl);
    return url.protocol === "file:" && !url.host && url.pathname.toLowerCase() === own.pathname.toLowerCase();
  } catch {
    return false;
  }
}
