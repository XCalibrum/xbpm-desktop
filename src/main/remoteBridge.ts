import type { PickedFile, SettingsPatch, UploadRequest, XbpmBridge } from "@shared/bridge";
import { matchLang, translate, type TextKey } from "@shared/i18n";
import {
  MAX_ATTACHMENT_BYTES,
  NO_FEATURES,
  type Account,
  type AppState,
  type AssetResult,
  type AttachmentRef,
  type ChannelProcess,
  type Chat,
  type ChatAgent,
  type ChatBrief,
  type ChatEvent,
  type ChatMessage,
  type ChatQuery,
  type Features,
  type HistoryEntry,
  type OpenTask,
  type Page,
  type Pilot,
  type PilotActivity,
  type PilotBrief,
  type PilotPress,
  type Result,
  type RunKnowledge,
  type Settings,
  type StartRequest,
  type TaskClaim,
  type TaskDecision,
  type TaskDetail,
  type TrackedRun,
} from "@shared/types";
import { MAX_ASSET_BYTES, isImageType, planAsset, toDataUri } from "./assets";
import { ChatStreams } from "./chats";
import { XbpmClient, type TokenVault } from "./client";
import { AppError, toBridge } from "./errors";
import { discover, type Metadata, type Tokens } from "./oauthCore";
import { RunTracker } from "./runs";
import { isRunLink } from "./server";
import { TaskWatcher } from "./tasks";

export const ok = <T>(value: T): Result<T> => ({ ok: true, value });
export const fail = (err: unknown): Result<never> => ({ ok: false, error: toBridge(err) });

const FEATURES_MS = 5 * 60_000;

/** A file chosen by the person, read only when it is small enough (a browser `File` fits as it is). */
export interface PickableFile {
  name: string;
  type: string;
  size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** What the shared bridge needs from the place it runs in (a browser page, the VS Code extension host). */
export interface BridgeHost {
  version: string;
  fetchFn: typeof fetch;
  /** OAuth client of this build. */
  clientId: string;
  settings: {
    get(): Settings;
    update(patch: Partial<Settings>): Settings;
    used(processId: string): unknown;
  };
  vault: TokenVault;
  history: {
    list(): HistoryEntry[];
    save(entry: HistoryEntry): void;
    remove(id: string): void;
    clear(): void;
    trim(): void;
  };
  /** Who is signed in, kept between starts. */
  account: { load(): Account | null; save(account: Account | null): void };
  /** Runs one renewal of the refresh token at a time across everything that shares it (tabs, windows). */
  exclusive<T>(job: () => Promise<T>): Promise<T>;
  /** Changes the screen inside the app (`tasks`, `settings`, `chat?agent=…`, empty for the panel). */
  go(hash: string): void;
  open(url: string): void;
  hasFocus(): boolean;
  copy(text: string): Promise<void>;
  pickFiles(): Promise<PickableFile[]>;
  notify(title: string, body: string, onClick: () => void): void;
  /** The permission for notifications, asked from a click (a browser requires it). */
  askToNotify?(): Promise<void>;
}

/**
 * `window.xbpm` without Electron: the same calls the desktop windows make, answered by the client, run tracker, task
 * watcher and chat streams of the desktop app. The browser app (`web/bridge.ts`) and the VS Code extension build on it
 * and add the sign in and their own surroundings. Nothing of the desktop is missing except what needs the operating
 * system (global shortcut, selection, tray, autostart, updates).
 */
export abstract class RemoteBridge implements XbpmBridge {
  abstract readonly platform: string;
  protected client: XbpmClient | null = null;
  protected account: Account | null = null;
  protected processes: ChannelProcess[] = [];
  protected featuresAt = 0;
  protected signing = false;
  protected readonly tracker: RunTracker;
  protected readonly tasks: TaskWatcher;
  protected readonly chats: ChatStreams;
  private taskTarget: string | null = null;
  private readonly stateCbs = new Set<(s: AppState) => void>();
  private readonly chatCbs = new Set<(e: ChatEvent) => void>();
  private readonly taskCbs = new Set<(id: string) => void>();

