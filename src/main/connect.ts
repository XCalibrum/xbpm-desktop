/**
 * How the installed app introduces itself when it signs in, and how it comes back to a session that it could not
 * reach at start.
 */

/** `XBPM Desktop/<version> (<computer>)`: XBPM shows it in Connected apps and replaces this computer's older consent. */
export function userAgent(version: string, computer: string): string {
  const name = computer.replace(/[^\x20-\x7e]|[()]/g, "").trim().slice(0, 63);
  return name ? `XBPM Desktop/${version} (${name})` : `XBPM Desktop/${version}`;
}

export function labelled(agent: string, fetchFn: typeof fetch = fetch): typeof fetch {
  return (input, init) => fetchFn(input, { ...init, headers: { ...(init?.headers as Record<string, string> | undefined), "User-Agent": agent } });
}

const FIRST_MS = 3_000;
const LAST_MS = 60_000;

/** One pending retry at a time, each wait twice as long as the one before, up to a minute. */
export class Retry {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private wait = FIRST_MS;

  constructor(private readonly job: () => void) {}

  later(): void {
    if (this.timer !== undefined) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.job();
    }, this.wait);
    this.wait = Math.min(this.wait * 2, LAST_MS);
  }

  reset(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.wait = FIRST_MS;
  }
}
