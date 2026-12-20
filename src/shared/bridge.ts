import type { Account, AppState, AssetResult, AttachmentRef, Capture, ChannelProcess, HistoryEntry, OpenTask, Result, Settings, StartRequest, TaskDecision, TaskDetail, TrackedRun } from "./types";

/** IPC channel names. Every invoke handler checks that the call comes from one of the app's own pages. */
export const CH = {
  state: "state:get",
  stateEvent: "state",
  captureEvent: "capture",
  showRunEvent: "show-run",
  processes: "processes:list",
  start: "run:start",
  seen: "runs:seen",
  openRun: "run:open",
  copy: "clip:copy",
  paste: "paste:back",
  openPanel: "panel:open",
  tryPanel: "panel:try",
  closePanel: "panel:close",
  dragStart: "octo:drag-start",
  drag: "octo:drag",
  dragEnd: "octo:drag-end",
  resize: "octo:resize",
  openSettings: "settings:open",
  saveSettings: "settings:save",
  setShortcut: "shortcut:set",
  pauseShortcut: "shortcut:pause",
  signIn: "auth:signin",
  cancelSignIn: "auth:cancel",
  signOut: "auth:signout",
  bubbleClick: "bubble:click",
  installUpdate: "update:install",
  installUpdateFile: "update:install-file",
  checkUpdate: "update:check",
  history: "history:list",
  historyRemove: "history:remove",
  historyClear: "history:clear",
  showTaskEvent: "show-task",
  tasksList: "tasks:list",
  taskGet: "tasks:get",
  taskDecide: "tasks:decide",
  taskOpen: "tasks:open",
  taskTarget: "tasks:target",
  openLink: "link:open",
  asset: "asset:get",
  upload: "file:upload",
} as const;

/** A file as the windows hand it over: bytes are read in the page (paste, drop or the file dialog). */
export interface UploadRequest {
  name: string;
  type: string;
  data: Uint8Array;
}

export type SettingsPatch = Partial<Pick<Settings, "lang" | "langAuto" | "autostart" | "showOctopus" | "trigger" | "excluded" | "paused" | "historyLimit" | "taskNotify">>;

/** What the windows can ask the main process for (`window.xbpm`). */
export interface XbpmBridge {
  platform: string;
  getState(): Promise<AppState>;
  onState(cb: (state: AppState) => void): () => void;
  onCapture(cb: (capture: Capture) => void): () => void;
  onShowRun(cb: (runId: string) => void): () => void;
  listProcesses(): Promise<Result<ChannelProcess[]>>;
  start(req: StartRequest): Promise<Result<TrackedRun>>;
  markSeen(runId?: string): Promise<void>;
  openRun(runId: string): Promise<void>;
  copy(text: string): Promise<void>;
  pasteBack(text: string): Promise<boolean>;
  openPanel(): void;
  /** Opens the panel from the settings window, without reading any selection (first steps). */
  tryPanel(): void;
  closePanel(): void;
  dragStart(): void;
  drag(dx: number, dy: number): void;
  dragEnd(): void;
  /** Resizes the open panel by the pointer distance since `dragStart` (the panel has no native frame). */
  resize(dw: number, dh: number): void;
  openSettings(): void;
  saveSettings(patch: SettingsPatch): Promise<Result<AppState>>;
  setShortcut(accelerator: string): Promise<Result<AppState>>;
  pauseShortcut(paused: boolean): Promise<void>;
  signIn(server: string): Promise<Result<Account>>;
  cancelSignIn(): Promise<void>;
  signOut(): Promise<void>;
  /** The small octopus next to a selection was clicked. */
  bubbleClick(): void;
  /** Quits, installs the downloaded version and starts it. */
  installUpdate(): Promise<void>;
  /** Offline update: asks for a downloaded setup file, checks its SHA-256 when a .sha256 file lies next to it, installs and restarts. Resolves with an error text, null when cancelled or started. */
  installUpdateFile(): Promise<string | null>;
  checkUpdate(): Promise<"ready" | "latest" | "unsupported" | "error">;
  /** Finished and running runs kept on disk, newest first. */
  history(): Promise<HistoryEntry[]>;
  historyRemove(id: string): Promise<void>;
  historyClear(): Promise<void>;
  /** Opens the tasks window (the given task, when there is one). Works only when the administrator turned tasks on. */
  openTasks(id?: string): void;
  onShowTask(cb: (id: string) => void): () => void;
  /** The task the window was opened for (once), null for none. */
  takeTaskTarget(): Promise<string | null>;
  listTasks(): Promise<Result<OpenTask[]>>;
  getTask(id: string): Promise<Result<TaskDetail>>;
  decideTask(id: string, decision: TaskDecision): Promise<Result<null>>;
  /** Opens a link of a task in the browser (http, https and mail only). */
  openLink(url: string): Promise<void>;
  /** Fetches an image of a task in the main process and returns an address safe to show. */
  asset(src: string): Promise<AssetResult>;
  /** Uploads a file for the prompt. */
  upload(file: UploadRequest): Promise<Result<AttachmentRef>>;
}
