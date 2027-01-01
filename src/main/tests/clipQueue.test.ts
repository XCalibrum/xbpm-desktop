import { afterEach, describe, expect, it, vi } from "vitest";
import { CLIP_LIMITS } from "@shared/types";
import { ClipQueue } from "../clipQueue";

function setup(free = true) {
  let content = "before";
  let sequence = 1;
  let concealed = false;
  let handler: (() => void) | null = null;
  const pasted: string[] = [];
  const finished = vi.fn();
  const queue = new ClipQueue({
    readText: async () => content,
    writeText: async (text) => {
      content = text;
      sequence += 1;
    },
    sequence: () => sequence,
    concealed: () => concealed,
    bindPaste: (h) => {
      if (free) handler = h;
      return free;
    },
    unbindPaste: () => (handler = null),
    sendPaste: async () => {
      // the shortcut must be let go, or the injected Ctrl+V would come back to the queue
      expect(handler).toBeNull();
      pasted.push(content);
    },
    changed: () => {},
    finished,
  });
  const copy = async (text: string, secret = false) => {
    content = text;
    concealed = secret;
    sequence += 1;
    await queue.poll();
  };
  const ctrlV = async () => {
    handler?.();
    await vi.advanceTimersByTimeAsync(100);
  };
  const previews = () => queue.state().items.map((i) => i.preview);
  return { queue, copy, ctrlV, pasted, finished, previews, bound: () => handler !== null };
}

describe("copy and paste in a row", () => {
  vi.useFakeTimers();
  afterEach(() => void vi.clearAllTimers());

  it("collects what is copied while on and pastes it from the first to the last", async () => {
    const s = setup();
    s.queue.collect();
    await s.queue.poll();
    await s.copy("one");
    await s.copy("two");
    await s.copy("three");
    expect(s.previews()).toEqual(["one", "two", "three"]);

    expect(await s.queue.paste()).toBe(true);
    await s.ctrlV();
    expect(s.queue.state()).toMatchObject({ mode: "paste", next: 1 });
    await s.ctrlV();
    await s.ctrlV();
    expect(s.pasted).toEqual(["one", "two", "three"]);
    expect(s.queue.state().mode).toBe("off");
    expect(s.bound()).toBe(false);
    expect(s.finished).toHaveBeenCalledWith(3);

    // the next series starts with an empty list
    s.queue.collect();
    expect(s.previews()).toEqual([]);
  });

  it("shows only the start of a long text and leaves out a too big one", async () => {
    const s = setup();
    s.queue.collect();
    await s.copy(`a\n\n  b ${"x".repeat(500)}`);
    await s.copy("y".repeat(CLIP_LIMITS.chars + 1));
    const state = s.queue.state();
    expect(state.items).toHaveLength(1);
    expect(state.items[0]!.preview).toHaveLength(CLIP_LIMITS.preview);
    expect(state.items[0]!.preview.startsWith("a b x")).toBe(true);
    expect(state.items[0]!.length).toBe(507);
    expect(state.skipped).toBe(1);
  });

  it("counts one copy once and skips what a password manager hides", async () => {
    const s = setup();
    s.queue.collect();
    await s.copy("cell");
    await s.copy("cell");
    await s.copy("password", true);
    expect(s.previews()).toEqual(["cell"]);
  });

  it("keeps the app's own clipboard use out of the list and away from Ctrl+V", async () => {
    const s = setup();
    s.queue.collect();
    await s.queue.quiet(() => s.copy("selection"));
    await s.queue.poll();
    expect(s.previews()).toEqual([]);

    await s.copy("one");
    await s.queue.paste();
    await s.queue.quiet(async () => expect(s.bound()).toBe(false));
    expect(s.bound()).toBe(true);
  });

  it("does not switch pasting on without items or a free Ctrl+V", async () => {
    expect(await setup().queue.paste()).toBe(false);
    const s = setup(false);
    s.queue.collect();
    await s.copy("one");
    expect(await s.queue.paste()).toBe(false);
    expect(s.queue.state().mode).toBe("off");
    expect(s.previews()).toEqual(["one"]);
  });

  it("removes and clears, giving Ctrl+V back", async () => {
    const s = setup();
    s.queue.collect();
    await s.copy("one");
    await s.copy("two");
    await s.queue.paste();
    await s.ctrlV();
    s.queue.remove(s.queue.state().items[1]!.id);
    expect(s.queue.state().mode).toBe("off");
    expect(s.bound()).toBe(false);
    s.queue.clear();
    expect(s.previews()).toEqual([]);
  });

  it("automatic: copy, copy, paste, paste, and the next copy starts a new list", async () => {
    const s = setup();
    s.queue.setAuto(true);
    expect(s.bound()).toBe(false);
    await s.copy("one");
    await s.copy("two");
    await s.ctrlV();
    await s.ctrlV();
    expect(s.pasted).toEqual(["one", "two"]);
    expect(s.bound()).toBe(false);
    expect(s.finished).not.toHaveBeenCalled();

    await s.copy("three");
    expect(s.previews()).toEqual(["three"]);
    await s.ctrlV();
    expect(s.pasted).toEqual(["one", "two", "three"]);

    s.queue.setAuto(false);
    expect(s.queue.state()).toMatchObject({ mode: "off", items: [] });
  });

  it("automatic: a copy in the middle of pasting starts over", async () => {
    const s = setup();
    s.queue.setAuto(true);
    await s.copy("one");
    await s.copy("two");
    await s.ctrlV();
    await s.copy("new");
    expect(s.previews()).toEqual(["new"]);
    await s.ctrlV();
    expect(s.pasted).toEqual(["one", "new"]);
  });

  it("automatic: a password or a picture is what the next Ctrl+V gives", async () => {
    const s = setup();
    s.queue.setAuto(true);
    await s.copy("one");
    await s.copy("password", true);
    expect(s.previews()).toEqual([]);
    expect(s.bound()).toBe(false);

    await s.copy("two");
    await s.copy("");
    await s.queue.poll();
    expect(s.previews()).toEqual([]);
    expect(s.bound()).toBe(false);
  });
});
