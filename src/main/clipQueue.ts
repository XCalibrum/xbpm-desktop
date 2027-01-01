import { CLIP_LIMITS, type ClipMode, type ClipState } from "@shared/types";

/** What the queue needs from the system (the clipboard, the Ctrl+V shortcut and the key press). */
export interface ClipQueueDeps {
  readText(): Promise<string>;
  writeText(text: string): Promise<void>;
  /** Number that changes with every write to the clipboard. */
  sequence(): number;
  /** True when the program that copied asks clipboard tools to leave the content alone (password managers). */
  concealed(): boolean;
  /** Takes Ctrl+V for the queue, false when another program holds it. */
  bindPaste(handler: () => void): boolean;
  unbindPaste(): void;
  /** Ctrl+V in the window in front. */
  sendPaste(): Promise<void>;
  changed(): void;
  /** The last item went out. */
  finished(count: number): void;
}

const POLL_MS = 250;
/** Automatic mode looks more often: a Ctrl+V can follow the Ctrl+C right away. */
const AUTO_POLL_MS = 150;
/** Programs like Excel write the clipboard several times for one copy. */
const REPEAT_MS = 1000;
/** The injected Ctrl+V must be through before the shortcut is taken again. */
const REBIND_MS = 80;

/**
 * Copy & paste in a row: collects every text copied while switched on, then gives them back one per Ctrl+V, from
 * the first to the last. The texts live in memory only, nothing goes to disk or to the network.
 *
 * In automatic mode there is nothing to switch: Ctrl+V is taken as long as something waits to be pasted, and the
 * first copy after a paste starts a new list. The mode stays `collect` all along.
 */
export class ClipQueue {
  private mode: ClipMode = "off";
  private items: { id: number; text: string }[] = [];
  private next = 0;
  private skipped = 0;
  private ids = 0;
  private seen = 0;
  private lastAt = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private reading: Promise<void> | null = null;
  private empty = 0;
  private auto = false;
  private bound = false;
  private busy = false;
  private pasting = false;
  private held = 0;

  constructor(private readonly deps: ClipQueueDeps) {}

  state(): ClipState {
    return {
      mode: this.mode,
      next: this.next,
      skipped: this.skipped,
      auto: this.auto,
      busy: this.busy,
      items: this.items.map(({ id, text }) => ({
        id,
        preview: text.slice(0, CLIP_LIMITS.preview * 4).replace(/\s+/g, " ").trim().slice(0, CLIP_LIMITS.preview),
        length: text.length,
      })),
    };
  }

  /** Starts collecting. A series that was pasted to the end makes room for a new one. */
  collect(): void {
    if (this.auto || this.mode === "collect") return;
    this.leave();
    if (this.items.length && this.next >= this.items.length) this.reset();
    this.next = 0;
    this.watch(POLL_MS);
    this.deps.changed();
  }

  /** Switches the automatic mode. What was already pasted leaves the list, the rest waits. */
  setAuto(on: boolean): void {
    if (on === this.auto) return;
    this.leave();
    this.items.splice(0, this.next);
    this.next = 0;
    this.auto = on;
    this.busy = false;
    if (on) {
      this.watch(AUTO_POLL_MS);
      this.sync();
    }
    this.deps.changed();
  }

  /** Switches collecting or pasting off, the list stays. */
  stop(): void {
    if (this.auto || this.mode === "off") return;
    this.leave();
    this.deps.changed();
  }

  /** Ctrl+V now gives the items one by one, starting with the first. False when there is nothing or no shortcut. */
  async paste(): Promise<boolean> {
    if (this.auto) return false;
    // a copy made a moment ago belongs to the series
    if (this.mode === "collect") await this.poll();
    this.leave();
    this.next = 0;
    const ok = this.items.length > 0 && this.bind();
    if (ok) this.mode = "paste";
    this.deps.changed();
    return ok;
  }

  remove(id: number): void {
    const i = this.items.findIndex((item) => item.id === id);
    if (i < 0) return;
    this.items.splice(i, 1);
    if (i < this.next) this.next -= 1;
    if (this.mode === "paste" && this.next >= this.items.length) this.leave();
    this.sync();
    this.deps.changed();
  }

  clear(): void {
    if (this.mode === "paste") this.leave();
    this.reset();
    this.sync();
    this.deps.changed();
  }

