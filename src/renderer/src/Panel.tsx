import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent,
} from "react";
import { label as shortcutLabel } from "@shared/accelerator";
import {
  TERMINAL,
  type AppState,
  type BridgeError,
  type ChannelProcess,
  type HistoryEntry,
  type ProcessField,
  type TrackedRun,
} from "@shared/types";
import { AgentsView } from "./Agents";
import { AutoTest } from "./AutoTest";
import { RecordView } from "./Record";
import { BuiltinView } from "./Builtin";
import { SavedTestsView } from "./SavedTests";
import { AttachmentBar, filesOf, useAttachments } from "./Attachments";
import { ClipTile, ClipView } from "./ClipQueue";
import { extras } from "./extras";
import { RunKnowledge } from "./RunKnowledge";
import { Icon, IconButton } from "./Icons";
import { NeuroOctopus } from "./NeuroOctopus";
import { PilotView } from "./Pilot";
import { forget, memoryFor, useRemembered } from "./remember";
import { SeasonLayer } from "./Season";
import type { Opening } from "./OctopusWindow";
import type { TextKey } from "@shared/i18n";
import { bridge, errorText, isDesktop, isVsCode, isWeb, useT, type T } from "./bridge";

type View =
  | { kind: "list" }
  | { kind: "form"; process: ChannelProcess; /** With the text and the attachments (see `extras.review`). */ review: boolean }
  | { kind: "run"; runId: string }
  | { kind: "background" }
  | { kind: "history" }
  | { kind: "agents" }
  | { kind: "pilot" }
  | { kind: "builtin" }
  | { kind: "test" }
  | { kind: "saved" }
  | { kind: "record" }
  | { kind: "clip" };

type Loaded =
  | { status: "loading" }
  | { status: "ready"; items: ChannelProcess[] }
  | { status: "error"; error: BridgeError };

/** Fields the person still has to fill in before the run (required, no default, not filled by the text). */
export function missingRequired(process: ChannelProcess): ProcessField[] {
  return process.inputs.filter(
    (f) =>
      f.required &&
      f.key !== process.input_key &&
      (f.default === undefined || f.default === ""),
  );
}

export function matches(process: ChannelProcess, query: string): boolean {
  const q = query.trim().toLocaleLowerCase();
  if (!q) return true;
  return `${process.name} ${process.description}`
    .toLocaleLowerCase()
    .includes(q);
}

const QUICK = 5;

/** First letter of a process name for its tile. */
export function initial(name: string): string {
  return ([...name.trim()][0] ?? "?").toLocaleUpperCase();
}

/** A stable soft color for a process name, so the same process always looks the same. */
export function tint(name: string): string {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)!) % 360;
  return `hsl(${h} 60% 72%)`;
}

function initialValues(process: ChannelProcess): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of process.inputs) {
    if (f.key === process.input_key) continue;
    if (f.default !== undefined) out[f.key] = f.default;
    else if (f.type === "boolean") out[f.key] = false;
    else if (f.type === "multi") out[f.key] = [];
  }
  return out;
}

