import type { Chat, ChatEvent, ChatMessage } from "@shared/types";
import { TERMINAL } from "@shared/types";
import { parseEvents, type StreamClient } from "./taskstream";

/** What the watcher needs from XBPM: the stream of an answer and the chat (when the stream does not pass). */
export interface ChatClient extends StreamClient {
  chat(id: string): Promise<Chat>;
}

export interface ChatStreamOptions {
  /** How often to ask for the chat when the stream does not work (a bridge or a proxy that buffers). */
  pollMs?: number;
  /** Give up asking after this many tries (the answer then shows when the chat is opened again). */
  maxPolls?: number;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Answers of agents on their way to the chat windows. XBPM streams the answer (`text` pieces, `tool` names and
 * `done` with the whole message), the windows get the same as `ChatEvent`. When the stream does not pass (the
 * bridge buffers responses) or breaks, the watcher asks for the chat until the answer is complete.
 */
export class ChatStreams {
  private readonly running = new Map<string, AbortController>();
  private readonly pollMs: number;
  private readonly maxPolls: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(
    private readonly client: () => Promise<ChatClient | null>,
    private readonly emit: (event: ChatEvent) => void,
    opts: ChatStreamOptions = {},
  ) {
    this.pollMs = opts.pollMs ?? 2_000;
    this.maxPolls = opts.maxPolls ?? 900;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /** Follows one answer. A second call for the same answer does nothing. Resolves when the answer is done. */
  watch(chatId: string, runId: string): Promise<void> {
    if (this.running.has(runId)) return Promise.resolve();
    const abort = new AbortController();
    this.running.set(runId, abort);
    return this.follow(chatId, runId, abort.signal).finally(() => {
      if (this.running.get(runId) === abort) this.running.delete(runId);
    });
  }

  watching(runId: string): boolean {
    return this.running.has(runId);
  }

  /** Signed out or quitting: every stream is closed. */
  stopAll(): void {
    for (const abort of this.running.values()) abort.abort();
    this.running.clear();
  }

  private async follow(chatId: string, runId: string, signal: AbortSignal): Promise<void> {
    const client = await this.client();
    if (!client || signal.aborted) return;
    try {
      const path = `/conversations/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(runId)}/events`;
      const res = await client.openStream(path, signal);
      if (res.ok && res.body) {
        const done = await this.read(chatId, runId, res.body, signal);
        if (done || signal.aborted) return;
      }
    } catch {
      if (signal.aborted) return;
      // a broken stream: the chat itself tells when the answer is complete
    }
    await this.poll(client, chatId, runId, signal);
  }

  /** Reads the stream. True when the answer arrived whole (or the consent was taken back). */
  private async read(chatId: string, runId: string, body: ReadableStream<Uint8Array>, signal: AbortSignal): Promise<boolean> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      if (signal.aborted) return true;
      const { done, value } = await reader.read();
      if (done) return false;
      buffer += decoder.decode(value, { stream: true });
      const parsed = parseEvents(buffer);
      buffer = parsed.rest;
      for (const e of parsed.events) {
        const data = parse(e.data);
        if (e.name === "text" && typeof data.text === "string") this.emit({ chatId, runId, kind: "text", text: data.text });
        else if (e.name === "tool" && typeof data.name === "string") this.emit({ chatId, runId, kind: "tool", name: data.name });
        else if (e.name === "done" && typeof data.id === "string") {
          this.emit({ chatId, runId, kind: "done", message: data as unknown as ChatMessage });
          return true;
        } else if (e.name === "revoked") {
          this.emit({ chatId, runId, kind: "lost" });
          return true;
        }
      }
    }
  }

  private async poll(client: ChatClient, chatId: string, runId: string, signal: AbortSignal): Promise<void> {
    for (let i = 0; i < this.maxPolls && !signal.aborted; i++) {
      try {
        const chat = await client.chat(chatId);
        const message = chat.messages.find((m) => m.id === runId);
        if (!message) break;
        if (TERMINAL.has(message.status)) {
          if (!signal.aborted) this.emit({ chatId, runId, kind: "done", message });
          return;
        }
      } catch {
        // a network hiccup: try again
      }
      await this.sleep(this.pollMs);
    }
    if (!signal.aborted) this.emit({ chatId, runId, kind: "lost" });
  }
}

function parse(raw: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
