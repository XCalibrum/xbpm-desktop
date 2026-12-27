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
  type StartRequest,
  type TaskClaim,
  type TaskDecision,
  type TaskDetail,
  type TrackedRun,
} from "@shared/types";
import { ChatStreams } from "../main/chats";
import { MAX_ASSET_BYTES, isImageType, planAsset, toDataUri } from "../main/assets";
import { XbpmClient } from "../main/client";
import { AppError, toBridge } from "../main/errors";
import { authorizeUrl, discover, scopesFor, tokenCall, type Metadata } from "../main/oauthCore";
import { RunTracker } from "../main/runs";
import { isRunLink, normalizeServer, serverCandidates } from "../main/server";
import { TaskWatcher } from "../main/tasks";
import { challengeFor, createState, createVerifier } from "./pkce";
import { WebHistory, WebSettings, WebVault, exclusive, type KeyValue } from "./storage";

/** The OAuth client of the browser build (XBPM accepts its address only on its own origin). */
export const WEB_CLIENT_ID = "xbpm-desktop-web";
const PENDING_KEY = "xbpm.web.login";
const ACCOUNT_KEY = "xbpm.web.account";
const FEATURES_MS = 5 * 60_000;

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const fail = (err: unknown): Result<never> => ({ ok: false, error: toBridge(err) });

/** What the bridge needs from the page. Real objects in the app, stand-ins in tests. */
export interface WebEnv {
  origin: string;
  /** Address of the page the sign in comes back to (the app itself). */
  home: string;
  local: KeyValue;
  session: KeyValue;
  locale: string;
  version: string;
  fetchFn: typeof fetch;
  /** Leaves the page for the XBPM sign in. */
  navigate(url: string): void;
  /** Changes the screen inside the app (`#tasks`, `#settings`, `#chat?agent=…`, empty for the panel). */
  go(hash: string): void;
  open(url: string): void;
  hasFocus(): boolean;
  copy(text: string): Promise<void>;
  pickFiles(): Promise<File[]>;
  notifications: {
    permission(): "granted" | "denied" | "default" | "unsupported";
    request(): Promise<void>;
    show(title: string, body: string, onClick: () => void): void;
  };
}

interface Pending {
  server: string;
  verifier: string;
  state: string;
  meta: Metadata;
}

/**
 * `window.xbpm` for the browser: the same calls the Electron windows make, answered here instead of in the main
 * process. It reuses the client, run tracker, task watcher and chat streams of the desktop app. Nothing of the
 * desktop is missing except what needs the operating system (global shortcut, selection, tray, autostart, updates).
 */
export class WebBridge implements XbpmBridge {
  readonly platform = "web";
  private readonly settings: WebSettings;
  private readonly vault: WebVault;
  private readonly log: WebHistory;
  private readonly tracker: RunTracker;
  private readonly tasks: TaskWatcher;
  private readonly chats: ChatStreams;
  private client: XbpmClient | null = null;
  private account: Account | null = null;
  private processes: ChannelProcess[] = [];
  private featuresAt = 0;
  private signing = false;
  private taskTarget: string | null = null;
  private loginError: { code: string; params?: Record<string, string> } | null = null;
  private readonly stateCbs = new Set<(s: AppState) => void>();
  private readonly chatCbs = new Set<(e: ChatEvent) => void>();
  private readonly taskCbs = new Set<(id: string) => void>();

