// @vitest-environment jsdom
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../App";
import { setExtras, type SummaryProps, type TextToolsProps } from "../extras";
import { installBridge, makeState, run } from "./fakeBridge";

const Tools = ({ id, value, onChange, main }: TextToolsProps) => (
  <button type="button" onClick={() => onChange(`${value}class A {}`)}>
    {`tools ${id} ${main ?? "field"}`}
  </button>
);
const Summary = ({ texts, files }: SummaryProps) => <p>{`goes out: ${texts.map((x) => `${x.label}=${x.text}`).join(", ")} files ${files.length}`}</p>;

afterEach(() => setExtras({}));

describe("places filled by the surroundings (VS Code)", () => {
  it("shows the form with everything that goes out before a run", async () => {
    setExtras({ TextTools: Tools, Summary, review: ({ text }) => text.includes("class") });
    const fake = installBridge(makeState());
    render(<App view="octopus" />);
    await userEvent.click(await screen.findByRole("button", { name: "tools command command" }));
    await userEvent.click(await screen.findByRole("button", { name: /Popraw angielski/ }));
    expect(fake.bridge.start).not.toHaveBeenCalled();
    expect(screen.getByText("goes out: Tekst=class A {} files 0")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Tekst"), "!");
    await userEvent.click(screen.getByRole("button", { name: "Uruchom" }));
    expect(fake.bridge.start).toHaveBeenCalledWith(expect.objectContaining({ processId: "p1", text: "class A {}!" }));
  });

  it("opens the form of the process named by the call and attaches its files", async () => {
    setExtras({ Summary });
    const fake = installBridge(makeState({ features: { tasks: false, files: true } }));
    render(<App view="octopus" />);
    await screen.findByRole("dialog");
    act(() => fake.capture({ text: "abc", fromSelection: false, processId: "p1", files: [new File(["x"], "a.ts")] }));
    expect(await screen.findByText("goes out: Tekst=abc files 1")).toBeInTheDocument();
    expect(fake.bridge.upload).toHaveBeenCalledTimes(1);
    expect(fake.bridge.start).not.toHaveBeenCalled();
  });

  it("adds buttons and details to a result and tabs to the settings", async () => {
    setExtras({
      RunTools: ({ result }) => <button type="button">{`open ${result}`}</button>,
      RunDetails: ({ status }) => <p>{`steps ${status}`}</p>,
      tabs: [{ id: "x", label: () => "Akcje", icon: "M0 0", Body: () => <p>own tab</p> }],
    });
    const fake = installBridge(makeState({ runs: [run({ status: "succeeded", result: "ok" })] }));
    const view = render(<App view="octopus" />);
    await screen.findByRole("dialog");
    act(() => fake.showRun("r1"));
    expect(await screen.findByRole("button", { name: "open ok" })).toBeInTheDocument();
    expect(screen.getByText("steps succeeded")).toBeInTheDocument();
    view.unmount();
    render(<App view="settings" />);
    const tabs = await screen.findByRole("tablist");
    await userEvent.click(within(tabs).getByRole("tab", { name: "Akcje" }));
    expect(screen.getByText("own tab")).toBeInTheDocument();
  });
});
