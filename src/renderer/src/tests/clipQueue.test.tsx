// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { App } from "../App";
import { installBridge, makeState } from "./fakeBridge";

describe("copy and paste add-on", () => {
  it("opens from the panel, starts collecting and pastes the list", async () => {
    const fake = installBridge(makeState({ clipQueue: { mode: "off", items: [], next: 0, skipped: 0 } }));
    render(<App view="octopus" />);
    // built in, on its own tab and not among the processes
    await screen.findByRole("searchbox");
    expect(screen.queryByRole("button", { name: /Kopiuj i wklej/ })).toBeNull();
    await userEvent.click(screen.getByRole("tab", { name: "Wbudowane" }));
    await userEvent.click(screen.getByRole("button", { name: /Kopiuj i wklej/ }));
    await userEvent.click(screen.getByRole("button", { name: "Zbieraj kopiowane" }));
    expect(fake.bridge.clipQueue).toHaveBeenLastCalledWith({ kind: "collect" });

    fake.push({ clipQueue: { mode: "collect", items: [{ id: 1, preview: "Pierwsza rzecz", length: 14 }], next: 0, skipped: 0 } });
    expect(await screen.findByText("Pierwsza rzecz")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Wklejaj po kolei" }));
    expect(fake.bridge.clipQueue).toHaveBeenLastCalledWith({ kind: "paste" });
    await userEvent.click(screen.getByRole("button", { name: "Usuń pozycję 1" }));
    expect(fake.bridge.clipQueue).toHaveBeenLastCalledWith({ kind: "remove", id: 1 });
  });

  it("shows how many items wait on the idle octopus", async () => {
    const items = [
      { id: 1, preview: "a", length: 1 },
      { id: 2, preview: "b", length: 1 },
    ];
    installBridge(makeState({ mode: "idle", clipQueue: { mode: "paste", items, next: 1, skipped: 0 } }));
    render(<App view="octopus" />);
    expect(await screen.findByTestId("clip-badge")).toHaveTextContent("1");
  });

  it("is not offered where it is not available", async () => {
    installBridge(makeState());
    render(<App view="octopus" />);
    await screen.findByRole("searchbox");
    expect(screen.queryByRole("button", { name: /Kopiuj i wklej/ })).toBeNull();
  });
});
