import type { OpenTask, TasksStatus } from "@shared/types";
import { AppError } from "./errors";

export interface TaskSource {
  tasks(): Promise<OpenTask[]>;
}

export interface TaskEvents {
  /** Count or status changed (tray, settings window). */
  changed(): void;
  /** Tasks that showed up since the last poll. `first` is the first poll after signing in or starting the app. */
  arrived(tasks: OpenTask[], first: boolean): void;
}

export interface WatcherOptions {
  intervalMs?: number;
  /** After the server said it does not know the address (older XBPM), ask again this rarely. */
  unsupportedMs?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

/** How often the app asks for tasks. Polling works directly and through the bridge (it does not pass streams). */
export const POLL_MS = 60_000;
const UNSUPPORTED_MS = 30 * 60_000;
/** Ids remembered between polls (a task done in XBPM drops out of the list and out of this set). */
const MAX_KNOWN = 500;

/**
 * Open tasks of the signed in person in XBPM. The first poll only learns what is already waiting, later polls
 * report the new ones. Missing consent (an older sign in without `tasks.read`) and an older XBPM without the
 * address stop the toasts until the next sign in or a rare retry.
 */
export class TaskWatcher {
  private known = new Set<string>();
  private first = true;
  private timer: unknown = null;
  private running = false;
  private disposed = false;
  /** Bumped by start and stop: an answer to an older poll (other account, turned off) is dropped. */
  private gen = 0;
  private items: OpenTask[] = [];
  private state: TasksStatus = "off";
  private readonly interval: number;
  private readonly unsupported: number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;

  constructor(
    private readonly source: () => Promise<TaskSource | null>,
    private readonly events: TaskEvents,
    opts: WatcherOptions = {},
  ) {
    this.interval = opts.intervalMs ?? POLL_MS;
    this.unsupported = opts.unsupportedMs ?? UNSUPPORTED_MS;
    this.setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = opts.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  }

  get status(): TasksStatus {
    return this.state;
  }

  list(): OpenTask[] {
    return this.items.map((t) => ({ ...t }));
  }

  /** Starts (or restarts after signing in): forgets what it knew, the next poll is the first one again. */
  start(): void {
    this.stop();
    this.running = false;
    this.known.clear();
    this.first = true;
    this.state = "ok";
    this.schedule(0);
  }

  /** Signed out or notifications turned off: no polling, no count. */
  stop(): void {
    this.gen++;
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
    const had = this.items.length > 0 || this.state !== "off";
    this.items = [];
    this.state = "off";
    if (had) this.events.changed();
  }

  /** Ask now (the person opened the tray menu or came back to the computer). */
  pollNow(): void {
    if (this.state === "off" || this.running) return;
    this.schedule(0);
  }

  dispose(): void {
    this.disposed = true;
    this.stop();
  }

  private schedule(ms: number): void {
    if (this.disposed) return;
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = this.setTimer(() => {
      this.timer = null;
      void this.poll();
    }, ms);
  }

  private set(state: TasksStatus, items: OpenTask[]): void {
    const changed =
      state !== this.state || items.length !== this.items.length || items.some((t, i) => t.id !== this.items[i]?.id);
    this.state = state;
    this.items = items;
    if (changed) this.events.changed();
  }

  async poll(): Promise<void> {
    if (this.running || this.disposed || this.state === "off") return;
    this.running = true;
    const gen = this.gen;
    let next: number | null = this.interval;
    try {
      const source = await this.source();
      if (gen !== this.gen) return;
      if (!source) {
        next = null;
        this.stop();
        return;
      }
      const items = await source.tasks();
      if (gen !== this.gen) return;
      const fresh = items.filter((t) => !this.known.has(t.id));
      const first = this.first;
      this.first = false;
      this.known = new Set(items.slice(0, MAX_KNOWN).map((t) => t.id));
      this.set("ok", items);
      if (fresh.length) this.events.arrived(fresh, first);
    } catch (err) {
      if (gen !== this.gen) return;
      const code = err instanceof AppError ? err.code : "";
      if (code === "signedOut") {
        next = null;
        this.stop();
      } else if (code === "scope") {
        // signed in before the app asked for tasks: the person signs in again to get them
        next = null;
        this.set("consent", []);
      } else if (code === "http" && err instanceof AppError && err.params.status === "404") {
        this.set("unsupported", []);
        next = this.unsupported;
      }
      // network hiccup or server error: keep what we know and try again on the next tick
    } finally {
      if (gen === this.gen) {
        this.running = false;
        if (next !== null) this.schedule(next);
      }
    }
  }
}
