import type { ControlProgram, ControlState } from "./control";
/** Types shared by the main process, the preload bridge and the windows. */

/** Languages of the app. To add one: put its code in `LANGS` (shared/i18n.ts) and add its text table. */
export type Lang = "pl" | "en";

/**
 * How the octopus is called besides the keyboard shortcut (which works in every mode): a small octopus next to the
 * pointer after a text is selected with the mouse, Ctrl with the right mouse button, or the shortcut only.
 */
export type Trigger = "selection" | "ctrlRight" | "shortcut";

export const TRIGGERS: readonly Trigger[] = ["selection", "ctrlRight", "shortcut"];

/** Look of the windows: follow the system, or always light or dark. */
export type Theme = "system" | "light" | "dark";

export const THEMES: readonly Theme[] = ["system", "light", "dark"];

export interface Settings {
  /** XBPM address as typed by the user (the same one they open in the browser). */
  server: string;
  lang: Lang;
  /** The language follows the one of the XBPM account after signing in (until the person picks one by hand). */
  langAuto: boolean;
  /** Electron accelerator, for example `Control+Alt+Space`. */
  shortcut: string;
  autostart: boolean;
  /** Idle octopus position on screen (top left corner), null until the user drags it. */
  position: { x: number; y: number } | null;
  /** Process ids, most recently used first. */
  recent: string[];
  showOctopus: boolean;
  /** The person pinned the panel: it stays pinned until they unpin it, also after a restart. */
  panelPinned: boolean;
  trigger: Trigger;
  /** Size of the small octopus next to a selection, in percent of the normal one. */
  bubbleSize: number;
  /** Size of the mascot on the desktop, in percent of the normal one. */
  octopusSize: number;
  /** Copy & paste in a row without switching: every Ctrl+C stacks up, every Ctrl+V gives the next one. */
  clipAuto: boolean;
  /** Program file names (lower case, like `keepass.exe`) where the octopus ignores the mouse. */
  excluded: string[];
  /** Mouse calling paused from the tray (the shortcut still works). */
  paused: boolean;
  /** How many finished runs the history on disk keeps (0 turns it off). */
  historyLimit: number;
  /** System notification when a new task waits for the person in XBPM. */
  taskNotify: boolean;
  theme: Theme;
  /** Seasonal extras of the XBPM system (snow, a hat on the octopus). */
  seasonEffects: boolean;
  /** Control: XBPM may run tests in the test browser of this computer. Turned on only by the person here. */
  control: boolean;
  /** Hosts the test browser may open. */
  controlHosts: string[];
  /** Programs a test may start. */
  controlPrograms: ControlProgram[];
}

/** Range of the size slider of the small octopus next to a selection (percent). */
export const BUBBLE_SIZE = { min: 30, max: 200, step: 10, normal: 100 } as const;
/** Range of the size slider of the mascot on the desktop (percent). */
export const OCTOPUS_SIZE = { min: 40, max: 200, step: 10, normal: 100 } as const;

/** Choices offered for the length of the history. */
export const HISTORY_LIMITS: readonly number[] = [0, 50, 100, 200, 500, 1000];
export const DEFAULT_HISTORY_LIMIT = 100;

/** A run kept on disk, plain text (not encrypted). */
export interface HistoryEntry {
  id: string;
  processId: string;
  name: string;
  status: RunStatus;
  input: string;
  result: string;
  error: string | null;
  url: string;
  startedAt: number;
}

/** What the XBPM administrator turned on for the desktop app (Settings, System, External apps). */
export interface Features {
  /** Tasks are read and decided in this app. */
  tasks: boolean;
  /** Files and images can be attached to a prompt. */
  files: boolean;
  /** Chats with the agents made available in the desktop app (missing on an older XBPM). */
  agents?: boolean;
  /** Remotes of the Pilot add-on can be used here (missing on an older XBPM). */
  pilot?: boolean;
  /** Tests of the Tester add-on can be run on this computer (missing on an older XBPM). */
  tester?: boolean;
}

export const NO_FEATURES: Features = { tasks: false, files: false, agents: false, pilot: false, tester: false };

