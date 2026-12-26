// @vitest-environment jsdom
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TaskClaim, TaskDetail } from "@shared/types";
import { App } from "../App";
import { CLAIM_BEAT_MS } from "../TasksWindow";
import { installBridge, makeState } from "./fakeBridge";

const TASK: TaskDetail = {
  id: "t1",
  kind: "approval",
  title: "Zatwierdź ofertę",
  process_name: "Oferty",
  run_id: "r1",
  created_at: "2026-12-20T10:00:00Z",
  url: "https://xbpm.example.com/tasks?task=t1",
  body: "Treść oferty",
  status: "open",
  can_decide: true,
  inline: true,
  allow_reject: true,
  needs_reason: true,
  assistant: null,
  form: null,
  modes: null,
  repair: false,
  claim: null,
};
const MINE: TaskClaim = { user_id: "u1", name: "Anna Nowak", since: "2026-12-20T10:05:00Z", mine: true };
const OTHER: TaskClaim = { user_id: "u2", name: "Jan Testowy", since: "2026-12-20T10:07:00Z", mine: false };
const claimed = { ok: false as const, error: { code: "server.message", params: { message: "Zadanie ma teraz: Jan", code: "human.claimed" } } };

async function open(task: TaskDetail) {
  const fake = installBridge(makeState({ features: { tasks: true, files: false } }));
  fake.bridge.listTasks.mockResolvedValue({ ok: true, value: [task] });
  fake.bridge.getTask.mockResolvedValue({ ok: true, value: task });
  render(<App view="tasks" />);
  await userEvent.click(await screen.findByRole("button", { name: new RegExp(task.title) }));
  await screen.findByText("Treść oferty");
  return fake;
}

afterEach(() => vi.useRealTimers());

describe("taking a task", () => {
  it("shows in the list who has a task", async () => {
    const fake = installBridge(makeState({ features: { tasks: true, files: false } }));
    fake.bridge.listTasks.mockResolvedValue({ ok: true, value: [{ ...TASK, claim: OTHER }] });
    render(<App view="tasks" />);
    expect(await screen.findByText(/Ma je: Jan Testowy/)).toBeTruthy();
  });

  it("takes a free task and gives it back", async () => {
    const fake = await open(TASK);
    fake.bridge.claimTask.mockResolvedValue({ ok: true, value: MINE });
    await userEvent.click(screen.getByRole("button", { name: "Biorę to" }));
    expect(await screen.findByText(/Masz to zadanie od/)).toBeTruthy();
    expect(fake.bridge.claimTask).toHaveBeenCalledWith("t1", undefined);
    fake.bridge.releaseTask.mockResolvedValue({ ok: true, value: null });
    await userEvent.click(screen.getByRole("button", { name: "Oddaj" }));
    expect(await screen.findByRole("button", { name: "Biorę to" })).toBeTruthy();
  });

  it("takes over only after a question, and does not answer somebody else's task", async () => {
    const fake = await open({ ...TASK, claim: OTHER });
    expect((screen.getByRole("button", { name: "Zatwierdź" }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Przejmij" }));
    expect(fake.bridge.claimTask).not.toHaveBeenCalled();
    expect(screen.getByText(/Po przejęciu ta osoba nie wyśle odpowiedzi/)).toBeTruthy();
    fake.bridge.claimTask.mockResolvedValue({ ok: true, value: MINE });
    await userEvent.click(screen.getByRole("button", { name: "Przejmij" }));
    expect(fake.bridge.claimTask).toHaveBeenCalledWith("t1", "u2");
    await waitFor(() => expect((screen.getByRole("button", { name: "Zatwierdź" }) as HTMLButtonElement).disabled).toBe(false));
  });

  it("shows who was faster when the task is taken meanwhile and keeps the typed text", async () => {
    const fake = await open(TASK);
    await userEvent.type(screen.getByRole("textbox"), "Moje uwagi");
    fake.bridge.getTask.mockResolvedValue({ ok: true, value: { ...TASK, claim: OTHER } });
    fake.bridge.decideTask.mockResolvedValue(claimed);
    await userEvent.click(screen.getByRole("button", { name: "Zatwierdź" }));
    expect(await screen.findByText("Zadanie ma teraz: Jan Testowy. Twój tekst zostaje na ekranie.")).toBeTruthy();
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("Moje uwagi");
  });

  it("says the task was closed meanwhile and keeps the text to copy", async () => {
    const fake = await open(TASK);
    await userEvent.type(screen.getByRole("textbox"), "Moje uwagi");
    fake.bridge.getTask.mockResolvedValue({ ok: true, value: { ...TASK, status: "done" } });
    fake.bridge.decideTask.mockResolvedValue({ ok: false, error: { code: "server.message", params: { message: "x", code: "human.closed" } } });
    await userEvent.click(screen.getByRole("button", { name: "Zatwierdź" }));
    expect(await screen.findByText(/zamknięto w międzyczasie/)).toBeTruthy();
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toBe("Moje uwagi");
    expect(screen.queryByRole("button", { name: "Zatwierdź" })).toBeNull();
  });

  it("extends only the own claim while the task stays open", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fake = await open({ ...TASK, claim: MINE });
    await act(() => vi.advanceTimersByTimeAsync(CLAIM_BEAT_MS));
    expect(fake.bridge.claimTask).toHaveBeenCalledTimes(1);
    // released elsewhere: asking again must not take it back
    fake.bridge.getTask.mockResolvedValue({ ok: true, value: TASK });
    await act(() => vi.advanceTimersByTimeAsync(CLAIM_BEAT_MS));
    expect(fake.bridge.claimTask).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Biorę to" })).toBeTruthy();
    // a long time without the pointer or a key: the claim is left to lapse
    fake.bridge.getTask.mockResolvedValue({ ok: true, value: { ...TASK, claim: MINE } });
    await act(() => vi.advanceTimersByTimeAsync(15 * CLAIM_BEAT_MS));
    const after = fake.bridge.claimTask.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(2 * CLAIM_BEAT_MS));
    expect(fake.bridge.claimTask.mock.calls.length).toBe(after);
  });

  it("keeps the claim with renew, which never takes a released task", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fake = await open({ ...TASK, shared: true, claim: MINE });
    fake.bridge.renewTask.mockResolvedValue({ ok: true, value: MINE });
    await act(() => vi.advanceTimersByTimeAsync(CLAIM_BEAT_MS));
    expect(fake.bridge.renewTask).toHaveBeenCalledWith("t1");
    expect(fake.bridge.claimTask).not.toHaveBeenCalled();
  });

  it("does not offer to take a task only one person can decide", async () => {
    await open({ ...TASK, shared: false });
    expect(screen.queryByRole("button", { name: "Biorę to" })).toBeNull();
  });

  it("shows nothing about claims with an older XBPM", async () => {
    const old: TaskDetail = { ...TASK };
    delete old.claim;
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fake = await open(old);
    expect(screen.queryByRole("button", { name: "Biorę to" })).toBeNull();
    const asked = fake.bridge.getTask.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(3 * CLAIM_BEAT_MS));
    expect(fake.bridge.getTask.mock.calls.length).toBe(asked);
  });
});
