import { useState } from "react";
import type { TextKey } from "@shared/i18n";
import type { ControlRun, ControlState } from "@shared/control";
import type { BridgeError } from "@shared/types";
import { IconButton } from "./Icons";
import { useRemembered } from "./remember";
import { bridge, errorText, type T } from "./bridge";

/** Where the running test is, in words. */
export function progressOf({ looking, waiting: _waiting, ...run }: ControlRun, t: T): string {
  if (!looking) return t("control.progress", run);
  return run.pointN ? t("auto.looking", run) : t("auto.planning");
}

/** What the person noticed, saved in the running test. */
function Remark({ t, busy }: { t: T; busy: boolean }) {
  const [text, setText] = useState("");
  const [saved, setSaved] = useState("");
  const [problem, setProblem] = useState<BridgeError | null>(null);
  const save = async () => {
    setProblem(null);
    setSaved("");
    const r = await bridge().control!.remark(text.trim());
    if (!r.ok) return setProblem(r.error);
    setText("");
    setSaved(r.value.fixed ? t("control.remarkFixed") : r.value.why ? t("control.remarkNotFixed", { why: r.value.why }) : t("control.remarkSaved"));
  };
  return (
    <>
      <textarea
        aria-label={t("control.remark")}
        placeholder={t("control.remark")}
        rows={2}
        maxLength={1000}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setSaved("");
        }}
      />
      <button type="button" disabled={busy || !text.trim()} onClick={() => void save()}>
        {t("control.remarkSave")}
      </button>
      {busy && (
        <p role="status" className="working">
          <span className="spinner" aria-hidden />
          {t("control.remarkFixing")}
        </p>
      )}
      {saved && <p role="status">{saved}</p>}
      {problem && (
        <p className="error" role="alert">
          {errorText(t, problem)}
        </p>
      )}
    </>
  );
}

/** The switch for step by step, and the step that waits with the button that lets it run. */
export function Stepping({ control, t }: { control: ControlState; t: T }) {
  const door = bridge().control!;
  const waiting = control.run?.waiting;
  return (
    <div className="stepping">
      <label className="check">
        <input type="checkbox" role="switch" checked={control.stepping ?? false} onChange={(e) => void door.setStepping(e.target.checked)} />
        <span>
          <strong>{t("control.stepping")}</strong>
          <small className="muted">{t("control.steppingHelp")}</small>
        </span>
      </label>
      <label className="check">
        <span>
          <strong>{t("control.pace")}</strong>
          <small className="muted">{t("control.paceHelp")}</small>
        </span>
        <select value={control.pace ?? 0} onChange={(e) => void door.setPace(Number(e.target.value))}>
          {[0, 2, 5, 10, 20].map((s) => (
            <option key={s} value={s}>
              {s ? t("control.paceSeconds", { n: String(s) }) : t("control.paceOff")}
            </option>
          ))}
        </select>
      </label>
      {waiting && (
        <>
          <p role="status">{t("control.upNext", { action: t(`control.action.${waiting.action}` as TextKey), target: waiting.target })}</p>
          {waiting.in !== undefined && (
            <p role="timer" className="countdown">
              {t("control.upIn", { n: String(waiting.in) })}
            </p>
          )}
          <button type="button" className="primary" disabled={waiting.correcting} onClick={() => void door.next()}>
            {t("control.next")}
          </button>
          <Remark t={t} busy={Boolean(waiting.correcting)} />
        </>
      )}
    </div>
  );
}

/** The test running here with its stop, or how the last one ended. */
export function RunStatus({ control, t }: { control: ControlState; t: T }) {
  const door = bridge().control!;
  const { run, last } = control;
  if (run) {
    return (
      <div role="status" className="auto-run">
        <span className="run-spinner" role="progressbar" aria-label={run.test} />
        <strong>{run.test}</strong>
        <p>{progressOf(run, t)}</p>
        <Stepping control={control} t={t} />
        <button type="button" onClick={() => void door.stop()}>
          {t("control.stop")}
        </button>
      </div>
    );
  }
  if (!last) return null;
  return (
    <div role="status" className="auto-run">
      <strong>{t(last.status === "passed" ? "auto.passed" : last.status === "failed" ? "auto.failed" : "auto.unfinished", { test: last.test })}</strong>
      <p>{last.note || t("auto.counts", { ...last.counts })}</p>
      <button type="button" onClick={() => void door.openLast()}>
        {t("auto.result")}
      </button>
    </div>
  );
}

/** Says why tests cannot start here, with the way to the settings. */
export function NotReady({ control, t }: { control: ControlState; t: T }) {
  return (
    <div role="status">
      <p>{control.enabled ? t(`control.status.${control.status}`) : t("auto.off")}</p>
      <button type="button" onClick={() => bridge().openSettings()}>
        {t("auto.settings")}
      </button>
    </div>
  );
}

/** The person writes what should be tested. AI plans the points, goes through them here and saves everything in XBPM. */
export function AutoTest({ control, t, onBack }: { control: ControlState; t: T; onBack: () => void }) {
  const [goal, setGoal] = useRemembered("test.goal", "");
  const [where, setWhere] = useRemembered("test.where", "");
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [problem, setProblem] = useState<BridgeError | null>(null);
  const door = bridge().control!;
  const { run, last } = control;
  const ready = control.status === "ready" || control.status === "running";
  const places = [...control.programs.map((p) => p.name), ...control.hosts.filter((h) => !h.startsWith("*"))];

  const start = async (allow?: string) => {
    setBusy(true);
    setProblem(null);
    if (allow) await door.setHosts([...control.hosts, allow]);
    const r = await door.auto(goal.trim(), where.trim());
    setBusy(false);
    setWaiting(r.ok);
    if (!r.ok) setProblem(r.error);
  };
  const refused = problem?.code === "control.host" ? problem.params?.host : undefined;

  return (
    <>
      <form
        className="auto-test"
        onSubmit={(e) => {
          e.preventDefault();
          void start();
        }}
      >
        {!ready && <NotReady control={control} t={t} />}
        {ready && !run && (
          <>
            <div className="field">
              <label htmlFor="auto-goal">{t("auto.goal")}</label>
              <textarea id="auto-goal" rows={4} maxLength={4000} value={goal} placeholder={t("auto.goalHint")} onChange={(e) => setGoal(e.target.value)} autoFocus />
            </div>
            <div className="field">
              <label htmlFor="auto-where">{t("auto.where")}</label>
              <input id="auto-where" list="auto-places" maxLength={1000} value={where} onChange={(e) => setWhere(e.target.value)} aria-describedby="auto-where-help" />
              <datalist id="auto-places">
                {places.map((p) => (
                  <option key={p} value={p} />
                ))}
              </datalist>
              <small id="auto-where-help">{t("auto.whereHelp")}</small>
            </div>
            <small className="muted">{t("auto.help")}</small>
            <Stepping control={control} t={t} />
            {problem && (
              <p className="error" role="alert">
                {errorText(t, problem)}
              </p>
            )}
            {refused && (
              <button type="button" disabled={busy} onClick={() => void start(refused)}>
                {t("auto.allow", { host: refused })}
              </button>
            )}
            <button type="submit" className="primary" disabled={busy || !goal.trim()}>
              {busy ? t("auto.sending") : t("auto.start")}
            </button>
            {waiting && !last && <p role="status">{t("auto.waiting")}</p>}
          </>
        )}
        <RunStatus control={control} t={t} />
      </form>
      <div className="actions">
        <span className="spacer" />
        <IconButton icon="back" label={t("panel.back")} onClick={onBack} />
      </div>
    </>
  );
}