  constructor(private readonly host: BridgeHost) {
    // offline (or the server is restarting) the app still knows who is signed in, so it does not ask to sign in again
    this.account = host.vault.load() ? host.account.load() : null;
    this.tracker = new RunTracker(
      () => this.client,
      { changed: () => this.broadcast(), settled: (run) => this.settled(run) },
    );
    this.tasks = new TaskWatcher(() => this.taskSource(), {
      changed: () => this.broadcast(),
      arrived: (tasks, first) => this.tasksArrived(tasks, first),
    });
    this.chats = new ChatStreams(
      async () => this.client,
      (e) => this.chatCbs.forEach((cb) => cb(e)),
    );
  }

  /** The XBPM to talk to, null when none was given yet. */
  protected abstract serverAddress(): string | null;
  abstract signIn(server: string): Promise<Result<Account>>;

  protected hasToken(): boolean {
    return this.host.vault.load() !== null;
  }

  protected saveSettingsNow(patch: Partial<Settings>): void {
    this.host.settings.update(patch);
  }

  private get settings(): BridgeHost["settings"] {
    return this.host.settings;
  }

  private get log(): BridgeHost["history"] {
    return this.host.history;
  }

  // --- state ----------------------------------------------------------------------------------------------

  protected t(key: TextKey, params: Record<string, string | number> = {}): string {
    return translate(this.settings.get().lang, key, params);
  }

  protected features(): Features {
    return { ...NO_FEATURES, ...(this.account?.features ?? {}) };
  }

  protected state(): AppState {
    const tasks = this.tasks.list();
    return {
      settings: this.settings.get(),
      account: this.account,
      signingIn: this.signing,
      runs: this.tracker.list(),
      mode: "panel",
      selectionUnavailable: true,
      mouseUnavailable: true,
      version: this.host.version,
      update: null,
      selfUpdate: false,
      tasks: { status: this.tasks.status, count: tasks.length, stamp: tasks.map((t) => t.id).join(",") },
      features: this.features(),
    };
  }

  protected broadcast(): void {
    const state = this.state();
    this.stateCbs.forEach((cb) => cb(state));
  }

  getState = async (): Promise<AppState> => this.state();

  onState = (cb: (s: AppState) => void): (() => void) => {
    this.stateCbs.add(cb);
    return () => void this.stateCbs.delete(cb);
  };

  // --- account --------------------------------------------------------------------------------------------

  protected async ensureClient(): Promise<XbpmClient> {
    if (!this.host.vault.load()) throw new AppError("signedOut");
    if (this.client) return this.client;
    const server = this.serverAddress();
    if (!server) throw new AppError("signedOut");
    this.client = this.clientFor(await discover(server, this.host.fetchFn));
    return this.client;
  }

  protected clientFor(meta: Metadata): XbpmClient {
    return new XbpmClient(meta, this.host.vault, this.host.fetchFn, Date.now, this.host.clientId, this.host.exclusive);
  }

  protected remember(account: Account | null): void {
    this.account = account;
    this.host.account.save(account);
  }

  protected async refreshAccount(): Promise<void> {
    try {
      const client = await this.ensureClient();
      this.remember(await client.me());
      this.followAccountLang();
    } catch (err) {
      if (err instanceof AppError && err.code === "signedOut") this.remember(null);
    }
    this.broadcast();
  }

  /** After a sign in: keeps the tokens (alone, like a renewal) and reads who is signed in. */
  protected async accept(meta: Metadata, tokens: Tokens): Promise<Account> {
    const client = this.clientFor(meta);
    this.client = client;
    await this.host.exclusive(async () => client.accept(tokens));
    const account = await client.me();
    this.remember(account);
    this.featuresAt = Date.now();
    this.followAccountLang();
    this.processes = [];
    return account;
  }

