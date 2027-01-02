import { hostname } from "node:os";
import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  Notification,
  powerMonitor,
  safeStorage,
  screen,
  shell,
  Tray,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
} from "electron";
import { label } from "@shared/accelerator";
import { isExcluded } from "@shared/apps";
import { cleanHosts, cleanPrograms, programKey, testTarget, type ControlProgram, type ControlResult, type ControlRun, type RecordCommand } from "@shared/control";
import { CH, type PickedFile, type SettingsPatch, type UploadRequest } from "@shared/bridge";
import { isLang, matchLang, systemLang, translate, type TextKey } from "@shared/i18n";
import {
  HISTORY_LIMITS,
  MAX_ATTACHMENT_BYTES,
  NO_FEATURES,
  THEMES,
  TRIGGERS,
  type Account,
  type AppState,
  type AssetResult,
  type AttachmentRef,
  type Chat,
  type ChatAgent,
  type ChatBrief,
  type ChatEvent,
  type ChatMessage,
  type ChatQuery,
  type Features,
  type Page,
  type TaskClaim,
  type TaskDecision,
  type TaskDetail,
  type Capture,
  type ClipAction,
  type Editable,
  type ChannelProcess,
  type OctoMode,
  type OpenTask,
  type Result,
  type StartRequest,
  type TrackedRun,
  type Theme,
  type Trigger,
} from "@shared/types";
import { appId } from "./appId";
import { MAX_ASSET_BYTES, isImageType, planAsset, toDataUri } from "./assets";
import { ChatStreams } from "./chats";
import { XbpmClient } from "./client";
import { electronClip } from "./clip";
import { ClipQueue } from "./clipQueue";
import { AppError, toBridge } from "./errors";
import { GestureReader, bubbleGone, type Gesture, type MouseEvt } from "./gesture";
import { createKeyboard, loadUser32, type Keyboard, type WindowHandle } from "./keyboard";
import { MouseHook } from "./mouse";
import { TestBrowser } from "./control/browser";
import { ControlChannel } from "./control/channel";
import { Control, statusOf } from "./control/control";
import { Recorder } from "./control/recorder";
import { installedPrograms, programFromFile } from "./control/installed";
import { TestMachine } from "./control/machine";
import { TestPrograms } from "./control/programs";
import { programProcess } from "./control/programProcess";
import { CONTROL_SCOPE, discover, login } from "./oauth";
import { Retry, labelled, userAgent } from "./connect";
import { PANEL_MIN, bubbleSize, clampPoint, defaultIdle, idleSize, resizeAround, panelFromOctopus, panelNearCursor, type Point, type Rect } from "./placement";
import { RunTracker } from "./runs";
import { TaskWatcher, type TaskSource } from "./tasks";
import { TaskStream } from "./taskstream";
import { captureSelection } from "./selection";
import { isLocalHost, isOwnPage, isRunLink, normalizeServer, serverCandidates } from "./server";
import { SettingsStore, SystemVault, defaults } from "./store";
import { Uia, type Selection } from "./uia";
import { History } from "./history";
import { Updates, installedWithSetup, planSetup, runSetup, setupExtensions, verifySetup } from "./updates";

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const fail = (err: unknown): Result<never> => ({ ok: false, error: toBridge(err) });
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Types of files chosen in the dialog (the rest goes as plain bytes, XBPM looks at the name too). */
const MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".pdf": "application/pdf",
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".csv": "text/csv",
  ".json": "application/json",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".zip": "application/zip",
};

/** How long the small octopus waits next to a selection. */
const BUBBLE_MS = 3000;

interface BubbleState {
  anchor: Point;
  source: WindowHandle;
  /** Text read through UI Automation, null when the app does not tell (read with Ctrl+C after the click). */
  text: string | null;
  editable: Editable;
  timer: ReturnType<typeof setTimeout>;
}

/** The window buttons of the settings window, in the colors of the page behind them (see `body[data-view="settings"]`). */
function settingsOverlay() {
  return nativeTheme.shouldUseDarkColors
    ? { color: "#082f48", symbolColor: "#e8f4fb", height: TITLE_BAR }
    : { color: "#f1f6fa", symbolColor: "#10283a", height: TITLE_BAR };
}
const TITLE_BAR = 34;

/** Taken only while copy & paste in a row is pasting. */
const PASTE_KEY = "CommandOrControl+V";

/** The whole desktop app: one octopus window (idle or panel), the settings window, the tray icon. */
export class DesktopApp {
  private readonly store: SettingsStore;
  private readonly vault: SystemVault;
  private readonly tracker: RunTracker;
  private readonly tasks: TaskWatcher;
  private readonly stream: TaskStream;
  private readonly history: History;
  private readonly chats: ChatStreams;
  /** One chat window per agent. */
  private readonly chatWins = new Map<string, BrowserWindow>();
  private keyboard: Keyboard | null = null;
  private clipQueue: ClipQueue | null = null;
  /** The registered shortcut that calls the octopus. */
  private summonKey = "";
  private client: XbpmClient | null = null;
  private clientFor = "";
  private account: Account | null = null;
  private processes: ChannelProcess[] = [];
  private signing: AbortController | null = null;
  private mode: OctoMode = "idle";
  private source: WindowHandle | null = null;
  /** Last window of another program that was in front (the octopus click takes the focus away from it). */
  private lastOther: WindowHandle | null = null;
  private frontTimer: ReturnType<typeof setInterval> | null = null;
  /** Shown notifications stay referenced: a garbage-collected one makes Windows start a new process on click. */
  private toasts = new Set<Notification>();
  private drag: Point | null = null;
  private dragSize: { width: number; height: number } | null = null;
  private octo!: BrowserWindow;
  private settingsWin: BrowserWindow | null = null;
  private tasksWin: BrowserWindow | null = null;
  /** The task the tasks window should show when it asks (it may still be loading). */
  private pendingTask: string | null = null;
  private featuresAt = 0;
  /** The panel stays open when it loses the focus: pinned by the person or attachments waiting, or a file dialog is open. */
  private pinned = false;
  private dialogOpen = false;
  private tray: Tray | null = null;
  private quitting = false;
  private readonly mouse = new MouseHook();
  private readonly uia = new Uia();
  private gestures!: GestureReader;
  private gestureSeq = 0;
  private mouseUnavailable = false;
  private bubbleWin: BrowserWindow | null = null;
  private bubble: BubbleState | null = null;
  private readonly controlVault: SystemVault;
  private readonly testBrowser: TestBrowser;
  private readonly control: Control;
  private readonly recorder: Recorder;
  private wasRecording = false;
  /** The mascot is forced on the screen because a test is running. */
  private controlSign = false;
  private readonly updates = new Updates(() => this.broadcast());

  constructor(
    private readonly rendererUrl: string | undefined,
    private readonly resources: string,
  ) {
    const data = app.getPath("userData");
    this.store = new SettingsStore(join(data, "settings.json"), defaults(systemLang(app.getLocale())));
    nativeTheme.themeSource = this.store.get().theme;
    this.vault = new SystemVault(join(data, "session.bin"), safeStorage);
    this.controlVault = new SystemVault(join(data, "control.bin"), safeStorage);
    this.testBrowser = new TestBrowser(join(data, "test-browser"), {
      changed: () => this.broadcast(),
      // only for trials of a dev build
      headless: !app.isPackaged && process.env.XBPM_TEST_BROWSER_HEADLESS === "1",
    });
    this.control = new Control(
      async () => new ControlChannel(await this.ensureClient(), this.controlVault, this.store.get().server),
      new TestMachine(
        this.testBrowser,
        new TestPrograms({
          driver: programProcess,
          allowed: () => this.store.get().controlPrograms,
          exists: existsSync,
          encode: ({ width, height, data }) => {
            const image = nativeImage.createFromBitmap(Buffer.from(data), { width, height });
            return (width > 1920 ? image.resize({ width: 1920 }) : image).toJPEG(70).toString("base64");
          },
        }),
      ),
      hostname(),
      {
        changed: () => this.controlChanged(),
        started: (run) => this.controlStarted(run),
        done: (result) => this.controlDone(result),
        acting: (on) => this.acting(on),
        say: (key, params) => this.t(key, params),
        hosts: () => this.store.get().controlHosts,
        recording: () => this.recorder.active,
      },
    );
    this.recorder = new Recorder({
      browser: this.testBrowser,
      driver: programProcess,
      programs: () => this.store.get().controlPrograms,
      hosts: () => this.store.get().controlHosts,
      pointName: (n) => this.t("record.pointName", { n }),
      changed: () => this.recordingChanged(),
    });
    this.history = new History(join(data, "history.json"), () => this.store.get().historyLimit);
    this.tracker = new RunTracker(() => this.client, {
      changed: () => this.broadcast(),
      settled: (run) => this.settled(run),
    });
    this.stream = new TaskStream(
      () => this.taskSource() as Promise<XbpmClient | null>,
      () => this.tasks.pollNow(),
    );
    this.chats = new ChatStreams(
      async () => {
        try {
          return await this.ensureClient();
        } catch {
          return null;
        }
      },
      (event) => this.chatEvent(event),
    );
    this.tasks = new TaskWatcher(() => this.taskSource(), {
      changed: () => this.broadcast(),
      arrived: (tasks, first) => this.tasksArrived(tasks, first),
    });
  }

  private t(key: TextKey, params: Record<string, string | number> = {}): string {
    return translate(this.store.get().lang, key, params);
  }

