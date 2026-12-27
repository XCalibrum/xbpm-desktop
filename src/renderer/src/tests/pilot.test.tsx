// @vitest-environment jsdom
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import type { Pilot } from "@shared/types";
import { App } from "../App";
import { pilotStore } from "../pilotStore";
import { installBridge, makeState } from "./fakeBridge";

const REMOTE: Pilot = {
  id: "s1",
  name: "Salon",
  owner_name: "Anna",
  buttons: 3,
  rows: [
    {
      id: "r1",
      columns: [
        {
          id: "c1",
          elements: [
            { id: "a", type: "button", label: "Raport", icon: "play", action: { kind: "process", available: true, reason: null, target: "Raport dzienny", key: "k1", details: { values: [], input: "" } } },
            { id: "b", type: "letter", value: "K", action: { kind: "process", available: false, reason: "not_in_app" } },
            { id: "c", type: "arrow", value: "up", action: null },
          ],
        },
      ],
    },
  ],
};

const account = { username: "anna", display_name: "Anna", scopes: ["processes.read", "pilots.use"] };
const features = { tasks: false, files: false, pilot: true };

function setup(patch = {}) {
  const fake = installBridge(makeState({ account, features, ...patch }));
  fake.bridge.listPilots.mockResolvedValue({ ok: true, value: { items: [REMOTE], total: 1 } });
  fake.bridge.getPilot.mockResolvedValue({ ok: true, value: REMOTE });
  render(<App view="octopus" />);
  return fake;
}

async function openRemote() {
  const user = userEvent.setup();
  // the panel is shown in the panel mode of the octopus window
  await user.click(await screen.findByRole("button", { name: "Pilot" }));
  await user.click(await screen.findByRole("button", { name: /Salon/ }));
  await screen.findByRole("group", { name: "Pilot „Salon”" });
  return user;
}

describe("Pilot", () => {
  beforeEach(() => {
    pilotStore.forAccount("");
    pilotStore.forAccount("someone else");
  });

  it("is hidden without the feature (also with an older XBPM)", async () => {
    setup({ features: { tasks: false, files: false } });
    await screen.findByRole("searchbox");
    expect(screen.queryByRole("button", { name: "Pilot" })).toBeNull();
  });

  it("presses only available buttons and follows the run", async () => {
    const fake = setup();
    fake.bridge.pressPilot.mockResolvedValue({ ok: true, value: { kind: "process", target: "Raport dzienny", ok: true, run_id: "run1" } });
    fake.bridge.pilotActivity.mockResolvedValue({
      ok: true,
      value: { id: "run1", status: "succeeded", finished: true, error: null, result: "Wysłano raport", steps: [{ id: "1", title: "Zbierz dane", status: "done", output: "" }] },
    });
    const user = await openRemote();
    expect(screen.getByRole("button", { name: /^K: Nie jest dostępne/ })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "Strzałka w górę" })).toHaveProperty("disabled", true);
    await user.click(screen.getByRole("button", { name: "Raport: Raport dzienny" }));
    expect(fake.bridge.pressPilot).toHaveBeenCalledWith("s1", "a", "k1");
    expect(await screen.findByText("Wysłano raport")).toBeTruthy();
    expect(screen.getByText("Zbierz dane")).toBeTruthy();
    expect(screen.getByText(/Gotowe/)).toBeTruthy();
  });

  it("shows the error of a press and reads the remote again", async () => {
    const fake = setup();
    fake.bridge.pressPilot.mockResolvedValue({ ok: false, error: { code: "server.message", params: { message: "Ten przycisk ktoś właśnie zmienił." } } });
    const user = await openRemote();
    await user.click(screen.getByRole("button", { name: "Raport: Raport dzienny" }));
    expect((await screen.findByRole("alert")).textContent).toContain("ktoś właśnie zmienił");
    await waitFor(() => expect(fake.bridge.getPilot).toHaveBeenCalledTimes(2));
  });

  it("asks to sign in again when the sign in is older than remotes", async () => {
    const fake = setup({ account: { ...account, scopes: ["processes.read"] } });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Pilot" }));
    await user.click(screen.getByRole("button", { name: "Zaloguj ponownie" }));
    expect(fake.bridge.signIn).toHaveBeenCalled();
    expect(fake.bridge.listPilots).not.toHaveBeenCalled();
  });
});