  private async refreshFeatures(client: XbpmClient, force = false): Promise<void> {
    if (!force && Date.now() - this.featuresAt < FEATURES_MS) return;
    this.featuresAt = Date.now();
    try {
      const account = await client.me();
      const before = JSON.stringify(this.account?.features ?? null);
      this.remember(account);
      if (JSON.stringify(account.features ?? null) !== before) this.broadcast();
    } catch (err) {
      if (err instanceof AppError && err.code === "signedOut") throw err;
    }
  }

  protected followAccountLang(): void {
    const s = this.settings.get();
    const lang = matchLang(this.account?.language);
    if (s.langAuto && lang && lang !== s.lang) this.settings.update({ lang });
  }

  cancelSignIn = async (): Promise<void> => {
    this.signing = false;
    this.broadcast();
  };

  signOut = async (): Promise<void> => {
    const client = this.client;
    this.client = null;
    this.remember(null);
    this.processes = [];
    this.tasks.stop();
    this.chats.stopAll();
    if (client) await client.signOut();
    else this.host.vault.save(null);
    this.broadcast();
  };

  // --- processes and runs ---------------------------------------------------------------------------------

  listProcesses = async (): Promise<Result<ChannelProcess[]>> => {
    try {
      const client = await this.ensureClient();
      await this.refreshFeatures(client);
      this.processes = await client.processes();
      const recent = this.settings.get().recent;
      const rank = (id: string) => {
        const i = recent.indexOf(id);
        return i < 0 ? recent.length : i;
      };
      return ok([...this.processes].sort((a, b) => rank(a.id) - rank(b.id) || a.name.localeCompare(b.name)));
    } catch (err) {
      if (err instanceof AppError && err.code === "signedOut") this.remember(null);
      this.broadcast();
      return fail(err);
    }
  };

  start = async (req: StartRequest): Promise<Result<TrackedRun>> => {
    try {
      const client = await this.ensureClient();
      const process = this.processes.find((p) => p.id === req.processId);
      if (!process) throw new AppError("http", { status: "404" });
      const brief = await client.start({ process_id: process.id, text: req.text, values: req.values, ...(req.files?.length ? { files: req.files } : {}) });
      this.settings.used(process.id);
      const run = this.tracker.add(brief, process, false);
      this.keep(run, req.text);
      return ok(run);
    } catch (err) {
      return fail(err);
    }
  };

  private keep(run: TrackedRun, input?: string): void {
    const before = this.log.list().find((e) => e.id === run.id);
    this.log.save({
      id: run.id,
      processId: run.processId,
      name: run.name,
      status: run.status,
      input: input ?? before?.input ?? "",
      result: run.result,
      error: run.error,
      url: run.url,
      startedAt: run.startedAt,
    });
  }

  private settled(run: TrackedRun): void {
    this.keep(run);
    if (!(this.host.hasFocus() && run.showResult)) {
      this.tracker.markUnseen(run.id);
      const title =
        run.status === "succeeded"
          ? this.t("notify.done", { name: run.name })
          : run.status === "waiting_human"
            ? this.t("notify.waiting", { name: run.name })
            : this.t("notify.failed", { name: run.name });
      this.toast(title, run.status === "succeeded" ? run.result : run.error || "", () => this.showRun(run.id), `${run.status}:${run.id}`);
    }
  }

  markSeen = async (runId?: string): Promise<void> => this.tracker.markSeen(runId);

  openRun = async (runId: string): Promise<void> => {
    const run = this.tracker.list().find((r) => r.id === runId) ?? this.log.list().find((e) => e.id === runId);
    const authorize = this.client?.meta.authorization_endpoint ?? "";
    if (run && isRunLink(run.url, authorize)) this.host.open(run.url);
  };

  runKnowledge = async (runId: string): Promise<RunKnowledge | null> => (await this.ensureClient()).runKnowledge(runId);

  // --- tasks ----------------------------------------------------------------------------------------------