  async start(): Promise<void> {
    const user32 = await loadUser32();
    this.keyboard = user32 ? createKeyboard(user32) : null;
    this.clipQueue = this.keyboard ? this.createClipQueue(this.keyboard) : null;
    this.clipQueue?.setAuto(this.store.get().clipAuto);
    this.handleIpc();
    this.octo = this.createOcto();
    this.createTray();
    this.applyShortcut(this.store.get().shortcut);
    this.watchFront();
    this.gestures = new GestureReader(this.store.get().trigger, { doubleClickMs: 500 });
    await this.applyTrigger();
    const installed = app.isPackaged && installedWithSetup(app.getPath("exe"), app.getName());
    if (installed) this.updates.start();
    // an installed tray app starts with the system, otherwise the octopus is gone after the next restart
    // (switched off in Settings, App tab)
    if (installed && this.store.fresh) {
      this.store.update({ autostart: true });
      this.setAutostart(true);
    }
    if (this.store.get().showOctopus) this.octo.showInactive();
    if (!this.store.get().server || !this.vault.load()) this.openSettings();
    else {
      void this.refreshAccount();
      this.watchTasks();
      if (this.store.get().control) this.control.resume();
      // after the start is over, so it does not slow the octopus down
      setTimeout(() => {
        if (!this.quitting && !this.settingsWin) this.createSettings();
      }, 3_000);
    }
    // after sleep the computer missed the polls: ask right away
    powerMonitor.on("resume", () => this.tasks.pollNow());
    powerMonitor.on("unlock-screen", () => this.tasks.pollNow());
  }

  shutdown(): void {
    this.quitting = true;
    void this.recorder.discard();
    void this.control.stop();
    this.tracker.dispose();
    this.tasks.dispose();
    this.stream.stop();
    this.chats.stopAll();
    this.mouse.stop();
    this.clipQueue?.dispose();
    this.uia.dispose();
    this.updates.dispose();
    if (this.frontTimer) clearInterval(this.frontTimer);
    if (this.bubble) clearTimeout(this.bubble.timer);
    globalShortcut.unregisterAll();
  }

  // --- windows ------------------------------------------------------------------------------------------

  private page(view: string): { url?: string; file?: string; hash: string } {
    return this.rendererUrl
      ? { url: `${this.rendererUrl}#${view}`, hash: view }
      : { file: join(__dirname, "../renderer/index.html"), hash: view };
  }

  private load(win: BrowserWindow, view: string): void {
    const p = this.page(view);
    if (p.url) void win.loadURL(p.url);
    else void win.loadFile(p.file as string, { hash: p.hash });
  }

  private webPreferences() {
    return {
      preload: join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    };
  }

  /** A file path, not a decoded image: Windows then takes every size from the .ico for the title bar and the task bar. */
  private icon(): string {
    return join(this.resources, process.platform === "win32" ? "icon.ico" : "icon.png");
  }

  private idleSize() {
    return idleSize(this.store.get().octopusSize);
  }

  private idlePoint(): Point {
    const work = screen.getPrimaryDisplay().workArea;
    const saved = this.store.get().position;
    if (!saved) return defaultIdle(work, this.idleSize());
    const near = screen.getDisplayNearestPoint(saved).workArea;
    return clampPoint(saved, this.idleSize(), near);
  }

  private createOcto(): BrowserWindow {
    const p = this.idlePoint();
    const win = new BrowserWindow({
      ...p,
      ...this.idleSize(),
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: false,
      alwaysOnTop: true,
      backgroundColor: "#00000000",
      title: this.t("app.name"),
      icon: this.icon(),
      webPreferences: this.webPreferences(),
    });
    win.setAlwaysOnTop(true, "floating");
    win.on("blur", () => {
      // while recording nothing holds the panel on the screen, also not the pin: the program under it is being used
      const held = !this.recorder.active && (this.pinned || this.store.get().panelPinned || this.steppingRun());
      if (this.mode === "panel" && !this.drag && !held && !this.dialogOpen) this.closePanel();
    });
    win.on("close", (e) => {
      if (!this.quitting) {
        e.preventDefault();
        this.closePanel();
      }
    });
    this.load(win, "octopus");
    return win;
  }

  openSettings(): void {
    // the administrator may have turned something on since (a tab can depend on it)
    if (this.client) void this.refreshFeatures(this.client, true).catch(() => {});
    const ready = this.settingsWin && !this.settingsWin.isDestroyed() ? this.settingsWin : null;
    const win = ready ?? this.createSettings();
    // a window still loading shows its background at once, the click is answered right away
    win.show();
    win.focus();
  }

  /**
   * The settings window, not shown yet. It is made ahead of time and only hidden when closed, so opening it (also with
   * the desktop icon while the app runs) does not wait for a new page.
   */
  private createSettings(): BrowserWindow {
    const win = new BrowserWindow({
      width: 800,
      height: 580,
      minWidth: 640,
      minHeight: 460,
      show: false,
      backgroundColor: settingsOverlay().color,
      autoHideMenuBar: true,
      title: `${this.t("app.name")}: ${this.t("settings.title")}`,
      icon: this.icon(),
      // our own title bar: no small icon and no caption, only the window buttons over the page (the page is the drag area)
      titleBarStyle: "hidden",
      titleBarOverlay: settingsOverlay(),
      webPreferences: this.webPreferences(),
    });
    const retheme = () => {
      if (!win.isDestroyed()) win.setTitleBarOverlay(settingsOverlay());
    };
    nativeTheme.on("updated", retheme);
    win.on("closed", () => nativeTheme.off("updated", retheme));
    win.setMenu(null);
    win.setIcon(this.icon());
    // the task bar button takes its icon from these details; without them a dev run shows electron.exe's logo
    if (process.platform === "win32") win.setAppDetails({ appId: appId(), appIconPath: this.icon(), appIconIndex: 0 });
    win.on("close", (e) => {
      if (this.quitting) return;
      e.preventDefault();
      win.hide();
      // the recording field may have paused the shortcut
      this.applyShortcut(this.store.get().shortcut);
      // the next opening starts on a fresh page, loaded while nobody waits
      win.webContents.reload();
    });
    win.on("closed", () => {
      this.settingsWin = null;
    });
    this.load(win, "settings");
    this.settingsWin = win;
    return win;
  }

  /** What the administrator turned on for this app. Nothing until XBPM says so. */
  private features(): Features {
    // an older XBPM does not know every feature: the missing ones are off
    return { ...NO_FEATURES, ...(this.account?.features ?? {}) };
  }

  /**
   * The chat window of an agent (opened from the Agents tab of the panel). One window per agent: opening it again
   * brings the window to the front. Works only when the administrator turned chats with agents on.
   */
  openChat(agentId: string, name = ""): void {
    if (!this.features().agents || !agentId) return;
    const existing = this.chatWins.get(agentId);
    if (existing && !existing.isDestroyed()) {
      if (existing.isMinimized()) existing.restore();
      existing.show();
      existing.focus();
      return;
    }
    this.makeWay();
    const win = new BrowserWindow({
      width: 820,
      height: 760,
      minWidth: 480,
      minHeight: 420,
      show: false,
      autoHideMenuBar: true,
      title: `${this.t("app.name")}: ${this.t("chat.title")}`,
      icon: this.icon(),
      webPreferences: this.webPreferences(),
    });
    win.setMenu(null);
    win.setIcon(this.icon());
    if (process.platform === "win32") win.setAppDetails({ appId: appId(), appIconPath: this.icon(), appIconIndex: 0 });
    win.once("ready-to-show", () => win.show());
    win.on("closed", () => {
      if (this.chatWins.get(agentId) === win) this.chatWins.delete(agentId);
    });
    // links in an answer never navigate this window
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    this.load(win, `chat?${new URLSearchParams({ agent: agentId, name }).toString()}`);
    this.chatWins.set(agentId, win);
  }

  /** A piece of an answer goes to the chat windows (each shows only its own chat). */
  private chatEvent(event: ChatEvent): void {
    for (const win of this.chatWins.values()) {
      if (!win.isDestroyed()) win.webContents.send(CH.chatEvent, event);
    }
  }

  /** The window with the tasks of the person: a list, a task with its content and the buttons to decide. */
  openTasks(id?: string): void {
    if (!this.features().tasks) {
      if (id) return;
      return this.openTaskList(this.tasks.list()[0]?.url ?? "");
    }
    this.pendingTask = id ?? null;
    const existing = this.tasksWin;
    if (existing && !existing.isDestroyed()) {
      if (existing.isMinimized()) existing.restore();
      existing.show();
      existing.focus();
      if (id) existing.webContents.send(CH.showTaskEvent, id);
      return;
    }
    this.makeWay();
    const win = new BrowserWindow({
      width: 900,
      height: 720,
      minWidth: 520,
      minHeight: 420,
      show: false,
      autoHideMenuBar: true,
      title: `${this.t("app.name")}: ${this.t("tasks.title")}`,
      icon: this.icon(),
      webPreferences: this.webPreferences(),
    });
    win.setMenu(null);
    // same as the settings window: the icon is set again after creation and the task bar button gets the app details,
    // otherwise Windows shows the Electron logo
    win.setIcon(this.icon());
    if (process.platform === "win32") win.setAppDetails({ appId: appId(), appIconPath: this.icon(), appIconIndex: 0 });
    win.once("ready-to-show", () => win.show());
    win.on("closed", () => {
      this.tasksWin = null;
    });
    // links in a task never navigate this window
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    this.load(win, "tasks");
    this.tasksWin = win;
  }

