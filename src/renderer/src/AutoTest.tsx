import { useState } from "react";
import type { ControlRun, ControlState } from "@shared/control";
import type { BridgeError } from "@shared/types";
import { IconButton } from "./Icons";
import { useRemembered } from "./remember";
import { bridge, errorText, type T } from "./bridge";

/** Where the running test is, in words. */
export function progressOf({ looking, ...run }: ControlRun, t: T): string {
  if (!looking) return t("control.progress", run);
  return run.pointN ? t("auto.looking", run) : t("auto.planning");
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
        {!ready && (
          <div role="status">
            <p>{control.enabled ? t(`control.status.${control.status}`) : t("auto.off")}</p>
            <button type="button" onClick={() => bridge().openSettings()}>
              {t("auto.settings")}
            </button>
          </div>
        )}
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
        {run && (
          <div role="status" className="auto-run">
            <progress aria-label={run.test} />
            <strong>{run.test}</strong>
            <p>{progressOf(run, t)}</p>
            <button type="button" onClick={() => void door.stop()}>
              {t("control.stop")}
            </button>
          </div>
        )}
        {!run && last && (
          <div role="status" className="auto-run">
            <strong>{t(last.status === "passed" ? "auto.passed" : last.status === "failed" ? "auto.failed" : "auto.unfinished", { test: last.test })}</strong>
            <p>{last.note || t("auto.counts", { ...last.counts })}</p>
            <button type="button" onClick={() => void door.openLast()}>
              {t("auto.result")}
            </button>
          </div>
        )}
      </form>
      <div className="actions">
        <span className="spacer" />
        <IconButton icon="back" label={t("panel.back")} onClick={onBack} />
      </div>
    </>
  );
}
