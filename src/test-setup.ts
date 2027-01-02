import "@testing-library/jest-dom/vitest";
import { configure } from "@testing-library/dom";
import { afterEach } from "vitest";
import { forgetAll } from "./renderer/src/remember";

// what the panel remembers between openings must not travel from one test to the next
afterEach(forgetAll);

// the first render of a file is slow when all test files run at once
configure({ asyncUtilTimeout: 3000 });

// jsdom has no PointerEvent: without it pointer events lose their screen coordinates
if (typeof window !== "undefined" && typeof window.PointerEvent === "undefined") {
  class PointerEventShim extends MouseEvent {
    readonly pointerId: number;
    readonly pointerType: string;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 1;
      this.pointerType = init.pointerType ?? "mouse";
    }
  }
  window.PointerEvent = PointerEventShim as unknown as typeof PointerEvent;
}
