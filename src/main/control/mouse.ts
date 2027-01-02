/** Ways the mouse goes in the step `move_mouse`. On a page it is the mouse of the test browser, in a program the real one. */

export const SHAPES = ["circle", "star", "left_right", "up_down", "zigzag", "left", "right", "up", "down"] as const;
export type Shape = (typeof SHAPES)[number];

export interface Area {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export const isShape = (value: string): value is Shape => (SHAPES as readonly string[]).includes(value);

const REPEATS = 3;
const TEETH = 6;

/** The corners of the way, inside the area with a small margin, so an element the mouse goes over is not left. */
export function trail(shape: Shape, area: Area): Point[] {
  const rx = area.width * 0.4;
  const ry = area.height * 0.4;
  const cx = area.x + area.width / 2;
  const cy = area.y + area.height / 2;
  /** Both from -1 to 1, counted from the middle. */
  const at = (x: number, y: number): Point => ({ x: cx + x * rx, y: cy + y * ry });
  /** On the rim of the ellipse, zero is the top. */
  const rim = (turn: number) => at(Math.sin(turn * 2 * Math.PI), -Math.cos(turn * 2 * Math.PI));
  // one way only, from one side of the area to the other
  if (shape === "left") return [at(1, 0), at(-1, 0)];
  if (shape === "right") return [at(-1, 0), at(1, 0)];
  if (shape === "up") return [at(0, 1), at(0, -1)];
  if (shape === "down") return [at(0, -1), at(0, 1)];
  if (shape === "circle") return Array.from({ length: 37 }, (_, i) => rim(i / 36));
  // every second corner of five, which draws the star in one line
  if (shape === "star") return Array.from({ length: 6 }, (_, i) => rim((i * 2) / 5));
  if (shape === "zigzag") return Array.from({ length: TEETH + 1 }, (_, i) => at((2 * i) / TEETH - 1, i % 2 ? -1 : 1));
  const ends = Array.from({ length: 2 * REPEATS + 1 }, (_, i) => (i % 2 ? 1 : -1));
  return ends.map((end) => (shape === "left_right" ? at(end, 0) : at(0, end)));
}
