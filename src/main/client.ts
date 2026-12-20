import type { Account, AttachmentRef, ChannelProcess, OpenTask, RunBrief, RunDetail, TaskDecision, TaskDetail } from "@shared/types";
import { AppError, serverMessage } from "./errors";
import { apiBase, refresh, revoke, type FetchFn, type Metadata, type Tokens } from "./oauth";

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

/**
 * XBPM external API (`/api/ext/v1`) on behalf of the signed in person. The access token stays in memory only.
 * XBPM rotates the refresh token and treats a reused one as theft (the grant is removed), so only one renewal
 * runs at a time and every caller waits for it.
 */
export class XbpmClient {
  private access: { token: string; expiresAt: number } | null = null;
  private renewing: Promise<string> | null = null;
  private readonly base: string;

  constructor(
    readonly meta: Metadata,
    private readonly vault: TokenVault,
    private readonly fetchFn: FetchFn = fetch,
    private readonly now: () => number = Date.now,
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
    this.renewing ??= (async () => {
      const current = this.vault.load();
      if (!current) throw new AppError("signedOut");
      try {
        const tokens = await refresh(this.meta, current, this.fetchFn);
        this.accept(tokens);
        return tokens.access_token;
      } catch (err) {
        if (err instanceof AppError && err.code === "signedOut") this.forget();
        throw err;
      }
    })().finally(() => {
      this.renewing = null;
    });
    return this.renewing;
  }

  private forget(): void {
    this.access = null;
    this.vault.save(null);
  }

  private async send(method: string, path: string, body: unknown, token: string, form?: FormData): Promise<Response> {
    try {
      return await this.fetchFn(`${this.base}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: form || path.startsWith("/files/") ? "*/*" : "application/json",
          // a form sets its own Content-Type with the boundary
          ...(body === undefined || form ? {} : { "Content-Type": "application/json" }),
        },
        body: form ?? (body === undefined ? undefined : JSON.stringify(body)),
        signal: AbortSignal.timeout(form ? 120_000 : 30_000),
      });
    } catch {
      throw new AppError("network", { server: new URL(this.base).host });
    }
  }

  async request<T>(method: string, path: string, body?: unknown, form?: FormData): Promise<T> {
    return (await this.exec(method, path, body, form)).json() as Promise<T>;
  }

  private async exec(method: string, path: string, body?: unknown, form?: FormData): Promise<Response> {
    let res = await this.send(method, path, body, await this.token(), form);
    if (res.status === 401) {
      // the access token was refused (consent taken back, password changed): one renewal decides
      this.access = null;
      res = await this.send(method, path, body, await this.renew(), form);
      if (res.status === 401) {
        this.forget();
        throw new AppError("signedOut");
      }
    }
    if (!res.ok) {
      const err = await serverMessage(res);
      // the consent lacks the scope (signed in before the app asked for it): signing in again fixes it
      if (res.status === 403 && err?.code === "ext.scope") throw new AppError("scope");
      if (err?.message) throw new AppError("server.message", { message: err.message });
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

  run(id: string): Promise<RunDetail> {
    return this.request<RunDetail>("GET", `/runs/${encodeURIComponent(id)}`);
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

  /** Sign out: XBPM forgets the refresh token, the app forgets both tokens. */
  async signOut(): Promise<void> {
    const current = this.vault.load();
    this.forget();
    if (current) await revoke(this.meta, current, this.fetchFn);
  }
}
