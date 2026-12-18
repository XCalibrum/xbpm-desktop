import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { HistoryEntry } from "@shared/types";
import { History } from "../history";

const entry = (id: string, patch: Partial<HistoryEntry> = {}): HistoryEntry => ({
  id,
  processId: "p1",
  name: "Popraw angielski",
  status: "succeeded",
  input: "Teh fox",
  result: "The fox",
  error: null,
  url: "https://xbpm.example.com/runs/" + id,
  startedAt: 1,
  ...patch,
});

const file = () => join(mkdtempSync(join(tmpdir(), "xbpm-hist-")), "history.json");

describe("history", () => {
  it("keeps newest first, replaces an entry by id and survives a restart in plain text", () => {
    const f = file();
    const h = new History(f, () => 100);
    h.save(entry("a", { status: "running", result: "" }));
    h.save(entry("b"));
    h.save(entry("a")); // the same run finished
    expect(h.list().map((e) => e.id)).toEqual(["b", "a"]);
    expect(h.list()[1]).toMatchObject({ status: "succeeded", result: "The fox" });
    expect(readFileSync(f, "utf8")).toContain("Teh fox");
    expect(new History(f, () => 100).list()).toHaveLength(2);
  });

  it("cuts to the limit, also when the limit gets smaller, and stays empty when it is 0", () => {
    let limit = 3;
    const h = new History(file(), () => limit);
    for (const id of ["a", "b", "c", "d"]) h.save(entry(id));
    expect(h.list().map((e) => e.id)).toEqual(["d", "c", "b"]);
    limit = 1;
    h.trim();
    expect(h.list().map((e) => e.id)).toEqual(["d"]);
    limit = 0;
    h.trim();
    h.save(entry("e"));
    expect(h.list()).toEqual([]);
  });

  it("removes one entry, clears all, and marks runs left unfinished as interrupted", () => {
    const f = file();
    const h = new History(f, () => 10);
    h.save(entry("a", { status: "running" }));
    h.save(entry("b"));
    const again = new History(f, () => 10);
    expect(again.list().find((e) => e.id === "a")?.status).toBe("interrupted");
    again.remove("b");
    expect(again.list().map((e) => e.id)).toEqual(["a"]);
    again.clear();
    expect(new History(f, () => 10).list()).toEqual([]);
  });

  it("ignores a damaged file and junk entries", () => {
    const f = file();
    writeFileSync(f, JSON.stringify([entry("a"), 5, null, { name: "no id" }]));
    expect(new History(f, () => 10).list().map((e) => e.id)).toEqual(["a"]);
    writeFileSync(f, "{ not json");
    expect(new History(f, () => 10).list()).toEqual([]);
  });
});
