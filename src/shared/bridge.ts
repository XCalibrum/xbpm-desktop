import type { ControlProgram, RecordCommand, RemarkResult, SavedTarget, SavedTests } from "./control";
import type { Account, AppState, ClipAction, AssetResult, AttachmentRef, Capture, ChannelProcess, Chat, ChatAgent, ChatBrief, ChatEvent, ChatMessage, ChatQuery, HistoryEntry, OpenTask, Page, Pilot, PilotActivity, PilotBrief, PilotPress, Result, RunKnowledge, Settings, StartRequest, TaskClaim, TaskDecision, TaskDetail, TrackedRun } from "./types";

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
  runKnowledge: "run:knowledge",
  copy: "clip:copy",
  paste: "paste:back",
  clipQueue: "clip:queue",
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
  taskClaim: "tasks:claim",
  taskRelease: "tasks:release",
  taskRenew: "tasks:renew",
  taskOpen: "tasks:open",
  taskTarget: "tasks:target",
  openLink: "link:open",
  asset: "asset:get",
  upload: "file:upload",
  pinPanel: "panel:pin",
  pickFiles: "files:pick",
  tasksToPrompt: "tasks:to-prompt",
  agentsList: "agents:list",
  chatOpen: "chat:open",
  chatList: "chat:list",
  chatStart: "chat:start",
  chatGet: "chat:get",
  chatSend: "chat:send",
  chatCancel: "chat:cancel",
  chatUpdate: "chat:update",
  chatDelete: "chat:delete",
  chatWatch: "chat:watch",
  chatEvent: "chat-event",
  pilotList: "pilot:list",
  pilotGet: "pilot:get",
  pilotPress: "pilot:press",
  pilotActivity: "pilot:activity",
  controlTurn: "control:turn",
  controlStepping: "control:stepping",
  controlNext: "control:next",
  controlPace: "control:pace",
  controlRemark: "control:remark",
  controlStop: "control:stop",
  controlAuto: "control:auto",
  controlOpen: "control:open",
  controlTests: "control:tests",
  controlStart: "control:start",
  controlRecord: "control:record",
  controlHosts: "control:hosts",
  controlBrowser: "control:browser",
  controlReset: "control:reset",
  controlProgramPick: "control:program-pick",
  controlProgramApps: "control:program-apps",
  controlProgramAdd: "control:program-add",
  controlProgramRemove: "control:program-remove",
} as const;

/** A file chosen in the system dialog. `data` is null when it is over the size limit (only the name and size are known). */
export interface PickedFile {
  name: string;
  type: string;
  size: number;
  data: Uint8Array | null;
}

/** A file as the windows hand it over: bytes are read in the page (paste, drop or the file dialog). */
export interface UploadRequest {
  name: string;
  type: string;
  data: Uint8Array;
}

export type SettingsPatch = Partial<Pick<Settings, "lang" | "langAuto" | "autostart" | "showOctopus" | "panelPinned" | "trigger" | "bubbleSize" | "octopusSize" | "clipAuto" | "excluded" | "paused" | "historyLimit" | "taskNotify" | "theme" | "seasonEffects">>;