  private setMode(mode: OctoMode, bounds: Rect): void {
    this.mode = mode;
    this.octo.setBounds(bounds);
    this.broadcast();
  }

  /** Opens the panel: next to the mouse pointer (shortcut) or growing from the octopus (click). */
  private showPanel(capture: Capture | null, anchor: "cursor" | "octopus"): void {
    const cursor = screen.getCursorScreenPoint();
    const work = screen.getDisplayNearestPoint(anchor === "cursor" ? cursor : this.octo.getBounds()).workArea;
    const bounds = anchor === "cursor" ? panelNearCursor(cursor, work) : panelFromOctopus(this.octo.getBounds(), work);
    this.setMode("panel", bounds);
    if (capture) this.octo.webContents.send(CH.captureEvent, capture);
    this.octo.show();
    this.octo.focus();
    if (this.recorder.active) this.roomForRecording();
  }

  /** A recording starts: the panel and the mascot leave the screen. One that ends by itself brings the panel back. */
  private recordingChanged(): void {
    const on = this.recorder.active;
    if (on !== this.wasRecording && !this.octo.isDestroyed()) {
      this.wasRecording = on;
      if (on) {
        this.closePanel();
        if (Notification.isSupported()) this.toast(this.t("record.hidden"), this.t("record.hiddenHelp", { shortcut: this.shortcutLabel() }), () => this.showPanel(null, "octopus"));
      } else if (this.mode !== "panel") this.showPanel(null, "octopus");
    }
    this.broadcast();
  }

  /** While a step is done here the mouse goes through the app's own window, so it is never in the way of a click. */
  private acting(on: boolean): void {
    if (!this.octo.isDestroyed()) this.octo.setIgnoreMouseEvents(on);
  }

  /** Another window of the app opens: the panel goes away, unless the person pinned it. */
  private makeWay(): void {
    if (!this.store.get().panelPinned) this.closePanel();
  }

  closePanel(): void {
    // a recording has the screen to itself, not even the mascot stays on it
    const leave = this.recorder.active || !this.store.get().showOctopus;
    if (this.mode !== "panel") {
      if (leave) this.octo.hide();
      return;
    }
    this.pinned = false;
    const p = this.idlePoint();
    this.setMode("idle", { ...p, ...this.idleSize() });
    if (leave) this.octo.hide();
  }

  /** Remembers the last foreign window in front, so a click on the octopus can still read its selection. */
  private watchFront(): void {
    const kb = this.keyboard;
    if (!kb) return;
    this.frontTimer = setInterval(() => {
      try {
        const fg = kb.foreground();
        if (!fg || kb.same(fg, this.lastOther)) return;
        if (kb.appOf(fg).pid !== process.pid) this.lastOther = fg;
      } catch {
        /* the window vanished meanwhile */
      }
    }, 200);
  }

  /** Click on the octopus on the desktop: the selection of the window that was in front before the click goes in. */
  private async openFromOctopus(): Promise<void> {
    const kb = this.keyboard;
    const source = this.lastOther;
    if (this.mode === "panel" || !kb || !source) return this.showPanel(null, "octopus");
    if (isExcluded(kb.appOf(source).exe, this.store.get().excluded)) return this.showPanel(null, "octopus");
    this.hideBubble();
    this.source = source;
    const text = await this.copyFrom(source);
    this.showPanel(text ? { text, fromSelection: true, editable: "unknown" } : null, "octopus");
  }

  /** Global shortcut: remember the window in front, read its selection, open the panel. */
  async summon(): Promise<void> {
    if (this.mode === "panel" && this.octo.isFocused()) {
      this.closePanel();
      return;
    }
    this.hideBubble();
    // while recording the shortcut only shows the steps, no key is sent to the recorded program
    if (this.recorder.active) return this.showPanel(null, "octopus");
    this.source = this.keyboard?.foreground() ?? null;
    const text = this.source ? await this.copyFrom(this.source) : "";
    this.showPanel({ text, fromSelection: Boolean(text), editable: "unknown" }, "cursor");
  }

  /** Selected text of the window through Ctrl+C (the clipboard comes back whole), empty when nothing is selected. */
  private async copyFrom(source: WindowHandle): Promise<string> {
    const kb = this.keyboard;
    if (!kb) return "";
    if (!kb.same(kb.foreground(), source) && !kb.focus(source)) return "";
    try {
      const capture = () => captureSelection(kb, electronClip);
      return await (this.clipQueue ? this.clipQueue.quiet(capture) : capture());
    } catch {
      return "";
    }
  }

  // --- mouse calling ------------------------------------------------------------------------------------

  /** Starts or stops the mouse hook for the chosen trigger and the pause from the tray. */
  private async applyTrigger(): Promise<void> {
    const s = this.store.get();
    this.gestures.setTrigger(s.trigger);
    if (s.trigger === "shortcut" || s.paused || !this.keyboard) {
      this.mouse.stop();
      this.hideBubble();
      this.mouseUnavailable = !this.keyboard && s.trigger !== "shortcut";
      this.broadcast();
      return;
    }
    if (this.mouse.running) return;
    const started = await this.mouse.start(
      (e) => this.onMouse(e),
      () => {
        this.mouseUnavailable = true;
        this.hideBubble();
        this.broadcast();
      },
    );
    this.mouseUnavailable = !started;
    if (started && s.trigger === "selection") this.ensureBubble();
    this.broadcast();
  }

  private onMouse(raw: MouseEvt): void {
    // the hook gives physical pixels, windows are placed in scaled ones
    const e = { ...raw, ...screen.screenToDipPoint({ x: raw.x, y: raw.y }) };
    if (this.bubble && this.bubbleWin) {
      const bounds = this.bubbleWin.getBounds();
      if (bubbleGone(e, bounds, this.bubble.anchor)) this.hideBubble();
      else if (e.kind !== "move") return; // a click on the small octopus is not a gesture
    }
    const gesture = this.gestures.feed(e);
    if (gesture) void this.onGesture(gesture);
  }

  private async onGesture(g: Gesture): Promise<void> {
    // while recording, marking text is part of the recording, not a request for a process. A test marks text itself.
    if (this.recorder.active || this.control.state().run) return;
    const kb = this.keyboard;
    if (!kb) return;
    const seq = ++this.gestureSeq;
    const source = kb.foreground();
    if (!source) return;
    const owner = kb.appOf(source);
    if (owner.pid === process.pid || isExcluded(owner.exe, this.store.get().excluded)) return;

    if (g.kind === "select") {
      await pause(60); // the app updates its selection right after the button goes up
      const sel = this.fromOwner(await this.uia.read(), owner.pid);
      if (seq !== this.gestureSeq) return;
      if (sel.status === "text") this.showBubble(g, source, sel.text, sel.editable);
      else if (sel.status === "unknown" && g.overText) this.showBubble(g, source, null, "unknown");
      return;
    }

    // Ctrl + right button: the app's own context menu opens too
    this.hideBubble();
    const sel = this.fromOwner(await this.uia.read(), owner.pid);
    if (seq !== this.gestureSeq) return;
    let text = sel.status === "text" ? sel.text : "";
    const editable: Editable = sel.status === "text" ? sel.editable : "unknown";
    if (sel.status === "unknown") {
      await pause(150);
      if (kb.menuOpen(source) || !kb.same(kb.foreground(), source)) await kb.escape();
      text = await this.copyFrom(source);
    }
    this.source = source;
    this.showPanel({ text, fromSelection: Boolean(text), editable }, "cursor");
  }

  /** Text from another process than the window in front (focus moved meanwhile) does not count. */
  private fromOwner(sel: Selection, pid: number): Selection {
    return sel.status === "text" && sel.pid !== pid ? { status: "unknown" } : sel;
  }

  /** The small octopus window: never takes the focus, so the selection and the app in front stay as they are. */
  private ensureBubble(): BrowserWindow {
    if (this.bubbleWin && !this.bubbleWin.isDestroyed()) return this.bubbleWin;
    const win = new BrowserWindow({
      ...bubbleSize(this.store.get().bubbleSize),
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      focusable: false,
      skipTaskbar: true,
      hasShadow: false,
      alwaysOnTop: true,
      backgroundColor: "#00000000",
      title: this.t("app.name"),
      icon: this.icon(),
      webPreferences: this.webPreferences(),
    });
    win.setAlwaysOnTop(true, "pop-up-menu");
    win.on("close", (e) => {
      if (!this.quitting) {
        e.preventDefault();
        this.hideBubble();
      }
    });
    this.load(win, "bubble");
    this.bubbleWin = win;
    return win;
  }

  private showBubble(at: Point, source: WindowHandle, text: string | null, editable: Editable): void {
    this.hideBubble();
    const win = this.ensureBubble();
    win.setBounds(panelNearCursor(at, screen.getDisplayNearestPoint(at).workArea, bubbleSize(this.store.get().bubbleSize)));
    win.showInactive();
    this.mouse.watchMoves(true);
    this.bubble = { anchor: at, source, text, editable, timer: this.bubbleTimer() };
  }

  /** Hides the small octopus when its time is up, unless the pointer rests on it. */
  private bubbleTimer(): ReturnType<typeof setTimeout> {
    return setTimeout(() => {
      if (!this.bubble || !this.bubbleWin) return;
      const p = screen.getCursorScreenPoint();
      const b = this.bubbleWin.getBounds();
      const over = p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height;
      if (over) this.bubble.timer = this.bubbleTimer();
      else this.hideBubble();
    }, BUBBLE_MS);
  }

