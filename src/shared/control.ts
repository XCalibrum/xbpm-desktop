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
  /** AI is looking at the screen and chooses what to do next. */
  looking?: boolean;
  /** Step by step: this step is shown and waits for the person. */
  waiting?: { action: string; target: string; correcting?: boolean; /** Slow run: seconds until it runs by itself. */ in?: number };
}

/** What XBPM did with a remark: whether the steps were changed, and why not when it could not. */
export interface RemarkResult {
  fixed: boolean;
  why?: string;
}

/** How the last test on this computer ended. */
export interface ControlResult {
  test: string;
  status: string;
  counts: { passed: number; failed: number; blocked: number; open: number };
  /** Why it ended early. */
  note: string;
  /** The address in XBPM. */
  link: string;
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
  /** Programs a test may start here. */
  programs: ControlProgram[];
  /** The last program a test wanted and was refused. */
  rejectedProgram: string | null;
  run: ControlRun | null;
  /** A test waits before every step for the person. Until the app is closed. */
  stepping?: boolean;
  /** Seconds a test waits before every step, zero when it does not. Until the app is closed. */
  pace?: number;
  /** Since the app was started. */
  last?: ControlResult | null;
  /** A path the person records by hand, until it is sent or thrown away. */
  recording?: Recording | null;
}

