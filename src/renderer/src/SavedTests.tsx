import { useCallback, useEffect, useState } from "react";
import type { TextKey } from "@shared/i18n";
import { notAllowed, type ControlState, type SavedItem, type SavedTarget, type SavedTests } from "@shared/control";
import type { BridgeError } from "@shared/types";
import { NotReady, RunStatus, Stepping } from "./AutoTest";
import { IconButton } from "./Icons";
import { useRemembered } from "./remember";
import { bridge, errorText, type T } from "./bridge";

/** The saved tests and suites of XBPM, each with a button that runs it on this computer. */
export function SavedTestsView({ control, t, onBack }: { control: ControlState; t: T; onBack: () => void }) {
  const [found, setFound] = useState<SavedTests | null>(null);
  const [query, setQuery] = useRemembered("saved.query", "");
  const [problem, setProblem] = useState<BridgeError | null>(null);
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const door = bridge().control!;
  const { run, last } = control;
  const ready = control.status === "ready" || control.status === "running";
  const idle = run === null;

  const load = useCallback(async () => {
    setProblem(null);
    const r = await door.tests();
    if (r.ok) setFound(r.value);
    else setProblem(r.error);
  }, [door]);
  // again after a run: the list says how each test ended
  useEffect(() => {
    if (ready && idle) void load();
  }, [ready, idle, load]);
  useEffect(() => {
    if (run || last) setWaiting(false);
  }, [run, last]);

  const start = async (target: SavedTarget) => {
    setBusy(true);
    setProblem(null);
    const r = await door.runSaved(target);
    setBusy(false);
    setWaiting(r.ok);
    if (!r.ok) setProblem(r.error);
  };

  const row = (item: SavedItem, about: string, target: SavedTarget) => {
    const missing = notAllowed(item, control.hosts, control.programs);
    const blocked = missing.hosts.length > 0 || missing.programs.length > 0;
    return (
      <li key={item.id}>
        <span className="text">
          <span>{item.name}</span>
          <span className="sub">{about}</span>
          {missing.hosts.length > 0 && <span className="note">{t("saved.needsHost", { what: missing.hosts.join(", ") })}</span>}
          {missing.programs.length > 0 && <span className="note">{t("saved.needsProgram", { what: missing.programs.join(", ") })}</span>}
        </span>
        {missing.hosts.length > 0 && (
          <button type="button" onClick={() => void door.setHosts([...control.hosts, ...missing.hosts])}>
            {t("control.allow", { host: missing.hosts.join(", ") })}
          </button>
        )}
        {missing.programs.length > 0 && (
          <button type="button" onClick={() => bridge().openSettings()}>
            {t("auto.settings")}
          </button>
        )}
        {!blocked && (
          <button type="button" className="primary" disabled={busy || waiting} aria-label={t("saved.run", { name: item.name })} onClick={() => void start(target)}>
            {t("saved.start")}
          </button>
        )}
      </li>
    );
  };

  const wanted = query.trim().toLocaleLowerCase();
  const missing = (x: SavedItem) => {
    const m = notAllowed(x, control.hosts, control.programs);
    return Number(m.hosts.length + m.programs.length > 0);
  };
  // the ones that can run on this computer first
  const matching = <X extends SavedItem>(items: X[]) => items.filter((x) => x.name.toLocaleLowerCase().includes(wanted)).sort((a, b) => missing(a) - missing(b));
  const lastText = (status?: string | null) => (status === "passed" || status === "failed" || status === "blocked" ? ` · ${t(`saved.last.${status}` as TextKey)}` : "");

  return (
    <>
      <section className="saved" aria-label={t("saved.open")}>
        <h2>{t("saved.open")}</h2>
        {!ready && <NotReady control={control} t={t} />}
        <RunStatus control={control} t={t} />
        {waiting && <p role="status">{t("auto.waiting")}</p>}
        {problem && (
          <p className="error" role="alert">
            {errorText(t, problem)}
          </p>
        )}
        {ready && !run && (
          <>
            <Stepping control={control} t={t} />
            <input type="search" className="search" aria-label={t("saved.search")} placeholder={t("saved.search")} value={query} onChange={(e) => setQuery(e.target.value)} />
            {!found && !problem && <p role="status">{t("saved.loading")}</p>}
            {found && found.tests.length === 0 && <p className="muted">{t("saved.none")}</p>}
            {found && matching(found.suites).length > 0 && (
              <>
                <h3>{t("saved.suites")}</h3>
                <ul>{matching(found.suites).map((s) => row(s, t("saved.count", { count: s.tests }), { suite_id: s.id }))}</ul>
              </>
            )}
            {found && matching(found.tests).length > 0 && (
              <>
                <h3>{t("saved.tests")}</h3>
                <ul>{matching(found.tests).map((x) => row(x, t("saved.points", { count: x.points }) + lastText(x.last), { test_id: x.id }))}</ul>
              </>
            )}
          </>
        )}
      </section>
      <div className="actions">
        {ready && !run && (
          <button type="button" onClick={() => void load()}>
            {t("saved.refresh")}
          </button>
        )}
        <span className="spacer" />
        <IconButton icon="back" label={t("panel.back")} onClick={onBack} />
      </div>
    </>
  );
}
