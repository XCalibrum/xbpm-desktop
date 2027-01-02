import { vi } from "vitest";
import type { XbpmBridge } from "@shared/bridge";
import type { Account, AppState, AssetResult, AttachmentRef, Capture, ClipAction, ChannelProcess, Chat, ChatAgent, ChatBrief, ChatEvent, ChatMessage, ChatQuery, HistoryEntry, OpenTask, Page, Pilot, PilotActivity, PilotBrief, PilotPress, Result, RunKnowledge, StartRequest, TaskClaim, TaskDecision, TaskDetail, TrackedRun } from "@shared/types";
import type { PickedFile, UploadRequest } from "@shared/bridge";
import { DEFAULT_SHORTCUT } from "@shared/accelerator";

export const PROCESSES: ChannelProcess[] = [
  { id: "p1", name: "Popraw angielski", description: "Poprawia gramatykę", input_key: "text", show_result: true, inputs: [{ key: "text", label: "Tekst", type: "textarea", required: true }] },
  {
    id: "p2",
    name: "Odpowiedz z wiedzy",
    description: "Szuka w bazie wiedzy",
    input_key: "",
    show_result: false,
    inputs: [],
  },
  {
    id: "p3",
    name: "Zgłoś do działu",
    description: "",
    input_key: "text",
    show_result: true,
    inputs: [
      { key: "text", label: "Opis", type: "textarea", required: false },
      { key: "team", label: "Dział", type: "choice", required: true, options: [{ key: "it", label: "IT" }, { key: "hr", label: "Kadry" }] },
      { key: "urgent", label: "Pilne", type: "boolean", required: false },
    ],
  },
];

export function makeState(patch: Partial<AppState> = {}): AppState {
  return {
    settings: {
      server: "https://xbpm.example.com",
      lang: "pl",
      langAuto: true,
      shortcut: DEFAULT_SHORTCUT,
      autostart: false,
      position: null,
      recent: [],
      showOctopus: true,
      panelPinned: false,
      bubbleSize: 100,
      octopusSize: 100,
      clipAuto: false,
      trigger: "selection",
      excluded: ["keepass.exe"],
      paused: false,
      historyLimit: 100,
      taskNotify: true,
      theme: "system",
      seasonEffects: true,
      control: false,
      controlHosts: [], controlPrograms: [],
    },
    account: { username: "anna", display_name: "Anna Nowak" },
    signingIn: false,
    runs: [],
    mode: "panel",
    selectionUnavailable: false,
    mouseUnavailable: false,
    version: "0.1.0",
    update: null,
    selfUpdate: true,
    tasks: { status: "ok", count: 0, stamp: "" },
    features: { tasks: false, files: false },
    ...patch,
  };
}

export function run(patch: Partial<TrackedRun> = {}): TrackedRun {
  return {
    id: "r1",
    processId: "p1",
    name: "Popraw angielski",
    status: "running",
    result: "",
    error: null,
    url: "https://xbpm.example.com/runs/r1",
    showResult: true,
    canPaste: true,
    startedAt: 0,
    seen: true,
    ...patch,
  };
}

