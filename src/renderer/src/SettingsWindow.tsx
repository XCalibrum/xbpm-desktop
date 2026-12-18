import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { fromKeyPress, label as shortcutLabel } from "@shared/accelerator";
import { normalizeApp } from "@shared/apps";
import { TRIGGERS, type AppState, type Lang } from "@shared/types";
import { Octopus } from "./Octopus";
import { bridge, errorText, useT } from "./bridge";

function Account({ state }: { state: AppState }) {
  const t = useT(state.settings.lang);
  const [server, setServer] = useState(state.settings.server);
  const [problem, setProblem] = useState("");
  const signedIn = state.account !== null;

  useEffect(() => setServer(state.settings.server), [state.settings.server]);

  const signIn = async (e: FormEvent) => {
    e.preventDefault();
    setProblem("");
    const r = await bridge().signIn(server);
    if (!r.ok && r.error.code !== "cancelled") setProblem(errorText(t, r.error));
  };

  return (
    <section aria-labelledby="s-account">
      <h2 id="s-account">{t("settings.account")}</h2>
      {signedIn ? (
        <div className="row">
          <p>
            {t("settings.signedInAs", { name: state.account?.display_name || state.account?.username || "" })}
            <br />
            <span className="muted">{state.settings.server}</span>
          </p>
          <button type="button" onClick={() => void bridge().signOut()}>
            {t("settings.signOut")}
          </button>
        </div>
      ) : (
        <form onSubmit={(e) => void signIn(e)} noValidate>
          <div className="field">
            <label htmlFor="server">{t("settings.server")}</label>
            <input
              id="server"
              type="url"
              inputMode="url"
              autoComplete="url"
              placeholder="https://xbpm.example.com"
              value={server}
              onChange={(e) => setServer(e.target.value)}
              disabled={state.signingIn}
              aria-describedby="server-help"
            />
            <small id="server-help">{t("settings.serverHelp")}</small>
          </div>
          {problem && (
            <p className="error" role="alert">
              {problem}
            </p>
          )}
          {state.signingIn ? (
            <div className="row">
              <p aria-live="polite">
                <span className="spinner" aria-hidden />
                {t("settings.signingIn")}
              </p>
              <button type="button" onClick={() => void bridge().cancelSignIn()}>
                {t("settings.cancel")}
              </button>
            </div>
          ) : (
            <button type="submit" className="primary" disabled={!server.trim()}>
              {t("settings.signIn")}
            </button>
          )}
        </form>
      )}
    </section>
  );
}

function Shortcut({ state }: { state: AppState }) {
  const t = useT(state.settings.lang);
  const [recording, setRecording] = useState(false);
  const [problem, setProblem] = useState("");
  const box = useRef<HTMLButtonElement>(null);

  const stop = () => {
    setRecording(false);
    void bridge().pauseShortcut(false);
  };

  const start = () => {
    setProblem("");
    setRecording(true);
    // the old shortcut must not open the octopus while the new one is pressed here
    void bridge().pauseShortcut(true);
    window.setTimeout(() => box.current?.focus(), 0);
  };

  const onKey = async (e: KeyboardEvent<HTMLButtonElement>) => {
    e.preventDefault();
    if (e.key === "Escape") {
      stop();
      return;
    }
    const acc = fromKeyPress(e);
    if (!acc) return;
    setRecording(false);
    const r = await bridge().setShortcut(acc);
    if (!r.ok) {
      setProblem(errorText(t, r.error));
      void bridge().pauseShortcut(false);
    }
  };

  return (
    <div className="field">
        <span className="label" id="shortcut-label">
          {t("settings.shortcut")}
        </span>
        <div className="row">
          {recording ? (
            <button ref={box} type="button" className="keys recording" onKeyDown={(e) => void onKey(e)} onBlur={stop} aria-labelledby="shortcut-label">
              {t("settings.shortcutRecord")}
            </button>
          ) : (
            <>
              <kbd className="keys" aria-labelledby="shortcut-label">
                {shortcutLabel(state.settings.shortcut, bridge().platform)}
              </kbd>
              <button type="button" onClick={start}>
                {t("settings.shortcutChange")}
              </button>
            </>
          )}
        </div>
        <small>{t("settings.shortcutHelp")}</small>
        {problem && (
          <p className="error" role="alert">
            {problem}
          </p>
        )}
        {state.selectionUnavailable && <p className="note">{t("settings.selectionUnavailable")}</p>}
    </div>
  );
}

