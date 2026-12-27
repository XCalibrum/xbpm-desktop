import type { PilotAction, PilotActivity, PilotElement, PilotPress } from "@shared/types";

/**
 * What the Pilot view remembers while the window lives: the chosen remote and the presses of this visit. The panel is
 * mounted again on every opening, the presses stay.
 */

export type PressStatus = "working" | "waiting" | "ok" | "error";

export interface PressEntry {
  n: number;
  pilotId: string;
  element: PilotElement;
  action: PilotAction;
  at: number;
  status: PressStatus;
  press?: PilotPress;
  activity?: PilotActivity;
  error?: string;
}

const KEEP = 10;

let owner = "";
let entries: PressEntry[] = [];
let serial = 0;
let chosen: string | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((cb) => cb());

export const pilotStore = {
  /** Another account must not see the presses of the previous one. */
  forAccount(username: string): void {
    if (owner === username) return;
    owner = username;
    entries = [];
    chosen = null;
  },
  subscribe(cb: () => void): () => void {
    listeners.add(cb);
    return () => void listeners.delete(cb);
  },
  entries: (): PressEntry[] => entries,
  add(entry: Omit<PressEntry, "n" | "at" | "status">): number {
    const n = ++serial;
    entries = [{ ...entry, n, at: Date.now(), status: "working" as const }, ...entries].slice(0, KEEP);
    changed();
    return n;
  },
  update(n: number, patch: Partial<PressEntry>): void {
    entries = entries.map((e) => (e.n === n ? { ...e, ...patch } : e));
    changed();
  },
  chosen: (): string | null => chosen,
  choose(id: string | null): void {
    chosen = id;
  },
};