/** A `window.xbpm` for tests: records calls and lets the test push state and captures. */
export function installBridge(state: AppState) {
  let current = state;
  const stateListeners = new Set<(s: AppState) => void>();
  const captureListeners = new Set<(c: Capture) => void>();
  const runListeners = new Set<(id: string) => void>();
  const taskListeners = new Set<(id: string) => void>();
  const chatListeners = new Set<(e: ChatEvent) => void>();
  const bridge = {
    platform: "win32",
    getState: vi.fn(async () => current),
    onState: (cb: (s: AppState) => void) => (stateListeners.add(cb), () => stateListeners.delete(cb)),
    onCapture: (cb: (c: Capture) => void) => (captureListeners.add(cb), () => captureListeners.delete(cb)),
    onShowRun: (cb: (id: string) => void) => (runListeners.add(cb), () => runListeners.delete(cb)),
    listProcesses: vi.fn(async (): Promise<Result<ChannelProcess[]>> => ({ ok: true, value: PROCESSES })),
    start: vi.fn(async (_req: StartRequest): Promise<Result<TrackedRun>> => ({ ok: true, value: run() })),
    markSeen: vi.fn(async () => {}),
    openRun: vi.fn(async () => {}),
    copy: vi.fn(async () => {}),
    pasteBack: vi.fn(async () => true),
    clipQueue: vi.fn(async (_action: ClipAction) => true),
    openPanel: vi.fn(),
    tryPanel: vi.fn(),
    closePanel: vi.fn(),
    dragStart: vi.fn(),
    drag: vi.fn(),
    dragEnd: vi.fn(),
    resize: vi.fn(),
    openSettings: vi.fn(),
    saveSettings: vi.fn(async () => ({ ok: true as const, value: current })),
    setShortcut: vi.fn(async () => ({ ok: true as const, value: current })),
    pauseShortcut: vi.fn(async () => {}),
    signIn: vi.fn(async (_server: string): Promise<Result<Account>> => ({ ok: true, value: { username: "anna", display_name: "Anna" } })),
    cancelSignIn: vi.fn(async () => {}),
    signOut: vi.fn(async () => {}),
    bubbleClick: vi.fn(),
    installUpdate: vi.fn(async () => {}),
    installUpdateFile: vi.fn(async (): Promise<string | null> => null),
    checkUpdate: vi.fn(async (): Promise<"ready" | "latest" | "unsupported" | "error"> => "latest"),
    history: vi.fn(async (): Promise<HistoryEntry[]> => []),
    runKnowledge: vi.fn(async (_id: string): Promise<RunKnowledge | null> => null),
    historyRemove: vi.fn(async (_id: string) => {}),
    historyClear: vi.fn(async () => {}),
    openTasks: vi.fn((_id?: string) => {}),
    onShowTask: (cb: (id: string) => void) => (taskListeners.add(cb), () => taskListeners.delete(cb)),
    takeTaskTarget: vi.fn(async (): Promise<string | null> => null),
    listTasks: vi.fn(async (): Promise<Result<OpenTask[]>> => ({ ok: true, value: [] })),
    getTask: vi.fn(async (_id: string): Promise<Result<TaskDetail>> => ({ ok: false, error: { code: "http", params: { status: "404" } } })),
    decideTask: vi.fn(async (_id: string, _d: TaskDecision): Promise<Result<null>> => ({ ok: true, value: null })),
    openLink: vi.fn(async (_url: string) => {}),
    asset: vi.fn(async (_src: string): Promise<AssetResult> => ({ ok: false })),
    claimTask: vi.fn(async (_id: string, _takeFrom?: string): Promise<Result<TaskClaim | null>> => ({ ok: true, value: null })),
    releaseTask: vi.fn(async (_id: string): Promise<Result<TaskClaim | null>> => ({ ok: true, value: null })),
    renewTask: vi.fn(async (_id: string): Promise<Result<TaskClaim | null>> => ({ ok: true, value: null })),
    closeTasks: vi.fn(),
    pinPanel: vi.fn((_pinned: boolean) => {}),
    pickFiles: vi.fn(async (): Promise<PickedFile[]> => []),
    listAgents: vi.fn(async (_q: string, _offset: number): Promise<Result<Page<ChatAgent>>> => ({ ok: true, value: { items: [], total: 0 } })),
    openChat: vi.fn((_agentId: string, _name: string) => {}),
    listChats: vi.fn(async (_query: ChatQuery): Promise<Result<Page<ChatBrief>>> => ({ ok: true, value: { items: [], total: 0 } })),
    startChat: vi.fn(async (_agentId: string): Promise<Result<Chat>> => ({ ok: false, error: { code: "http", params: { status: "404" } } })),
    getChat: vi.fn(async (_id: string): Promise<Result<Chat>> => ({ ok: false, error: { code: "http", params: { status: "404" } } })),
    sendChat: vi.fn(async (_id: string, _text: string, _files: string[]): Promise<Result<ChatMessage>> => ({ ok: false, error: { code: "http", params: { status: "404" } } })),
    cancelChat: vi.fn(async (_id: string): Promise<Result<null>> => ({ ok: true, value: null })),
    updateChat: vi.fn(async (_id: string, _patch: { title?: string; favorite?: boolean }): Promise<Result<ChatBrief>> => ({ ok: false, error: { code: "http", params: { status: "404" } } })),
    deleteChat: vi.fn(async (_id: string): Promise<Result<null>> => ({ ok: true, value: null })),
    watchChat: vi.fn((_chatId: string, _runId: string) => {}),
    onChatEvent: (cb: (e: ChatEvent) => void) => (chatListeners.add(cb), () => chatListeners.delete(cb)),
    listPilots: vi.fn(async (_q: string, _offset: number): Promise<Result<Page<PilotBrief>>> => ({ ok: true, value: { items: [], total: 0 } })),
    getPilot: vi.fn(async (_id: string): Promise<Result<Pilot>> => ({ ok: false, error: { code: "http", params: { status: "404" } } })),
    pressPilot: vi.fn(async (_id: string, _element: string, _seen: string): Promise<Result<PilotPress>> => ({ ok: true, value: { kind: "mcp", target: "t", ok: true } })),
    pilotActivity: vi.fn(async (_kind: "process" | "agent", _id: string): Promise<Result<PilotActivity>> => ({ ok: false, error: { code: "http", params: { status: "404" } } })),
    upload: vi.fn(async (f: UploadRequest): Promise<Result<AttachmentRef>> => ({ ok: true, value: { id: "f1", name: f.name, content_type: f.type, size: f.data.length } })),
  } satisfies XbpmBridge;
  window.xbpm = bridge;
  return {
    bridge,
    push(next: Partial<AppState>) {
      current = { ...current, ...next };
      stateListeners.forEach((cb) => cb(current));
    },
    capture(c: Capture) {
      captureListeners.forEach((cb) => cb(c));
    },
    showRun(id: string) {
      runListeners.forEach((cb) => cb(id));
    },
    chatEvent(e: ChatEvent) {
      chatListeners.forEach((cb) => cb(e));
    },
  };
}