export interface Account {
  username: string;
  display_name: string;
  /** What the person allowed this app to do (the scopes of the sign in). */
  scopes?: string[];
  /** Missing on an older XBPM (nothing turned on). */
  features?: Features;
  /** Season theme of the XBPM system (`none`, `christmas`, ...), missing on an older XBPM. */
  season?: string;
  /** Visual style of the XBPM system (`sea`, `neuro`, `drones`, `penguins`, `egypt`, `volcano`, `space`, `dungeon`, `elves`), missing on an older XBPM. */
  look?: string;
  /** Language of the account in XBPM (for example `pl` or `en-GB`), when the server tells it. */
  language?: string;
}

export interface FieldOption {
  key: string;
  label: string;
}

/** Process input as the external API describes it (only types a small form can fill). */
export interface ProcessField {
  key: string;
  label: string;
  type: string;
  required: boolean;
  help?: string;
  options?: FieldOption[];
  default?: unknown;
}

/** A process published for the desktop channel. */
export interface ChannelProcess {
  id: string;
  name: string;
  description: string;
  /** Input the selected text goes to (empty: the text becomes the run's free text). */
  input_key: string;
  show_result: boolean;
  inputs: ProcessField[];
}

export type RunStatus = "pending" | "running" | "waiting_human" | "succeeded" | "failed" | "cancelled" | string;

export interface RunBrief {
  id: string;
  process_id: string;
  name: string;
  status: RunStatus;
  summary: string | null;
  waiting_for_human: boolean;
  error: string | null;
  created_at: string;
  finished_at: string | null;
  url: string;
}

export interface RunDetail extends RunBrief {
  result: string;
  artifacts: RunArtifact[];
  /** Missing on an older XBPM. */
  steps?: RunStep[];
}

/** What knowledge a result came from, only what this person can see in XBPM. */
export interface RunKnowledge {
  documents: { title: string; source: string; url: string }[];
  relations: { kind: string; title: string; source: string; note: string; url: string | null }[];
}

/** A file or a link of the result of a run. */
export interface RunArtifact {
  /** Missing on an older XBPM (the file cannot be downloaded there). */
  id?: string;
  name: string;
  kind: string;
  size: number;
  url?: string;
}

/** One step of a run, texts cut by the server. */
export interface RunStep {
  id: string;
  title: string;
  kind: string;
  status: string;
  agent: string | null;
  /** Name of the parallel branch, null in the main path. */
  branch: string | null;
  /** Repeated later from an earlier place, so it no longer counts. */
  voided: boolean;
  output: string;
  note: string;
  duration_ms: number | null;
  files: string[];
}

/** A run started from this app, followed until it ends. */
export interface TrackedRun {
  id: string;
  processId: string;
  name: string;
  status: RunStatus;
  result: string;
  error: string | null;
  url: string;
  showResult: boolean;
  /** The text came from a selection in another window, so the result can be pasted back there. */
  canPaste: boolean;
  startedAt: number;
  seen: boolean;
}

/** Whether the selection sits in a place where text can be typed: yes, no (read only) or the app does not tell. */
export type Editable = "yes" | "no" | "unknown";

/** Text captured when the octopus was called. */
export interface Capture {
  text: string;
  /** True when the text was selected in another window (the result can replace it). */
  fromSelection: boolean;
  /** Missing counts as unknown. A read only selection cannot be replaced. */
  editable?: Editable;
  /** The process to open the form of (VS Code: a pinned action). */
  processId?: string;
  /** Files that come with the text (VS Code). */
  files?: File[];
}

/** An open task in XBPM that the person decides (approval, question from an agent, form to fill in). */
export interface OpenTask {
  id: string;
  kind: string;
  title: string;
  process_name: string;
  run_id: string;
  created_at: string;
  /** The task in XBPM, opened in the browser. */
  url: string;
  /** Who took the task, null when free. Missing with an XBPM older than task claims. */
  claim?: TaskClaim | null;
}

/** "I'll take it": who has the task and since when. It lapses after 30 minutes without activity. */
export interface TaskClaim {
  user_id: string;
  name: string;
  since: string;
  mine: boolean;
}

/** A field of the form of a task (the server sends only what the app can show). */
export interface TaskField {
  key: string;
  label: string;
  type: string;
  required: boolean;
  help: string;
  /** False: shown, not changed (a read only form, a locked field, a result). */
  editable: boolean;
  options?: FieldOption[];
  min?: number | null;
  max?: number | null;
  step_by?: number | null;
  unit?: string;
  date_format?: "date" | "datetime" | "time";
  max_length?: number | null;
  columns?: { key: string; label: string }[];
  select?: "none" | "one" | "many";
  /** `info` fields: Markdown text. */
  text?: string;
}

