import { describe, expect, it } from "vitest";
import type { OpenTask } from "@shared/types";
import { AppError } from "../errors";
import { TaskWatcher, type TaskSource } from "../tasks";

const task = (id: string): OpenTask => ({
  id,
  kind: "approval",
  title: `Zadanie ${id}`,
  process_name: "Umowy",
  run_id: `run-${id}`,
  created_at: "2026-12-19T10:00:00Z",
  url: `https://xbpm.example.com/tasks?task=${id}`,
});

/** Timers run by hand: `tick()` fires the one waiting timer. */
function setup(answers: (OpenTask[] | Error | null)[]) {
  let pending: { fn: () => void; ms: number } | null = null;
  const arrived: { ids: string[]; first: boolean }[] = [];
  let changes = 0;
  const source: TaskSource = {
    tasks: async () => {
      const next = answers.shift();
      if (next === undefined) throw new Error("no more answers");
      if (next instanceof Error) throw next;
      return next ?? [];
    },
  };
  let signedIn = true;
  const watcher = new TaskWatcher(async () => (signedIn ? source : null), {
    changed: () => changes++,
    arrived: (tasks, first) => arrived.push({ ids: tasks.map((t) => t.id), first }),
  }, {
    intervalMs: 60_000,
    unsupportedMs: 1_800_000,
    setTimer: (fn, ms) => (pending = { fn, ms }),
    clearTimer: () => (pending = null),
  });
  const tick = async () => {
    const p = pending;
    if (!p) return null;
    pending = null;
    p.fn();
    await new Promise((r) => setTimeout(r, 0));
    return p.ms;
  };
  return {
    watcher,
    arrived,
    tick,
    next: () => pending?.ms ?? null,
    changes: () => changes,
    signOut: () => (signedIn = false),
  };
}

describe("TaskWatcher", () => {
  it("learns what waits on the first poll, then reports only new tasks", async () => {
    const t = setup([[task("a")], [task("b"), task("a")], [task("b")], [task("c"), task("b")]]);
    t.watcher.start();
    expect(await t.tick()).toBe(0);
    expect(t.arrived).toEqual([{ ids: ["a"], first: true }]);
    expect(t.next()).toBe(60_000);
    await t.tick();
    expect(t.arrived[1]).toEqual({ ids: ["b"], first: false });
    await t.tick(); // "a" done in XBPM, nothing new
    expect(t.arrived).toHaveLength(2);
    expect(t.watcher.list().map((x) => x.id)).toEqual(["b"]);
    await t.tick();
    expect(t.arrived[2]).toEqual({ ids: ["c"], first: false });
    expect(t.watcher.status).toBe("ok");
  });

  it("keeps polling through a network hiccup without reporting old tasks again", async () => {
    const t = setup([[task("a")], new AppError("network", { server: "x" }), [task("a")]]);
    t.watcher.start();
    await t.tick();
    await t.tick();
    expect(t.next()).toBe(60_000);
    await t.tick();
    expect(t.arrived).toHaveLength(1);
  });

  it("stops without consent and asks rarely an older XBPM", async () => {
    const t = setup([new AppError("scope")]);
    t.watcher.start();
    await t.tick();
    expect(t.watcher.status).toBe("consent");
    expect(t.next()).toBeNull();

    const old = setup([new AppError("http", { status: "404" })]);
    old.watcher.start();
    await old.tick();
    expect(old.watcher.status).toBe("unsupported");
    expect(old.next()).toBe(1_800_000);
  });

  it("stops after signing out and starts fresh after signing in", async () => {
    const t = setup([[task("a")], [task("a")]]);
    t.watcher.start();
    await t.tick();
    t.signOut();
    await t.tick();
    expect(t.watcher.status).toBe("off");
    expect(t.next()).toBeNull();

    const again = setup([[task("a")], new AppError("signedOut"), [task("a")]]);
    again.watcher.start();
    await again.tick();
    await again.tick();
    expect(again.watcher.status).toBe("off");
    again.watcher.start();
    await again.tick();
    expect(again.arrived).toEqual([
      { ids: ["a"], first: true },
      { ids: ["a"], first: true },
    ]);
  });
});