  protected watchTasks(): void {
    if (this.settings.get().taskNotify && this.host.vault.load()) this.tasks.start();
    else this.tasks.stop();
  }

  private async taskSource(): Promise<XbpmClient | null> {
    try {
      const client = await this.ensureClient();
      await this.refreshFeatures(client);
      return client;
    } catch (err) {
      if (err instanceof AppError && err.code === "signedOut") return null;
      throw err;
    }
  }

  protected tasksArrived(tasks: OpenTask[], first: boolean): void {
    const announced = new Set(this.tracker.list().filter((r) => r.status === "waiting_human").map((r) => r.id));
    const fresh = tasks.filter((task) => !announced.has(task.run_id));
    if (fresh.length) this.announceTasks(fresh, first);
  }

  protected announceTasks(fresh: OpenTask[], first: boolean): void {
    if (first || fresh.length > 3) {
      this.toast(this.t(first ? "notify.tasksWaiting" : "notify.tasksNew", { count: fresh.length }), "", () => this.openTasks());
      return;
    }
    for (const task of fresh) {
      this.toast(this.t("notify.task", { title: task.title }), task.process_name, () =>
        this.features().tasks ? this.openTasks(task.id) : this.openLink(task.url),
      );
    }
  }

  /** A click on the notification about a finished run. */
  protected showRun(_runId: string): void {
    this.host.go("");
  }

  /** `key` names what the notification of a run is about (`<status>:<run id>`). */
  protected toast(title: string, body: string, onClick: () => void, _key?: string): void {
    if (!this.settings.get().taskNotify) return;
    this.host.notify(title, body.slice(0, 240), onClick);
  }

  openTasks = (id?: string): void => {
    this.taskTarget = id ?? null;
    this.taskCbs.forEach((cb) => id && cb(id));
    this.host.go("tasks");
  };
  onShowTask = (cb: (id: string) => void): (() => void) => {
    this.taskCbs.add(cb);
    return () => void this.taskCbs.delete(cb);
  };
  takeTaskTarget = async (): Promise<string | null> => {
    const id = this.taskTarget;
    this.taskTarget = null;
    return id;
  };
  closeTasks = (): void => this.host.go("");

  listTasks = async (): Promise<Result<OpenTask[]>> => {
    try {
      const items = await (await this.ensureClient()).tasks();
      this.tasks.pollNow();
      return ok(items);
    } catch (err) {
      return fail(err);
    }
  };

  getTask = async (id: string): Promise<Result<TaskDetail>> => {
    try {
      const client = await this.ensureClient();
      await this.refreshFeatures(client, true);
      if (!this.features().tasks) throw new AppError("tasksOff");
      return ok(await client.task(id));
    } catch (err) {
      return fail(err);
    }
  };

  decideTask = async (id: string, decision: TaskDecision): Promise<Result<null>> => {
    try {
      const client = await this.ensureClient();
      client.language = this.settings.get().lang;
      await client.decide(id, decision);
      this.tasks.pollNow();
      return ok(null);
    } catch (err) {
      return fail(err);
    }
  };

  claimTask = (id: string, takeFrom?: string): Promise<Result<TaskClaim | null>> => this.changeClaim((c) => c.claim(id, takeFrom));
  releaseTask = (id: string): Promise<Result<TaskClaim | null>> => this.changeClaim((c) => c.release(id));
  renewTask = (id: string): Promise<Result<TaskClaim | null>> => this.changeClaim((c) => c.renewClaim(id));

  private async changeClaim(change: (client: XbpmClient) => Promise<TaskClaim | null>): Promise<Result<TaskClaim | null>> {
    try {
      const client = await this.ensureClient();
      client.language = this.settings.get().lang;
      return ok(await change(client));
    } catch (err) {
      return fail(err);
    }
  }

  openLink = async (raw: string): Promise<void> => {
    try {
      const url = new URL(raw);
      if (["https:", "http:", "mailto:"].includes(url.protocol) && !url.username && !url.password) this.host.open(url.href);
    } catch {
      // not an address
    }
  };