/** Running tests on this computer. Only the desktop app has it. */
export interface ControlBridge {
  /** A path recorded by hand. Every change of it comes back in the state. */
  record(command: RecordCommand): Promise<Result<null>>;
  /** Turning on may open the browser for a sign in with the consent. */
  turn(on: boolean): Promise<Result<null>>;
  /** Ends the running test and the ones waiting for this computer. */
  stop(): Promise<Result<null>>;
  /** Step by step: a test waits before every step until the person says `next`. */
  setStepping(on: boolean): Promise<void>;
  /** Slow run: a test waits this many seconds before every step, zero turns it off. */
  setPace(seconds: number): Promise<void>;
  /** Lets the waiting step run. */
  next(): Promise<void>;
  /** Saves what the person noticed in the running test. */
  remark(text: string): Promise<Result<RemarkResult>>;
  /** AI plans and runs a test of what the person wrote. `where` is a page or a program, empty when the request says it. */
  auto(goal: string, where: string): Promise<Result<null>>;
  /** Saved tests and suites of XBPM the person can run here. */
  tests(): Promise<Result<SavedTests>>;
  /** Runs one of `tests` on this computer. */
  runSaved(target: SavedTarget): Promise<Result<null>>;
  /** Opens the result of the last test in XBPM. */
  openLast(): Promise<void>;
  setHosts(hosts: string[]): Promise<void>;
  /** Opens the window of the test browser, so the person can sign in to the tested application. */
  openBrowser(): Promise<Result<null>>;
  /** Chooses a program file in the system dialog and allows it. */
  pickProgram(): Promise<Result<null>>;
  /** Programs installed here (the Start menu). */
  installedPrograms(): Promise<ControlProgram[]>;
  /** Allows one of `installedPrograms`, by its `programKey`. */
  addInstalledProgram(key: string): Promise<Result<null>>;
  removeProgram(key: string): Promise<void>;
  /** New keys: the computer asks for approval again. */
  reset(): Promise<Result<null>>;
}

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
  /** Null on an XBPM that does not know it yet. */
  runKnowledge(runId: string): Promise<RunKnowledge | null>;
  copy(text: string): Promise<void>;
  pasteBack(text: string): Promise<boolean>;
  /** Copy & paste in a row. False when it cannot be done (nothing to paste, Ctrl+V taken by another program). */
  clipQueue(action: ClipAction): Promise<boolean>;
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
  /** Takes the task (again: keeps it). `takeFrom` takes it over from the person shown. Gives who has it now. */
  claimTask(id: string, takeFrom?: string): Promise<Result<TaskClaim | null>>;
  releaseTask(id: string): Promise<Result<TaskClaim | null>>;
  /** Keeps the own claim (XBPM that sends `shared`): a released task stays free. */
  renewTask(id: string): Promise<Result<TaskClaim | null>>;
  /** Opens a link of a task in the browser (http, https and mail only). */
  openLink(url: string): Promise<void>;
  /** Fetches an image of a task in the main process and returns an address safe to show. */
  asset(src: string): Promise<AssetResult>;
  /** Uploads a file for the prompt. */
  upload(file: UploadRequest): Promise<Result<AttachmentRef>>;
  /** A pinned panel stays open when it loses the focus (to drag files in from the file manager). */
  pinPanel(pinned: boolean): void;
  /** Closes the tasks window and opens the panel with the prompt. */
  closeTasks(): void;
  /** Asks for files in the system dialog (the panel stays open meanwhile). */
  pickFiles(): Promise<PickedFile[]>;
  /** Agents the person may chat with (needs the agents feature), one page. */
  listAgents(q: string, offset: number): Promise<Result<Page<ChatAgent>>>;
  /** Opens the chat window of an agent (one window per agent). The name is shown until the agent is loaded. */
  openChat(agentId: string, name: string): void;
  /** Earlier chats, with one agent or with all of them. */
  listChats(query: ChatQuery): Promise<Result<Page<ChatBrief>>>;
  startChat(agentId: string): Promise<Result<Chat>>;
  getChat(id: string): Promise<Result<Chat>>;
  /** Sends a message. The answer comes as `onChatEvent` events. */
  sendChat(id: string, text: string, files: string[]): Promise<Result<ChatMessage>>;
  /** Stops the answer being written. */
  cancelChat(id: string): Promise<Result<null>>;
  updateChat(id: string, patch: { title?: string; favorite?: boolean }): Promise<Result<ChatBrief>>;
  deleteChat(id: string): Promise<Result<null>>;
  /** Follows an answer still being written (a chat opened from the history). */
  watchChat(chatId: string, runId: string): void;
  onChatEvent(cb: (event: ChatEvent) => void): () => void;
  /** Remotes the person may see (needs the pilot feature), one page. */
  listPilots(q: string, offset: number): Promise<Result<Page<PilotBrief>>>;
  getPilot(id: string): Promise<Result<Pilot>>;
  /** Presses a button. `seen` is the key of the action shown to the person. */
  pressPilot(id: string, elementId: string, seen: string): Promise<Result<PilotPress>>;
  pilotActivity(kind: "process" | "agent", runId: string): Promise<Result<PilotActivity>>;
  control?: ControlBridge;
}
