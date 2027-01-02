import { useState, type FormEvent } from "react";
import { cleanHost, type ControlState } from "@shared/control";
import type { AppState, Result } from "@shared/types";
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
              <span className="muted">{t("control.progress", { ...run })}</span>
            </p>
            <button type="button" onClick={() => void attempt(() => door.stop())}>
              {t("control.stop")}
            </button>
          </div>
        )}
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
