/**
 * Push of task changes. XBPM keeps one connection open (`GET /tasks/events`, server sent events) and says when the
 * set of open tasks changes, so the app asks for the list at once and the notification comes in seconds instead of
 * at the next poll. Polling stays as the safety net (and the only way through the bridge, which does not pass
 * streams): this class only calls `onChange`, never reads tasks itself.
 */

export interface StreamClient {
  openStream(path: string, signal: AbortSignal): Promise<Response>;
}

export interface StreamOptions {
  /** The first event must arrive this soon, otherwise the path does not pass streams (a bridge, a proxy). */
  readyMs?: number;
  retryMs?: number;
  maxRetryMs?: number;
  /** Wait this long before trying again when the stream does not work at all. */
  unsupportedMs?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (h: unknown) => void;
}

/** Events of a text stream: `event:` and `data:` lines, a blank line ends one. */
export function parseEvents(buffer: string): { events: { name: string; data: string }[]; rest: string } {
  const events: { name: string; data: string }[] = [];
  const parts = buffer.replace(/\r\n/g, "\n").split("\n\n");
  const rest = parts.pop() ?? "";
  for (const block of parts) {
    let name = "message";
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) name = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).trim());
    }
    events.push({ name, data: data.join("\n") });
  }
  return { events, rest };
}

export class TaskStream {
  private abort: AbortController | null = null;
  private timer: unknown = null;
  private gen = 0;
  private failures = 0;
  private readonly readyMs: number;
  private readonly retryMs: number;
  private readonly maxRetryMs: number;
  private readonly unsupportedMs: number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (h: unknown) => void;

  constructor(
    private readonly client: () => Promise<StreamClient | null>,
    private readonly onChange: () => void,
    opts: StreamOptions = {},
  ) {
    this.readyMs = opts.readyMs ?? 10_000;
    this.retryMs = opts.retryMs ?? 3_000;
    this.maxRetryMs = opts.maxRetryMs ?? 60_000;
    this.unsupportedMs = opts.unsupportedMs ?? 10 * 60_000;
    this.setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = opts.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  }

  start(): void {
    this.stop();
    const gen = this.gen;
    this.failures = 0;
    void this.run(gen);
  }

  stop(): void {
    this.gen++;
    this.abort?.abort();
    this.abort = null;
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
  }

  private later(gen: number, ms: number): void {
    if (gen !== this.gen) return;
    this.timer = this.setTimer(() => {
      this.timer = null;
      void this.run(gen);
    }, ms);
  }

  private async run(gen: number): Promise<void> {
    if (gen !== this.gen) return;
    const abort = new AbortController();
    this.abort = abort;
    let ready = false;
    const gate = this.setTimer(() => {
      if (!ready) abort.abort();
    }, this.readyMs);
    let wait = Math.min(this.maxRetryMs, this.retryMs * 2 ** this.failures);
    try {
      const client = await this.client();
      if (!client || gen !== this.gen) return;
      const res = await client.openStream("/tasks/events", abort.signal);
      if (!res.ok || !res.body) {
        // 404: older XBPM, tasks turned off or a bridge. A rare retry is enough, polling covers it.
        wait = res.status === 404 ? this.unsupportedMs : wait;
        this.failures++;
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parsed = parseEvents(buffer);
        buffer = parsed.rest;
        for (const e of parsed.events) {
          if (e.name === "ready") {
            ready = true;
            this.failures = 0;
          } else if (e.name === "tasks" && gen === this.gen) this.onChange();
          else if (e.name === "revoked") return;
        }
      }
      wait = this.retryMs; // the server closes the stream now and then: connect again soon
    } catch {
      // aborted (no ready event: the path does not pass streams) or a network error
      this.failures++;
      if (!ready) wait = this.unsupportedMs;
    } finally {
      this.clearTimer(gate);
      if (this.abort === abort) this.abort = null;
      this.later(gen, wait);
    }
  }
}