/** A program of this computer: a file (`path`) or a program from the Microsoft Store (`app`, its application id). */
export interface ControlProgram {
  name: string;
  path?: string;
  app?: string;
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

export const MAX_PROGRAMS = 50;

/**
 * Programs that can run anything typed into them or that change the system. Anyone who may run tests could then do
 * anything on this computer, so a test never starts them.
 */
const SHELLS =
  /^(cmd|powershell|powershell_ise|pwsh|wt|windowsterminal|conhost|bash|wsl|wscript|cscript|mshta|rundll32|regsvr32|regedit|reg|mmc|msiexec|explorer|taskmgr|control)(\.exe)?$/i;

const fileOf = (path: string) => path.split(/[\\/]/).pop()!;
const withoutExe = (name: string) => name.replace(/\.exe$/i, "");

export const programKey = (p: ControlProgram): string => (p.path ?? p.app ?? "").toLowerCase();

/** A program that may go on the list, or null. */
export function cleanProgram(raw: unknown): ControlProgram | null {
  const o = (raw ?? {}) as Partial<ControlProgram>;
  const name = typeof o.name === "string" ? o.name.replace(/\s+/g, " ").trim().slice(0, 120) : "";
  if (!name) return null;
  if (typeof o.path === "string") {
    if (!/^[a-z]:\\[^"<>|?*]+\.exe$/i.test(o.path) || o.path.length > 1000 || SHELLS.test(fileOf(o.path))) return null;
    return { name, path: o.path };
  }
  if (typeof o.app === "string" && /^[\w.-]+![\w.-]+$/.test(o.app) && o.app.length < 300 && !/^Microsoft\.(WindowsTerminal|PowerShell)/i.test(o.app)) return { name, app: o.app };
  return null;
}

export function cleanPrograms(raw: unknown): ControlProgram[] {
  if (!Array.isArray(raw)) return [];
  const found = raw.map(cleanProgram).filter((x): x is ControlProgram => x !== null);
  return [...new Map(found.map((p) => [programKey(p), p])).values()].slice(0, MAX_PROGRAMS);
}

/**
 * The allowed program a step asks for, by its name or file name. The folder from the step does not count: the person
 * decided here which file it is. Null when there is none or when more than one fits.
 */
export function findProgram(wanted: string, programs: ControlProgram[]): ControlProgram | null {
  const text = wanted.replace(/[„“”"«»]/g, " ").replace(/\s+/g, " ").trim().toLocaleLowerCase();
  const names = (p: ControlProgram) => [p.name, p.path ? fileOf(p.path) : ""].filter(Boolean).map((x) => withoutExe(x.toLocaleLowerCase()));
  const one = (found: ControlProgram[]) => (found.length === 1 ? found[0]! : null);
  const exact = programs.filter((p) => names(p).includes(withoutExe(fileOf(text))));
  if (exact.length) return one(exact);
  // „program Faktury”: the name as whole words inside the description
  const words = ` ${text.replace(/\.exe\b/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
  return one(programs.filter((p) => names(p).some((n) => words.includes(` ${n.replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `))));
}

export type TestTarget = { url: string } | { program: string } | { refused: string } | null;

const ADDRESS = /https?:\/\/[^\s„”“"'<>()[\]`*]+/i;
const LOCAL = /^(localhost|127\.|\[::1\]|192\.168\.|10\.)/;
const withScheme = (host: string) => `${LOCAL.test(host) ? "http" : "https"}://${host}`;

/**
 * What the person wants tested: an allowed page or program named in `where`, otherwise in the request itself, otherwise
 * the only one allowed here. `refused` is a host outside the list, null means it is not known.
 */
export function testTarget(goal: string, where: string, hosts: string[], programs: ControlProgram[]): TestTarget {
  for (const text of [where.trim(), goal]) {
    if (!text) continue;
    const address = ADDRESS.exec(text)?.[0].replace(/[.,;:!?]+$/, "") ?? (text === goal ? null : cleanHost(text) && /[.:]|^localhost/i.test(text) && !/\.exe$/i.test(text) ? withScheme(text) : null);
    if (address) {
      if (hostAllowed(address, hosts)) return { url: address };
      const host = cleanHost(address);
      return host ? { refused: host } : null;
    }
    const program = findProgram(text, programs);
    if (program) return { program: program.name };
    const named = hosts.filter((h) => !h.startsWith("*") && text.toLowerCase().includes(h));
    if (named.length === 1) return { url: withScheme(named[0]!) };
    if (text !== goal) return null;
  }
  const plain = hosts.filter((h) => !h.startsWith("*"));
  if (plain.length + programs.length !== 1) return null;
  return programs[0] ? { program: programs[0].name } : { url: withScheme(plain[0]!) };
}

/** A saved test or suite of XBPM the person can run here. `urls` and `programs` are what its paths open. */
export interface SavedItem {
  id: string;
  name: string;
  urls: string[];
  programs: string[];
}

export interface SavedTests {
  tests: (SavedItem & { points: number; /** How the last run ended. */ last?: string | null })[];
  suites: (SavedItem & { tests: number })[];
  /** Tests this person may add recorded points to. An older Tester answers without them. */
  editable?: { id: string; name: string }[];
}

export type SavedTarget = { test_id: string } | { suite_id: string };

/** What the item opens that this computer does not allow. Nothing: it can run here. */
export function notAllowed(item: SavedItem, hosts: string[], programs: ControlProgram[]): { hosts: string[]; programs: string[] } {
  return {
    hosts: [...new Set(item.urls.filter((u) => !hostAllowed(u, hosts)).map((u) => cleanHost(u) ?? u))],
    programs: item.programs.filter((p) => !findProgram(p, programs)),
  };
}

/** One recorded step, in the words of Tester. A `secret` value never leaves the main process except to XBPM. */
export interface RecordedStep {
  action: "open" | "click" | "double_click" | "right_click" | "type" | "key" | "select" | "expect";
  target: string;
  value: string;
  expected: string;
  secret?: boolean;
  /** Host or program a secret belongs to. */
  where?: string;
}

export interface Recording {
  kind: "web" | "program";
  /** Address or name of the program. */
  place: string;
  /** False: stopped, waits to be sent. */
  on: boolean;
  /** The next click in the page chooses what should be seen. */
  picking: boolean;
  /** `missing`: a password that still has to be typed here. Secret values are hidden. */
  points: { title: string; steps: (RecordedStep & { id: number; missing?: boolean })[] }[];
  /** The last field with sensitive data the person came to. */
  sensitive: string;
  /** Hosts the recording went to that a test could not open yet. */
  hosts: string[];
  /** Saved in XBPM: its address there. */
  sent?: { link: string; added: number };
}

export interface RecordingPayload {
  name: string;
  test_id: string;
  context: string;
  points: { title: string; steps: RecordedStep[] }[];
}

/** What the person does with a recording, from the panel. */
export type RecordCommand =
  | { do: "web"; address: string; fresh: boolean }
  | { do: "program"; name: string }
  | { do: "stop" }
  | { do: "discard" }
  | { do: "point" }
  | { do: "pick" }
  | { do: "check"; text: string }
  | { do: "remove"; point: number; id: number }
  | { do: "removePoint"; point: number }
  | { do: "rename"; point: number; title: string }
  | { do: "value"; point: number; id: number; value: string }
  | { do: "secret"; point: number; id: number; secret: boolean }
  | { do: "send"; name: string; testId: string }
  | { do: "open" };