  constructor(private readonly env: WebEnv) {
    this.settings = new WebSettings(env.local, env.locale);
    this.vault = new WebVault(env.local);
    this.log = new WebHistory(env.local, () => this.settings.get().historyLimit);
    // offline (or the server is restarting) the app still knows who is signed in, so it does not ask to sign in again
    this.account = this.vault.load() ? this.cachedAccount() : null;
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

  /** Called once the page is up: finishes a sign in that comes back with a code, then starts following tasks. */
  async boot(search: string): Promise<void> {
    const params = new URLSearchParams(search);
    if (params.has("code") || params.has("error")) await this.finishLogin(params);
    if (this.vault.load()) {
      void this.refreshAccount();
      this.watchTasks();
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") this.tasks.pollNow();
      });
    }
  }

  // --- state ----------------------------------------------------------------------------------------------

  private t(key: TextKey, params: Record<string, string | number> = {}): string {
    return translate(this.settings.get().lang, key, params);
  }

  private features(): Features {
    return { ...NO_FEATURES, ...(this.account?.features ?? {}) };
  }

  private state(): AppState {
    const tasks = this.tasks.list();
    return {
      settings: this.settings.get(),
      account: this.account,
      signingIn: this.signing,
      runs: this.tracker.list(),
      mode: "panel",
      selectionUnavailable: true,
      mouseUnavailable: true,
      version: this.env.version,
      update: null,
      selfUpdate: false,
      tasks: { status: this.tasks.status, count: tasks.length, stamp: tasks.map((t) => t.id).join(",") },
      features: this.features(),
    };
  }

  private broadcast(): void {
    const state = this.state();
    this.stateCbs.forEach((cb) => cb(state));
  }

  getState = async (): Promise<AppState> => this.state();

  onState = (cb: (s: AppState) => void): (() => void) => {
    this.stateCbs.add(cb);
    return () => void this.stateCbs.delete(cb);
  };

  /** The error of a sign in that came back refused, shown once by the settings screen. */
  takeLoginError(): { code: string; params?: Record<string, string> } | null {
    const e = this.loginError;
    this.loginError = null;
    return e;
  }

  // --- account --------------------------------------------------------------------------------------------

  private async ensureClient(): Promise<XbpmClient> {
    if (!this.vault.load()) throw new AppError("signedOut");
    if (this.client) return this.client;
    const meta = await discover(this.env.origin, this.env.fetchFn);
    this.client = new XbpmClient(meta, this.vault, this.env.fetchFn, Date.now, WEB_CLIENT_ID, exclusive);
    return this.client;
  }

  private cachedAccount(): Account | null {
    try {
      const raw: unknown = JSON.parse(this.env.local.getItem(ACCOUNT_KEY) ?? "null");
      const o = raw && typeof raw === "object" ? (raw as Partial<Account>) : null;
      return o && typeof o.username === "string" ? (o as Account) : null;
    } catch {
      return null;
    }
  }

  private remember(account: Account | null): void {
    this.account = account;
    try {
      if (account) this.env.local.setItem(ACCOUNT_KEY, JSON.stringify(account));
      else this.env.local.removeItem(ACCOUNT_KEY);
    } catch {
      // blocked storage
    }
  }

  private async refreshAccount(): Promise<void> {
    try {
      const client = await this.ensureClient();
      this.remember(await client.me());
      this.followAccountLang();
    } catch (err) {
      if (err instanceof AppError && err.code === "signedOut") this.remember(null);
    }
    this.broadcast();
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

  private followAccountLang(): void {
    const s = this.settings.get();
    const lang = matchLang(this.account?.language);
    if (s.langAuto && lang && lang !== s.lang) this.settings.update({ lang });
  }

  /**
   * Sign in leaves the page for XBPM (the redirect flow of OAuth with PKCE), so this call does not return: the
   * page comes back to `home` with a code, and `start` finishes the job. The server is always the origin the app
   * is served from.
   */
  signIn = async (_server: string): Promise<Result<Account>> => {
    try {
      this.signing = true;
      this.broadcast();
      const verifier = createVerifier();
      const state = createState();
      const meta = await this.discoverHere();
      const pending: Pending = { server: this.env.origin, verifier, state, meta };
      this.env.session.setItem(PENDING_KEY, JSON.stringify(pending));
      this.env.navigate(authorizeUrl(meta, this.env.home, state, await challengeFor(verifier), WEB_CLIENT_ID).replace(/scope=[^&]*/, `scope=${encodeURIComponent(scopesFor(meta))}`));
      return await new Promise<never>(() => undefined);
    } catch (err) {
      this.signing = false;
      this.broadcast();
      return fail(err);
    }
  };

  private async discoverHere(): Promise<Metadata> {
    const typed = normalizeServer(this.env.origin);
    if (!typed) throw new AppError("server");
    const [server] = serverCandidates(typed);
    return discover(server as string, this.env.fetchFn);
  }

  private async finishLogin(params: URLSearchParams): Promise<void> {
    const raw = this.env.session.getItem(PENDING_KEY);
    this.env.session.removeItem(PENDING_KEY);
    let pending: Pending | null = null;
    try {
      pending = raw ? (JSON.parse(raw) as Pending) : null;
    } catch {
      pending = null;
    }
    if (!pending || params.get("state") !== pending.state) {
      this.loginError = { code: "http", params: { status: "state" } };
      return;
    }
    const code = params.get("code");
    if (!code) {
      const error = params.get("error") || "invalid_request";
      this.loginError = { code: error === "access_denied" ? "denied" : "http", params: { status: error } };
      return;
    }
    try {
      const tokens = await tokenCall(
        pending.meta,
        {
          grant_type: "authorization_code",
          code,
          redirect_uri: this.env.home,
          client_id: WEB_CLIENT_ID,
          code_verifier: pending.verifier,
        },
        this.env.fetchFn,
      );
      this.settings.update({ server: pending.server });
      this.client = new XbpmClient(pending.meta, this.vault, this.env.fetchFn, Date.now, WEB_CLIENT_ID, exclusive);
      this.client.accept(tokens);
      this.remember(await this.client.me());
      this.featuresAt = Date.now();
      this.followAccountLang();
      this.processes = [];
    } catch (err) {
      this.loginError = toBridge(err);
    }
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
    else this.vault.save(null);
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
    if (!(this.env.hasFocus() && run.showResult)) {
      this.tracker.markUnseen(run.id);
      const title =
        run.status === "succeeded"
          ? this.t("notify.done", { name: run.name })
          : run.status === "waiting_human"
            ? this.t("notify.waiting", { name: run.name })
            : this.t("notify.failed", { name: run.name });
      this.toast(title, run.status === "succeeded" ? run.result : run.error || "", () => this.env.go(""));
    }
  }

  markSeen = async (runId?: string): Promise<void> => this.tracker.markSeen(runId);

  openRun = async (runId: string): Promise<void> => {
    const run = this.tracker.list().find((r) => r.id === runId) ?? this.log.list().find((e) => e.id === runId);
    const authorize = this.client?.meta.authorization_endpoint ?? "";
    if (run && isRunLink(run.url, authorize)) this.env.open(run.url);
  };

  // --- tasks ----------------------------------------------------------------------------------------------

  private watchTasks(): void {
    if (this.settings.get().taskNotify && this.vault.load()) this.tasks.start();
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

  private tasksArrived(tasks: OpenTask[], first: boolean): void {
    const announced = new Set(this.tracker.list().filter((r) => r.status === "waiting_human").map((r) => r.id));
    const fresh = tasks.filter((task) => !announced.has(task.run_id));
    if (!fresh.length) return;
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

  private toast(title: string, body: string, onClick: () => void): void {
    if (!this.settings.get().taskNotify) return;
    if (this.env.notifications.permission() !== "granted") return;
    this.env.notifications.show(title, body.slice(0, 240), onClick);
  }

  openTasks = (id?: string): void => {
    this.taskTarget = id ?? null;
    this.taskCbs.forEach((cb) => id && cb(id));
    this.env.go("tasks");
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
  closeTasks = (): void => this.env.go("");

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
      if (["https:", "http:", "mailto:"].includes(url.protocol) && !url.username && !url.password) this.env.open(url.href);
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
        const res = await this.env.fetchFn(plan.url, { signal: AbortSignal.timeout(15_000), headers: { Accept: "image/*" }, credentials: "omit", referrerPolicy: "no-referrer" });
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
    const files = await this.env.pickFiles();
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
  openChat = (agentId: string, name: string): void => this.env.go(`chat?agent=${encodeURIComponent(agentId)}&name=${encodeURIComponent(name)}`);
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
      if (next.taskNotify && this.env.notifications.permission() === "default") await this.env.notifications.request();
      this.watchTasks();
    }
    this.broadcast();
    return ok(this.state());
  };

  history = async (): Promise<HistoryEntry[]> => this.log.list();

  copy = (text: string) => this.env.copy(text.slice(0, 200_000));
  pasteBack = async (): Promise<boolean> => false;

  /** The permission for notifications, for the settings screen. */
  notificationPermission = () => this.env.notifications.permission();

  // desktop only: nothing to do in the browser
  onCapture = (): (() => void) => () => undefined;
  onShowRun = (): (() => void) => () => undefined;
  openPanel = (): void => this.env.go("");
  tryPanel = (): void => this.env.go("");
  closePanel = (): void => this.env.go("");
  dragStart = (): void => undefined;
  drag = (): void => undefined;
  dragEnd = (): void => undefined;
  resize = (): void => undefined;
  openSettings = (): void => this.env.go("settings");
  setShortcut = async () => ok(this.state());
  pauseShortcut = async (): Promise<void> => undefined;
  bubbleClick = (): void => undefined;
  installUpdate = async (): Promise<void> => undefined;
  installUpdateFile = async (): Promise<string | null> => null;
  checkUpdate = async () => "unsupported" as const;
  historyRemove = async (id: string): Promise<void> => this.log.remove(id);
  historyClear = async (): Promise<void> => this.log.clear();
}
