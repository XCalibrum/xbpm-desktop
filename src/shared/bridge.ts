import type { Account, AppState, Capture, ChannelProcess, HistoryEntry, Result, Settings, StartRequest, TrackedRun } from "./types";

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
  history: "history:list",
  historyRemove: "history:remove",
  historyClear: "history:clear",
} as const;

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
  /** Finished and running runs kept on disk, newest first. */
  history(): Promise<HistoryEntry[]>;
  historyRemove(id: string): Promise<void>;
  historyClear(): Promise<void>;
}