  private hideBubble(): void {
    if (!this.bubble) return;
    clearTimeout(this.bubble.timer);
    this.bubble = null;
    this.mouse.watchMoves(false);
    if (this.bubbleWin && !this.bubbleWin.isDestroyed()) this.bubbleWin.hide();
  }

  /** Click on the small octopus: the app in front still has the selection (the bubble never takes the focus). */
  private async onBubbleClick(): Promise<void> {
    const b = this.bubble;
    if (!b) return;
    this.hideBubble();
    this.source = b.source;
    const text = b.text ?? (await this.copyFrom(b.source));
    this.showPanel({ text, fromSelection: Boolean(text), editable: b.text === null ? "unknown" : b.editable }, "cursor");
  }

  // --- copy & paste in a row ----------------------------------------------------------------------------

  private createClipQueue(kb: Keyboard): ClipQueue {
    return new ClipQueue({
      readText: () => electronClip.readText(),
      writeText: async (text) => {
        await clipboard.writeText(text);
      },
      sequence: () => kb.clipboardSequence(),
      concealed: () => kb.clipboardConcealed(),
      bindPaste: (handler) => globalShortcut.register(PASTE_KEY, handler),
      unbindPaste: () => globalShortcut.unregister(PASTE_KEY),
      sendPaste: () => kb.pasteHeld(),
      changed: () => this.broadcast(),
      finished: (count) => {
        if (Notification.isSupported()) this.toast(this.t("clip.done", { count }), "", () => this.showPanel(null, "octopus"));
      },
    });
  }

  private async onClipAction(action: ClipAction): Promise<boolean> {
    const queue = this.clipQueue;
    if (!queue) return false;
    switch (action?.kind) {
      case "collect":
        queue.collect();
        return true;
      case "stop":
        queue.stop();
        return true;
      case "clear":
        queue.clear();
        return true;
      case "remove":
        queue.remove(Number(action.id));
        return true;
      case "paste": {
        const ok = await queue.paste();
        // the panel makes way, so Ctrl+V goes where the person was working
        if (ok && this.mode === "panel") {
          this.closePanel();
          if (this.lastOther) this.keyboard?.focus(this.lastOther);
        }
        return ok;
      }
      default:
        return false;
    }
  }

  private clipMenu(): Electron.MenuItemConstructorOptions[] {
    const clip = this.clipQueue?.state();
    if (!clip) return [];
    const item = (label: string, kind: "collect" | "stop" | "paste") => ({ label, click: () => void this.onClipAction({ kind }) });
    const auto = {
      label: this.t("clip.auto"),
      type: "checkbox" as const,
      checked: Boolean(clip.auto),
      click: () => void this.saveSettings({ clipAuto: !clip.auto }),
    };
    if (clip.auto) return [{ type: "separator" }, auto, { type: "separator" }];
    return [
      { type: "separator" },
      auto,
      ...(clip.mode === "off" ? [item(this.t("clip.collect"), "collect")] : [item(this.t("clip.stop"), "stop")]),
      ...(clip.items.length && clip.mode !== "paste" ? [item(this.t("clip.paste"), "paste")] : []),
      { type: "separator" },
    ];
  }

  // --- tray and shortcut --------------------------------------------------------------------------------

  private createTray(): void {
    const image = nativeImage.createFromPath(join(this.resources, "tray.png"));
    this.tray = new Tray(image.isEmpty() ? this.icon() : image);
    this.tray.on("click", () => this.showPanel(null, "octopus"));
    this.updateTray();
  }