export interface TaskForm {
  fields: TaskField[];
  /** Values the form starts with (table: the rows to choose from). */
  values: Record<string, unknown>;
  read_only: boolean;
}

/** One task with its content (Markdown) and what the person may do with it here. */
export interface TaskDetail extends OpenTask {
  body: string;
  status: string;
  can_decide: boolean;
  /** More than one person can decide it (only then "I'll take it" makes sense). Missing with an older XBPM. */
  shared?: boolean;
  /** Decided in this app (approval, question, review). Other kinds are filled in in XBPM. */
  inline: boolean;
  allow_reject: boolean;
  /** Rejecting needs a reason. */
  needs_reason: boolean;
  assistant: string | null;
  /** Repair of a process: the ways to apply the change (`run`, `continue`, `apply`, `agent`). */
  modes: string[] | null;
  repair: boolean;
  /** Form to fill in, null for a task without one (or with a field only XBPM can show). */
  form: TaskForm | null;
}

export interface TaskDecision {
  decision?: "approve" | "reject";
  text: string;
  /** Values of the form, a table as the numbers of the chosen rows. */
  values?: Record<string, unknown>;
}

/** A file or image attached to a prompt, uploaded to XBPM as soon as it is added. */
export interface AttachmentRef {
  id: string;
  name: string;
  content_type: string;
  size: number;
}

/** What the main process hands back for an image in a task: a data address safe to show. */
export type AssetResult = { ok: true; src: string } | { ok: false };

/** Limits for attachments (the server enforces the same). */
export const MAX_ATTACHMENTS = 10;
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

/**
 * Tasks polling: off (signed out or turned off), ok, consent (signed in before the app asked for tasks, sign in
 * again) or unsupported (an older XBPM without the address).
 */
export type TasksStatus = "off" | "ok" | "consent" | "unsupported";

export type OctoMode = "idle" | "panel";

/** Copy & paste in a row: off, collecting what is copied, or giving it back one item per Ctrl+V. */
export type ClipMode = "off" | "collect" | "paste";

/** `preview` characters are shown, longer texts than `chars` are left out, at most `items` texts. */
export const CLIP_LIMITS = { preview: 80, chars: 100_000, items: 100 } as const;

export interface ClipState {
  mode: ClipMode;
  /** The windows get only the start of each text, the whole stays in the main process. */
  items: { id: number; preview: string; length: number }[];
  /** Index of the item the next Ctrl+V gives. */
  next: number;
  /** Texts left out (too long, or the list was full). */
  skipped: number;
  /** Copy & paste works by itself (`Settings.clipAuto`). */
  auto?: boolean;
  /** Automatic mode could not take Ctrl+V, another program holds it. */
  busy?: boolean;
}

export type ClipAction = { kind: "collect" | "stop" | "paste" | "clear" } | { kind: "remove"; id: number };

export interface AppState {
  settings: Settings;
  account: Account | null;
  /** There is a session, but XBPM has not answered yet: no need to sign in again. */
  reconnecting?: boolean;
  signingIn: boolean;
  runs: TrackedRun[];
  mode: OctoMode;
  /** True while the selection helper is unavailable (other systems than Windows, or blocked by policy). */
  selectionUnavailable: boolean;
  /** True when the mouse cannot be followed (other systems than Windows, or the hook was refused). */
  mouseUnavailable: boolean;
  /** Version of this app. */
  version: string;
  /** A newer version downloaded and waiting to be installed, null when there is none. */
  update: string | null;
  /** True when this installation can update itself from GitHub (installed with the setup file, not portable or dev). */
  selfUpdate: boolean;
  /** Open tasks waiting for the person in XBPM. */
  tasks: { status: TasksStatus; count: number; /** Changes when the list of tasks changes. */ stamp: string };
  /** Turned on by the XBPM administrator, nothing before signing in. */
  features: Features;
  /** Copy & paste in a row, missing or null where it is not available (browser, VS Code, other systems). */
  clipQueue?: ClipState | null;
  /** Missing where tests cannot be run (browser, VS Code). */
  control?: ControlState;
}

