import { useState, type FormEvent } from "react";
import { cleanHost, programKey, type ControlProgram, type ControlState } from "@shared/control";
import type { AppState, Result } from "@shared/types";
import { progressOf, Stepping } from "./AutoTest";
import { bridge, errorText, useT } from "./bridge";

/** Running tests on this computer: the switch, what the administrator compares, allowed addresses and the test browser. */
export function ControlSettings({ state, control }: { state: AppState; control: ControlState }) {
  const t = useT(state.settings.lang);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const door = bridge().control!;
  const run = control.run;

  const attempt = async (job: () => Promise<Result<null>>) => {
    setBusy(true);
    setProblem("");
    const r = await job();
    setBusy(false);
    if (!r.ok && r.error.code !== "cancelled") setProblem(errorText(t, r.error));
  };
  const add = (host: string) => void door.setHosts([...control.hosts, host]);

  return (
    <>
      <section aria-labelledby="s-control">
        <h2 id="s-control">{t("control.title")}</h2>
        <label className="check">
          <input type="checkbox" checked={control.enabled} disabled={busy} onChange={(e) => void attempt(() => door.turn(e.target.checked))} aria-describedby="control-help" />
          {t("control.turn")}
        </label>
        <small id="control-help">{t("control.turnHelp")}</small>
        {control.enabled && (
          <p role="status" className={control.status === "ready" || control.status === "running" ? "ready" : "note"}>
            {state.signingIn ? t("control.signIn") : t(`control.status.${control.status}`)}
          </p>
        )}
        {state.signingIn && (
          <button type="button" onClick={() => void bridge().cancelSignIn()}>
            {t("settings.cancel")}
          </button>
        )}
        {problem && (
          <p className="error" role="alert">
            {problem}
          </p>
        )}
        {run && (
          <div className="row">
            <p>
              {t("control.running", { test: run.test, name: run.startedBy })}
              <br />
              <span className="muted">{progressOf(run, t)}</span>
            </p>
            <button type="button" onClick={() => void attempt(() => door.stop())}>
              {t("control.stop")}
            </button>
          </div>
        )}
        {control.enabled && <Stepping control={control} t={t} />}
        {control.enabled && control.fingerprint && (
          <div className="field">
            <span className="label">{t("control.fingerprint")}</span>
            <code className="fingerprint">{control.fingerprint}</code>
            {(control.status === "changed" || control.status === "revoked") && (
              <button type="button" disabled={busy} onClick={() => void attempt(() => door.reset())}>
                {t("control.reset")}
              </button>
            )}
          </div>
        )}
      </section>
      <section aria-labelledby="s-hosts">
        <h2 id="s-hosts">{t("control.hosts")}</h2>
        {control.rejected && !control.hosts.includes(control.rejected) && (
          <div className="row">
            <p className="note">{t("control.rejected", { host: control.rejected })}</p>
            <button type="button" onClick={() => add(control.rejected!)}>
              {t("control.allow", { host: control.rejected })}
            </button>
          </div>
        )}
        <Hosts state={state} hosts={control.hosts} onAdd={add} onRemove={(host) => void door.setHosts(control.hosts.filter((x) => x !== host))} />
      </section>
      {bridge().platform === "win32" && <Programs state={state} control={control} busy={busy} attempt={attempt} />}
      <section aria-labelledby="s-browser">
        <h2 id="s-browser">{t("control.browser")}</h2>
        <div className="row">
          <small>{t("control.browserHelp")}</small>
          <button type="button" disabled={busy} onClick={() => void attempt(() => door.openBrowser())}>
            {t("control.browserOpen")}
          </button>
        </div>
      </section>
    </>
  );
}

