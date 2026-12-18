import { TERMINAL, type ChannelProcess, type RunBrief, type RunDetail, type TrackedRun } from "@shared/types";
import { AppError } from "./errors";

export interface RunSource {
  run(id: string): Promise<RunDetail>;
}

export interface RunEvents {
  changed(runs: TrackedRun[]): void;
  /** The run ended, or started waiting for a person in XBPM. */
  settled(run: TrackedRun): void;
}

export interface TrackerOptions {
  /** First polls come quickly, then slower (the server is not flooded by a long run). */
  delays?: (attempt: number) => number;
  sleep?: (ms: number) => Promise<void>;
  /** Stop following after this many polls (a run that waits for days is still in XBPM). */
  maxPolls?: number;
}

const KEEP = 20;
const defaultDelay = (attempt: number) => (attempt < 20 ? 1500 : attempt < 60 ? 3000 : 10_000);
const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Runs started from this app, newest first. Each run is polled until it ends (the bridge for cloud callers does
 * not pass event streams, polling works everywhere).
 */
export class RunTracker {
  private runs: TrackedRun[] = [];
  private stopped = false;
  private readonly delay: (attempt: number) => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxPolls: number;

  constructor(
    private readonly source: () => RunSource | null,
    private readonly events: RunEvents,
    opts: TrackerOptions = {},
  ) {
    this.delay = opts.delays ?? defaultDelay;
    this.sleep = opts.sleep ?? realSleep;
    this.maxPolls = opts.maxPolls ?? 2000;
  }

  list(): TrackedRun[] {
    return this.runs.map((r) => ({ ...r }));
  }

  get unseen(): number {
    return this.runs.filter((r) => !r.seen && (TERMINAL.has(r.status) || r.status === "waiting_human")).length;
  }

  /** Starts following a run. Returns the copy the window shows right away. */
  add(brief: RunBrief, process: ChannelProcess, canPaste: boolean): TrackedRun {
    const run: TrackedRun = {
      id: brief.id,
      processId: process.id,
      name: process.name,
      status: brief.status,
      result: "",
      error: brief.error,
      url: brief.url,
      showResult: process.show_result,
      canPaste,
      startedAt: Date.now(),
      seen: process.show_result,
    };
    this.runs = [run, ...this.runs].slice(0, KEEP);
    this.emit();
    void this.follow(run.id);
    return { ...run };
  }

  markSeen(id?: string): void {
    let changed = false;
    for (const r of this.runs) {
      if ((id === undefined || r.id === id) && !r.seen) {
        r.seen = true;
        changed = true;
      }
    }
    if (changed) this.emit();
  }

  /** The person did not see the end in the window (it was closed): the octopus shows a badge. */
  markUnseen(id: string): void {
    const run = this.runs.find((r) => r.id === id);
    if (run?.seen) this.update(id, { seen: false });
  }

  dispose(): void {
    this.stopped = true;
  }

  private emit(): void {
    this.events.changed(this.list());
  }

  private update(id: string, patch: Partial<TrackedRun>): TrackedRun | null {
    const run = this.runs.find((r) => r.id === id);
    if (!run) return null;
    Object.assign(run, patch);
    this.emit();
    return { ...run };
  }

  private async follow(id: string): Promise<void> {
    let waitingSeen = false;
    for (let attempt = 0; attempt < this.maxPolls && !this.stopped; attempt++) {
      await this.sleep(this.delay(attempt));
      const source = this.source();
      if (this.stopped || !source || !this.runs.some((r) => r.id === id)) return;
      let detail: RunDetail;
      try {
        detail = await source.run(id);
      } catch (err) {
        if (err instanceof AppError && err.code === "signedOut") {
          this.update(id, { error: "signedOut" });
          return;
        }
        continue; // network hiccup: try again on the next tick
      }
      const current = this.runs.find((r) => r.id === id);
      if (!current) return;
      if (TERMINAL.has(detail.status)) {
        const done = this.update(id, {
          status: detail.status,
          result: detail.result || detail.summary || "",
          error: detail.error,
          url: detail.url,
        });
        if (done) this.events.settled(done);
        return;
      }
      if (detail.status !== current.status) {
        const next = this.update(id, { status: detail.status });
        if (next && detail.status === "waiting_human" && !waitingSeen) {
          waitingSeen = true;
          this.events.settled(next);
        }
      }
    }
  }
}