  asset = async (src: string): Promise<AssetResult> => {
    try {
      const client = await this.ensureClient();
      const plan = planAsset(src, new URL(client.meta.authorization_endpoint).origin);
      if (!plan) return { ok: false };
      if (plan.kind === "inline") return { ok: true, src: plan.src };
      let type: string;
      let bytes: Uint8Array;
      if (plan.kind === "xbpm") {
        ({ type, bytes } = await client.asset(plan.path));
      } else {
        // a public picture: no credentials, and the browser may refuse a site without CORS (the picture is dropped)
        const res = await this.host.fetchFn(plan.url, { signal: AbortSignal.timeout(15_000), headers: { Accept: "image/*" }, credentials: "omit", referrerPolicy: "no-referrer" });
        if (!res.ok) return { ok: false };
        type = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
        bytes = new Uint8Array(await res.arrayBuffer());
      }
      if (!isImageType(type) || bytes.length === 0 || bytes.length > MAX_ASSET_BYTES) return { ok: false };
      return { ok: true, src: toDataUri(type, bytes) };
    } catch {
      return { ok: false };
    }
  };

  // --- files ----------------------------------------------------------------------------------------------

  upload = async (file: UploadRequest): Promise<Result<AttachmentRef>> => {
    try {
      const name = typeof file?.name === "string" ? file.name.slice(0, 200) : "";
      const data = file?.data instanceof Uint8Array ? file.data : null;
      if (!name || !data || data.length === 0) throw new AppError("fileEmpty");
      if (data.length > MAX_ATTACHMENT_BYTES) throw new AppError("fileTooBig", { max: String(MAX_ATTACHMENT_BYTES / 1024 / 1024) });
      const client = await this.ensureClient();
      if (!this.features().files) throw new AppError("filesOff");
      return ok(await client.upload({ name, type: typeof file.type === "string" ? file.type.slice(0, 100) : "", data }));
    } catch (err) {
      return fail(err);
    }
  };

  pickFiles = async (): Promise<PickedFile[]> => {
    if (!this.features().files) return [];
    const files = await this.host.pickFiles();
    const out: PickedFile[] = [];
    for (const f of files.slice(0, 10)) {
      out.push({ name: f.name, type: f.type || "application/octet-stream", size: f.size, data: f.size > 0 && f.size <= MAX_ATTACHMENT_BYTES ? new Uint8Array(await f.arrayBuffer()) : null });
    }
    return out;
  };

  pinPanel = (): void => undefined;

  // --- remotes (Pilot add-on) -----------------------------------------------------------------------------

  private async withPilot<T>(fn: (client: XbpmClient) => Promise<T>): Promise<Result<T>> {
    try {
      const client = await this.ensureClient();
      await this.refreshFeatures(client);
      if (!this.features().pilot) throw new AppError("pilotOff");
      client.language = this.settings.get().lang;
      return ok(await fn(client));
    } catch (err) {
      if (err instanceof AppError && err.code === "signedOut") {
        this.remember(null);
        this.broadcast();
      }
      return fail(err);
    }
  }

  listPilots = (q: string, offset: number): Promise<Result<Page<PilotBrief>>> => this.withPilot((c) => c.pilots(q, offset));
  getPilot = (id: string): Promise<Result<Pilot>> => this.withPilot((c) => c.pilot(id));
  pressPilot = (id: string, elementId: string, seen: string): Promise<Result<PilotPress>> => this.withPilot((c) => c.pressPilot(id, elementId, seen));
  pilotActivity = (kind: "process" | "agent", runId: string): Promise<Result<PilotActivity>> => this.withPilot((c) => c.pilotActivity(kind, runId));

  // --- chats ----------------------------------------------------------------------------------------------

