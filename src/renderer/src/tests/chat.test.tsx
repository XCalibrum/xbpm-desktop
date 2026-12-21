// @vitest-environment jsdom
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { Chat, ChatAgent, ChatMessage } from "@shared/types";
import { App } from "../App";
import { agentLine } from "../Agents";
import { chatTarget } from "../ChatWindow";
import { installBridge, makeState } from "./fakeBridge";

const AGENT: ChatAgent = { id: "a1", name: "Doradca umów", role: "Prawnik", description: "Czyta umowy", avatar: { color: "teal", variant: 0 }, folder: "Prawo" };
const ON = { tasks: false, files: false, agents: true };

function msg(patch: Partial<ChatMessage> = {}): ChatMessage {
  return { id: "r1", status: "queued", text: "Sprawdź umowę", attachments: [], answer: "", error: null, created_at: "2026-12-20T10:00:00Z", finished_at: null, ...patch };
}

function chat(patch: Partial<Chat> = {}): Chat {
  return {
    id: "c1",
    agent_id: "a1",
    agent_name: AGENT.name,
    title: "Nowa rozmowa",
    favorite: false,
    tags: [],
    created_at: "2026-12-20T10:00:00Z",
    updated_at: "2026-12-20T10:00:00Z",
    agent: AGENT,
    messages: [],
    active_run_id: null,
    can_attach: false,
    ...patch,
  };
}

describe("agents in the panel", () => {
  it("shows the Agents tab only when the administrator turned chats on", async () => {
    installBridge(makeState());
    const { unmount } = render(<App view="octopus" />);
    await screen.findByRole("list", { name: "Procesy" });
    expect(screen.queryByRole("button", { name: "Agenci" })).not.toBeInTheDocument();
    unmount();
    installBridge(makeState({ features: ON }));
    render(<App view="octopus" />);
    expect(await screen.findByRole("button", { name: "Agenci" })).toBeInTheDocument();
  });

  it("lists and searches agents in XBPM, more on demand, and opens the chat window of the clicked one", async () => {
    const fake = installBridge(makeState({ features: ON }));
    fake.bridge.listAgents.mockImplementation(async (q: string, offset: number) => ({
      ok: true,
      value: offset ? { items: [{ ...AGENT, id: "a2", name: "Analityk" }], total: 2 } : { items: q ? [AGENT] : [AGENT], total: q ? 1 : 2 },
    }));
    const user = userEvent.setup();
    render(<App view="octopus" />);
    await user.click(await screen.findByRole("button", { name: "Agenci" }));
    const list = await screen.findByRole("list", { name: "Agenci" });
    expect(await within(list).findByText("Doradca umów")).toBeInTheDocument();
    expect(within(list).getByText("Prawo · Prawnik · Czyta umowy")).toBeInTheDocument();
    await user.click(within(list).getByRole("button", { name: "Pokaż więcej" }));
    expect(await within(list).findByText("Analityk")).toBeInTheDocument();
    await user.type(screen.getByRole("searchbox", { name: "Szukaj agenta" }), "umow");
    await waitFor(() => expect(fake.bridge.listAgents).toHaveBeenLastCalledWith("umow", 0));
    await user.click(await within(list).findByRole("button", { name: /Doradca umów/ }));
    expect(fake.bridge.openChat).toHaveBeenCalledWith("a1", "Doradca umów");
  });

  it("builds the line under the name from the folder, role and description", () => {
    expect(agentLine({ ...AGENT, folder: null, description: "" })).toBe("Prawnik");
  });
});

