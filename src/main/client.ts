import type { Account, AttachmentRef, ChannelProcess, Chat, ChatAgent, ChatBrief, ChatMessage, ChatQuery, OpenTask, Page, Pilot, PilotActivity, PilotBrief, PilotPress, RunBrief, RunDetail, RunKnowledge, TaskClaim, TaskDecision, TaskDetail } from "@shared/types";
import { AppError, serverMessage } from "./errors";
import { CLIENT_ID, apiBase, refresh, revoke, type FetchFn, type Metadata, type Tokens } from "./oauthCore";

/** Where the refresh token lives (the system store in the app, memory in tests). */
export interface TokenVault {
  load(): string | null;
  save(token: string | null): void;
}

export interface StartBody {
  process_id: string;
  text: string;
  values: Record<string, unknown>;
  /** Ids of files uploaded with `upload`. */
  files?: string[];
}

/** A file read from the computer, on its way to XBPM. */
export interface UploadFile {
  name: string;
  type: string;
  data: Uint8Array;
}

/** Renew the access token this long before it expires. */
const EARLY_MS = 60_000;
/** A press may wait for a slow tool on the server. */
const PRESS_TIMEOUT_MS = 180_000;
const PILOT = "/addons/pilot";

/**
 * XBPM external API (`/api/ext/v1`) on behalf of the signed in person. The access token stays in memory only.
 * XBPM rotates the refresh token and treats a reused one as theft (the grant is removed), so only one renewal
 * runs at a time and every caller waits for it.
 */
export class XbpmClient {
  private access: { token: string; expiresAt: number } | null = null;
  private renewing: Promise<string> | null = null;
  /** Language of the app (`pl`, `en`), sent with each request. */
  language = "";
  private readonly base: string;

  constructor(
    readonly meta: Metadata,
    private readonly vault: TokenVault,
    private readonly fetchFn: FetchFn = fetch,
    private readonly now: () => number = Date.now,
    /** OAuth client of this build (the browser app has its own). */
    private readonly clientId: string = CLIENT_ID,
    /** Runs a renewal alone: in the browser several tabs share one refresh token, and XBPM treats a reused one as theft. */
    private readonly exclusive: <T>(job: () => Promise<T>) => Promise<T> = (job) => job(),
  ) {
    this.base = `${apiBase(meta)}/api/ext/v1`;
  }

  get signedIn(): boolean {
    return this.vault.load() !== null;
  }

  accept(tokens: Tokens): void {
    this.vault.save(tokens.refresh_token);
    this.access = { token: tokens.access_token, expiresAt: this.now() + tokens.expires_in * 1000 };
  }

  private async token(): Promise<string> {
    if (this.access && this.access.expiresAt - EARLY_MS > this.now()) return this.access.token;
    return this.renew();
  }

  private renew(): Promise<string> {
    this.renewing ??= this.exclusive(async () => {
      // another tab may have renewed meanwhile: the latest token is the one in the vault
      const current = this.vault.load();
      if (!current) throw new AppError("signedOut");
      try {
        const tokens = await refresh(this.meta, current, this.fetchFn, this.clientId);
        this.accept(tokens);
        return tokens.access_token;
      } catch (err) {
        if (err instanceof AppError && err.code === "signedOut") this.forget();
        throw err;
      }
    }).finally(() => {
      this.renewing = null;
    });
    return this.renewing;
  }

  private forget(): void {
    this.access = null;
    this.vault.save(null);
  }