  private async withChats<T>(fn: (client: XbpmClient) => Promise<T>): Promise<Result<T>> {
    try {
      const client = await this.ensureClient();
      await this.refreshFeatures(client);
      if (!this.features().agents) throw new AppError("agentsOff");
      return ok(await fn(client));
    } catch (err) {
      if (err instanceof AppError && err.code === "signedOut") {
        this.remember(null);
        this.broadcast();
      }
      return fail(err);
    }
  }

  listAgents = (q: string, offset: number): Promise<Result<Page<ChatAgent>>> => this.withChats((c) => c.agents(q, offset));
  listChats = (query: ChatQuery): Promise<Result<Page<ChatBrief>>> => this.withChats((c) => c.chats(query));
  startChat = (agentId: string): Promise<Result<Chat>> => this.withChats((c) => c.startChat(agentId));
  getChat = (id: string): Promise<Result<Chat>> =>
    this.withChats(async (c) => {
      const chat = await c.chat(id);
      if (chat.active_run_id) void this.chats.watch(chat.id, chat.active_run_id);
      return chat;
    });
  sendChat = (id: string, text: string, files: string[]): Promise<Result<ChatMessage>> =>
    this.withChats(async (c) => {
      if (files.length && !this.features().files) throw new AppError("filesOff");
      const message = await c.sendMessage(id, text, files);
      void this.chats.watch(id, message.id);
      return message;
    });
  cancelChat = (id: string): Promise<Result<null>> =>
    this.withChats(async (c) => {
      await c.cancelChat(id);
      return null;
    });
  updateChat = (id: string, patch: { title?: string; favorite?: boolean }): Promise<Result<ChatBrief>> => this.withChats((c) => c.updateChat(id, patch));
  deleteChat = (id: string): Promise<Result<null>> =>
    this.withChats(async (c) => {
      await c.deleteChat(id);
      return null;
    });
  openChat = (agentId: string, name: string): void => this.host.go(`chat?agent=${encodeURIComponent(agentId)}&name=${encodeURIComponent(name)}`);
  watchChat = (chatId: string, runId: string): void => void this.chats.watch(chatId, runId);
  onChatEvent = (cb: (e: ChatEvent) => void): (() => void) => {
    this.chatCbs.add(cb);
    return () => void this.chatCbs.delete(cb);
  };

  // --- settings and the rest ------------------------------------------------------------------------------

  saveSettings = async (patch: SettingsPatch) => {
    const before = this.settings.get();
    const next = this.settings.update(patch);
    if (next.historyLimit !== before.historyLimit) this.log.trim();
    if (next.taskNotify !== before.taskNotify) {
      // asked from a click, which the browser requires for the permission question
      if (next.taskNotify) await this.host.askToNotify?.();
      this.watchTasks();
    }
    this.broadcast();
    return ok(this.state());
  };

  history = async (): Promise<HistoryEntry[]> => this.log.list();

  copy = (text: string) => this.host.copy(text.slice(0, 200_000));
  pasteBack = async (): Promise<boolean> => false;
  clipQueue = async (): Promise<boolean> => false;

  // desktop only: there is nothing to do without the operating system
  onCapture = (): (() => void) => () => undefined;
  onShowRun = (_cb: (runId: string) => void): (() => void) => () => undefined;
  openPanel = (): void => this.host.go("");
  tryPanel = (): void => this.host.go("");
  closePanel = (): void => this.host.go("");
  dragStart = (): void => undefined;
  drag = (): void => undefined;
  dragEnd = (): void => undefined;
  resize = (): void => undefined;
  openSettings = (): void => this.host.go("settings");
  setShortcut = async () => ok(this.state());
  pauseShortcut = async (): Promise<void> => undefined;
  bubbleClick = (): void => undefined;
  installUpdate = async (): Promise<void> => undefined;
  installUpdateFile = async (): Promise<string | null> => null;
  checkUpdate = async () => "unsupported" as const;
  historyRemove = async (id: string): Promise<void> => this.log.remove(id);
  historyClear = async (): Promise<void> => this.log.clear();
}
