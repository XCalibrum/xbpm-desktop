import type { Trigger } from "@shared/types";

/** One mouse event from the hook. Time is in milliseconds from the system clock of the events. */
export interface MouseEvt {
  kind: "down" | "up" | "move";
  button: "left" | "right" | "middle" | null;
  x: number;
  y: number;
  t: number;
  /** Ctrl was held. */
  ctrl: boolean;
  /** The text cursor (I-beam) was shown when the button went down. */
  ibeam: boolean;
}

/** What the mouse just did: selected something with the left button, or Ctrl with the right button. */
export interface Gesture {
  kind: "select" | "ctrlRight";
  x: number;
  y: number;
  /** For `select`: the button went down over text (I-beam), so a selection is likely. */
  overText: boolean;
}

export interface GestureOptions {
  /** System double click time in ms. */
  doubleClickMs: number;
  /** Shortest drag that counts as a selection. */
  dragPx?: number;
  /** Largest move between the clicks of a double click. */
  slopPx?: number;
}

const far = (a: { x: number; y: number }, b: { x: number; y: number }, px: number) => Math.hypot(a.x - b.x, a.y - b.y) >= px;

/**
 * Turns raw mouse events into gestures. A left drag or a double (or triple) click selects text in most apps.
 * Ctrl with the right button is read on release. The trigger decides which of them count.
 */
export class GestureReader {
  private down: MouseEvt | null = null;
  private lastClick: MouseEvt | null = null;
  private readonly dragPx: number;
  private readonly slopPx: number;

  constructor(
    private trigger: Trigger,
    private readonly opts: GestureOptions,
  ) {
    this.dragPx = opts.dragPx ?? 6;
    this.slopPx = opts.slopPx ?? 4;
  }

  setTrigger(trigger: Trigger): void {
    this.trigger = trigger;
    this.down = null;
    this.lastClick = null;
  }

  feed(e: MouseEvt): Gesture | null {
    if (this.trigger === "shortcut" || e.kind === "move") return null;
    if (e.kind === "down") {
      if (e.button === "left") this.down = e;
      return null;
    }
    if (e.button === "right") {
      return this.trigger === "ctrlRight" && e.ctrl ? { kind: "ctrlRight", x: e.x, y: e.y, overText: false } : null;
    }
    if (e.button !== "left" || this.trigger !== "selection") return null;
    const start = this.down;
    this.down = null;
    if (!start) return null;
    if (far(start, e, this.dragPx)) {
      this.lastClick = null;
      return { kind: "select", x: e.x, y: e.y, overText: start.ibeam };
    }
    const prev = this.lastClick;
    this.lastClick = e;
    if (prev && e.t - prev.t <= this.opts.doubleClickMs && !far(prev, e, this.slopPx)) {
      return { kind: "select", x: e.x, y: e.y, overText: start.ibeam };
    }
    return null;
  }
}

/**
 * When the small octopus next to the selection goes away: after its time is up, when the pointer moves far from it,
 * or when a button goes down outside it.
 */
export function bubbleGone(
  e: MouseEvt,
  bubble: { x: number; y: number; width: number; height: number },
  anchor: { x: number; y: number },
  awayPx = 160,
): boolean {
  const inside = e.x >= bubble.x && e.x < bubble.x + bubble.width && e.y >= bubble.y && e.y < bubble.y + bubble.height;
  if (inside) return false;
  if (e.kind === "down") return true;
  return e.kind === "move" && far(anchor, e, awayPx);
}
