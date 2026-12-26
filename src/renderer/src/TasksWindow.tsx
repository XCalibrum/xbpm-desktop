import { useCallback, useEffect, useRef, useState } from "react";
import type { AppState, BridgeError, OpenTask, TaskDetail } from "@shared/types";
import { ClaimBar, claimText, holderName } from "./ClaimBar";
import type { TextKey } from "@shared/i18n";
import { Icon } from "./Icons";
import { Rich } from "./Rich";
import { TaskFormView, initialValues, missingField, valuesToSend, type FormValues } from "./TaskForm";
import { SeasonLayer } from "./Season";
import { bridge, errorText, useT, type T } from "./bridge";

type List = { status: "loading" } | { status: "ready"; items: OpenTask[] } | { status: "error"; error: BridgeError };

/** How often an open task (and the list) asks who has it. A claim lapses after 30 minutes without this. */
export const CLAIM_BEAT_MS = 60_000;
/** After this long without the pointer or a key the own claim is not extended any more. */
const IDLE_MS = 10 * 60_000;

function when(iso: string, lang: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString(lang);
}

function kindLabel(t: T, kind: string): string {
  const key = `tasks.kind.${kind}` as TextKey;
  const text = t(key);
  return text === key ? kind : text;
}

function TaskView({ id, state, t, onBack, onDone }: { id: string; state: AppState; t: T; onBack: () => void; onDone: () => void }) {
  const [task, setTask] = useState<TaskDetail | null>(null);
  const [error, setError] = useState<BridgeError | null>(null);
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [values, setValues] = useState<FormValues>({});
  /** Set when the task was open here and somebody closed it meanwhile. */
  const [gone, setGone] = useState(false);
  const touched = useRef(Date.now());
  const current = useRef<TaskDetail | null>(null);
  current.current = task;

  /** Asks who has the task and whether it is still open. Only the claim and the state change, typed text stays. */
  const refresh = useCallback(async (): Promise<TaskDetail | null> => {
    const r = await bridge().getTask(id);
    const before = current.current;
    if (!r.ok || !before || before.id !== r.value.id) return null;
    if (before.status === "open" && r.value.status !== "open") setGone(true);
    const { claim, status, can_decide, shared } = r.value;
    setTask((t) => (t && t.id === id ? { ...t, claim, status, can_decide, shared } : t));
    return r.value;
  }, [id]);

  // only an XBPM that knows claims (the `claim` key is there) is asked again while the task is open
  const follow = task !== null && task.claim !== undefined && task.status === "open" && !sent;
  useEffect(() => {
    if (!follow) return;
    touched.current = Date.now();
    const touch = () => {
      touched.current = Date.now();
    };
    const beat = async () => {
      const next = await refresh();
      // only a claim that is still one's own is extended
      if (next?.status === "open" && next.claim?.mine && document.visibilityState !== "hidden" && Date.now() - touched.current < IDLE_MS)
        // an older XBPM (no `shared`) has no renew: there taking it again keeps it
        await (next.shared === undefined ? bridge().claimTask(id) : bridge().renewTask(id));
    };
    const focus = () => void refresh();
    window.addEventListener("pointerdown", touch, true);
    window.addEventListener("keydown", touch, true);
    window.addEventListener("focus", focus);
    const timer = window.setInterval(() => void beat(), CLAIM_BEAT_MS);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pointerdown", touch, true);
      window.removeEventListener("keydown", touch, true);
      window.removeEventListener("focus", focus);
    };
  }, [follow, id, refresh]);

  /** Take, take over or give back. A refusal means somebody was faster: show how it is now. */
  const changeClaim = async (action: "take" | "release", takeFrom?: string) => {
    setBusy(true);
    setProblem("");
    const r = action === "take" ? await bridge().claimTask(id, takeFrom) : await bridge().releaseTask(id);
    if (r.ok) setTask((t) => (t ? { ...t, claim: r.value } : t));
    else {
      const next = await refresh();
      if (next?.status === "open" && next.claim && !next.claim.mine) setProblem(t("claim.lost", { name: holderName(t, next.claim) }));
      else if (!next || next.status === "open") setProblem(errorText(t, r.error));
    }
    setBusy(false);
  };

  useEffect(() => {
    let alive = true;
    setTask(null);
    setGone(false);
    setSent(false);
    setNote("");
    setProblem("");
    setError(null);
    void bridge()
      .getTask(id)
      .then((r) => {
        if (!alive) return;
        if (r.ok) {
          setTask(r.value);
          setValues(r.value.form ? initialValues(r.value.form) : {});
        }
        else setError(r.error);
      });
    return () => {
      alive = false;
    };
  }, [id]);

  const decide = async (decision?: "approve" | "reject", mode?: string) => {
    if (!task) return;
    const text = note.trim();
    if (task.kind === "question" && !text) return setProblem(t("tasks.answerRequired"));
    if (decision === "reject" && task.needs_reason && !text) return setProblem(t("tasks.reasonRequired"));
    // a rejected review needs no data, the other ways send the form
    const sendForm = task.form && decision !== "reject";
    if (sendForm && task.form) {
      const empty = missingField(task.form, values);
      if (empty) return setProblem(t("panel.required", { label: empty.label }));
    }
    setBusy(true);
    setProblem("");
    const r = await bridge().decideTask(task.id, {
      ...(decision ? { decision } : {}),
      text,
      ...(mode ? { values: { mode } } : sendForm && task.form ? { values: valuesToSend(task.form, values) } : {}),
    });
    if (!r.ok) {
      const next = await refresh();
      setBusy(false);
      if (next && next.status !== "open") return;
      if (next?.claim && !next.claim.mine) return setProblem(t("claim.lost", { name: holderName(t, next.claim) }));
      return setProblem(errorText(t, r.error));
    }
    setBusy(false);
    setSent(true);
    window.setTimeout(onDone, 1400);
  };

  if (error)
    return (
      <section className="task">
        <p className="error" role="alert">
          {errorText(t, error)}
        </p>
        <div className="actions">
          <button type="button" onClick={onBack}>
            {t("tasks.back")}
          </button>
        </div>
      </section>
    );
  if (!task)
    return (
      <section className="task">
        <p className="muted">{t("tasks.loading")}</p>
      </section>
    );

  const open = task.status === "open";
  const canAct = open && task.inline && task.can_decide && !sent;
  const taken = Boolean(task.claim && !task.claim.mine);
  const blocked = busy || taken;
  const kept = gone && Boolean(note.trim());
  return (
    <section className="task" aria-label={task.title}>
      <div className="task-head">
        <h2>{task.title}</h2>
        <p className="muted">
          {[task.process_name, kindLabel(t, task.kind), when(task.created_at, state.settings.lang)].filter(Boolean).join(" · ")}
        </p>
      </div>
      {open && !sent && task.claim !== undefined && (
        <ClaimBar claim={task.claim} canTake={task.can_decide && task.shared !== false} canDecide={task.can_decide} busy={busy} lang={state.settings.lang} t={t} onTake={(from) => void changeClaim("take", from)} onRelease={() => void changeClaim("release")} />
      )}
      {task.body ? <Rich markdown={task.body} t={t} /> : null}
      {task.form && (open || gone) && !sent && (
        <div className="decision">
          <TaskFormView form={task.form} values={values} onChange={setValues} t={t} />
        </div>
      )}
      {sent && (
        <div className="callout success" role="status">
          <Icon name="check" />
          <span>{t("tasks.sent")}</span>
        </div>
      )}
      {!open && !sent && (
        <div className="callout info" role={gone ? "alert" : undefined}>
          {gone ? t(kept || task.form ? "claim.goneText" : "claim.gone") : t("tasks.closed")}
        </div>
      )}
      {kept && (
        <div className="decision">
          <label className="field">
            <span>{t("tasks.noteLabel")}</span>
            <textarea rows={3} value={note} readOnly />
          </label>
        </div>
      )}
      {open && !task.inline && <div className="callout info">{t("tasks.notInline")}</div>}
      {open && task.inline && !task.can_decide && <div className="callout info">{t("tasks.noRights")}</div>}
      {canAct && (
        <div className="decision">
          <label className="field">
            <span>{task.kind === "question" ? t("tasks.answerLabel") : task.needs_reason ? t("tasks.noteLabelReason") : t("tasks.noteLabel")}</span>
            <textarea rows={task.kind === "question" ? 4 : 3} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          {problem && (
            <p className="error" role="alert">
              {problem}
            </p>
          )}
          {taken && <p className="muted">{t("claim.blocked")}</p>}
          <div className="actions">
            {task.kind === "repair_process" ? (
              <>
                {(task.modes ?? []).map((m, i) => (
                  <button key={m} type="button" className={i === 0 ? "primary" : ""} disabled={blocked} onClick={() => void decide("approve", m)}>
                    {t(`tasks.mode.${m}` as TextKey)}
                  </button>
                ))}
                <button type="button" className="danger" disabled={blocked} onClick={() => void decide("reject")}>
                  {t("tasks.rejectChange")}
                </button>
              </>
            ) : task.kind === "manual" ? (
              <button type="button" className="primary" disabled={blocked} onClick={() => void decide()}>
                {t("tasks.submit")}
              </button>
            ) : task.kind === "question" ? (
              <button type="button" className="primary" disabled={blocked} onClick={() => void decide()}>
                {t("tasks.answer")}
              </button>
            ) : (
              <>
                <button type="button" className="primary" disabled={blocked} onClick={() => void decide("approve")}>
                  {t("tasks.approve")}
                </button>
                {task.allow_reject && (
                  <button type="button" className="danger" disabled={blocked} onClick={() => void decide("reject")}>
                    {t("tasks.reject")}
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}
      <div className="actions">
        <button type="button" onClick={onBack}>
          <Icon name="back" /> {t("tasks.back")}
        </button>
        <span className="spacer" />
        <button type="button" onClick={() => bridge().closeTasks()}>
          <Icon name="close" /> {t("tasks.close")}
        </button>
        <button type="button" onClick={() => void bridge().openLink(task.url)}>
          <Icon name="open" /> {t("tasks.openXbpm")}
        </button>
      </div>
    </section>
  );
}

/** The tasks of the person: a list, and one task opened as a page with its content and the buttons to decide. */
export function TasksWindow({ state }: { state: AppState }) {
  const t = useT(state.settings.lang);
  const [list, setList] = useState<List>({ status: "loading" });
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await bridge().listTasks();
    setList(r.ok ? { status: "ready", items: r.value } : { status: "error", error: r.error });
  }, []);

  useEffect(() => {
    void load();
  }, [load, state.tasks.stamp]);

  // who took what changes without the set of tasks changing, so the open list asks again now and then
  const claims = list.status === "ready" && list.items.some((task) => task.claim !== undefined);
  useEffect(() => {
    if (!claims || open) return;
    const timer = window.setInterval(() => document.visibilityState !== "hidden" && void load(), CLAIM_BEAT_MS);
    return () => window.clearInterval(timer);
  }, [claims, open, load]);

  useEffect(() => {
    let alive = true;
    void bridge()
      .takeTaskTarget()
      .then((id) => alive && id && setOpen(id));
    const off = bridge().onShowTask((id) => setOpen(id));
    const refresh = () => void load();
    window.addEventListener("focus", refresh);
    return () => {
      alive = false;
      off();
      window.removeEventListener("focus", refresh);
    };
  }, [load]);

  if (!state.account)
    return (
      <main className="tasks">
        <p className="muted">{t("panel.signin")}</p>
      </main>
    );

  return (
    <main className="tasks">
      <SeasonLayer />
      {open ? (
        <TaskView
          id={open}
          state={state}
          t={t}
          onBack={() => setOpen(null)}
          onDone={() => {
            setOpen(null);
            void load();
          }}
        />
      ) : (
        <section aria-label={t("tasks.title")}>
          <div className="task-head row">
            <h2>{t("tasks.title")}</h2>
            <span className="row-buttons">
              <button type="button" onClick={() => bridge().closeTasks()}>
                <Icon name="close" /> {t("tasks.close")}
              </button>
              <button type="button" onClick={() => void load()}>
                {t("tasks.refresh")}
              </button>
            </span>
          </div>
          {list.status === "loading" && <p className="muted">{t("tasks.loading")}</p>}
          {list.status === "error" && (
            <p className="error" role="alert">
              {errorText(t, list.error)}
            </p>
          )}
          {list.status === "ready" && list.items.length === 0 && <p className="muted">{t("tasks.empty")}</p>}
          {list.status === "ready" && (
            <ul className="history-list">
              {list.items.map((task) => (
                <li key={task.id}>
                  <button type="button" className="run-link" onClick={() => setOpen(task.id)}>
                    <span className="line">
                      <span className="name">{task.title}</span>
                      <span className="muted">{when(task.created_at, state.settings.lang)}</span>
                    </span>
                    <span className="sub">{[task.process_name, kindLabel(t, task.kind)].filter(Boolean).join(" · ")}</span>
                    {task.claim && <span className="sub">{claimText(t, task.claim, state.settings.lang)}</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </main>
  );
}
