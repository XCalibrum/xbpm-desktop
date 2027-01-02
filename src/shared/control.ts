/** Control: running tests of the XBPM Tester add-on on this computer. Shared by the main process and the windows. */

/**
 * `off` not turned on, `starting` asking XBPM, `pending` waits for the administrator, `ready` waits for work, `running` a
 * test is being run, `revoked` taken back in XBPM, `consent` needs a sign in with the consent, `missing` no Tester in
 * XBPM or no permission, `offline` no connection, `changed` XBPM has another key than the one remembered.
 */
export type ControlStatus = "off" | "starting" | "pending" | "ready" | "running" | "revoked" | "consent" | "missing" | "offline" | "changed";

export interface ControlRun {
  test: string;
  startedBy: string;
  point: string;
  pointN: number;
  pointOf: number;
  stepN: number;
  stepOf: number;
}

export interface ControlState {
  enabled: boolean;
  status: ControlStatus;
  /** Shown here and in XBPM, the administrator compares both. */
  fingerprint: string;
  /** Hosts the test browser may open. */
  hosts: string[];
  /** The last host a test wanted and was refused. */
  rejected: string | null;
  run: ControlRun | null;
}

export const MAX_HOSTS = 100;

/** A host from what the person typed (an address, a host, `host:port` or `*.example.com`), null when it is not one. */
export function cleanHost(raw: string): string | null {
  const text = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .split(/[/?#]/)[0]!;
  if (text.length > 255 || text.includes("@")) return null;
  const m = /^((?:\*\.)?[a-z0-9_-]+(?:\.[a-z0-9_-]+)*|\[[0-9a-f:]+\])(?::(\d{1,5}))?$/.exec(text);
  if (!m || (m[2] && (Number(m[2]) < 1 || Number(m[2]) > 65535))) return null;
  // `*.com` would let in half of the internet
  if (m[1]!.startsWith("*.") && !m[1]!.slice(2).includes(".")) return null;
  return text;
}

export const cleanHosts = (raw: unknown): string[] =>
  Array.isArray(raw)
    ? [...new Set(raw.filter((x): x is string => typeof x === "string").map(cleanHost).filter((x): x is string => x !== null))].slice(0, MAX_HOSTS)
    : [];

/** An http(s) address whose host is on the list. An entry without a port means every port. */
export function hostAllowed(raw: string, hosts: string[]): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) return false;
  return hosts.some((entry) => {
    const [host, port] = splitPort(entry);
    const actual = url.port || (url.protocol === "https:" ? "443" : "80");
    if (port && port !== actual) return false;
    return host.startsWith("*.") ? url.hostname.endsWith(host.slice(1)) : url.hostname === host;
  });
}

/** `[::1]:80` has colons in the host too. */
function splitPort(entry: string): [string, string | undefined] {
  const m = /^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(entry);
  return [m?.[1] ?? entry, m?.[2]];
}