export interface StartRequest {
  processId: string;
  text: string;
  values: Record<string, unknown>;
  canPaste: boolean;
  /** Ids of files uploaded with `upload`. */
  files?: string[];
}

/** An error that crosses the bridge: a translation key and its parameters. */
export interface BridgeError {
  code: string;
  params?: Record<string, string>;
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: BridgeError };

export const TERMINAL: ReadonlySet<string> = new Set(["succeeded", "failed", "cancelled"]);

/** An agent the person may chat with in the app (XBPM: agent with "Available in the desktop app"). */
export interface ChatAgent {
  id: string;
  name: string;
  role: string;
  description: string;
  avatar: { color: string; variant: number };
  /** Name of the person's own folder the agent lies in, null otherwise. */
  folder: string | null;
}

/** One page of a list from XBPM. */
export interface Page<T> {
  items: T[];
  total: number;
}

/** A message of the person with the answer of the agent. */
export interface ChatMessage {
  id: string;
  status: RunStatus;
  text: string;
  /** Names of the files sent with the message. */
  attachments: string[];
  /** The answer in Markdown (empty while the agent works). */
  answer: string;
  error: string | null;
  created_at: string | null;
  finished_at: string | null;
}

/** A chat on the list of the history. */
export interface ChatBrief {
  id: string;
  agent_id: string;
  agent_name: string;
  title: string;
  favorite: boolean;
  tags: string[];
  created_at: string;
  updated_at: string;
}

/** A chat with its messages. `active_run_id` is the answer still being written. */
export interface Chat extends ChatBrief {
  agent: ChatAgent;
  messages: ChatMessage[];
  active_run_id: string | null;
  /** The agent reads files (files can be attached when the administrator turned files on). */
  can_attach: boolean;
}

/** What the chat windows hear while an answer is written: text pieces, tools used, the end. */
export type ChatEvent =
  | { chatId: string; runId: string; kind: "text"; text: string }
  | { chatId: string; runId: string; kind: "tool"; name: string }
  | { chatId: string; runId: string; kind: "done"; message: ChatMessage }
  | { chatId: string; runId: string; kind: "lost" };

/** The question for the list of chats: one agent or all, a text to look for, the page. */
export interface ChatQuery {
  agentId?: string;
  q?: string;
  favorite?: boolean;
  offset?: number;
}

/** A remote on the list (Pilot add-on). */
export interface PilotBrief {
  id: string;
  name: string;
  owner_name: string;
  buttons: number;
}

/** What a button of a remote runs, as far as this person may know it. */
export interface PilotAction {
  kind: "process" | "mcp" | "agent";
  available: boolean;
  /** Why it is not available: `no_access`, `no_permission`, `no_tool`, `not_ready`, `not_in_app`. */
  reason: string | null;
  target?: string;
  details?: {
    values?: { label: string; value: unknown }[];
    input?: string;
    prompt?: string;
    arguments?: Record<string, unknown>;
  };
  /** Fingerprint of the action the person sees, sent back with a press. */
  key?: string;
}

export interface PilotElement {
  id: string;
  /** `arrow`, `letter`, `digit`, `fn`, `space`, `tab`, `enter`, `esc` or `button`. */
  type: string;
  value?: string;
  label?: string;
  icon?: string;
  action: PilotAction | null;
}

export interface Pilot extends PilotBrief {
  rows: { id: string; columns: { id: string; elements: PilotElement[] }[] }[];
}

/** The answer to a press: what started (a run to follow) or what the tool returned. */
export interface PilotPress {
  kind: "process" | "mcp" | "agent";
  target: string;
  ok: boolean;
  error?: string;
  run_id?: string;
  agent_run_id?: string;
  arguments?: Record<string, unknown>;
  result?: string;
}

/** What happens after a press started a process or an agent. */
export interface PilotActivity {
  id: string;
  status: RunStatus;
  finished: boolean;
  waiting_for_human?: boolean;
  error: string | null;
  /** Process: the result of the run. */
  result?: string;
  /** Process: the steps done so far. */
  steps?: { id: string; title: string; status: string; output: string }[];
  /** Agent: the answer and the tools used. */
  answer?: string;
  tools?: string[];
}
