/** Where the octopus and its panel go on screen. Pure functions, the work area excludes the taskbar. */

export interface Point {
  x: number;
  y: number;
}
export interface Size {
  width: number;
  height: number;
}
export interface Rect extends Point, Size {}

export const IDLE: Size = { width: 190, height: 160 };
export const PANEL: Size = { width: 400, height: 560 };
/** Smallest size the person can resize the panel to. */
export const PANEL_MIN: Size = { width: 320, height: 360 };
/** The small octopus next to a selection (placed like the panel, with `panelNearCursor`). */
export const BUBBLE: Size = { width: 104, height: 90 };
const MARGIN = 16;

/** The small octopus at the size chosen in the settings (percent of `BUBBLE`). */
export function bubbleSize(percent: number): Size {
  return { width: Math.round((BUBBLE.width * percent) / 100), height: Math.round((BUBBLE.height * percent) / 100) };
}

/** The mascot on the desktop at the size chosen in the settings (percent of `IDLE`). */
export function idleSize(percent: number): Size {
  return { width: Math.round((IDLE.width * percent) / 100), height: Math.round((IDLE.height * percent) / 100) };
}

/** A window that changes its size grows and shrinks around its middle, and stays on the screen. */
export function resizeAround(p: Point, from: Size, to: Size, work: Rect): Point {
  return clampPoint({ x: p.x + (from.width - to.width) / 2, y: p.y + (from.height - to.height) / 2 }, to, work);
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

/** Keeps a window of `size` fully inside the work area. */
export function clampPoint(p: Point, size: Size, work: Rect): Point {
  return {
    x: Math.round(clamp(p.x, work.x, work.x + work.width - size.width)),
    y: Math.round(clamp(p.y, work.y, work.y + work.height - size.height)),
  };
}

/** First start: bottom right corner, above the taskbar. */
export function defaultIdle(work: Rect, size: Size = IDLE): Point {
  return {
    x: work.x + work.width - size.width - MARGIN,
    y: work.y + work.height - size.height - MARGIN,
  };
}

/** Panel next to the mouse pointer: below and to the right, flipped when it would leave the screen. */
export function panelNearCursor(cursor: Point, work: Rect, size: Size = PANEL): Rect {
  const gap = 12;
  const right = cursor.x + gap + size.width <= work.x + work.width;
  const below = cursor.y + gap + size.height <= work.y + work.height;
  const p = clampPoint(
    { x: right ? cursor.x + gap : cursor.x - gap - size.width, y: below ? cursor.y + gap : cursor.y - gap - size.height },
    size,
    work,
  );
  return { ...p, ...size };
}

/**
 * Panel opened from the idle octopus: it grows from the octopus towards the middle of the screen, so the octopus
 * corner stays where the person clicked.
 */
export function panelFromOctopus(octo: Rect, work: Rect, size: Size = PANEL): Rect {
  const cx = octo.x + octo.width / 2;
  const cy = octo.y + octo.height / 2;
  const toLeft = cx > work.x + work.width / 2;
  const upward = cy > work.y + work.height / 2;
  const p = clampPoint(
    { x: toLeft ? octo.x + octo.width - size.width : octo.x, y: upward ? octo.y + octo.height - size.height : octo.y },
    size,
    work,
  );
  return { ...p, ...size };
}
