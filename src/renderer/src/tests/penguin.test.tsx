import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { setLook } from "../Look";
import { NeuroOctopus } from "../NeuroOctopus";

describe("the penguins look", () => {
  afterEach(() => act(() => setLook("")));

  it("swaps the octopus for a penguin and back", () => {
    const { container } = render(<NeuroOctopus mood="busy" className="mini" />);
    expect(container.querySelector("canvas")).not.toBeNull();
    act(() => setLook("penguins"));
    expect(container.querySelector("canvas")).toBeNull();
    expect(container.querySelector('svg.peng.mini[data-mood="busy"]')).not.toBeNull();
    act(() => setLook("neuro"));
    expect(container.querySelector("canvas")).not.toBeNull();
  });

  it("shows a camel in the egypt look", () => {
    const { container } = render(<NeuroOctopus mood="idle" />);
    act(() => setLook("egypt"));
    expect(container.querySelector("canvas")).toBeNull();
    expect(container.querySelector("svg[data-camel]")).not.toBeNull();
  });

  it.each(["volcano", "space", "dungeon", "elves", "cats", "dogs", "christmas"])("shows the character of the %s look", (look) => {
    const { container } = render(<NeuroOctopus mood="idle" />);
    act(() => setLook(look));
    expect(container.querySelector("canvas")).toBeNull();
    expect(container.querySelector(`svg[data-world="${look}"]`)).not.toBeNull();
  });
});
