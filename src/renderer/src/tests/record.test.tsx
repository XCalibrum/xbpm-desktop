import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ControlState, Recording } from "@shared/control";
import { translate } from "@shared/i18n";
import type { T } from "../bridge";
import { RecordView } from "../Record";
import { installBridge, makeState } from "./fakeBridge";

const door = {
  record: vi.fn(async () => ({ ok: true as const, value: null })),
  tests: vi.fn(async () => ({ ok: true as const, value: { tests: [], suites: [], editable: [{ id: "t1", name: "Logowanie" }] } })),
  setHosts: vi.fn(async () => {}),
};
const control: ControlState = { enabled: true, status: "ready", fingerprint: "", hosts: ["a.pl"], rejected: null, programs: [{ name: "Faktury", path: "C:\\x\\Faktury.exe" }], rejectedProgram: null, run: null };
const t: T = (key, params) => translate("pl", key, params);
const recording: Recording = {
  kind: "program",
  place: "Faktury",
  on: false,
  picking: false,
  sensitive: "",
  hosts: [],
  points: [
    {
      title: "Punkt 1",
      steps: [
        { id: 1, action: "open", target: "Faktury", value: "", expected: "" },
        { id: 2, action: "type", target: "„Hasło”", value: "", expected: "", secret: true, missing: true },
        { id: 3, action: "click", target: "„Zbędny”", value: "", expected: "" },
      ],
    },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  Object.assign(installBridge(makeState()).bridge, { control: door });
});

describe("recording by hand", () => {
  it("starts a program or a page", async () => {
    render(<RecordView control={control} t={t} onBack={() => {}} onProcesses={() => {}} />);
    expect(screen.getByText(/także hasła/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Co testujemy (adres strony albo program)"), "Faktury");
    await userEvent.click(screen.getByRole("button", { name: "Nagrywaj" }));
    expect(door.record).toHaveBeenCalledWith({ do: "program", name: "Faktury" });
  });

  it("removes a step, takes the password and sends to a chosen test", async () => {
    render(<RecordView control={{ ...control, recording }} t={t} onBack={() => {}} onProcesses={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: "Usuń krok 3" }));
    expect(door.record).toHaveBeenCalledWith({ do: "remove", point: 0, id: 3 });
    await userEvent.type(screen.getByLabelText("Hasło do zapisania w teście"), "tajne{Enter}");
    expect(door.record).toHaveBeenCalledWith({ do: "value", point: 0, id: 2, value: "tajne" });
    await userEvent.click(screen.getByLabelText("Gdzie zapisać"));
    await userEvent.selectOptions(screen.getByLabelText("Gdzie zapisać"), "t1");
    await userEvent.click(screen.getByRole("button", { name: "Wyślij do XBPM" }));
    expect(door.record).toHaveBeenCalledWith({ do: "send", name: "", testId: "t1" });
  });
});
