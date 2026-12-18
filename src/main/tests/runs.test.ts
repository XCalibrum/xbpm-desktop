import { describe, expect, it, vi } from "vitest";
import type { ChannelProcess, RunBrief, RunDetail, TrackedRun } from "@shared/types";
import { AppError } from "../errors";
import { RunTracker, type RunSource } from "../runs";

const PROCESS: ChannelProcess = { id: "p1", name: "Popraw angielski", description: "", input_key: "text", show_result: true, inputs: [] };
const BRIEF: RunBrief = {
  id: "r1",
  process_id: "p1",
  name: "Popraw angielski",
  status: "pending",
  summary: null,
  waiting_for_human: false,
  error: null,
  created_at: "2026-12-18T10:00:00Z",
  finished_at: null,
  url: "https://x/runs/r1",
};
const detail = (patch: Partial<RunDetail>): RunDetail => ({ ...BRIEF, result: "", artifacts: [], ...patch });

function setup(answers: (RunDetail | Error)[]) {
  const source: RunSource = {
    run: vi.fn(async () => {
      const next = answers.shift();
      if (!next) throw new Error("no more answers");
      if (next instanceof Error) throw next;
      return next;
    }),
  };
  const settled: TrackedRun[] = [];
  const changes: TrackedRun[][] = [];
  const tracker = new RunTracker(() => source, { changed: (r) => changes.push(r), settled: (r) => settled.push(r) }, { sleep: async () => {}, maxPolls: 20 });
  return { tracker, settled, changes, source };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("RunTracker", () => {
  it("follows a run to its result, also through a network hiccup", async () => {
    const { tracker, settled } = setup([detail({ status: "running" }), new Error("offline"), detail({ status: "succeeded", result: "Fixed text." })]);
    tracker.add(BRIEF, PROCESS, true);
    for (let i = 0; i < 5; i++) await flush();
    expect(settled).toHaveLength(1);
    expect(settled[0]).toMatchObject({ status: "succeeded", result: "Fixed text.", canPaste: true });
    expect(tracker.list()[0]?.status).toBe("succeeded");
  });

  it("announces waiting for a person once and goes on", async () => {
    const { tracker, settled } = setup([
      detail({ status: "waiting_human" }),
      detail({ status: "waiting_human" }),
      detail({ status: "failed", error: "Brak dostępu" }),
    ]);
    tracker.add(BRIEF, { ...PROCESS, show_result: false }, false);
    for (let i = 0; i < 6; i++) await flush();
    expect(settled.map((r) => r.status)).toEqual(["waiting_human", "failed"]);
    expect(settled[1]?.error).toBe("Brak dostępu");
  });

  it("counts results nobody has seen yet", async () => {
    const { tracker } = setup([detail({ status: "succeeded", result: "ok" })]);
    tracker.add(BRIEF, { ...PROCESS, show_result: false }, false);
    expect(tracker.unseen).toBe(0); // still running
    for (let i = 0; i < 4; i++) await flush();
    expect(tracker.unseen).toBe(1);
    tracker.markSeen();
    expect(tracker.unseen).toBe(0);
    tracker.markUnseen("r1");
    expect(tracker.unseen).toBe(1);
  });

  it("stops when the person is signed out", async () => {
    const { tracker, source } = setup([new AppError("signedOut"), detail({ status: "succeeded" })]);
    tracker.add(BRIEF, PROCESS, false);
    for (let i = 0; i < 4; i++) await flush();
    expect(source.run).toHaveBeenCalledTimes(1);
    expect(tracker.list()[0]?.error).toBe("signedOut");
  });
});