  private updateTray(): void {
    if (!this.tray) return;
    const s = this.store.get();
    const unseen = this.tracker.unseen;
    const waiting = this.tasks.list();
    const tip = [this.t("app.name")];
    if (unseen) tip.push(this.t("octo.unseen", { count: unseen }));
    if (waiting.length) tip.push(this.t("tray.tasks", { count: waiting.length }));
    const testing = this.control.state().run;
    if (testing) tip.push(this.t("control.running", { test: testing.test, name: testing.startedBy }));
    this.tray.setToolTip(tip.join("\n"));
    this.tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: this.t("tray.open"), click: () => this.showPanel(null, "octopus") },
        ...(this.control.state().run?.waiting ? [{ label: this.t("control.next"), click: () => this.control.next() }] : []),
        ...(this.control.state().run
          ? [{ label: this.t("control.stopTest", { test: this.control.state().run!.test }), click: () => void this.tryControl(() => this.control.stopRun()) }]
          : []),
        ...(waiting.length
          ? [{ label: this.t("tray.tasks", { count: waiting.length }), click: () => this.openTasks() }]
          : []),
        ...(this.tasks.status === "consent" ? [{ label: this.t("tray.tasksConsent"), click: () => this.openSettings() }] : []),
        {
          label: s.showOctopus ? this.t("tray.hide") : this.t("tray.show"),
          click: () => this.saveSettings({ showOctopus: !s.showOctopus }),
        },
        ...(s.trigger === "shortcut"
          ? []
          : [
              {
                label: this.t("tray.paused"),
                type: "checkbox" as const,
                checked: s.paused,
                click: () => this.saveSettings({ paused: !s.paused }),
              },
            ]),
        ...this.clipMenu(),
        { label: this.t("tray.settings"), click: () => this.openSettings() },
        ...(this.updates.downloaded
          ? [{ label: this.t("tray.update", { version: this.updates.downloaded }), click: () => this.updates.installNow() }]
          : []),
        { type: "separator" },
        { label: this.t("tray.quit"), click: () => app.quit() },
      ]),
    );
  }

  private applyShortcut(accelerator: string): boolean {
    this.dropShortcut();
    try {
      const registered = globalShortcut.register(accelerator, () => void this.summon());
      if (registered) this.summonKey = accelerator;
      return registered;
    } catch {
      return false;
    }
  }

  /** Only the calling shortcut: a Ctrl+V taken for copy & paste in a row stays. */
  private dropShortcut(): void {
    if (this.summonKey) globalShortcut.unregister(this.summonKey);
    this.summonKey = "";
  }

  private setShortcut(accelerator: string): Result<AppState> {
    const previous = this.store.get().shortcut;
    let registered: boolean;
    try {
      registered = this.applyShortcut(accelerator);
    } catch {
      registered = false;
    }
    if (!registered) {
      this.applyShortcut(previous);
      return fail(new AppError("shortcutBusy"));
    }
    this.store.update({ shortcut: accelerator });
    this.broadcast();
    return ok(this.state());
  }

  // in dev the exe is electron.exe, which without the app path opens its default "run a command" screen
  private setAutostart(openAtLogin: boolean): void {
    if (app.isPackaged) app.setLoginItemSettings({ openAtLogin });
    else app.setLoginItemSettings({ openAtLogin, path: process.execPath, args: [app.getAppPath()] });
  }

  private resizeOcto(before: number): void {
    const { position, octopusSize } = this.store.get();
    if (position) {
      const work = screen.getDisplayNearestPoint(position).workArea;
      this.store.update({ position: resizeAround(position, idleSize(before), idleSize(octopusSize), work) });
    }
    if (this.mode === "idle") this.octo.setBounds({ ...this.idlePoint(), ...this.idleSize() });
  }

  private saveSettings(patch: SettingsPatch): Result<AppState> {
    const before = this.store.get();
    const next = this.store.update(patch);
    if (next.lang !== before.lang) this.updateTray();
    if (patch.autostart !== undefined && patch.autostart !== before.autostart) {
      this.setAutostart(next.autostart);
    }
    if (patch.showOctopus !== undefined) {
      if (next.showOctopus) this.octo.showInactive();
      else if (this.controlSign) this.octo.showInactive();
      else if (this.mode === "idle") this.octo.hide();
    }
    if (next.octopusSize !== before.octopusSize) this.resizeOcto(before.octopusSize);
    if (next.clipAuto !== before.clipAuto) this.clipQueue?.setAuto(next.clipAuto);
    if (next.lang !== before.lang && this.settingsWin) this.settingsWin.setTitle(`${this.t("app.name")}: ${this.t("settings.title")}`);
    if (next.historyLimit !== before.historyLimit) this.history.trim();
    if (next.trigger !== before.trigger || next.paused !== before.paused) void this.applyTrigger();
    if (next.taskNotify !== before.taskNotify) this.watchTasks();
    if (next.theme !== before.theme) nativeTheme.themeSource = next.theme;
    this.updateTray();
    this.broadcast();
    return ok(this.state());
  }

  // --- account ------------------------------------------------------------------------------------------

  /** Client for the saved server, created on first use (reads the server metadata once). */
  private async ensureClient(): Promise<XbpmClient> {
    const server = this.store.get().server;
    if (!server || !this.vault.load()) throw new AppError("signedOut");
    if (this.client && this.clientFor === server) return this.client;
    const meta = await discover(server);
    this.client = new XbpmClient(meta, this.vault);
    this.clientFor = server;
    return this.client;
  }

  /** XBPM did not answer while we hold a session: ask again instead of leaving the person at "sign in". */
  private readonly accountRetry = new Retry(() => {
    if (!this.quitting && !this.account) void this.refreshAccount();
  });

  private async refreshAccount(): Promise<void> {
    try {
      const client = await this.ensureClient();
      this.account = await client.me();
      this.accountRetry.reset();
      this.followAccountLang();
    } catch (err) {
      if (err instanceof AppError && err.code === "signedOut") this.account = null;
      else if (!this.account) this.accountRetry.later();
    }
    this.broadcast();
  }

  /** The administrator may turn tasks and files on or off any time: ask again every few minutes (and when asked to). */
  private async refreshFeatures(client: XbpmClient, force = false): Promise<void> {
    if (!force && Date.now() - this.featuresAt < 5 * 60_000) return;
    this.featuresAt = Date.now();
    try {
      const account = await client.me();
      const before = JSON.stringify(this.account?.features ?? null);
      this.account = account;
      if (JSON.stringify(account.features ?? null) !== before) this.broadcast();
    } catch (err) {
      if (err instanceof AppError && err.code === "signedOut") throw err;
      // a network hiccup keeps what we know
    }
  }

  /** While the language is on automatic, the app speaks the language of the signed in account. */
  private followAccountLang(): void {
    const settings = this.store.get();
    const lang = matchLang(this.account?.language);
    if (!settings.langAuto || !lang || lang === settings.lang) return;
    this.store.update({ lang });
    this.settingsWin?.setTitle(`${this.t("app.name")}: ${this.t("settings.title")}`);
    this.updateTray();
  }

  private async signIn(raw: string): Promise<Result<Account>> {
    const typed = normalizeServer(raw);
    if (!typed) return fail(new AppError("server"));
    this.signing?.abort();
    const signing = new AbortController();
    this.signing = signing;
    this.broadcast();
    try {
      const { server, meta } = await this.discoverAny(typed);
      if (this.store.get().server !== server) await this.signOut();
      const tokens = await login(meta, {
        openExternal: (url) => shell.openExternal(url),
        lang: this.store.get().lang,
        signal: signing.signal,
        fetchFn: labelled(userAgent(app.getVersion(), hostname())),
        scopes: this.store.get().control ? [CONTROL_SCOPE] : [],
      });
      this.store.update({ server });
      this.client = new XbpmClient(meta, this.vault);
      this.clientFor = server;
      this.client.accept(tokens);
      this.account = await this.client.me();
      this.featuresAt = Date.now();
      this.followAccountLang();
      this.processes = [];
      this.watchTasks();
      if (this.store.get().control) this.control.resume();
      this.settingsWin?.show();
      this.settingsWin?.focus();
      return ok(this.account);
    } catch (err) {
      return fail(err);
    } finally {
      if (this.signing === signing) this.signing = null;
      this.broadcast();
    }
  }

  /** Server metadata for the typed address, or for its root when the address was copied from an XBPM page. */
  private async discoverAny(typed: string): Promise<{ server: string; meta: Awaited<ReturnType<typeof discover>> }> {
    const [server, root] = serverCandidates(typed);
    try {
      return { server: server as string, meta: await discover(server as string) };
    } catch (err) {
      // a page address answers with that page, not with XBPM metadata: only then the root is worth a try
      if (!root || !(err instanceof AppError) || err.code !== "notXbpm") throw err;
    }
    return { server: root, meta: await discover(root) };
  }

  private async signOut(): Promise<void> {
    // while the tokens still work, so XBPM hears that the test was ended
    await this.recorder.discard();
    await this.control.stop();
    const client = this.client;
    this.client = null;
    this.clientFor = "";
    this.account = null;
    this.processes = [];
    this.tasks.stop();
    this.stream.stop();
    this.chats.stopAll();
    for (const win of this.chatWins.values()) if (!win.isDestroyed()) win.close();
    if (client) await client.signOut();
    else this.vault.save(null);
    this.broadcast();
  }

  // --- control: tests run on this computer --------------------------------------------------------------

  private async turnControl(on: boolean): Promise<Result<null>> {
    this.store.update({ control: on });
    if (!on) {
      await this.control.stop();
      this.broadcast();
      return ok(null);
    }
    try {
      await this.control.start();
      return ok(null);
    } catch (err) {
      // the usual sign in does not ask for this consent: now the person wants it
      const again = statusOf(err) === "consent" ? await this.signIn(this.store.get().server) : fail(err);
      if (again.ok) return ok(null);
      this.store.update({ control: false });
      await this.control.stop();
      this.broadcast();
      return again;
    }
  }

  private async tryControl<T = null>(job: () => Promise<T | void>): Promise<Result<T>> {
    try {
      return ok(((await job()) ?? null) as T);
    } catch (err) {
      return fail(err);
    } finally {
      this.broadcast();
    }
  }

  private controlStarted(run: ControlRun): void {
    if (Notification.isSupported())
      this.toast(this.t("control.toast", { test: run.test }), this.t("control.toastBody", { name: run.startedBy }), () => this.openSettings());
  }

  private controlDone(result: ControlResult): void {
    if (!Notification.isSupported()) return;
    const title = this.t(result.status === "passed" ? "auto.passed" : result.status === "failed" ? "auto.failed" : "auto.unfinished", { test: result.test });
    this.toast(title, result.note || this.t("auto.counts", { ...result.counts }), () => this.openTestResult());
  }

  /** The last result, in the XBPM the person signed in to. */
  private openTestResult(): void {
    this.openXbpm(this.control.state().last?.link);
  }

  /** A path the person records by hand. */
  private async record(command: RecordCommand): Promise<void> {
    const r = this.recorder;
    const n = (v: unknown) => (Number.isInteger(v) ? (v as number) : -1);
    const text = (v: unknown, max = 1000) => (typeof v === "string" ? v.slice(0, max) : "");
    const c = command as unknown as Record<string, unknown>;
    switch (command?.do) {
      case "web":
      case "program": {
        const { run } = this.control.state();
        if (run) throw new AppError("control.busy");
        if (command.do === "program") {
          return r.startProgram(text(c.name));
        }
        const target = testTarget("", text(c.address), this.store.get().controlHosts, []);
        if (target && "refused" in target) throw new AppError("control.host", { host: target.refused });
        if (!target || !("url" in target)) throw new AppError("control.where");
        return r.startWeb(target.url, c.fresh === true);
      }
      case "stop":
        return r.stop();
      case "discard":
        return r.discard();
      case "point":
        return r.newPoint();
      case "pick":
        return r.pick();
      case "check":
        return r.check(text(c.text));
      case "remove":
        return r.remove(n(c.point), n(c.id));
      case "removePoint":
        return r.removePoint(n(c.point));
      case "rename":
        return r.rename(n(c.point), text(c.title, 200));
      case "value":
        return r.edit(n(c.point), n(c.id), { value: text(c.value) });
      case "secret":
        return r.edit(n(c.point), n(c.id), { secret: c.secret === true });
      case "send": {
        await r.stop();
        const payload = r.payload(text(c.name, 120), text(c.testId, 36));
        if (!payload.name && !payload.test_id) throw new AppError("control.recordName");
        const made = await this.control.record(payload);
        return r.done(made.link, made.added);
      }
      case "open":
        return this.openXbpm(r.view()?.sent?.link);
    }
  }

  /** The list of steps and the buttons under it need height, the panel takes what the screen gives. */
  private roomForRecording(): void {
    if (this.mode !== "panel") return;
    const b = this.octo.getBounds();
    const work = screen.getDisplayMatching(b).workArea;
    const size = { width: b.width, height: Math.max(b.height, Math.min(760, work.height - 24)) };
    this.octo.setBounds({ ...clampPoint(b, size, work), ...size });
  }

  private openXbpm(link: string | undefined): void {
    const authorize = this.client?.meta.authorization_endpoint;
    if (link?.startsWith("/") && authorize) this.openLink(new URL(link, authorize).href);
  }

  private async startAuto(goal: string, where: string): Promise<void> {
    const { controlHosts, controlPrograms } = this.store.get();
    const target = testTarget(goal, where, controlHosts, controlPrograms);
    if (!target) throw new AppError("control.where");
    if ("refused" in target) throw new AppError("control.host", { host: target.refused });
    await this.control.auto(goal, target);
  }

  /** A test the person leads step by step: the panel with „next step” stays while they look at the tested program. */
  private steppingRun(): boolean {
    const { stepping, pace, run } = this.control.state();
    return Boolean((stepping || pace) && run);
  }

  /** While a test runs the mascot is on the screen, on top of everything, and never on a picture of the screen. */
  private controlChanged(): void {
    const sign = this.control.state().run !== null;
    if (sign !== this.controlSign && !this.octo.isDestroyed()) {
      this.controlSign = sign;
      this.octo.setContentProtection(sign);
      this.octo.setAlwaysOnTop(true, sign ? "screen-saver" : "floating");
      if (sign) this.octo.showInactive();
      else if (!this.store.get().showOctopus && this.mode === "idle") this.octo.hide();
    }
    this.broadcast();
  }

  private openTestBrowser(): Promise<void> {
    const host = this.store.get().controlHosts.find((h) => !h.startsWith("*")) ?? "";
    const local = isLocalHost(host.replace(/:\d+$/, ""));
    return this.testBrowser.show(host && `${local ? "http" : "https"}://${host}`).catch((err: unknown) => {
      const key = (err as { key?: TextKey }).key;
      throw key ? new AppError("server.message", { message: this.t(key) }) : err;
    });
  }

  /** Only a file the person chose in the system dialog gets on the list, never a path from a test. */
  private async pickProgram(): Promise<void> {
    const options = { title: this.t("control.programPick"), filters: [{ name: this.t("control.programs"), extensions: ["exe"] }], properties: ["openFile" as const] };
    const parent = BrowserWindow.getFocusedWindow();
    const picked = await (parent ? dialog.showOpenDialog(parent, options) : dialog.showOpenDialog(options));
    const path = picked.filePaths[0];
    if (!picked.canceled && path) this.allowProgram(await programFromFile(path));
  }

  private allowProgram(program: ControlProgram | null): void {
    if (!program) throw new AppError("server.message", { message: this.t("control.programBad") });
    this.store.update({ controlPrograms: cleanPrograms([...this.store.get().controlPrograms, program]) });
    this.control.forgetRejected();
  }

  // --- runs ---------------------------------------------------------------------------------------------

  private async listProcesses(): Promise<Result<ChannelProcess[]>> {
    try {
      const client = await this.ensureClient();
      await this.refreshFeatures(client);
      this.processes = await client.processes();
      const recent = this.store.get().recent;
      const rank = (id: string) => {
        const i = recent.indexOf(id);
        return i < 0 ? recent.length : i;
      };
      const sorted = [...this.processes].sort((a, b) => rank(a.id) - rank(b.id) || a.name.localeCompare(b.name));
      return ok(sorted);
    } catch (err) {
      if (err instanceof AppError && err.code === "signedOut") this.account = null;
      this.broadcast();
      return fail(err);
    }
  }

  private async startRun(req: StartRequest): Promise<Result<TrackedRun>> {
    try {
      const client = await this.ensureClient();
      const process = this.processes.find((p) => p.id === req.processId);
      if (!process) throw new AppError("http", { status: "404" });
      const brief = await client.start({ process_id: process.id, text: req.text, values: req.values, ...(req.files?.length ? { files: req.files } : {}) });
      this.store.used(process.id);
      const run = this.tracker.add(brief, process, req.canPaste && Boolean(this.source));
      this.keep(run, req.text);
      return ok(run);
    } catch (err) {
      return fail(err);
    }
  }

  /** Writes the run to the history on disk (the input text stays from the start of the run). */
  private keep(run: TrackedRun, input?: string): void {
    const before = this.history.list().find((e) => e.id === run.id);
    this.history.save({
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
    const watching = this.mode === "panel" && this.octo.isFocused() && run.showResult;
    if (!watching) {
      this.tracker.markUnseen(run.id);
      this.notify(run);
    }
    this.updateTray();
  }

  private notify(run: TrackedRun): void {
    if (!Notification.isSupported()) return;
    const title =
      run.status === "succeeded"
        ? this.t("notify.done", { name: run.name })
        : run.status === "waiting_human"
          ? this.t("notify.waiting", { name: run.name })
          : this.t("notify.failed", { name: run.name });
    const body = run.status === "succeeded" ? run.result : run.error || "";
    this.toast(title, body, () => {
      this.showPanel(null, "octopus");
      this.octo.webContents.send(CH.showRunEvent, run.id);
    });
  }

  // --- tasks waiting in XBPM ----------------------------------------------------------------------------

  /** Polls tasks while someone is signed in and the notifications are on (started again after each sign in). */
  private watchTasks(): void {
    if (this.store.get().taskNotify && this.vault.load()) {
      this.tasks.start();
      this.stream.start();
    } else {
      this.tasks.stop();
      this.stream.stop();
    }
  }

  /** The client, or null when nobody is signed in (polling stops). Other errors are retried on the next tick. */
  private async taskSource(): Promise<TaskSource | null> {
    try {
      const client = await this.ensureClient();
      await this.refreshFeatures(client);
      return client;
    } catch (err) {
      if (err instanceof AppError && err.code === "signedOut") return null;
      throw err;
    }
  }

  /**
   * New tasks: one toast each (a few at most), clicking opens the task in XBPM. On the first poll after starting
   * the app or signing in only one toast says how many tasks are waiting. Tasks of runs started here, already
   * announced as waiting, get no second toast.
   */
  private tasksArrived(tasks: OpenTask[], first: boolean): void {
    if (!Notification.isSupported()) return;
    const announced = new Set(this.tracker.list().filter((r) => r.status === "waiting_human").map((r) => r.id));
    const fresh = tasks.filter((task) => !announced.has(task.run_id));
    if (!fresh.length) return;
    if (first || fresh.length > 3) {
      const key = first ? "notify.tasksWaiting" : "notify.tasksNew";
      this.toast(this.t(key, { count: fresh.length }), "", () => this.openTasks());
      return;
    }
    for (const task of fresh) {
      // in the app when the administrator turned tasks on, otherwise in XBPM in the browser
      this.toast(this.t("notify.task", { title: task.title }), task.process_name, () =>
        this.features().tasks ? this.openTasks(task.id) : this.openLink(task.url),
      );
    }
  }

  private toast(title: string, body: string, onClick: () => void): void {
    const n = new Notification({ title, body: body.slice(0, 240), icon: join(this.resources, "icon.png"), silent: false });
    this.toasts.add(n);
    const forget = () => this.toasts.delete(n);
    n.on("close", forget);
    n.on("failed", forget);
    n.on("click", () => {
      forget();
      onClick();
    });
    n.show();
  }

  /** Opens an address in the browser, only on the XBPM the person signed in to. */
  private openLink(url: string): void {
    const authorize = this.client?.meta.authorization_endpoint ?? "";
    if (isRunLink(url, authorize)) void shell.openExternal(url);
  }

  /** The task list in XBPM (the link of a task without the task). */
  private openTaskList(taskUrl: string): void {
    try {
      const url = new URL(taskUrl);
      url.search = "";
      this.openLink(url.href);
    } catch {
      // not an address
    }
  }

  private async listTasks(): Promise<Result<OpenTask[]>> {
    try {
      const client = await this.ensureClient();
      const items = await client.tasks();
      this.tasks.pollNow();
      return ok(items);
    } catch (err) {
      return fail(err);
    }
  }

  private async getTask(id: string): Promise<Result<TaskDetail>> {
    try {
      const client = await this.ensureClient();
      await this.refreshFeatures(client, true);
      if (!this.features().tasks) throw new AppError("tasksOff");
      return ok(await client.task(id));
    } catch (err) {
      return fail(err);
    }
  }

  private async decideTask(id: string, decision: TaskDecision): Promise<Result<null>> {
    try {
      const client = await this.ensureClient();
      client.language = this.store.get().lang;
      await client.decide(id, decision);
      this.tasks.pollNow();
      return ok(null);
    } catch (err) {
      return fail(err);
    }
  }

  private async claimTask(id: string, change: (client: XbpmClient) => Promise<TaskClaim | null>): Promise<Result<TaskClaim | null>> {
    try {
      const client = await this.ensureClient();
      client.language = this.store.get().lang;
      return ok(await change(client));
    } catch (err) {
      return fail(err);
    }
  }

  /** A link inside a task, clicked by the person: only web and mail addresses leave the app. */
  private openTaskLink(raw: string): void {
    try {
      const url = new URL(raw);
      if (["https:", "http:", "mailto:"].includes(url.protocol) && !url.username && !url.password) void shell.openExternal(url.href);
    } catch {
      // not an address
    }
  }

  /** An image of a task, fetched here (the page cannot reach the network) and handed over as a data address. */
  private async asset(src: string): Promise<AssetResult> {
    try {
      const client = await this.ensureClient();
      const origin = new URL(client.meta.authorization_endpoint).origin;
      const plan = planAsset(src, origin);
      if (!plan) return { ok: false };
      if (plan.kind === "inline") return { ok: true, src: plan.src };
      let type: string;
      let bytes: Uint8Array;
      if (plan.kind === "xbpm") {
        ({ type, bytes } = await client.asset(plan.path));
      } else {
        const res = await fetch(plan.url, { signal: AbortSignal.timeout(15_000), headers: { Accept: "image/*" } });
        if (!res.ok) return { ok: false };
        type = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
        bytes = new Uint8Array(await res.arrayBuffer());
      }
      if (!isImageType(type) || bytes.length === 0 || bytes.length > MAX_ASSET_BYTES) return { ok: false };
      return { ok: true, src: toDataUri(type, bytes) };
    } catch {
      return { ok: false };
    }
  }

  /** Files from the system dialog, read here. The panel is the parent, so it stays open (no close on blur meanwhile). */
  private async pickFiles(parent: BrowserWindow | null = null): Promise<PickedFile[]> {
    if (!this.features().files || this.dialogOpen) return [];
    this.dialogOpen = true;
    // a chat window asks for its own dialog, the panel for one over the octopus
    const owner = parent && parent !== this.octo && !parent.isDestroyed() ? parent : null;
    try {
      const picked = await dialog.showOpenDialog(owner ?? this.octo, { properties: ["openFile", "multiSelections"] });
      if (picked.canceled) return [];
      const out: PickedFile[] = [];
      for (const path of picked.filePaths.slice(0, 10)) {
        const { size } = await stat(path);
        const name = basename(path);
        const type = MIME[extname(name).toLowerCase()] ?? "application/octet-stream";
        out.push({ name, type, size, data: size > 0 && size <= MAX_ATTACHMENT_BYTES ? new Uint8Array(await readFile(path)) : null });
      }
      return out;
    } catch {
      return [];
    } finally {
      this.dialogOpen = false;
      if (!owner && this.mode === "panel" && !this.octo.isDestroyed()) {
        this.octo.show();
        this.octo.focus();
      }
    }
  }

  // --- remotes (Pilot add-on) ------------------------------------------------------------------------------

  /** Runs a call of the remotes view: signed in, the add-on there and allowed for this person. */
  private async withPilot<T>(fn: (client: XbpmClient) => Promise<T>): Promise<Result<T>> {
    try {
      const client = await this.ensureClient();
      await this.refreshFeatures(client);
      if (!this.features().pilot) throw new AppError("pilotOff");
      client.language = this.store.get().lang;
      return ok(await fn(client));
    } catch (err) {
      if (err instanceof AppError && err.code === "signedOut") {
        this.account = null;
        this.broadcast();
      }
      return fail(err);
    }
  }

  // --- chats with agents -----------------------------------------------------------------------------------

  /** Runs a call of the chat windows: signed in, agents turned on by the administrator. */
  private async withChats<T>(fn: (client: XbpmClient) => Promise<T>): Promise<Result<T>> {
    try {
      const client = await this.ensureClient();
      await this.refreshFeatures(client);
      if (!this.features().agents) throw new AppError("agentsOff");
      return ok(await fn(client));
    } catch (err) {
      if (err instanceof AppError && err.code === "signedOut") {
        this.account = null;
        this.broadcast();
      }
      return fail(err);
    }
  }

  private listAgents(q: string, offset: number): Promise<Result<Page<ChatAgent>>> {
    return this.withChats((c) => c.agents(q, offset));
  }

  private listChats(query: ChatQuery): Promise<Result<Page<ChatBrief>>> {
    return this.withChats((c) => c.chats(query));
  }

  private startChat(agentId: string): Promise<Result<Chat>> {
    return this.withChats((c) => c.startChat(agentId));
  }

  private getChat(id: string): Promise<Result<Chat>> {
    return this.withChats(async (c) => {
      const chat = await c.chat(id);
      // an answer still being written (opened from the history or after the window was closed) is followed again
      if (chat.active_run_id) void this.chats.watch(chat.id, chat.active_run_id);
      return chat;
    });
  }

  private sendChat(id: string, text: string, files: string[]): Promise<Result<ChatMessage>> {
    return this.withChats(async (c) => {
      if (files.length && !this.features().files) throw new AppError("filesOff");
      const message = await c.sendMessage(id, text, files);
      void this.chats.watch(id, message.id);
      return message;
    });
  }

  private cancelChat(id: string): Promise<Result<null>> {
    return this.withChats(async (c) => {
      await c.cancelChat(id);
      return null;
    });
  }

  private updateChat(id: string, patch: { title?: string; favorite?: boolean }): Promise<Result<ChatBrief>> {
    return this.withChats((c) => c.updateChat(id, patch));
  }

  private deleteChat(id: string): Promise<Result<null>> {
    return this.withChats(async (c) => {
      await c.deleteChat(id);
      return null;
    });
  }

  private async upload(file: UploadRequest): Promise<Result<AttachmentRef>> {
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
  }

  /** Puts the result in the clipboard, returns to the window the text came from and pastes it over the selection. */
  private async pasteBack(text: string): Promise<boolean> {
    const run = async () => {
      await clipboard.writeText(text);
      const source = this.source;
      if (!this.keyboard || !source) return false;
      this.closePanel();
      if (!this.keyboard.focus(source)) return false;
      await new Promise((r) => setTimeout(r, 120));
      await this.keyboard.paste();
      return true;
    };
    return this.clipQueue ? this.clipQueue.quiet(run) : run();
  }

  private openRun(id: string): void {
    const run = this.tracker.list().find((r) => r.id === id) ?? this.history.list().find((e) => e.id === id);
    const authorize = this.client?.meta.authorization_endpoint ?? "";
    if (run && isRunLink(run.url, authorize)) void shell.openExternal(run.url);
  }

  // --- state and IPC ------------------------------------------------------------------------------------

  state(): AppState {
    return {
      settings: this.store.get(),
      account: this.account,
      reconnecting: !this.account && !this.signing && Boolean(this.store.get().server) && this.vault.load() !== null,
      signingIn: this.signing !== null,
      runs: this.tracker.list(),
      mode: this.mode,
      selectionUnavailable: this.keyboard === null,
      mouseUnavailable: this.mouseUnavailable,
      version: app.getVersion(),
      update: this.updates.downloaded,
      selfUpdate: this.updates.enabled,
      tasks: { status: this.tasks.status, count: this.tasks.list().length, stamp: this.tasks.list().map((t) => t.id).join(",") },
      features: this.features(),
      clipQueue: this.clipQueue?.state() ?? null,
      control: { ...this.control.state(), recording: this.recorder.view(), enabled: this.store.get().control, hosts: this.store.get().controlHosts, programs: this.store.get().controlPrograms },
    };
  }

  private broadcast(): void {
    const state = this.state();
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(CH.stateEvent, state);
    }
    this.updateTray();
  }

  /** Calls are accepted only from the app's own pages (dev server or packaged files). */
  private trusted(e: IpcMainInvokeEvent | IpcMainEvent): boolean {
    const file = pathToFileURL(join(__dirname, "../renderer/index.html")).href;
    return isOwnPage(e.senderFrame?.url ?? "", this.rendererUrl, file);
  }

  private handleIpc(): void {
    const handle = <A extends unknown[], R>(channel: string, fn: (...args: A) => R | Promise<R>) =>
      ipcMain.handle(channel, (e, ...args) => {
        if (!this.trusted(e)) throw new Error("untrusted sender");
        return fn(...(args as A));
      });
    const on = <A extends unknown[]>(channel: string, fn: (...args: A) => void) =>
      ipcMain.on(channel, (e, ...args) => {
        if (this.trusted(e)) fn(...(args as A));
      });
    const str = (v: unknown, max = 20_000) => (typeof v === "string" ? v.slice(0, max) : "");

    handle(CH.state, () => this.state());
    handle(CH.processes, () => this.listProcesses());
    handle(CH.start, (req: StartRequest) =>
      this.startRun({
        processId: str(req?.processId, 36),
        text: str(req?.text),
        values: req?.values && typeof req.values === "object" ? req.values : {},
        canPaste: Boolean(req?.canPaste),
      }),
    );
    handle(CH.seen, (id?: string) => {
      this.tracker.markSeen(typeof id === "string" ? id : undefined);
      this.updateTray();
    });
    handle(CH.openRun, (id: string) => this.openRun(str(id, 36)));
    handle(CH.runKnowledge, async (id: string) => (await this.ensureClient()).runKnowledge(str(id, 36)));
    handle(CH.copy, (text: string) => clipboard.writeText(str(text, 200_000)));
    handle(CH.paste, (text: string) => this.pasteBack(str(text, 200_000)));
    handle(CH.clipQueue, (action: ClipAction) => this.onClipAction(action));
    handle(CH.saveSettings, (patch: SettingsPatch) => {
      const clean: SettingsPatch = {};
      if (isLang(patch?.lang)) {
        clean.lang = patch.lang;
        clean.langAuto = false; // picked by hand
      }
      if (patch?.langAuto === true) {
        clean.langAuto = true;
        const fromAccount = matchLang(this.account?.language);
        if (fromAccount) clean.lang = fromAccount;
      }
      if (typeof patch?.autostart === "boolean") clean.autostart = patch.autostart;
      if (typeof patch?.showOctopus === "boolean") clean.showOctopus = patch.showOctopus;
      if (typeof patch?.panelPinned === "boolean") clean.panelPinned = patch.panelPinned;
      if (TRIGGERS.includes(patch?.trigger as Trigger)) clean.trigger = patch.trigger;
      // the store keeps it in range
      if (Number.isFinite(patch?.bubbleSize)) clean.bubbleSize = patch.bubbleSize;
      if (Number.isFinite(patch?.octopusSize)) clean.octopusSize = patch.octopusSize;
      if (typeof patch?.clipAuto === "boolean") clean.clipAuto = patch.clipAuto;
      if (typeof patch?.paused === "boolean") clean.paused = patch.paused;
      if (typeof patch?.taskNotify === "boolean") clean.taskNotify = patch.taskNotify;
      if (THEMES.includes(patch?.theme as Theme)) clean.theme = patch.theme;
      if (typeof patch?.seasonEffects === "boolean") clean.seasonEffects = patch.seasonEffects;
      if (typeof patch?.historyLimit === "number" && HISTORY_LIMITS.includes(patch.historyLimit)) {
        clean.historyLimit = patch.historyLimit;
      }
      // the store cleans the names (folder, case, repeats, length)
      if (Array.isArray(patch?.excluded)) clean.excluded = patch.excluded.slice(0, 100).map((x) => str(x, 300));
      return this.saveSettings(clean);
    });
    handle(CH.tasksList, () => this.listTasks());
    handle(CH.taskGet, (id: string) => this.getTask(str(id, 64)));
    handle(CH.taskDecide, (id: string, d: TaskDecision) =>
      this.decideTask(str(id, 64), {
        text: str(d?.text),
        ...(d?.values && typeof d.values === "object" && !Array.isArray(d.values) ? { values: d.values } : {}),
        ...(d?.decision === "approve" || d?.decision === "reject" ? { decision: d.decision } : {}),
      }),
    );
    handle(CH.taskClaim, (id: string, takeFrom?: string) =>
      this.claimTask(str(id, 64), (c) => c.claim(str(id, 64), typeof takeFrom === "string" ? takeFrom.slice(0, 36) : undefined)),
    );
    handle(CH.taskRelease, (id: string) => this.claimTask(str(id, 64), (c) => c.release(str(id, 64))));
    handle(CH.taskRenew, (id: string) => this.claimTask(str(id, 64), (c) => c.renewClaim(str(id, 64))));
    handle(CH.taskTarget, () => {
      const id = this.pendingTask;
      this.pendingTask = null;
      return id;
    });
    handle(CH.openLink, (url: string) => this.openTaskLink(str(url, 2000)));
    handle(CH.asset, (src: string) => this.asset(str(src, 8_000_000)));
    handle(CH.upload, (file: UploadRequest) => this.upload(file));
    ipcMain.handle(CH.pickFiles, (e) => {
      if (!this.trusted(e)) throw new Error("untrusted sender");
      return this.pickFiles(BrowserWindow.fromWebContents(e.sender));
    });
    handle(CH.pilotList, (q: string, offset: number) =>
      this.withPilot((c) => c.pilots(str(q, 100), Number.isInteger(offset) && offset >= 0 ? offset : 0)),
    );
    handle(CH.pilotGet, (id: string) => this.withPilot((c) => c.pilot(str(id, 36))));
    handle(CH.pilotPress, (id: string, elementId: string, seen: string) =>
      this.withPilot((c) => c.pressPilot(str(id, 36), str(elementId, 40), str(seen, 64))),
    );
    handle(CH.pilotActivity, (kind: string, runId: string) =>
      this.withPilot((c) => c.pilotActivity(kind === "agent" ? "agent" : "process", str(runId, 36))),
    );
    handle(CH.agentsList, (q: string, offset: number) => this.listAgents(str(q, 100), Number.isInteger(offset) && offset >= 0 ? offset : 0));
    handle(CH.chatList, (query: ChatQuery) =>
      this.listChats({
        agentId: str(query?.agentId, 36) || undefined,
        q: str(query?.q, 100),
        favorite: query?.favorite === true,
        offset: Number.isInteger(query?.offset) && (query?.offset ?? 0) >= 0 ? query.offset : 0,
      }),
    );
    handle(CH.chatStart, (agentId: string) => this.startChat(str(agentId, 36)));
    handle(CH.chatGet, (id: string) => this.getChat(str(id, 36)));
    handle(CH.chatSend, (id: string, text: string, files: unknown) =>
      this.sendChat(str(id, 36), str(text, 100_000), Array.isArray(files) ? files.slice(0, 10).map((f) => str(f, 64)).filter(Boolean) : []),
    );
    handle(CH.chatCancel, (id: string) => this.cancelChat(str(id, 36)));
    handle(CH.chatUpdate, (id: string, patch: { title?: unknown; favorite?: unknown }) =>
      this.updateChat(str(id, 36), {
        ...(typeof patch?.title === "string" ? { title: patch.title.slice(0, 200) } : {}),
        ...(typeof patch?.favorite === "boolean" ? { favorite: patch.favorite } : {}),
      }),
    );
    handle(CH.chatDelete, (id: string) => this.deleteChat(str(id, 36)));
    handle(CH.controlTurn, (on: unknown) => this.turnControl(on === true));
    handle(CH.controlStepping, (on: unknown) => this.control.setStepping(on === true));
    handle(CH.controlNext, () => this.control.next());
    handle(CH.controlPace, (seconds: unknown) => this.control.setPace(Number(seconds)));
    handle(CH.controlRemark, (text: unknown) => this.tryControl(() => this.control.remark(str(text, 1000))));
    handle(CH.controlStop, () => this.tryControl(() => this.control.stopRun()));
    handle(CH.controlAuto, (goal: unknown, where: unknown) => this.tryControl(() => this.startAuto(str(goal, 4000).trim(), str(where, 1000))));
    handle(CH.controlOpen, () => this.openTestResult());
    handle(CH.controlTests, () => this.tryControl(() => this.control.tests()));
    handle(CH.controlStart, (target: unknown) =>
      this.tryControl(() => {
        const o = (target ?? {}) as { test_id?: unknown; suite_id?: unknown };
        return this.control.runSaved(o.suite_id ? { suite_id: str(o.suite_id, 36) } : { test_id: str(o.test_id, 36) });
      }),
    );
    handle(CH.controlRecord, (command: unknown) => this.tryControl(() => this.record(command as RecordCommand)));
    handle(CH.controlBrowser, () => this.tryControl(() => this.openTestBrowser()));
    handle(CH.controlReset, () =>
      this.tryControl(async () => {
        await this.control.stop();
        this.controlVault.save(null);
        this.control.resume();
      }),
    );
    handle(CH.controlHosts, (hosts: unknown) => {
      this.store.update({ controlHosts: cleanHosts(hosts) });
      this.control.forgetRejected();
      this.broadcast();
    });
    handle(CH.controlProgramPick, () => this.tryControl(() => this.pickProgram()));
    handle(CH.controlProgramApps, () => installedPrograms());
    handle(CH.controlProgramAdd, (key: unknown) =>
      this.tryControl(async () => this.allowProgram((await installedPrograms()).find((p) => programKey(p) === key) ?? null)),
    );
    handle(CH.controlProgramRemove, (key: unknown) => {
      this.store.update({ controlPrograms: this.store.get().controlPrograms.filter((p) => programKey(p) !== key) });
      this.broadcast();
    });
    handle(CH.history, () => this.history.list());
    handle(CH.historyRemove, (id: string) => this.history.remove(str(id, 64)));
    handle(CH.historyClear, () => this.history.clear());
    handle(CH.setShortcut, (acc: string) => this.setShortcut(str(acc, 60)));
    handle(CH.pauseShortcut, (paused: boolean) => {
      if (paused) this.dropShortcut();
      else this.applyShortcut(this.store.get().shortcut);
    });
    handle(CH.signIn, (server: string) => this.signIn(str(server, 500)));
    handle(CH.cancelSignIn, () => this.signing?.abort());
    handle(CH.signOut, () => this.signOut());
    handle(CH.installUpdate, () => this.updates.installNow());
    handle(CH.checkUpdate, () => this.updates.checkNow());
    handle(CH.installUpdateFile, async () => {
      const picked = await dialog.showOpenDialog({ properties: ["openFile"], filters: [{ name: "XBPM Desktop", extensions: setupExtensions(process.platform) }] });
      const file = picked.filePaths[0];
      if (picked.canceled || !file) return null;
      if (verifySetup(file) === "bad") return this.t("settings.updateBadSum");
      const plan = planSetup(file, process.platform, process.env.APPIMAGE);
      if (plan.kind === "unsupported") return this.t("settings.updateFailed");
      const quit = await runSetup(plan, (p) => shell.openPath(p));
      if (quit) setTimeout(() => app.quit(), 500);
      return null;
    });

    on(CH.bubbleClick, () => void this.onBubbleClick());
    on(CH.openPanel, () => void this.openFromOctopus());
    on(CH.tryPanel, () => {
      // from the settings window: nothing is copied from other apps, the person types or pastes a text
      this.hideBubble();
      this.source = null;
      this.showPanel({ text: "", fromSelection: false }, "octopus");
    });
    on(CH.chatOpen, (agentId: unknown, name: unknown) => this.openChat(str(agentId, 36), str(name, 120)));
    on(CH.chatWatch, (chatId: unknown, runId: unknown) => {
      const chat = str(chatId, 36);
      const run = str(runId, 36);
      if (chat && run) void this.chats.watch(chat, run);
    });
    on(CH.taskOpen, (id?: string) => this.openTasks(typeof id === "string" ? id.slice(0, 64) : undefined));
    on(CH.tasksToPrompt, () => {
      // from the tasks window: close it and show the prompt, nothing is read from other apps
      this.hideBubble();
      this.source = null;
      const show = () => this.showPanel({ text: "", fromSelection: false }, "octopus");
      const win = this.tasksWin;
      if (win && !win.isDestroyed()) {
        // the panel opens once the window is gone, so the focus lands on it
        win.once("closed", () => setTimeout(show, 60));
        win.close();
      } else show();
    });
    on(CH.pinPanel, (pinned: unknown) => {
      this.pinned = pinned === true;
    });
    on(CH.closePanel, () => this.closePanel());
    on(CH.openSettings, () => {
      this.makeWay();
      this.openSettings();
    });
    on(CH.dragStart, () => {
      const b = this.octo.getBounds();
      this.drag = { x: b.x, y: b.y };
      this.dragSize = { width: b.width, height: b.height };
    });
    on(CH.resize, (dw: number, dh: number) => {
      if (this.mode !== "panel" || !this.drag || !this.dragSize || !Number.isFinite(dw) || !Number.isFinite(dh)) return;
      const work = screen.getDisplayMatching(this.octo.getBounds()).workArea;
      const width = Math.min(Math.max(PANEL_MIN.width, Math.round(this.dragSize.width + dw)), work.width);
      const height = Math.min(Math.max(PANEL_MIN.height, Math.round(this.dragSize.height + dh)), work.height);
      this.octo.setBounds({ x: this.drag.x, y: this.drag.y, width, height });
    });
    on(CH.drag, (dx: number, dy: number) => {
      if (!this.drag || !Number.isFinite(dx) || !Number.isFinite(dy)) return;
      // with the size each time: on a scaled screen Windows otherwise lets the window grow while it moves
      this.octo.setBounds({ x: Math.round(this.drag.x + dx), y: Math.round(this.drag.y + dy), ...this.dragSize! });
    });
    on(CH.dragEnd, () => {
      if (!this.drag) return;
      this.drag = null;
      this.dragSize = null;
      if (this.mode === "idle") {
        const b = this.octo.getBounds();
        const p = clampPoint(b, this.idleSize(), screen.getDisplayMatching(b).workArea);
        this.octo.setBounds({ ...p, ...this.idleSize() });
        this.store.update({ position: p });
      }
    });
  }

  /** Label of the current shortcut for texts outside the windows. */
  shortcutLabel(): string {
    return label(this.store.get().shortcut, process.platform);
  }
}
