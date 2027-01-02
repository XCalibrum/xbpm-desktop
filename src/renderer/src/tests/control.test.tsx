import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ControlState } from "@shared/control";
import { AutoTest } from "../AutoTest";
import { OctopusWindow } from "../OctopusWindow";
import { SettingsWindow } from "../SettingsWindow";
import { translate } from "@shared/i18n";
import type { T } from "../bridge";
import { installBridge, makeState } from "./fakeBridge";

const ok = { ok: true, value: null } as const;
const door = { auto: vi.fn(async (): Promise<unknown> => ok), openLast: vi.fn(async () => {}), turn: vi.fn(async () => ok), stop: vi.fn(async () => ok), setHosts: vi.fn(async () => {}), openBrowser: vi.fn(async () => ok), reset: vi.fn(async () => ok), pickProgram: vi.fn(async () => ok), installedPrograms: vi.fn(async () => [{ name: "Kalkulator", app: "Calc!App" }, { name: "Notatnik", app: "Note!App" }]), addInstalledProgram: vi.fn(async () => ok), removeProgram: vi.fn(async () => {}) };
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
    await userEvent.click(screen.getByRole("button", { name: "Wybierz z zainstalowanych" }));
    expect(screen.queryByRole("button", { name: "Dodaj Notatnik" })).toBeNull();
    await userEvent.type(screen.getByRole("searchbox", { name: "Szukaj programu" }), "kalk");
    await userEvent.click(screen.getByRole("button", { name: "Dodaj Kalkulator" }));
    expect(door.addInstalledProgram).toHaveBeenCalledWith("calc!app");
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

describe("testing what the person wrote", () => {
  const t: T = (key, params) => translate("pl", key, params);
  const show = (patch: Partial<ControlState>) => render(<AutoTest control={control({ enabled: true, status: "ready", ...patch })} t={t} onBack={() => {}} />);

  it("asks only for the description and the place", async () => {
    show({ hosts: ["a.pl", "*.b.pl"], programs: [{ name: "Faktury", path: "C:\\a\\F.exe" }] });
    const start = screen.getByRole("button", { name: "Przetestuj" });
    expect(start).toBeDisabled();
    await userEvent.type(screen.getByRole("textbox", { name: "Co przetestować" }), " Sprawdź fakturę ");
    await userEvent.type(screen.getByRole("combobox", { name: /Gdzie/ }), "Faktury");
    expect([...document.querySelectorAll("datalist option")].map((o) => o.getAttribute("value"))).toEqual(["Faktury", "a.pl"]);
    await userEvent.click(start);
    expect(door.auto).toHaveBeenCalledWith("Sprawdź fakturę", "Faktury");
    expect(screen.getByRole("status")).toHaveTextContent("Test czeka");
  });

  it("offers to allow the address and tries again", async () => {
    door.auto.mockResolvedValueOnce({ ok: false, error: { code: "control.host", params: { host: "c.pl" } } });
    show({ hosts: ["a.pl"] });
    await userEvent.type(screen.getByRole("textbox", { name: "Co przetestować" }), "Sprawdź https://c.pl");
    await userEvent.click(screen.getByRole("button", { name: "Przetestuj" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Adresu c.pl nie ma");
    await userEvent.click(screen.getByRole("button", { name: "Dodaj c.pl i przetestuj" }));
    expect(door.setHosts).toHaveBeenCalledWith(["a.pl", "c.pl"]);
    expect(door.auto).toHaveBeenCalledTimes(2);
  });

  it("shows what is going on, stops it and opens the result", async () => {
    const { unmount } = show({ status: "running", run: { ...run, looking: true } });
    expect(screen.getByText(/AI wybiera następny krok/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Zatrzymaj" }));
    expect(door.stop).toHaveBeenCalled();
    unmount();
    show({ last: { test: "Faktury", status: "failed", counts: { passed: 1, failed: 2, blocked: 0, open: 0 }, note: "", link: "/x" } });
    expect(screen.getByText("Nie działa: Faktury")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Otwórz wynik w XBPM" }));
    expect(door.openLast).toHaveBeenCalled();
  });

  it("says what to do when Control is off", () => {
    show({ enabled: false, status: "off" });
    expect(screen.getByRole("status")).toHaveTextContent("Najpierw włącz Kontrolę");
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});
