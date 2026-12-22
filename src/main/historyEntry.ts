import type { HistoryEntry } from "@shared/types";

const MAX_TEXT = 200_000;

const text = (v: unknown, max = MAX_TEXT) => (typeof v === "string" ? v.slice(0, max) : "");

/** One entry read from disk, every field checked. Returns null for something that is not an entry. */
export function cleanEntry(raw: unknown): HistoryEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = text(o.id, 64);
  if (!id) return null;
  return {
    id,
    processId: text(o.processId, 64),
    name: text(o.name, 300),
    status: text(o.status, 40) || "failed",
    input: text(o.input),
    result: text(o.result),
    error: typeof o.error === "string" ? o.error.slice(0, 2000) : null,
    url: text(o.url, 2000),
    startedAt: Number.isFinite(o.startedAt) ? Number(o.startedAt) : 0,
  };
}