function TriggerChoice({ state }: { state: AppState }) {
  const t = useT(state.settings.lang);
  const s = state.settings;
  return (
    <fieldset className="choice">
      <legend>{t("settings.trigger")}</legend>
      {TRIGGERS.map((trigger) => (
        <label key={trigger} className="option">
          <input
            type="radio"
            name="trigger"
            value={trigger}
            checked={s.trigger === trigger}
            onChange={() => void bridge().saveSettings({ trigger })}
            aria-describedby={`trigger-${trigger}-help`}
          />
          <span>
            {t(`trigger.${trigger}`)}
            <small id={`trigger-${trigger}-help`}>{t(`trigger.${trigger}.help`)}</small>
          </span>
        </label>
      ))}
      {s.trigger !== "shortcut" && state.mouseUnavailable && <p className="note">{t("settings.mouseUnavailable")}</p>}
      {s.trigger !== "shortcut" && s.paused && !state.mouseUnavailable && (
        <div className="row">
          <p className="note">{t("settings.paused")}</p>
          <button type="button" onClick={() => void bridge().saveSettings({ paused: false })}>
            {t("settings.resume")}
          </button>
        </div>
      )}
    </fieldset>
  );
}

function ExcludedApps({ state }: { state: AppState }) {
  const t = useT(state.settings.lang);
  const list = state.settings.excluded;
  const [name, setName] = useState("");
  const [problem, setProblem] = useState("");

  const add = (e: FormEvent) => {
    e.preventDefault();
    const clean = normalizeApp(name);
    if (!clean) {
      setProblem(t("settings.excludedBad"));
      return;
    }
    setProblem("");
    setName("");
    if (!list.includes(clean)) void bridge().saveSettings({ excluded: [...list, clean] });
  };

  return (
    <div className="field">
      <span className="label" id="excluded-label">
        {t("settings.excluded")}
      </span>
      {list.length ? (
        <ul className="chips" aria-labelledby="excluded-label">
          {list.map((app) => (
            <li key={app}>
              {app}
              <button
                type="button"
                className="chip-remove"
                aria-label={t("settings.excludedRemove", { name: app })}
                title={t("settings.excludedRemove", { name: app })}
                onClick={() => void bridge().saveSettings({ excluded: list.filter((x) => x !== app) })}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">{t("settings.excludedEmpty")}</p>
      )}
      <form className="row" onSubmit={add} noValidate>
        <input
          aria-label={t("settings.excludedName")}
          placeholder={t("settings.excludedPlaceholder")}
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-describedby="excluded-help"
        />
        <button type="submit" disabled={!name.trim()}>
          {t("settings.excludedAdd")}
        </button>
      </form>
      <small id="excluded-help">{t("settings.excludedHelp")}</small>
      {problem && (
        <p className="error" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}

function Calling({ state }: { state: AppState }) {
  const t = useT(state.settings.lang);
  return (
    <section aria-labelledby="s-calling">
      <h2 id="s-calling">{t("settings.calling")}</h2>
      <TriggerChoice state={state} />
      <Shortcut state={state} />
      {state.settings.trigger !== "shortcut" && <ExcludedApps state={state} />}
    </section>
  );
}

function AppOptions({ state }: { state: AppState }) {
  const t = useT(state.settings.lang);
  const s = state.settings;
  return (
    <section aria-labelledby="s-app">
      <h2 id="s-app">{t("settings.app")}</h2>
      <label className="check">
        <input type="checkbox" checked={s.autostart} onChange={(e) => void bridge().saveSettings({ autostart: e.target.checked })} />
        {t("settings.autostart")}
      </label>
      <label className="check">
        <input type="checkbox" checked={s.showOctopus} onChange={(e) => void bridge().saveSettings({ showOctopus: e.target.checked })} />
        {t("settings.showOctopus")}
      </label>
      <div className="field">
        <label htmlFor="lang">{t("settings.language")}</label>
        <select id="lang" value={s.lang} onChange={(e) => void bridge().saveSettings({ lang: e.target.value as Lang })}>
          <option value="pl">{t("lang.pl")}</option>
          <option value="en">{t("lang.en")}</option>
        </select>
      </div>
      {state.update ? (
        <div className="row">
          <p className="note">{t("settings.update", { version: state.update })}</p>
          <button type="button" onClick={() => void bridge().installUpdate()}>
            {t("settings.updateNow")}
          </button>
        </div>
      ) : null}
      <p className="muted">{t("settings.version", { version: state.version })}</p>
    </section>
  );
}

export function SettingsWindow({ state }: { state: AppState }) {
  return (
    <main className="settings">
      <Octopus mood={state.signingIn ? "busy" : state.account ? "happy" : "idle"} className="hero" />
      <Account state={state} />
      <Calling state={state} />
      <AppOptions state={state} />
    </main>
  );
}
