import { describe, expect, it } from "vitest";
import { TaskStream, parseEvents, type StreamClient } from "../taskstream";

const enc = new TextEncoder();

/** A response whose body the test feeds by hand. */
function feed() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start: (c) => (controller = c) });
  return {
    res: new Response(body, { status: 200 }),
    /** What a real fetch does: an aborted request errors the body. */
    bind: (signal: AbortSignal) => signal.addEventListener("abort", () => controller.error(new Error("aborted"))),
    send: (text: string) => controller.enqueue(enc.encode(text)),
    end: () => controller.close(),
  };
}
const tick = () => new Promise((r) => setTimeout(r, 5));

describe("parseEvents", () => {
  it("splits events and keeps an unfinished one for later", () => {
    const a = parseEvents('event: ready\ndata: {}\n\nevent: tasks\ndata: {"count":1}\n\nevent: pi');
    expect(a.events).toEqual([
      { name: "ready", data: "{}" },
      { name: "tasks", data: '{"count":1}' },
    ]);
    expect(parseEvents(`${a.rest}ng\ndata: {}\n\n`).events).toEqual([{ name: "ping", data: "{}" }]);
  });
});

describe("TaskStream", () => {
  function setup(open: (n: number, signal: AbortSignal) => Response | Promise<Response>) {
    let calls = 0;
    const timers: { fn: () => void; ms: number }[] = [];
    const client: StreamClient = { openStream: async (_path, signal) => open(++calls, signal) };
    let changes = 0;
    const stream = new TaskStream(async () => client, () => changes++, {
      setTimer: (fn, ms) => {
        const t = { fn, ms };
        timers.push(t);
        return t;
      },
      clearTimer: (h) => {
        const i = timers.indexOf(h as (typeof timers)[number]);
        if (i >= 0) timers.splice(i, 1);
      },
    });
    return { stream, timers, calls: () => calls, changes: () => changes };
  }

  it("calls back on every change of the set of tasks, not on ready or ping", async () => {
    const f = feed();
    const s = setup((_n, signal) => (f.bind(signal), f.res));
    s.stream.start();
    await tick();
    f.send("event: ready\ndata: {}\n\n");
    f.send('event: tasks\ndata: {"count":2,"ids":["a","b"]}\n\n');
    f.send("event: ping\ndata: {}\n\n");
    await tick();
    expect(s.changes()).toBe(1);
    f.send('event: tasks\ndata: {"count":1}\n\n');
    await tick();
    expect(s.changes()).toBe(2);
    s.stream.stop();
  });

  it("connects again soon after the server closes the stream", async () => {
    const f = feed();
    const s = setup((_n, signal) => (f.bind(signal), f.res));
    s.stream.start();
    await tick();
    f.send("event: ready\ndata: {}\n\n");
    f.end();
    await tick();
    const retry = s.timers.find((t) => t.ms === 3000);
    expect(retry).toBeDefined();
    s.stream.stop();
  });

  it("gives the stream up for a long while when it is not found or never says ready", async () => {
    const s = setup(() => new Response("", { status: 404 }));
    s.stream.start();
    await tick();
    expect(s.timers.some((t) => t.ms === 10 * 60_000)).toBe(true);
    s.stream.stop();

    // a path that holds the answer back (a bridge): the first timer is the ready gate
    const held = feed();
    const h = setup((_n, signal) => (held.bind(signal), held.res));
    h.stream.start();
    await tick();
    h.timers.find((t) => t.ms === 10_000)!.fn();
    await tick();
    expect(h.timers.some((t) => t.ms === 10 * 60_000)).toBe(true);
    h.stream.stop();
  });

  it("stops for good", async () => {
    const f = feed();
    const s = setup((_n, signal) => (f.bind(signal), f.res));
    s.stream.start();
    await tick();
    s.stream.stop();
    await tick();
    expect(s.timers).toHaveLength(0);
    expect(s.calls()).toBe(1);
  });
});
