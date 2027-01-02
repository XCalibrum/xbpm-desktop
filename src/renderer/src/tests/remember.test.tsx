// @vitest-environment jsdom
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { App } from "../App";
import { installBridge, makeState } from "./fakeBridge";

describe("the panel opens where it was left", () => {
  it("keeps the tab and what was typed after closing, until something is brought in or the account changes", async () => {
    const user = userEvent.setup();
    const fake = installBridge(makeState({ features: { tasks: false, files: false, agents: true } }));
    render(<App view="octopus" />);
    await screen.findByRole("list", { name: "Procesy" });
    await user.type(screen.getByRole("searchbox"), "wiedz");
    await user.click(screen.getByRole("button", { name: "Agenci" }));
    await user.type(await screen.findByRole("searchbox"), "kadry");

    const reopen = async () => {
      act(() => fake.push({ mode: "idle" }));
      await screen.findByRole("button", { name: /Maskotka XBPM/ });
      act(() => fake.push({ mode: "panel" }));
    };
    await reopen();
    expect(await screen.findByDisplayValue("kadry")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Agenci" }));
    expect(screen.getByRole("searchbox")).toHaveValue("wiedz");

    // a selection brought in goes to the list of processes
    await user.click(screen.getByRole("button", { name: "Agenci" }));
    act(() => fake.capture({ text: "Teh quick fox", fromSelection: true }));
    expect(await screen.findByDisplayValue("Teh quick fox")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Procesy" })).toBeInTheDocument();

    // another person signs in on this computer
    act(() => fake.push({ mode: "idle" }));
    act(() => fake.push({ account: { username: "ola", display_name: "Ola" } }));
    act(() => fake.push({ mode: "panel" }));
    expect(await screen.findByRole("searchbox")).toHaveValue("");
    expect(screen.queryByDisplayValue("Teh quick fox")).toBeNull();
  });
});
