import { describe, expect, it } from "vitest";
import { SHAPES, trail } from "../control/mouse";

const area = { x: 100, y: 200, width: 100, height: 50 };

describe("the ways of the mouse", () => {
  it("stays inside the area for every shape", () => {
    for (const shape of SHAPES) {
      const points = trail(shape, area);
      expect(points.length).toBeGreaterThanOrEqual(2);
      for (const { x, y } of points) {
        expect(x).toBeGreaterThanOrEqual(area.x);
        expect(x).toBeLessThanOrEqual(area.x + area.width);
        expect(y).toBeGreaterThanOrEqual(area.y);
        expect(y).toBeLessThanOrEqual(area.y + area.height);
      }
    }
  });

  it("goes one way when a direction is the shape", () => {
    const way = (shape: "left" | "right" | "up" | "down") => {
      const [from, to] = trail(shape, area);
      return [Math.sign(to!.x - from!.x), Math.sign(to!.y - from!.y)];
    };
    expect([way("left"), way("right"), way("up"), way("down")]).toEqual([[-1, 0], [1, 0], [0, -1], [0, 1]]);
  });

  it("goes only sideways or only up and down when that is the shape", () => {
    expect(new Set(trail("left_right", area).map((p) => p.y))).toEqual(new Set([225]));
    expect(new Set(trail("up_down", area).map((p) => p.x))).toEqual(new Set([150]));
  });
});
