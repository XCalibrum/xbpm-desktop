import { describe, expect, it } from "vitest";
import { SHAPES, trail } from "../control/mouse";

const area = { x: 100, y: 200, width: 100, height: 50 };

describe("the ways of the mouse", () => {
  it("stays inside the area for every shape", () => {
    for (const shape of SHAPES) {
      const points = trail(shape, area);
      expect(points.length).toBeGreaterThan(4);
      for (const { x, y } of points) {
        expect(x).toBeGreaterThanOrEqual(area.x);
        expect(x).toBeLessThanOrEqual(area.x + area.width);
        expect(y).toBeGreaterThanOrEqual(area.y);
        expect(y).toBeLessThanOrEqual(area.y + area.height);
      }
    }
  });

  it("goes only sideways or only up and down when that is the shape", () => {
    expect(new Set(trail("left_right", area).map((p) => p.y))).toEqual(new Set([225]));
    expect(new Set(trail("up_down", area).map((p) => p.x))).toEqual(new Set([150]));
  });
});
