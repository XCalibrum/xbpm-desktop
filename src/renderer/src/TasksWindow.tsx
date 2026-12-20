import { useCallback, useEffect, useState } from "react";
import type { AppState, BridgeError, OpenTask, TaskDetail } from "@shared/types";
import type { TextKey } from "@shared/i18n";
import { Icon } from "./Icons";
import { Rich } from "./Rich";
import { SeasonLayer } from "./Season";
import { bridge, errorText, useT, type T } from "./bridge";

type List = { status: "loading" } | { status: "ready"; items: OpenTask[] } | { status: "error"; error: BridgeError };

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

  useEffect(() => {
    let alive = true;
    setTask(null);
    setError(null);
    void bridge()
      .getTask(id)
      .then((r) => {
        if (!alive) return;
        if (r.ok) setTask(r.value);
        else setError(r.error);
      });
    return () => {
      alive = false;
    };
  }, [id]);

  const decide = async (decision?: "approve" | "reject") => {
    if (!task) return;
    const text = note.trim();
    if (task.kind === "question" && !text) return setProblem(t("tasks.answerRequired"));
    if (decision === "reject" && task.needs_reason && !text) return setProblem(t("tasks.reasonRequired"));
    setBusy(true);
    setProblem("");
    const r = await bridge().decideTask(task.id, { ...(decision ? { decision } : {}), text });
    setBusy(false);
    if (!r.ok) return setProblem(errorText(t, r.error));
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
  return (
    <section className="task" aria-label={task.title}>
      <div className="task-head">
        <h2>{task.title}</h2>
        <p className="muted">
          {[task.process_name, kindLabel(t, task.kind), when(task.created_at, state.settings.lang)].filter(Boolean).join(" · ")}
        </p>
      </div>
      {task.body ? <Rich markdown={task.body} t={t} /> : null}
      {sent && (
        <p className="note" role="status">
          {t("tasks.sent")}
        </p>
      )}
      {!open && !sent && <p className="note">{t("tasks.closed")}</p>}
      {open && !task.inline && <p className="note">{t("tasks.notInline")}</p>}
      {open && task.inline && !task.can_decide && <p className="note">{t("tasks.noRights")}</p>}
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
          <div className="actions">
            {task.kind === "question" ? (
              <button type="button" className="primary" disabled={busy} onClick={() => void decide()}>
                {t("tasks.answer")}
              </button>
            ) : (
              <>
                <button type="button" className="primary" disabled={busy} onClick={() => void decide("approve")}>
                  {t("tasks.approve")}
                </button>
                {task.allow_reject && (
                  <button type="button" className="danger" disabled={busy} onClick={() => void decide("reject")}>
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
            <button type="button" onClick={() => void load()}>
              {t("tasks.refresh")}
            </button>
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