describe("chat window", () => {
  it("reads the agent from the address of the window", () => {
    expect(chatTarget("chat?agent=a1&name=Doradca%20um%C3%B3w")).toEqual({ agentId: "a1", name: "Doradca umów" });
  });

  it("starts a chat with the first message, shows the answer as it is written and the whole answer at the end", async () => {
    const fake = installBridge(makeState({ features: ON }));
    fake.bridge.startChat.mockResolvedValue({ ok: true, value: chat() });
    fake.bridge.sendChat.mockResolvedValue({ ok: true, value: msg() });
    const user = userEvent.setup();
    render(<App view="chat?agent=a1&name=Doradca%20um%C3%B3w" />);
    expect(await screen.findByRole("heading", { name: "Doradca umów" })).toBeInTheDocument();
    expect(document.title).toBe("XBPM: Doradca umów");
    await user.type(screen.getByRole("textbox", { name: "Wiadomość" }), "Sprawdź umowę{Enter}");
    await waitFor(() => expect(fake.bridge.sendChat).toHaveBeenCalledWith("c1", "Sprawdź umowę", []));
    expect(fake.bridge.startChat).toHaveBeenCalledWith("a1");
    const messages = screen.getByRole("list", { name: "Rozmowa z agentem" });
    expect(await within(messages).findByText("Sprawdź umowę")).toBeInTheDocument();
    // the first message names the chat
    expect(screen.getByRole("region", { name: "Doradca umów" }).querySelector(".chat-title p")).toHaveTextContent("Sprawdź umowę");
    expect(screen.getByText("Agent pracuje nad odpowiedzią")).toBeInTheDocument();
    act(() => {
      fake.chatEvent({ chatId: "c1", runId: "r1", kind: "tool", name: "knowledge_search" });
      fake.chatEvent({ chatId: "c1", runId: "r1", kind: "text", text: "**Umowa** jest" });
      fake.chatEvent({ chatId: "other", runId: "r9", kind: "text", text: "obca" });
    });
    expect(await screen.findByText("Umowa")).toBeInTheDocument();
    expect(screen.getByText("Używa narzędzia: knowledge_search")).toBeInTheDocument();
    expect(screen.queryByText("obca")).not.toBeInTheDocument();
    // while the agent writes the button stops it
    await user.click(screen.getByRole("button", { name: /Przerwij/ }));
    expect(fake.bridge.cancelChat).toHaveBeenCalledWith("c1");
    act(() => fake.chatEvent({ chatId: "c1", runId: "r1", kind: "done", message: msg({ status: "succeeded", answer: "Umowa jest **w porządku**." }) }));
    expect(await screen.findByText("w porządku")).toBeInTheDocument();
    expect(screen.queryByText("Agent pracuje nad odpowiedzią")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Wyślij/ })).toBeDisabled();
  });

  it("stars a chat, opens an earlier one from the history and follows its answer", async () => {
    const fake = installBridge(makeState({ features: ON }));
    const earlier = chat({ id: "c2", title: "Umowa najmu", favorite: true, messages: [msg({ id: "r5", status: "succeeded", answer: "Najem do końca roku." }), msg({ id: "r6", text: "A kaucja?", status: "running" })], active_run_id: "r6" });
    fake.bridge.listChats.mockResolvedValue({ ok: true, value: { items: [earlier], total: 1 } });
    fake.bridge.getChat.mockResolvedValue({ ok: true, value: earlier });
    fake.bridge.updateChat.mockResolvedValue({ ok: true, value: { ...earlier, favorite: false } });
    const user = userEvent.setup();
    render(<App view="chat?agent=a1&name=Doradca" />);
    await user.click(await screen.findByRole("button", { name: /Historia rozmów/ }));
    await waitFor(() => expect(fake.bridge.listChats).toHaveBeenCalledWith({ agentId: "a1", q: "", favorite: false, offset: 0 }));
    await user.click(screen.getByRole("checkbox", { name: "Tylko z gwiazdką" }));
    await waitFor(() => expect(fake.bridge.listChats).toHaveBeenLastCalledWith({ agentId: "a1", q: "", favorite: true, offset: 0 }));
    await user.click(await screen.findByRole("button", { name: /Umowa najmu/ }));
    expect(fake.bridge.getChat).toHaveBeenCalledWith("c2");
    expect(await screen.findByText("Najem do końca roku.")).toBeInTheDocument();
    expect(screen.getByText("A kaucja?")).toBeInTheDocument();
    expect(screen.getByText("Agent pracuje nad odpowiedzią")).toBeInTheDocument();
    act(() => fake.chatEvent({ chatId: "c2", runId: "r6", kind: "text", text: "Kaucja wynosi 2 czynsze." }));
    expect(await screen.findByText("Kaucja wynosi 2 czynsze.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Usuń gwiazdkę" }));
    expect(fake.bridge.updateChat).toHaveBeenCalledWith("c2", { favorite: false });
    expect(await screen.findByRole("button", { name: "Oznacz gwiazdką" })).toBeInTheDocument();
    // a new chat clears the window
    await user.click(screen.getByRole("button", { name: /Nowa rozmowa/ }));
    expect(screen.queryByText("A kaucja?")).not.toBeInTheDocument();
    expect(screen.getByText("Napisz pierwszą wiadomość.")).toBeInTheDocument();
  });

  it("says what went wrong when XBPM refuses", async () => {
    const fake = installBridge(makeState({ features: ON }));
    fake.bridge.startChat.mockResolvedValue({ ok: false, error: { code: "agentsOff" } });
    const user = userEvent.setup();
    render(<App view="chat?agent=a1&name=Doradca" />);
    await user.type(await screen.findByRole("textbox", { name: "Wiadomość" }), "Hej{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("Administrator nie włączył rozmów z agentami w aplikacji.");
    expect(fake.bridge.sendChat).not.toHaveBeenCalled();
  });
});
