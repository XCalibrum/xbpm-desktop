import { readFileSync } from "node:fs";
import { TERMINAL, type HistoryEntry } from "@shared/types";
import { cleanEntry } from "./historyEntry";
import { writeAtomic } from "./store";

export { cleanEntry };

/**
 * Runs started from this app, kept on disk as plain JSON (the person asked for a readable file, so there is no
 * encryption). Newest first, cut to the limit from the settings. A run that was still going when the app closed
 * is marked `interrupted` the next time.
 */
export class History {
  private entries: HistoryEntry[] = [];

  constructor(
    private readonly file: string,
    private limit: () => number,
  ) {
    try {
      const raw: unknown = JSON.parse(readFileSync(file, "utf8"));
      if (Array.isArray(raw)) {
        this.entries = raw.map(cleanEntry).filter((e): e is HistoryEntry => e !== null);
      }
    } catch {
      // first start or damaged file
    }
    for (const e of this.entries) {
      if (!TERMINAL.has(e.status) && e.status !== "waiting_human") e.status = "interrupted";
    }
    this.trim();
  }

  list(): HistoryEntry[] {
    return this.entries.map((e) => ({ ...e }));
  }

  /** Adds the entry, or replaces the one with the same id. Does nothing when the history is turned off. */
  save(entry: HistoryEntry): void {
    if (this.limit() <= 0) return;
    const rest = this.entries.filter((e) => e.id !== entry.id);
    const at = this.entries.findIndex((e) => e.id === entry.id);
    if (at >= 0) rest.splice(at, 0, entry);
    else rest.unshift(entry);
    this.entries = rest;
    this.trim();
    this.write();
  }

  remove(id: string): void {
    this.entries = this.entries.filter((e) => e.id !== id);
    this.write();
  }

  clear(): void {
    this.entries = [];
    this.write();
  }

  /** The limit changed in the settings. */
  trim(): void {
    const max = Math.max(0, this.limit());
    if (this.entries.length > max) {
      this.entries = this.entries.slice(0, max);
      this.write();
    }
  }

  private write(): void {
    try {
      writeAtomic(this.file, JSON.stringify(this.entries, null, 2));
    } catch {
      // a full disk must not break running processes
    }
  }
}