  /**
   * Runs the app's own use of the clipboard (reading a selection, pasting a result back): nothing of it is
   * collected, and its Ctrl+V is not taken by the queue.
   */
  async quiet<T>(fn: () => Promise<T>): Promise<T> {
    if (this.mode === "collect") await this.poll();
    if (this.held++ === 0) this.unbind();
    try {
      return await fn();
    } finally {
      if (--this.held === 0) {
        if (this.mode === "collect") this.seen = this.deps.sequence();
        if (this.mode === "paste") this.bind();
        this.sync();
      }
    }
  }

  dispose(): void {
    this.leave();
    this.auto = false;
  }

  /** Takes the clipboard into the list when it changed since the last look. */
  async poll(): Promise<void> {
    // a copy must not change the list in the middle of a paste
    if (!this.pasting) await this.look();
  }

  private look(): Promise<void> {
    this.reading ??= this.read().finally(() => (this.reading = null));
    return this.reading;
  }

  private async read(): Promise<void> {
    if (this.mode !== "collect" || this.held) return;
    const sequence = this.deps.sequence();
    if (sequence === this.seen) return;
    try {
      if (this.deps.concealed()) {
        this.seen = sequence;
        this.drop();
        return;
      }
      const text = await this.deps.readText();
      if (this.mode !== "collect" || this.held) return;
      // the program that copied may still hold the clipboard: nothing there counts on the second look
      if (!text && this.empty++ === 0) return;
      this.empty = 0;
      this.seen = sequence;
      // pictures and files carry no text
      if (text) this.add(text);
      else this.drop();
    } catch {
      // another program holds the clipboard: the next look tries again
    }
  }

  /**
   * Automatic mode only: something that cannot be stacked was copied (a password, a picture, a file), and the next
   * Ctrl+V has to give exactly that.
   */
  private drop(): void {
    if (!this.auto || !this.items.length) return;
    this.reset();
    this.sync();
    this.deps.changed();
  }

  private add(text: string): void {
    const now = Date.now();
    const repeat = now - this.lastAt < REPEAT_MS && this.items.at(-1)?.text === text;
    this.lastAt = now;
    if (repeat) return;
    // pasting has begun, so this copy opens a new list
    if (this.auto && this.next > 0) this.reset();
    // too big is left out whole: a cut text pasted later would go unnoticed
    if (text.length > CLIP_LIMITS.chars || this.items.length >= CLIP_LIMITS.items) this.skipped += 1;
    else this.items.push({ id: ++this.ids, text });
    this.sync();
    this.deps.changed();
  }

  private watch(every: number): void {
    this.mode = "collect";
    // what is on the clipboard already was not copied for this series
    this.seen = this.deps.sequence();
    this.lastAt = 0;
    this.empty = 0;
    this.timer = setInterval(() => void this.poll(), every);
  }

  /** Automatic mode: Ctrl+V belongs to the queue exactly while something waits to be pasted. */
  private sync(): void {
    if (!this.auto || this.pasting) return;
    if (!this.held && this.next < this.items.length) this.busy = !this.bind();
    else {
      this.unbind();
      this.busy = false;
    }
  }

  private bind(): boolean {
    this.bound ||= this.deps.bindPaste(() => void this.pasteNext());
    return this.bound;
  }

  private unbind(): void {
    if (this.bound) this.deps.unbindPaste();
    this.bound = false;
  }

  private async pasteNext(): Promise<void> {
    if (this.pasting || this.held) return;
    this.pasting = true;
    try {
      // a copy made a moment ago counts
      if (this.auto) await this.look();
      if (this.mode !== (this.auto ? "collect" : "paste")) return;
      const item = this.items[this.next];
      if (item) {
        await this.deps.writeText(item.text);
        // our own write is not a copy of the person
        this.seen = this.deps.sequence();
      }
      // our own Ctrl+V must reach the app, not come back here (with nothing left it passes the person's one on)
      this.unbind();
      await this.deps.sendPaste();
      if (!item) return;
      this.next += 1;
      if (!this.auto && this.next >= this.items.length) {
        this.mode = "off";
        this.deps.finished(this.items.length);
      } else if (this.next < this.items.length) {
        await new Promise((r) => setTimeout(r, REBIND_MS));
        // stopped or taken by `quiet` meanwhile
        if (!this.auto && (this.mode as ClipMode) === "paste" && !this.held) this.bind();
      }
    } catch {
      if (!this.auto) this.leave();
    } finally {
      this.pasting = false;
      this.sync();
      this.deps.changed();
    }
  }

  private leave(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.unbind();
    this.mode = "off";
  }

  private reset(): void {
    this.items = [];
    this.next = 0;
    this.skipped = 0;
  }
}