  private async send(method: string, path: string, body: unknown, token: string, form?: FormData, timeout?: number): Promise<Response> {
    try {
      return await this.fetchFn(`${this.base}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          // XBPM words some of its errors in the language of the app
          ...(this.language ? { "Accept-Language": this.language } : {}),
          Accept: form || path.startsWith("/files/") ? "*/*" : "application/json",
          // a form sets its own Content-Type with the boundary
          ...(body === undefined || form ? {} : { "Content-Type": "application/json" }),
        },
        body: form ?? (body === undefined ? undefined : JSON.stringify(body)),
        signal: AbortSignal.timeout(timeout ?? (form ? 120_000 : 30_000)),
      });
    } catch {
      throw new AppError("network", { server: new URL(this.base).host });
    }
  }

  async request<T>(method: string, path: string, body?: unknown, form?: FormData, timeout?: number): Promise<T> {
    return (await this.exec(method, path, body, form, timeout)).json() as Promise<T>;
  }

  private async exec(method: string, path: string, body?: unknown, form?: FormData, timeout?: number): Promise<Response> {
    let res = await this.send(method, path, body, await this.token(), form, timeout);
    if (res.status === 401) {
      // the access token was refused (consent taken back, password changed): one renewal decides
      this.access = null;
      res = await this.send(method, path, body, await this.renew(), form, timeout);
      if (res.status === 401) {
        this.forget();
        throw new AppError("signedOut");
      }
    }
    if (!res.ok) {
      const err = await serverMessage(res);
      // the consent lacks the scope (signed in before the app asked for it): signing in again fixes it
      if (res.status === 403 && err?.code === "ext.scope") throw new AppError("scope");
      if (err?.message) throw new AppError("server.message", { message: err.message, ...(err.code ? { code: err.code } : {}) });
      throw new AppError("http", { status: String(res.status) });
    }
    return res;
  }

  me(): Promise<Account> {
    return this.request<Account>("GET", "/me");
  }

  async processes(): Promise<ChannelProcess[]> {
    return (await this.request<{ items: ChannelProcess[] }>("GET", "/processes")).items;
  }

  start(body: StartBody): Promise<RunBrief> {
    return this.request<RunBrief>("POST", "/runs", body);
  }

  /** Null on an older XBPM or bridge (no such address there) and for a run that is gone. */
  async runKnowledge(id: string): Promise<RunKnowledge | null> {
    try {
      return await this.request<RunKnowledge>("GET", `/runs/${encodeURIComponent(id)}/knowledge`);
    } catch (err) {
      if (err instanceof AppError && (err.code === "http" || err.code === "server.message")) return null;
      throw err;
    }
  }

  run(id: string): Promise<RunDetail> {
    return this.request<RunDetail>("GET", `/runs/${encodeURIComponent(id)}`);
  }

  /** A file of the result of a run (`id` from `artifacts`). */
  async runFile(runId: string, artifactId: string): Promise<Uint8Array> {
    const res = await this.exec("GET", `/runs/${encodeURIComponent(runId)}/artifacts/${encodeURIComponent(artifactId)}`, undefined, undefined, 120_000);
    return new Uint8Array(await res.arrayBuffer());
  }

  /** Open tasks the person decides in XBPM, newest first. */
  async tasks(): Promise<OpenTask[]> {
    return (await this.request<{ items: OpenTask[] }>("GET", "/tasks")).items;
  }

  /** The stream of changes of the open tasks (SSE). The caller aborts it with the signal. */
  async openStream(path: string, signal: AbortSignal): Promise<Response> {
    const open = (token: string) =>
      this.fetchFn(`${this.base}${path}`, { headers: { Authorization: `Bearer ${token}`, Accept: "text/event-stream" }, signal });
    let res = await open(await this.token());
    if (res.status === 401) {
      this.access = null;
      res = await open(await this.renew());
    }
    return res;
  }

  /** One task with its content in Markdown (needs the tasks feature turned on in XBPM). */
  task(id: string): Promise<TaskDetail> {
    return this.request<TaskDetail>("GET", `/tasks/${encodeURIComponent(id)}`);
  }

  /** Approve, reject or answer a task. */
  async decide(id: string, body: TaskDecision): Promise<void> {
    await this.request<unknown>("POST", `/tasks/${encodeURIComponent(id)}/decision`, body);
  }

  /** "I'll take it". Calling it again keeps the task, `takeFrom` takes it over from that person. */
  async claim(id: string, takeFrom?: string): Promise<TaskClaim | null> {
    const body = takeFrom ? { take_from: takeFrom } : {};
    return (await this.request<{ claim: TaskClaim | null }>("POST", `/tasks/${encodeURIComponent(id)}/claim`, body)).claim;
  }

  /** Keeps the own claim while the task is open. Never takes a task again (released, taken over). */
  async renewClaim(id: string): Promise<TaskClaim | null> {
    return (await this.request<{ claim: TaskClaim | null }>("POST", `/tasks/${encodeURIComponent(id)}/claim/renew`, {})).claim;
  }

  /** Gives the task back (only one's own). */
  async release(id: string): Promise<TaskClaim | null> {
    return (await this.request<{ claim: TaskClaim | null }>("DELETE", `/tasks/${encodeURIComponent(id)}/claim`)).claim;
  }

  /** A file for the prompt of a run (needs the files feature turned on in XBPM). */
  upload(file: UploadFile): Promise<AttachmentRef> {
    const form = new FormData();
    form.append("file", new Blob([file.data as unknown as ArrayBuffer], { type: file.type || "application/octet-stream" }), file.name);
    return this.request<AttachmentRef>("POST", "/files", undefined, form);
  }

  /** An image of a task, by the XBPM path `/api/ext/v1/files/<id>`. */
  async asset(path: string): Promise<{ type: string; bytes: Uint8Array }> {
    const res = await this.exec("GET", path.replace(/^\/api\/ext\/v1/, ""));
    return { type: (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase(), bytes: new Uint8Array(await res.arrayBuffer()) };
  }

  // --- chats with agents (needs the agents feature turned on in XBPM) ------------------------------------

  /** Agents the person may chat with in the app, one page. */
  agents(q: string, offset: number, limit = 50): Promise<Page<ChatAgent>> {
    const query = new URLSearchParams({ q, offset: String(offset), limit: String(limit) });
    return this.request<Page<ChatAgent>>("GET", `/agents?${query.toString()}`);
  }

  /** Chats of the person, with one agent or with all of them, newest first. */
  chats(query: ChatQuery, limit = 30): Promise<Page<ChatBrief>> {
    const params = new URLSearchParams({ q: query.q ?? "", offset: String(query.offset ?? 0), limit: String(limit) });
    if (query.agentId) params.set("agent_id", query.agentId);
    if (query.favorite) params.set("favorite", "true");
    return this.request<Page<ChatBrief>>("GET", `/conversations?${params.toString()}`);
  }

  startChat(agentId: string): Promise<Chat> {
    return this.request<Chat>("POST", `/agents/${encodeURIComponent(agentId)}/conversations`, {});
  }

  chat(id: string): Promise<Chat> {
    return this.request<Chat>("GET", `/conversations/${encodeURIComponent(id)}`);
  }

  sendMessage(chatId: string, text: string, files: string[]): Promise<ChatMessage> {
    return this.request<ChatMessage>("POST", `/conversations/${encodeURIComponent(chatId)}/messages`, { text, files });
  }

  async cancelChat(chatId: string): Promise<void> {
    await this.request<unknown>("POST", `/conversations/${encodeURIComponent(chatId)}/cancel`, {});
  }

  updateChat(chatId: string, patch: { title?: string; favorite?: boolean }): Promise<ChatBrief> {
    return this.request<ChatBrief>("PATCH", `/conversations/${encodeURIComponent(chatId)}`, patch);
  }

  async deleteChat(chatId: string): Promise<void> {
    await this.exec("DELETE", `/conversations/${encodeURIComponent(chatId)}`);
  }

  // --- remotes of the Pilot add-on (needs the pilot feature) ----------------------------------------------

  pilots(q: string, offset: number, limit = 50): Promise<Page<PilotBrief>> {
    const query = new URLSearchParams({ q, offset: String(offset), limit: String(limit) });
    return this.request<Page<PilotBrief>>("GET", `${PILOT}/pilots?${query.toString()}`);
  }

  pilot(id: string): Promise<Pilot> {
    return this.request<Pilot>("GET", `${PILOT}/pilots/${encodeURIComponent(id)}`);
  }

  pressPilot(id: string, elementId: string, seen: string): Promise<PilotPress> {
    return this.request<PilotPress>("POST", `${PILOT}/pilots/${encodeURIComponent(id)}/press`, { element_id: elementId, seen }, undefined, PRESS_TIMEOUT_MS);
  }

  pilotActivity(kind: "process" | "agent", runId: string): Promise<PilotActivity> {
    return this.request<PilotActivity>("GET", `${PILOT}/activity/${kind}/${encodeURIComponent(runId)}`);
  }

  /** Sign out: XBPM forgets the refresh token, the app forgets both tokens. */
  async signOut(): Promise<void> {
    const current = this.vault.load();
    this.forget();
    if (current) await revoke(this.meta, current, this.fetchFn, this.clientId);
  }
}