function Hosts({ state, hosts, onAdd, onRemove }: { state: AppState; hosts: string[]; onAdd: (host: string) => void; onRemove: (host: string) => void }) {
  const t = useT(state.settings.lang);
  const [name, setName] = useState("");
  const [problem, setProblem] = useState("");
  const add = (e: FormEvent) => {
    e.preventDefault();
    const clean = cleanHost(name);
    if (!clean) {
      setProblem(t("control.hostBad"));
      return;
    }
    setProblem("");
    setName("");
    if (!hosts.includes(clean)) onAdd(clean);
  };
  return (
    <div className="field">
      {hosts.length ? (
        <ul className="chips" aria-labelledby="s-hosts">
          {hosts.map((host) => (
            <li key={host}>
              {host}
              <button type="button" className="chip-remove" aria-label={t("control.hostRemove", { name: host })} title={t("control.hostRemove", { name: host })} onClick={() => onRemove(host)}>
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">{t("control.hostsEmpty")}</p>
      )}
      <form className="row" onSubmit={add} noValidate>
        <input aria-label={t("control.hostName")} placeholder="app.example.com" value={name} onChange={(e) => setName(e.target.value)} aria-describedby="hosts-help" />
        <button type="submit" disabled={!name.trim()}>
          {t("control.hostAdd")}
        </button>
      </form>
      <small id="hosts-help">{t("control.hostsHelp")}</small>
      {problem && (
        <p className="error" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}

const SHOWN = 8;

function Programs({ state, control, busy, attempt }: { state: AppState; control: ControlState; busy: boolean; attempt: (job: () => Promise<Result<null>>) => Promise<void> }) {
  const t = useT(state.settings.lang);
  const door = bridge().control!;
  /** Null while the list is closed, `loading` until Windows answers. */
  const [installed, setInstalled] = useState<ControlProgram[] | "loading" | null>(null);
  const [text, setText] = useState("");
  const open = async () => {
    setText("");
    setInstalled("loading");
    setInstalled(await door.installedPrograms());
  };
  const allowed = new Set(control.programs.map(programKey));
  const found = Array.isArray(installed) ? installed.filter((p) => !allowed.has(programKey(p)) && p.name.toLocaleLowerCase().includes(text.trim().toLocaleLowerCase())) : [];
  return (
    <section aria-labelledby="s-programs">
      <h2 id="s-programs">{t("control.programs")}</h2>
      {control.rejectedProgram && <p className="note">{t("control.programRejected", { name: control.rejectedProgram })}</p>}
      <div className="field">
        {control.programs.length ? (
          <ul className="chips" aria-labelledby="s-programs">
            {control.programs.map((p) => (
              <li key={programKey(p)} title={p.path ?? p.name}>
                {p.name}
                <button type="button" className="chip-remove" aria-label={t("control.hostRemove", { name: p.name })} title={t("control.hostRemove", { name: p.name })} onClick={() => void door.removeProgram(programKey(p))}>
                  ×
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">{t("control.programsEmpty")}</p>
        )}
        <div className="row">
          <button type="button" disabled={busy} onClick={() => void attempt(() => door.pickProgram())}>
            {t("control.programPick")}
          </button>
          <button type="button" disabled={busy} aria-expanded={installed !== null} onClick={() => (installed === null ? void open() : setInstalled(null))}>
            {installed === null ? t("control.programInstalled") : t("control.programClose")}
          </button>
        </div>
        {installed === "loading" && <p role="status">{t("control.programLoading")}</p>}
        {Array.isArray(installed) && (
          <>
            <input type="search" aria-label={t("control.programSearch")} placeholder={t("control.programSearch")} value={text} onChange={(e) => setText(e.target.value)} />
            {found.slice(0, SHOWN).map((p) => (
              <div className="row" key={programKey(p)}>
                <span>{p.name}</span>
                <button type="button" disabled={busy} aria-label={t("control.allow", { host: p.name })} onClick={() => void attempt(() => door.addInstalledProgram(programKey(p)))}>
                  {t("control.hostAdd")}
                </button>
              </div>
            ))}
            {!found.length && <p className="muted">{t("control.programNone")}</p>}
            {found.length > SHOWN && <small>{t("control.programMore", { n: String(SHOWN), all: String(found.length) })}</small>}
          </>
        )}
        <small>{t("control.programsHelp")}</small>
      </div>
    </section>
  );
}
