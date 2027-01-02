import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ControlState, SavedTests } from "@shared/control";
import { translate } from "@shared/i18n";
import type { T } from "../bridge";
import { SavedTestsView } from "../SavedTests";
import { installBridge, makeState } from "./fakeBridge";

const saved: SavedTests = {
  tests: [
    { id: "t1", name: "Formularz", points: 2, last: "failed", urls: ["https://a.pl"], programs: [] },
    { id: "t2", name: "Faktury", points: 1, urls: ["https://b.pl"], programs: [] },
  ],
  suites: [{ id: "s1", name: "Przed wydaniem", tests: 1, urls: ["https://a.pl"], programs: [] }],
};
const door = { tests: vi.fn(async () => ({ ok: true as const, value: saved })), runSaved: vi.fn(async () => ({ ok: true as const, value: null })), setHosts: vi.fn(async () => {}), setStepping: vi.fn(async () => {}) };
const control: ControlState = { enabled: true, status: "ready", fingerprint: "", hosts: ["a.pl"], rejected: null, programs: [], rejectedProgram: null, run: null };
const t: T = (key, params) => translate("pl", key, params);

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(installBridge(makeState()).bridge, { control: door });
});

describe("saved tests on this computer", () => {
  it("runs a test or a suite, and asks first for an address it may not open", async () => {
    render(<SavedTestsView control={control} t={t} onBack={() => {}} />);
    expect(await screen.findByText("Punkty: 2 · ostatnio nie działa")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Uruchom Faktury" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Dodaj b.pl" }));
    expect(door.setHosts).toHaveBeenCalledWith(["a.pl", "b.pl"]);
    await userEvent.click(screen.getByRole("button", { name: "Uruchom Przed wydaniem" }));
    expect(door.runSaved).toHaveBeenCalledWith({ suite_id: "s1" });
    expect(screen.getByText("Test czeka, aż komputer go zacznie.")).toBeInTheDocument();
  });
});
