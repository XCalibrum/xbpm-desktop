import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ControlState } from "@shared/control";
import { OctopusWindow } from "../OctopusWindow";
import { SettingsWindow } from "../SettingsWindow";
import { installBridge, makeState } from "./fakeBridge";

const ok = { ok: true, value: null } as const;
const door = { turn: vi.fn(async () => ok), stop: vi.fn(async () => ok), setHosts: vi.fn(async () => {}), openBrowser: vi.fn(async () => ok), reset: vi.fn(async () => ok), pickProgram: vi.fn(async () => ok), storePrograms: vi.fn(async () => [{ name: "Kalkulator", app: "Calc!App" }, { name: "Notatnik", app: "Note!App" }]), addStoreProgram: vi.fn(async () => ok), removeProgram: vi.fn(async () => {}) };
const control = (patch: Partial<ControlState> = {}): ControlState => ({ enabled: false, status: "off", fingerprint: "", hosts: [], rejected: null, programs: [], rejectedProgram: null, run: null, ...patch });
const run = { test: "Formularz", startedBy: "Ola", point: "Zapis", pointN: 1, pointOf: 2, stepN: 2, stepOf: 3 };
const features = { tasks: false, files: false, tester: true };

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(installBridge(makeState()).bridge, { control: door });
});

const open = async (state: ReturnType<typeof makeState>) => {
  render(<SettingsWindow state={state} />);
  await userEvent.click(screen.getByRole("tab", { name: "Kontrola" }));
};

describe("Control", () => {
  it("has a tab only when XBPM has the Tester and the person may run tests", () => {
    const { rerender } = render(<SettingsWindow state={makeState({ control: control() })} />);
    expect(screen.queryByRole("tab", { name: "Kontrola" })).toBeNull();
    rerender(<SettingsWindow state={makeState({ control: control(), features })} />);
    expect(screen.getByRole("tab", { name: "Kontrola" })).toBeInTheDocument();
  });

  it("is turned on by the person and shows what the administrator compares", async () => {
    const state = makeState({ features, control: control() });
    await open(state);
    expect(screen.queryByText("Odcisk tego komputera")).toBeNull();
    await userEvent.click(screen.getByRole("checkbox", { name: "Wykonuj testy XBPM na tym komputerze" }));
    expect(door.turn).toHaveBeenCalledWith(true);
  });

  it("shows the fingerprint and keeps the list of addresses", async () => {
    await open(makeState({ features, control: control({ enabled: true, status: "pending", fingerprint: "ABCD 1234", hosts: ["a.pl"], rejected: "b.pl" }) }));
    expect(screen.getByText("ABCD 1234")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Testy → Maszyny");
    await userEvent.click(screen.getByRole("button", { name: "Dodaj b.pl" }));
    expect(door.setHosts).toHaveBeenLastCalledWith(["a.pl", "b.pl"]);
    await userEvent.click(screen.getByRole("button", { name: "Usuń a.pl" }));
    expect(door.setHosts).toHaveBeenLastCalledWith([]);
    const field = screen.getByRole("textbox", { name: "Adres strony" });
    await userEvent.type(field, "nie adres{Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent("Podaj adres strony");
    await userEvent.clear(field);
    await userEvent.type(field, "https://app.example.com/x{Enter}");
    expect(door.setHosts).toHaveBeenLastCalledWith(["a.pl", "app.example.com"]);
  });

  it("keeps the list of programs on Windows", async () => {
    Object.assign(installBridge(makeState()).bridge, { control: door, platform: "win32" });
    await open(makeState({ features, control: control({ enabled: true, programs: [{ name: "Notatnik", app: "Note!App" }], rejectedProgram: "Faktury" }) }));
    expect(screen.getByText(/Test chciał uruchomić „Faktury”/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Wybierz plik programu" }));
    expect(door.pickProgram).toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Dodaj z Microsoft Store" }));
    expect(screen.queryByRole("button", { name: "Dodaj Notatnik" })).toBeNull();
    await userEvent.type(screen.getByRole("searchbox", { name: "Szukaj programu" }), "kalk");
    await userEvent.click(screen.getByRole("button", { name: "Dodaj Kalkulator" }));
    expect(door.addStoreProgram).toHaveBeenCalledWith("Calc!App");
    await userEvent.click(screen.getByRole("button", { name: "Usuń Notatnik" }));
    expect(door.removeProgram).toHaveBeenCalledWith("note!app");
  });

  it("the mascot shows the crystal ball and a stop button while a test runs", async () => {
    const { rerender } = render(<OctopusWindow state={makeState({ mode: "idle", control: control({ enabled: true, status: "ready" }) })} />);
    expect(screen.queryByTestId("crystal")).toBeNull();
    rerender(<OctopusWindow state={makeState({ mode: "idle", control: control({ enabled: true, status: "running", run }) })} />);
    expect(screen.getByTestId("crystal")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /wykonuje test „Formularz”.*Ola/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Zatrzymaj test „Formularz”" }));
    expect(door.stop).toHaveBeenCalled();
  });
});