function FieldInput({
  field,
  value,
  onChange,
  t,
}: {
  field: ProcessField;
  value: unknown;
  onChange: (v: unknown) => void;
  t: T;
}) {
  const id = `f-${field.key}`;
  const text =
    typeof value === "string" || typeof value === "number" ? String(value) : "";
  let input;
  if (field.type === "boolean") {
    input = (
      <input
        id={id}
        type="checkbox"
        checked={value === true}
        onChange={(e) => onChange(e.target.checked)}
      />
    );
  } else if (field.type === "choice" && field.options) {
    input = (
      <select
        id={id}
        value={text}
        onChange={(e) => onChange(e.target.value)}
        required={field.required}
      >
        <option value="">{t("panel.choose")}</option>
        {field.options.map((o) => (
          <option key={o.key} value={o.key}>
            {o.label}
          </option>
        ))}
      </select>
    );
  } else if (field.type === "multi" && field.options) {
    const list = Array.isArray(value) ? (value as string[]) : [];
    input = (
      <div className="checks" id={id}>
        {field.options.map((o) => (
          <label key={o.key}>
            <input
              type="checkbox"
              checked={list.includes(o.key)}
              onChange={(e) =>
                onChange(
                  e.target.checked
                    ? [...list, o.key]
                    : list.filter((k) => k !== o.key),
                )
              }
            />
            {o.label}
          </label>
        ))}
      </div>
    );
  } else if (field.type === "textarea" || (field.type === "text" && text.includes("\n"))) {
    // a one line input would drop the line breaks of a longer text
    input = (
      <textarea
        id={id}
        rows={3}
        value={text}
        onChange={(e) => onChange(e.target.value)}
        required={field.required}
      />
    );
  } else {
    const type =
      field.type === "number" || field.type === "amount"
        ? "number"
        : field.type === "date"
          ? "date"
          : "text";
    input = (
      <input
        id={id}
        type={type}
        step={field.type === "amount" ? "0.01" : undefined}
        value={text}
        onChange={(e) =>
          onChange(
            type === "number" && e.target.value !== ""
              ? Number(e.target.value)
              : e.target.value,
          )
        }
        required={field.required}
      />
    );
  }
  const { TextTools } = extras();
  return (
    <div className={field.type === "boolean" ? "field inline" : "field"}>
      <label htmlFor={id}>
        {field.label}
        {field.required && <span aria-hidden> *</span>}
      </label>
      {input}
      {TextTools && (field.type === "textarea" || field.type === "text") && (
        <TextTools id={id} value={text} onChange={onChange} />
      )}
      {field.help && <small>{field.help}</small>}
    </div>
  );
}

