import { describe, expect, it, vi } from "vitest";
import type { Chat, ChatEvent, ChatMessage } from "@shared/types";
import { ChatStreams, type ChatClient } from "../chats";
import { XbpmClient, type TokenVault } from "../client";
import type { Metadata } from "../oauth";

const enc = new TextEncoder();

function message(patch: Partial<ChatMessage> = {}): ChatMessage {
  return { id: "r1", status: "running", text: "Cześć", attachments: [], answer: "", error: null, created_at: null, finished_at: null, ...patch };
}

function chat(messages: ChatMessage[]): Chat {
  return {
    id: "c1",
    agent_id: "a1",
    agent_name: "Doradca",
    title: "Cześć",
    favorite: false,
    tags: [],
    created_at: "",
    updated_at: "",
    agent: { id: "a1", name: "Doradca", role: "", description: "", avatar: { color: "blue", variant: 0 }, folder: null },
    messages,
    active_run_id: null,
    can_attach: false,
  };
}

function streamOf(text: string): Response {
  return new Response(
    new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(enc.encode(text));
        c.close();
      },
    }),
    { status: 200 },
  );
}

describe("ChatStreams", () => {
  it("passes text, tools and the whole message from the stream of an answer", async () => {
    const events: ChatEvent[] = [];
    const paths: string[] = [];
    const done = message({ status: "succeeded", answer: "Dzień dobry" });
    const client: ChatClient = {
      openStream: async (path) => {
        paths.push(path);
        return streamOf(
          `event: ready\ndata: {}\n\nevent: text\ndata: {"text":"Dzień "}\n\nevent: tool\ndata: {"name":"knowledge_search"}\n\nevent: text\ndata: {"text":"dobry"}\n\nevent: done\ndata: ${JSON.stringify(done)}\n\n`,
        );
      },
      chat: vi.fn(),
    };
    const streams = new ChatStreams(async () => client, (e) => events.push(e));
    await streams.watch("c1", "r1");
    expect(paths).toEqual(["/conversations/c1/messages/r1/events"]);
    expect(events).toEqual([
      { chatId: "c1", runId: "r1", kind: "text", text: "Dzień " },
      { chatId: "c1", runId: "r1", kind: "tool", name: "knowledge_search" },
      { chatId: "c1", runId: "r1", kind: "text", text: "dobry" },
      { chatId: "c1", runId: "r1", kind: "done", message: done },
    ]);
    expect(client.chat).not.toHaveBeenCalled();
    expect(streams.watching("r1")).toBe(false);
  });

  it("asks for the chat when the stream does not pass (a bridge) until the answer is complete", async () => {
    const events: ChatEvent[] = [];
    const answers = [chat([message()]), chat([message({ status: "succeeded", answer: "Gotowe" })])];
    const client: ChatClient = {
      openStream: async () => new Response("", { status: 404 }),
      chat: vi.fn(async () => answers.shift() ?? chat([])),
    };
    const streams = new ChatStreams(async () => client, (e) => events.push(e), { sleep: async () => {} });
    await streams.watch("c1", "r1");
    expect(client.chat).toHaveBeenCalledTimes(2);
    expect(events).toEqual([{ chatId: "c1", runId: "r1", kind: "done", message: message({ status: "succeeded", answer: "Gotowe" }) }]);
  });

  it("tells the window when the consent was taken back or the answer could not be followed", async () => {
    const events: ChatEvent[] = [];
    const revoked: ChatClient = { openStream: async () => streamOf("event: revoked\ndata: {}\n\n"), chat: vi.fn() };
    await new ChatStreams(async () => revoked, (e) => events.push(e)).watch("c1", "r1");
    const broken: ChatClient = { openStream: async () => Promise.reject(new Error("network")), chat: async () => Promise.reject(new Error("network")) };
    await new ChatStreams(async () => broken, (e) => events.push(e), { sleep: async () => {}, maxPolls: 2 }).watch("c1", "r2");
    expect(events).toEqual([
      { chatId: "c1", runId: "r1", kind: "lost" },
      { chatId: "c1", runId: "r2", kind: "lost" },
    ]);
  });

  it("follows one answer once and stops when signed out", async () => {
    let release!: () => void;
    const client: ChatClient = {
      openStream: (_path, signal) =>
        new Promise<Response>((resolve, reject) => {
          release = () => resolve(streamOf(""));
          signal.addEventListener("abort", () => reject(new Error("aborted")));
        }),
      chat: vi.fn(),
    };
    const events: ChatEvent[] = [];
    const streams = new ChatStreams(async () => client, (e) => events.push(e));
    const first = streams.watch("c1", "r1");
    await streams.watch("c1", "r1");
    await new Promise((r) => setTimeout(r, 5));
    expect(streams.watching("r1")).toBe(true);
    streams.stopAll();
    await first;
    expect(release).toBeTypeOf("function");
    expect(events).toEqual([]);
    expect(client.chat).not.toHaveBeenCalled();
  });
});

describe("XbpmClient chats", () => {
  const META: Metadata = {
    issuer: "https://x.example.com",
    authorization_endpoint: "https://x.example.com/oauth/authorize",
    token_endpoint: "https://x.example.com/api/ext/oauth/token",
  };
  const vault: TokenVault = { load: () => "r0", save: () => {} };

  it("asks for agents and chats page by page, with the search and the agent", async () => {
    const calls: string[] = [];
    const fetchFn = vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/oauth/token")) return new Response(JSON.stringify({ access_token: "a", refresh_token: "r1", expires_in: 900 }), { status: 200 });
      calls.push(`${init?.method ?? "GET"} ${url.replace("https://x.example.com/api/ext/v1", "")} ${init?.body ?? ""}`.trim());
      return new Response(JSON.stringify({ items: [], total: 0, id: "x" }), { status: 200 });
    });
    const client = new XbpmClient(META, vault, fetchFn as unknown as typeof fetch);
    await client.agents("umowy", 50);
    await client.chats({ agentId: "a1", q: "", favorite: true, offset: 30 });
    await client.startChat("a1");
    await client.sendMessage("c1", "Cześć", ["f1"]);
    await client.cancelChat("c1");
    await client.updateChat("c1", { favorite: true });
    expect(calls).toEqual([
      "GET /agents?q=umowy&offset=50&limit=50",
      "GET /conversations?q=&offset=30&limit=30&agent_id=a1&favorite=true",
      "POST /agents/a1/conversations {}",
      'POST /conversations/c1/messages {"text":"Cześć","files":["f1"]}',
      "POST /conversations/c1/cancel {}",
      'PATCH /conversations/c1 {"favorite":true}',
    ]);
  });
});