function RunView({
  run,
  t,
  onBack,
}: {
  run: TrackedRun;
  t: T;
  onBack: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const { RunTools, RunDetails } = extras();
  const done = TERMINAL.has(run.status);
  useEffect(() => {
    if (done || run.status === "waiting_human") void bridge().markSeen(run.id);
  }, [done, run.id, run.status]);

  const copy = async () => {
    await bridge().copy(run.result);
    setCopied(true);
  };
  return (
    <section className="run" aria-live="polite">
      <h2>{run.name}</h2>
      {!done && run.status !== "waiting_human" && (
        <p className="working">
          <span className="spinner" aria-hidden />
          {t("panel.working", { name: run.name })}
        </p>
      )}
      {run.status === "waiting_human" && (
        <p className="note">{t("panel.waitingHuman")}</p>
      )}
      {run.status === "failed" && (
        <p className="error" role="alert">
          {t("panel.failed")}
          {run.error ? `: ${run.error}` : ""}
        </p>
      )}
      {run.status === "cancelled" && (
        <p className="note">{t("panel.cancelled")}</p>
      )}
      {run.status === "succeeded" && (
        <div className="result" tabIndex={0}>
          {run.result || <span className="muted">{t("panel.noResult")}</span>}
        </div>
      )}
      {run.status === "succeeded" && <RunKnowledge runId={run.id} t={t} />}
      {RunDetails && <RunDetails runId={run.id} status={run.status} />}
      <div className="actions">
        {run.status === "succeeded" && run.result && (
          <>
            <IconButton
              icon={copied ? "check" : "copy"}
              label={copied ? t("panel.copied") : t("panel.copy")}
              primary
              onClick={() => void copy()}
            />
            {run.canPaste && (
              <IconButton
                icon="paste"
                label={t("panel.paste")}
                onClick={() => void bridge().pasteBack(run.result)}
              />
            )}
            {RunTools && <RunTools runId={run.id} name={run.name} result={run.result} />}
          </>
        )}
        <IconButton
          icon="open"
          label={t("panel.open")}
          onClick={() => void bridge().openRun(run.id)}
        />
        <span className="spacer" />
        <IconButton icon="back" label={t("panel.back")} onClick={onBack} />
      </div>
    </section>
  );
}

function HistoryView({
  state,
  t,
  onBack,
}: {
  state: AppState;
  t: T;
  onBack: () => void;
}) {
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null);
  const [query, setQuery] = useRemembered("history.query", "");
  const [open, setOpen] = useState<string | null>(null);
  const [copied, setCopied] = useState("");
  const off = state.settings.historyLimit <= 0;

  useEffect(() => {
    let alive = true;
    void bridge()
      .history()
      .then((list) => alive && setEntries(list));
    return () => {
      alive = false;
    };
  }, []);

  const shown = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    return (entries ?? []).filter(
      (e) =>
        !q ||
        `${e.name} ${e.input} ${e.result}`.toLocaleLowerCase().includes(q),
    );
  }, [entries, query]);

  const remove = async (id: string) => {
    await bridge().historyRemove(id);
    setEntries((list) => (list ?? []).filter((e) => e.id !== id));
    setOpen(null);
  };
  const clear = async () => {
    await bridge().historyClear();
    setEntries([]);
  };
  const copy = async (key: string, text: string) => {
    await bridge().copy(text);
    setCopied(key);
  };
  const when = (ms: number) => new Date(ms).toLocaleString(state.settings.lang);
  const status = (s: string) => t(`panel.status.${s}` as TextKey);

  const entry = open ? entries?.find((e) => e.id === open) : undefined;
  const { RunTools, RunDetails } = extras();
  if (entry) {
    return (
      <section className="entry" aria-label={entry.name}>
        <h2>{entry.name}</h2>
        <p className="muted">
          {when(entry.startedAt)} · {status(entry.status)}
        </p>
        {entry.input && (
          <>
            <h3>{t("panel.input")}</h3>
            <div className="result" tabIndex={0}>
              {entry.input}
            </div>
          </>
        )}
        <h3>{t("panel.result")}</h3>
        <div className="result" tabIndex={0}>
          {entry.result || entry.error || (
            <span className="muted">{t("panel.noResult")}</span>
          )}
        </div>
        {entry.status === "succeeded" && <RunKnowledge runId={entry.id} t={t} />}
        {RunDetails && <RunDetails runId={entry.id} status={entry.status} />}
        <div className="actions">
          {entry.result && (
            <IconButton
              icon={copied === entry.id ? "check" : "copy"}
              label={copied === entry.id ? t("panel.copied") : t("panel.copy")}
              primary
              onClick={() => void copy(entry.id, entry.result)}
            />
          )}
          {entry.result && RunTools && <RunTools runId={entry.id} name={entry.name} result={entry.result} />}
          {entry.input && (
            <IconButton
              icon={copied === `${entry.id}-in` ? "check" : "paste"}
              label={t("panel.copyInput")}
              onClick={() => void copy(`${entry.id}-in`, entry.input)}
            />
          )}
          {entry.url && (
            <IconButton
              icon="open"
              label={t("panel.open")}
              onClick={() => void bridge().openRun(entry.id)}
            />
          )}
          <IconButton
            icon="trash"
            label={t("panel.historyDelete")}
            onClick={() => void remove(entry.id)}
          />
          <span className="spacer" />
          <IconButton
            icon="back"
            label={t("panel.back")}
            onClick={() => setOpen(null)}
          />
        </div>
      </section>
    );
  }

  return (
    <section className="entry" aria-label={t("panel.history")}>
      <input
        type="search"
        className="search"
        placeholder={t("panel.historySearch")}
        aria-label={t("panel.historySearch")}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {off && <p className="muted">{t("panel.historyOff")}</p>}
      {entries !== null && shown.length === 0 && !off && (
        <p className="muted">
          {entries.length
            ? t("panel.noMatch", { query })
            : t("panel.historyEmpty")}
        </p>
      )}
      <ul className="history-list">
        {shown.map((e) => (
          <li key={e.id}>
            <button
              type="button"
              className="run-link"
              onClick={() => setOpen(e.id)}
              title={status(e.status)}
            >
              <span className="line">
                <span className={`dot ${e.status}`} aria-hidden />
                <span className="name">{e.name}</span>
                <span className="muted">{when(e.startedAt)}</span>
              </span>
              <span className="sub">
                {(e.result || e.input || e.error || "")
                  .replace(/\s+/g, " ")
                  .slice(0, 120)}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <div className="actions">
        {entries && entries.length > 0 && (
          <IconButton
            icon="trash"
            label={t("panel.historyClear")}
            onClick={() => void clear()}
          />
        )}
        <span className="spacer" />
        <IconButton icon="back" label={t("panel.back")} onClick={onBack} />
      </div>
    </section>
  );
}

/** The browser app signed out: the sign in right on the home screen (the server is the page's own origin). */
function WebSignIn({ state, t }: { state: AppState; t: T }) {
  const [problem, setProblem] = useState(() => {
    const e = window.xbpmWeb?.takeLoginError();
    return e ? errorText(t, e) : "";
  });
  const signIn = async () => {
    setProblem("");
    const r = await bridge().signIn(state.settings.server);
    if (!r.ok && r.error.code !== "cancelled")
      setProblem(errorText(t, r.error));
  };
  return (
    <section className="empty signin" aria-live="polite">
      <NeuroOctopus mood={state.signingIn ? "busy" : "idle"} className="big" />
      <p>{t("panel.signin")}</p>
      {problem && (
        <p className="error" role="alert">
          {problem}
        </p>
      )}
      {state.signingIn ? (
        <button type="button" onClick={() => void bridge().cancelSignIn()}>
          {t("settings.cancel")}
        </button>
      ) : (
        <button type="button" className="primary" onClick={() => void signIn()}>
          {t("settings.signIn")}
        </button>
      )}
    </section>
  );
}

export function Panel({
  state,
  opening,
}: {
  state: AppState;
  opening: Opening;
}) {
  const t = useT(state.settings.lang);
  const signedIn = state.account !== null;
  memoryFor(state.account?.username ?? "");
  // something brought in (a selection, a process to fill in, a run) wins over where the person left off
  const brings = Boolean(opening.capture?.text || opening.capture?.processId || opening.capture?.files?.length);
  const [text, setText] = useRemembered("text", "", opening.capture?.text || undefined);
  const fromSelection =
    Boolean(opening.capture?.fromSelection) && text === opening.capture?.text;
  const [query, setQuery] = useRemembered("query", "");
  const [view, setView] = useRemembered<View>(
    "view",
    { kind: "list" },
    opening.runId ? { kind: "run", runId: opening.runId } : brings ? { kind: "list" } : undefined,
  );
  const [loaded, setLoaded] = useState<Loaded>({ status: "loading" });
  const [values, setValues] = useRemembered<Record<string, unknown>>("values", {});
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const att = useAttachments(t, state.features.files);
  const pin = state.settings.panelPinned;
  const reload = useRef(0);
  const { TextTools, Summary } = extras();
  const attach = state.features.files ? (files: File[]) => void att.add(files) : undefined;
  const [tick, setTick] = useState(0);

  // with attachments waiting the panel stays open when the focus moves away (the file manager, the file dialog)
  const pinned = pin || att.items.length > 0;
  useEffect(() => {
    bridge().pinPanel(pinned);
  }, [pinned]);

  useEffect(() => {
    if (!signedIn) return;
    let alive = true;
    const n = ++reload.current;
    setLoaded({ status: "loading" });
    void bridge()
      .listProcesses()
      .then((r) => {
        if (!alive || n !== reload.current) return;
        setLoaded(
          r.ok
            ? { status: "ready", items: r.value }
            : { status: "error", error: r.error },
        );
      });
    return () => {
      alive = false;
    };
  }, [signedIn, tick]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") bridge().closePanel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (view.kind === "list") search.current?.focus();
  }, [view.kind, loaded.status]);

  const visible = useMemo(
    () =>
      loaded.status === "ready"
        ? loaded.items.filter((p) => matches(p, query))
        : [],
    [loaded, query],
  );

  const recentRuns = state.runs.slice(0, 5);
  const quick = useMemo(() => {
    if (loaded.status !== "ready") return [];
    const byId = new Map(loaded.items.map((p) => [p.id, p]));
    return state.settings.recent
      .map((id) => byId.get(id))
      .filter((p): p is ChannelProcess => p !== undefined)
      .slice(0, QUICK);
  }, [loaded, state.settings.recent]);

  // what already has a tile at the top is not listed a second time; a search shows everything
  const listed = query.trim() ? visible : visible.filter((p) => !quick.includes(p));

  const run = async (
    process: ChannelProcess,
    extra: Record<string, unknown>,
  ) => {
    const inputField = process.inputs.find((f) => f.key === process.input_key);
    if (inputField?.required && !text.trim()) {
      setProblem(t("panel.required", { label: inputField.label }));
      return;
    }
    if (att.uploading) {
      setProblem(t("panel.attachUploading"));
      return;
    }
    setBusy(true);
    setProblem("");
    const r = await bridge().start({
      processId: process.id,
      text,
      values: extra,
      canPaste: fromSelection && opening.capture?.editable !== "no",
      ...(att.ids.length ? { files: att.ids } : {}),
    });
    setBusy(false);
    if (!r.ok) {
      setProblem(errorText(t, r.error));
      return;
    }
    att.clear();
    // sent: the next opening starts clean
    forget("text", "query", "values", "view");
    if (process.show_result) {
      setView({ kind: "run", runId: r.value.id });
    } else {
      setView({ kind: "background" });
      // the panel stays and returns to the list
      window.setTimeout(() => setView({ kind: "list" }), 1600);
    }
  };

  const openForm = (process: ChannelProcess, review: boolean) => {
    setValues(initialValues(process));
    setProblem("");
    setView({ kind: "form", process, review });
  };

  // a call that names a process opens its form once the list is there
  const wanted = useRef(opening.capture?.processId);
  useEffect(() => {
    if (loaded.status !== "ready" || !wanted.current) return;
    const process = loaded.items.find((p) => p.id === wanted.current);
    wanted.current = undefined;
    if (process) openForm(process, true);
  }, [loaded]);
  const brought = useRef(opening.capture?.files ?? []);
  useEffect(() => {
    if (!signedIn || !brought.current.length) return;
    const files = brought.current;
    brought.current = [];
    void att.add(files);
  }, [signedIn, att]);

  const choose = (process: ChannelProcess) => {
    const others = process.inputs.filter((f) => f.key !== process.input_key);
    const review = extras().review?.({ process, text, files: att.items.length }) ?? false;
    if (review || missingRequired(process).length) {
      openForm(process, review);
      return;
    }
    void run(process, others.length ? initialValues(process) : {});
  };

  const submitForm = (e: FormEvent, process: ChannelProcess) => {
    e.preventDefault();
    const empty = missingRequired(process).find((f) => {
      const v = values[f.key];
      return (
        v === undefined || v === "" || (Array.isArray(v) && v.length === 0)
      );
    });
    if (empty) {
      setProblem(t("panel.required", { label: empty.label }));
      return;
    }
    void run(process, values);
  };

  const textLabel = (process: ChannelProcess) => process.inputs.find((f) => f.key === process.input_key)?.label ?? t("panel.text");

  // the panel is a frameless window: the header moves it, the corner grip resizes it
  const gesture = useRef<{
    x: number;
    y: number;
    kind: "move" | "resize";
    started: boolean;
  } | null>(null);
  const begin = (kind: "move" | "resize") => (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    gesture.current = { x: e.screenX, y: e.screenY, kind, started: false };
  };
  const moveDown = begin("move");
  const resizeDown = begin("resize");
  const gestureMove = (e: PointerEvent<HTMLElement>) => {
    const g = gesture.current;
    if (!g) return;
    const dx = e.screenX - g.x;
    const dy = e.screenY - g.y;
    if (!g.started) {
      if (Math.hypot(dx, dy) < 3) return;
      g.started = true;
      bridge().dragStart();
    }
    if (g.kind === "move") bridge().drag(dx, dy);
    else bridge().resize(dx, dy);
  };
  const gestureUp = () => {
    const g = gesture.current;
    gesture.current = null;
    if (g?.started) bridge().dragEnd();
  };

  // what is built into the app has its own tab, apart from the processes of XBPM
  const tests = Boolean(bridge().control && state.features.tester && state.control);
  const builtin = signedIn && (tests || Boolean(state.clipQueue));
  const home = () => setView(builtin ? { kind: "builtin" } : { kind: "list" });

  const shown =
    view.kind === "run"
      ? state.runs.find((r) => r.id === view.runId)
      : undefined;

  return (
    <div
      className="panel"
      role="dialog"
      aria-label={t("app.name")}
      onDragOver={(e) => {
        if (state.features.files && e.dataTransfer?.types.includes("Files"))
          e.preventDefault();
      }}
      onDrop={(e) => {
        // files dropped anywhere on the panel are attached (never opened by the page)
        e.preventDefault();
        if (state.features.files) void att.add(filesOf(e.dataTransfer));
      }}
    >
      <SeasonLayer />
      <header
        onPointerDown={moveDown}
        onPointerMove={gestureMove}
        onPointerUp={gestureUp}
        onPointerCancel={gestureUp}
      >
        <NeuroOctopus mood={busy ? "busy" : "idle"} className="mini" />
        <strong>{t("app.name")}</strong>
        {signedIn && !isVsCode() && (state.features.files || view.kind === "pilot") && (
          <button
            type="button"
            className={pin ? "icon pinned" : "icon"}
            aria-pressed={pin}
            aria-label={t("panel.pin")}
            title={t("panel.pin")}
            onClick={() => void bridge().saveSettings({ panelPinned: !pin })}
          >
            <Icon name="pin" />
          </button>
        )}
        {signedIn && state.features.tasks && (
          <button
            type="button"
            className="icon"
            aria-label={t("tasks.openWindow")}
            title={t("tasks.openWindow")}
            onClick={() => bridge().openTasks()}
          >
            <Icon name="tasks" />
            {state.tasks.count > 0 && (
              <span className="badge-count">{state.tasks.count}</span>
            )}
          </button>
        )}
        {signedIn && state.features.agents && (
          <button
            type="button"
            className={view.kind === "agents" ? "icon pinned" : "icon"}
            aria-pressed={view.kind === "agents"}
            aria-label={t("agents.open")}
            title={t("agents.open")}
            onClick={() =>
              setView(
                view.kind === "agents" ? { kind: "list" } : { kind: "agents" },
              )
            }
          >
            <Icon name="agents" />
          </button>
        )}
        {signedIn && state.features.pilot && (
          <button
            type="button"
            className={view.kind === "pilot" ? "icon pinned" : "icon"}
            aria-pressed={view.kind === "pilot"}
            aria-label={t("pilot.open")}
            title={t("pilot.open")}
            onClick={() =>
              setView(
                view.kind === "pilot" ? { kind: "list" } : { kind: "pilot" },
              )
            }
          >
            <Icon name="remote" />
          </button>
        )}
        {signedIn && (
          <button
            type="button"
            className="icon"
            aria-label={t("panel.history")}
            title={t("panel.history")}
            onClick={() =>
              setView(
                view.kind === "history"
                  ? { kind: "list" }
                  : { kind: "history" },
              )
            }
          >
            <Icon name="history" />
          </button>
        )}
        {(signedIn || !isWeb()) && (
          <button
            type="button"
            className="icon"
            aria-label={t("tray.settings")}
            title={t("tray.settings")}
            onClick={() => bridge().openSettings()}
          >
            <Icon name="settings" />
          </button>
        )}
        {isDesktop() && (
          <button
            type="button"
            className="icon"
            aria-label={t("panel.close")}
            title={t("panel.close")}
            onClick={() => bridge().closePanel()}
          >
            <Icon name="close" />
          </button>
        )}
      </header>

      {builtin && ["list", "builtin", "record", "saved", "test"].includes(view.kind) && (
        <div className="tabs" role="tablist" aria-label={t("panel.tabs")}>
          {(["list", "builtin"] as const).map((kind) => (
            <button key={kind} type="button" role="tab" aria-selected={kind === "list" ? view.kind === "list" : view.kind !== "list"} onClick={() => setView({ kind })}>
              {t(kind === "list" ? "panel.processes" : "builtin.tab")}
            </button>
          ))}
        </div>
      )}

      {view.kind === "clip" && state.clipQueue ? (
        <ClipView clip={state.clipQueue} t={t} onBack={home} />
      ) : !signedIn ? (
        state.reconnecting ? (
          <section className="empty" role="status">
            <span className="spinner" aria-hidden />
            <p>{t("panel.reconnecting")}</p>
            <button type="button" onClick={() => bridge().openSettings()}>
              {t("panel.openSettings")}
            </button>
          </section>
        ) : isWeb() ? (
          <WebSignIn state={state} t={t} />
        ) : (
          <section className="empty">
            <p>{t("panel.signin")}</p>
            <button
              type="button"
              className="primary"
              onClick={() => bridge().openSettings()}
            >
              {t("panel.openSettings")}
            </button>
            {state.clipQueue && <ClipTile clip={state.clipQueue} t={t} onOpen={() => setView({ kind: "clip" })} />}
          </section>
        )
      ) : view.kind === "run" && shown ? (
        <RunView run={shown} t={t} onBack={() => setView({ kind: "list" })} />
      ) : view.kind === "agents" && state.features.agents ? (
        <AgentsView t={t} onBack={() => setView({ kind: "list" })} />
      ) : view.kind === "pilot" && state.features.pilot ? (
        <PilotView
          state={state}
          t={t}
          onBack={() => setView({ kind: "list" })}
        />
      ) : view.kind === "builtin" && builtin ? (
        <BuiltinView clip={state.clipQueue ?? undefined} tests={tests} t={t} onOpen={(kind) => setView({ kind })} />
      ) : view.kind === "test" && state.control ? (
        <AutoTest control={state.control} t={t} onBack={home} />
      ) : view.kind === "record" && state.control ? (
        <RecordView control={state.control} t={t} onBack={home} onProcesses={() => setView({ kind: "list" })} />
      ) : view.kind === "saved" && state.control ? (
        <SavedTestsView control={state.control} t={t} onBack={home} />
      ) : view.kind === "history" ? (
        <HistoryView
          state={state}
          t={t}
          onBack={() => setView({ kind: "list" })}
        />
      ) : view.kind === "background" ? (
        <section className="empty" aria-live="polite">
          <NeuroOctopus mood="busy" className="big" />
          <p>{t("panel.background")}</p>
        </section>
      ) : view.kind === "form" ? (
        <form
          className="form"
          onSubmit={(e) => submitForm(e, view.process)}
          noValidate
        >
          <h2>{view.process.name}</h2>
          {view.review && (
            <div className="field">
              <label htmlFor="f-text">{textLabel(view.process)}</label>
              <textarea id="f-text" rows={6} value={text} onChange={(e) => setText(e.target.value)} />
              {TextTools && <TextTools id="f-text" value={text} onChange={setText} main="command" attach={attach} />}
            </div>
          )}
          {view.process.inputs
            .filter((f) => f.key !== view.process.input_key)
            .map((f) => (
              <FieldInput
                key={f.key}
                field={f}
                t={t}
                value={values[f.key]}
                onChange={(v) => setValues((old) => ({ ...old, [f.key]: v }))}
              />
            ))}
          {view.review && <AttachmentBar items={att.items} onRemove={att.remove} t={t} />}
          {view.review && att.problem && (
            <p className="error" role="alert">
              {att.problem}
            </p>
          )}
          {view.review && Summary && (
            <Summary
              texts={[
                { label: textLabel(view.process), text },
                ...view.process.inputs
                  .filter((f) => f.key !== view.process.input_key && typeof values[f.key] === "string")
                  .map((f) => ({ label: f.label, text: values[f.key] as string })),
              ]}
              files={att.items}
            />
          )}
          {problem && (
            <p className="error" role="alert">
              {problem}
            </p>
          )}
          <div className="actions">
            <button type="submit" className="primary" disabled={busy}>
              {t("panel.start")}
            </button>
            <button type="button" onClick={() => setView({ kind: "list" })}>
              {t("panel.back")}
            </button>
          </div>
        </form>
      ) : (
        <>
          <label className="field">
            <span>{t("panel.text")}</span>
            <textarea
              rows={3}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onPaste={(e) => {
                // a picture or files on the clipboard go to the prompt as attachments (text pastes as usual)
                const files = state.features.files
                  ? filesOf(e.clipboardData)
                  : [];
                if (!files.length) return;
                e.preventDefault();
                void att.add(files);
              }}
              placeholder={
                !isDesktop()
                  ? t("web.placeholder")
                  : t(
                      `panel.placeholder.${state.settings.trigger}` as TextKey,
                      {
                        shortcut: shortcutLabel(
                          state.settings.shortcut,
                          bridge().platform,
                        ),
                      },
                    )
              }
            />
          </label>
          {TextTools && <TextTools id="command" value={text} onChange={setText} main="command" attach={attach} />}
          {state.features.files && (
            <div className="attach-row">
              <button type="button" onClick={() => void att.pick()}>
                <Icon name="attach" /> {t("panel.attach")}
              </button>
            </div>
          )}
          <AttachmentBar items={att.items} onRemove={att.remove} t={t} />
          {att.problem && (
            <p className="error" role="alert">
              {att.problem}
            </p>
          )}
          <input
            ref={search}
            type="search"
            className="search"
            placeholder={t("panel.search")}
            aria-label={t("panel.search")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && visible[0]) choose(visible[0]);
            }}
          />
          {fromSelection && opening.capture?.editable === "no" && (
            <p className="muted">{t("panel.readOnly")}</p>
          )}
          {problem && (
            <p className="error" role="alert">
              {problem}
            </p>
          )}
          {quick.length > 0 && !query.trim() && (
            <div className="quick" role="group" aria-label={t("panel.quick")}>
              {quick.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="tile"
                  disabled={busy}
                  title={p.description ? `${p.name}: ${p.description}` : p.name}
                  aria-label={p.name}
                  onClick={() => choose(p)}
                >
                  <span
                    className="badge-ico"
                    style={{ background: tint(p.name) }}
                    aria-hidden
                  >
                    {initial(p.name)}
                  </span>
                  <span className="label" aria-hidden>
                    {p.name}
                  </span>
                </button>
              ))}
            </div>
          )}
          <ul
            className="processes"
            aria-label={t("panel.processes")}
            aria-busy={loaded.status === "loading"}
          >
            {loaded.status === "loading" && (
              <li className="muted">{t("panel.loading")}</li>
            )}
            {loaded.status === "error" && (
              <li className="error" role="alert">
                {errorText(t, loaded.error)}{" "}
                <button
                  type="button"
                  className="link"
                  onClick={() => setTick((x) => x + 1)}
                >
                  {t("panel.retry")}
                </button>
              </li>
            )}
            {loaded.status === "ready" && loaded.items.length === 0 && (
              <li className="muted">{t("panel.empty")}</li>
            )}
            {loaded.status === "ready" &&
              loaded.items.length > 0 &&
              visible.length === 0 && (
                <li className="muted">{t("panel.noMatch", { query })}</li>
              )}
            {listed.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  className="process"
                  disabled={busy}
                  onClick={() => choose(p)}
                >
                  <span className="name">{p.name}</span>
                  {p.description && (
                    <span className="desc">{p.description}</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
          {recentRuns.length > 0 && (
            <section className="recent" aria-label={t("panel.recent")}>
              <h3>{t("panel.recent")}</h3>
              <ul>
                {recentRuns.map((r) => (
                  <li key={r.id}>
                    <button
                      type="button"
                      className="run-link"
                      onClick={() => setView({ kind: "run", runId: r.id })}
                    >
                      <span className={`dot ${r.status}`} aria-hidden />
                      <span className="name">{r.name}</span>
                      {!r.seen && <span className="new" aria-hidden />}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
      <div
        className="grip"
        aria-hidden="true"
        onPointerDown={resizeDown}
        onPointerMove={gestureMove}
        onPointerUp={gestureUp}
        onPointerCancel={gestureUp}
      />
    </div>
  );
}
