import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { fromKeyPress, label as shortcutLabel } from "@shared/accelerator";
import { normalizeApp } from "@shared/apps";
import { LANGS, translate, type TextKey } from "@shared/i18n";
import {
  BUBBLE_SIZE,
  HISTORY_LIMITS,
  OCTOPUS_SIZE,
  THEMES,
  TRIGGERS,
  type AppState,
  type Lang,
  type Theme,
} from "@shared/types";
import { SeasonLayer } from "./Season";
import { NeuroOctopus } from "./NeuroOctopus";
import { bridge, errorText, isDesktop, isVsCode, isWeb, useT } from "./bridge";
import { ControlSettings } from "./ControlSettings";
import { WebExtras } from "./WebExtras";
import { extras } from "./extras";

const translator =
  (lang: Lang) => (key: TextKey, params?: Record<string, string | number>) =>
    translate(lang, key, params);

function Account({ state }: { state: AppState }) {
  const t = useT(state.settings.lang);
  const [server, setServer] = useState(state.settings.server);
  const web = isWeb();
  // a sign in refused on the way back is shown once (the browser app leaves the page for XBPM and returns)
  const [problem, setProblem] = useState(() => {
    const e = window.xbpmWeb?.takeLoginError();
    return e ? errorText(translator(state.settings.lang), e) : "";
  });
  const signedIn = state.account !== null;

  useEffect(() => setServer(state.settings.server), [state.settings.server]);

  const signIn = async (e: FormEvent) => {
    e.preventDefault();
    setProblem("");
    const r = await bridge().signIn(server);
    if (!r.ok && r.error.code !== "cancelled")
      setProblem(errorText(t, r.error));
  };

  return (
    <section aria-labelledby="s-account">
      <h2 id="s-account">{t("settings.account")}</h2>
      {signedIn ? (
        <>
          <div className="row">
            <p>
              {t("settings.signedInAs", {
                name:
                  state.account?.display_name || state.account?.username || "",
              })}
              <br />
              <span className="muted">{state.settings.server}</span>
            </p>
            <button type="button" onClick={() => void bridge().signOut()}>
              {t("settings.signOut")}
            </button>
          </div>
          <div className="ready" role="status">
            <strong>{t("settings.ready")}</strong>
            {!isDesktop() ? (
              <p>{t("web.ready")}</p>
            ) : (
              <p>
                {t(`settings.ready.${state.settings.trigger}`, {
                  shortcut: shortcutLabel(
                    state.settings.shortcut,
                    bridge().platform,
                  ),
                })}
              </p>
            )}
            <button
              type="button"
              className="primary"
              onClick={() => bridge().tryPanel()}
            >
              {t("settings.try")}
            </button>
          </div>
        </>
      ) : (
        <form onSubmit={(e) => void signIn(e)} noValidate>
          {state.reconnecting && (
            <p className="note" role="status">
              <span className="spinner" aria-hidden />
              {t("panel.reconnecting")}
            </p>
          )}
          <div className="welcome">
            <strong>{t("settings.welcome")}</strong>
            <p>{t(web ? "web.welcomeHelp" : "settings.welcomeHelp")}</p>
          </div>
          <div className="field" hidden={web}>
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
              <button
                type="button"
                onClick={() => void bridge().cancelSignIn()}
              >
                {t("settings.cancel")}
              </button>
            </div>
          ) : (
            <button
              type="submit"
              className="primary"
              disabled={!web && !server.trim()}
            >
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
          <button
            ref={box}
            type="button"
            className="keys recording"
            onKeyDown={(e) => void onKey(e)}
            onBlur={stop}
            aria-labelledby="shortcut-label"
          >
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
      {state.selectionUnavailable && (
        <p className="note">{t("settings.selectionUnavailable")}</p>
      )}
    </div>
  );
}

function TriggerChoice({ state }: { state: AppState }) {
  const t = useT(state.settings.lang);
  const s = state.settings;
  return (
    <fieldset className="choice">
      <legend className="sr-only">{t("settings.trigger")}</legend>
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
            <small id={`trigger-${trigger}-help`}>
              {t(`trigger.${trigger}.help`)}
            </small>
          </span>
        </label>
      ))}
      {s.trigger !== "shortcut" && state.mouseUnavailable && (
        <p className="note">{t("settings.mouseUnavailable")}</p>
      )}
      {s.trigger !== "shortcut" && s.paused && !state.mouseUnavailable && (
        <div className="row">
          <p className="note">{t("settings.paused")}</p>
          <button
            type="button"
            onClick={() => void bridge().saveSettings({ paused: false })}
          >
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
    if (!list.includes(clean))
      void bridge().saveSettings({ excluded: [...list, clean] });
  };

  return (
    <div className="field">
      <span className="label sr-only" id="excluded-label">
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
                onClick={() =>
                  void bridge().saveSettings({
                    excluded: list.filter((x) => x !== app),
                  })
                }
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

function Language({ state }: { state: AppState }) {
  const t = useT(state.settings.lang);
  const s = state.settings;
  const change = (value: string) =>
    void bridge().saveSettings(
      value === "auto" ? { langAuto: true } : { lang: value as Lang },
    );
  return (
    <div className="field">
      <label htmlFor="lang">{t("settings.language")}</label>
      <select
        id="lang"
        value={s.langAuto ? "auto" : s.lang}
        onChange={(e) => change(e.target.value)}
      >
        <option value="auto">{t("settings.languageAuto")}</option>
        {LANGS.map((l) => (
          <option key={l} value={l}>
            {t(`lang.${l}`)}
          </option>
        ))}
      </select>
      <p className="note">{t("settings.languageHint")}</p>
    </div>
  );
}

/** A size in percent with a way back to the normal one. */
function SizeSlider({
  lang,
  id,
  label,
  value,
  range,
  onChange,
}: {
  lang: Lang;
  id: string;
  label: string;
  value: number;
  range: { min: number; max: number; step: number; normal: number };
  onChange: (value: number) => void;
}) {
  const t = useT(lang);
  return (
    <>
      <label htmlFor={id}>{label}</label>
      <div className="row">
        <input
          id={id}
          type="range"
          min={range.min}
          max={range.max}
          step={range.step}
          value={value}
          aria-valuetext={`${value}%`}
          onChange={(e) => onChange(Number(e.target.value))}
        />
        <span className="muted">{value}%</span>
        <button
          type="button"
          className="link"
          disabled={value === range.normal}
          onClick={() => onChange(range.normal)}
        >
          {t("settings.bubbleSizeReset")}
        </button>
      </div>
    </>
  );
}

/** How big the small octopus next to a selection is, with a preview in its real size. */
function BubbleSize({ state }: { state: AppState }) {
  const t = useT(state.settings.lang);
  const size = state.settings.bubbleSize;
  return (
    <div className="field">
      <SizeSlider
        lang={state.settings.lang}
        id="bubble-size"
        label={t("settings.bubbleSize")}
        value={size}
        range={BUBBLE_SIZE}
        onChange={(bubbleSize) => void bridge().saveSettings({ bubbleSize })}
      />
      {/* the same proportions as the window of the small octopus (BUBBLE in main/placement) */}
      <div
        className="bubble-preview"
        style={{ width: (104 * size) / 100, height: (90 * size) / 100 }}
      >
        <NeuroOctopus mood="happy" />
      </div>
    </div>
  );
}

function Calling({ state }: { state: AppState }) {
  const t = useT(state.settings.lang);
  return (
    <>
      <section aria-labelledby="s-trigger">
        <h2 id="s-trigger">{t("settings.trigger")}</h2>
        <TriggerChoice state={state} />
        {state.settings.trigger === "selection" && <BubbleSize state={state} />}
        <Shortcut state={state} />
      </section>
      {state.settings.trigger !== "shortcut" && (
        <section aria-labelledby="s-excluded">
          <h2 id="s-excluded">{t("settings.excluded")}</h2>
          <ExcludedApps state={state} />
        </section>
      )}
    </>
  );
}

/** Notifications about tasks waiting in XBPM (part of the account: they come from the signed in person). */
function TaskOptions({ state }: { state: AppState }) {
  const t = useT(state.settings.lang);
  const s = state.settings;
  const [problem, setProblem] = useState("");
  const again = async () => {
    setProblem("");
    const r = await bridge().signIn(s.server);
    if (!r.ok && r.error.code !== "cancelled")
      setProblem(errorText(t, r.error));
  };
  return (
    <section>
      <label className="check">
        <input
          type="checkbox"
          checked={s.taskNotify}
          onChange={(e) =>
            void bridge().saveSettings({ taskNotify: e.target.checked })
          }
        />
        {t("settings.taskNotify")}
      </label>
      <small>{t("settings.taskNotifyHelp")}</small>
      {s.taskNotify && state.tasks.status === "consent" && (
        <div className="row">
          <p className="note">{t("settings.taskConsent")}</p>
          <button
            type="button"
            onClick={() => void again()}
            disabled={state.signingIn}
          >
            {t("settings.signInAgain")}
          </button>
        </div>
      )}
      {s.taskNotify && state.tasks.status === "unsupported" && (
        <p className="note">{t("settings.taskUnsupported")}</p>
      )}
      {problem && (
        <p className="error" role="alert">
          {problem}
        </p>
      )}
    </section>
  );
}

function AppOptions({ state }: { state: AppState }) {
  const t = useT(state.settings.lang);
  const s = state.settings;
  return (
    <section aria-labelledby="s-app">
      <h2 id="s-app">{t("settings.app")}</h2>
      {isDesktop() && (
        <>
          <label className="check">
            <input
              type="checkbox"
              checked={s.autostart}
              onChange={(e) =>
                void bridge().saveSettings({ autostart: e.target.checked })
              }
            />
            {t("settings.autostart")}
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={s.showOctopus}
              onChange={(e) =>
                void bridge().saveSettings({ showOctopus: e.target.checked })
              }
            />
            {t("settings.showOctopus")}
          </label>
          {s.showOctopus && (
            <div className="field">
              <SizeSlider
                lang={s.lang}
                id="octopus-size"
                label={t("settings.octopusSize")}
                value={s.octopusSize}
                range={OCTOPUS_SIZE}
                onChange={(octopusSize) => void bridge().saveSettings({ octopusSize })}
              />
            </div>
          )}
        </>
      )}
      <label className="check">
        <input
          type="checkbox"
          checked={s.seasonEffects}
          onChange={(e) =>
            void bridge().saveSettings({ seasonEffects: e.target.checked })
          }
        />
        {t("settings.seasonEffects")}
      </label>
      <small>{t("settings.seasonEffectsHelp")}</small>
      <div className="field" hidden={isVsCode()}>
        <label htmlFor="theme">{t("settings.theme")}</label>
        <select
          id="theme"
          value={s.theme}
          onChange={(e) =>
            void bridge().saveSettings({ theme: e.target.value as Theme })
          }
        >
          {THEMES.map((x) => (
            <option key={x} value={x}>
              {t(`settings.theme.${x}` as TextKey)}
            </option>
          ))}
        </select>
      </div>
      <Language state={state} />
    </section>
  );
}

/** Own tab: the current version, "Update" (asks GitHub) and the offline way, install from a downloaded file. */
function UpdateOptions({ state }: { state: AppState }) {
  const t = useT(state.settings.lang);
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<
    "latest" | "unsupported" | "error" | null
  >(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [showInfo, setShowInfo] = useState(false);
  const check = async () => {
    setChecking(true);
    setResult(null);
    const r = await bridge().checkUpdate();
    setChecking(false);
    if (r !== "ready") setResult(r);
  };
  const message =
    result === "latest"
      ? t("settings.updateLatest")
      : result === "unsupported"
        ? t("settings.updateUnsupported")
        : result === "error"
          ? t("settings.updateCheckFailed")
          : null;
  return (
    <section aria-labelledby="s-update">
      <h2 id="s-update">{t("settings.updates")}</h2>
      <p>
        <strong>
          {t("settings.updateCurrent", { version: state.version })}
        </strong>
      </p>
      <div className="upd">
        <div className="upd-row">
          {state.update ? (
            <>
              <button
                type="button"
                className="primary"
                onClick={() => void bridge().installUpdate()}
              >
                {t("settings.updateNow")}
              </button>
              <span className="note">
                {t("settings.update", { version: state.update })}
              </span>
            </>
          ) : !state.selfUpdate ? (
            <p className="muted">
              {t("settings.updateManual", { version: state.version })}
            </p>
          ) : (
            <>
              <button
                type="button"
                className="primary"
                onClick={() => void check()}
                disabled={checking}
              >
                {t("settings.updateCheck")}
              </button>
              <span className="muted" role="status">
                {checking ? t("settings.updateChecking") : message}
              </span>
            </>
          )}
        </div>
      </div>
      <div className="upd">
        {state.selfUpdate && <p className="muted">{t("settings.updateOr")}</p>}
        <div className="upd-row">
          <button
            type="button"
            onClick={() => void bridge().installUpdateFile().then(setFileError)}
          >
            {t("settings.updateFile")}
          </button>
          <button
            type="button"
            className="info"
            aria-label={t("settings.updateInfo")}
            aria-expanded={showInfo}
            title={t("settings.updateFileHint")}
            onClick={() => setShowInfo(!showInfo)}
          >
            i
          </button>
        </div>
        {showInfo && <p className="muted">{t("settings.updateFileHint")}</p>}
        {fileError && (
          <p className="error" role="alert">
            {fileError}
          </p>
        )}
      </div>
    </section>
  );
}

function HistorySettings({ state }: { state: AppState }) {
  const t = useT(state.settings.lang);
  const [cleared, setCleared] = useState(false);
  return (
    <section aria-labelledby="s-history">
      <h2 id="s-history">{t("settings.history")}</h2>
      <div className="field">
        <label htmlFor="history-limit">{t("settings.historyLimit")}</label>
        <select
          id="history-limit"
          value={state.settings.historyLimit}
          onChange={(e) =>
            void bridge().saveSettings({ historyLimit: Number(e.target.value) })
          }
          aria-describedby="history-help"
        >
          {HISTORY_LIMITS.map((n) => (
            <option key={n} value={n}>
              {n === 0 ? t("settings.historyOff") : n}
            </option>
          ))}
        </select>
        <small id="history-help">
          {t(isWeb() ? "web.historyHelp" : isVsCode() ? "vsc.historyHelp" : "settings.historyHelp")}
        </small>
      </div>
      <div className="row">
        <button
          type="button"
          onClick={() => {
            void bridge()
              .historyClear()
              .then(() => setCleared(true));
          }}
        >
          {t("settings.historyClear")}
        </button>
        {cleared && (
          <span className="muted" role="status">
            {t("settings.historyCleared")}
          </span>
        )}
      </div>
    </section>
  );
}

/** The tabs of the app and the ones of `extras.tabs`. */
type Tab = string;

const ICONS: Record<string, string> = {
  control: "M12 3a8 8 0 1 0 0 16 8 8 0 0 0 0-16Zm-5 8c2-3 8-3 10 0-2 3-8 3-10 0Zm0 10h10",
  account: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0",
  calling: "M5 4l14 7-6 2-2 6L5 4Z",
  app: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm7-3l2-1-1-3-2 .3-1.3-1.6.3-2-3-1-1 1.8h-2L9.9 2.7l-3 1 .3 2L5.9 7.3 3.9 7l-1 3 2 1v2l-2 1 1 3 2-.3 1.3 1.6-.3 2 3 1 1-1.8h2l1 1.8 3-1-.3-2 1.3-1.6 2 .3 1-3-2-1v-2Z",
  update: "M12 4v10m0 0-4-4m4 4 4-4M5 19h14",
};

export function SettingsWindow({ state }: { state: AppState }) {
  const t = useT(state.settings.lang);
  const [picked, setTab] = useState<Tab>("account");
  const signedIn = state.account !== null;
  // signed out, only the account (server and sign in) can be reached: nothing else is changed without an account
  const tab: Tab = signedIn ? picked : "account";
  const all: [Tab, string][] = [
    ["account", t("settings.account")],
    ["calling", t("settings.calling")],
    ["app", t("settings.app")],
    ...(bridge().control && (state.features.tester || state.control?.enabled) ? [["control", t("control.title")] as [Tab, string]] : []),
    ["update", t("settings.updates")],
  ];
  // calling (shortcut, selection) and updates belong to the desktop app
  const tabs = !signedIn
    ? all.filter(([id]) => id === "account")
    : !isDesktop()
      ? all.filter(([id]) => id === "account" || id === "app")
      : all;
  const more = signedIn ? (extras().tabs ?? []) : [];
  for (const x of more) tabs.push([x.id, x.label(state.settings.lang)]);
  const Extra = more.find((x) => x.id === tab)?.Body;
  const move = (e: KeyboardEvent<HTMLButtonElement>) => {
    const step =
      e.key === "ArrowDown" || e.key === "ArrowRight"
        ? 1
        : e.key === "ArrowUp" || e.key === "ArrowLeft"
          ? -1
          : 0;
    if (!step) return;
    e.preventDefault();
    const at = tabs.findIndex(([id]) => id === tab);
    const next = tabs[(at + step + tabs.length) % tabs.length]![0];
    setTab(next);
    document.getElementById(`tab-${next}`)?.focus();
  };
  return (
    <div className="shell">
      <SeasonLayer />
      <div className="titlebar" aria-hidden />
      <aside className="side">
        <div className="brand">
          <NeuroOctopus
            mood={state.signingIn ? "busy" : state.account ? "happy" : "idle"}
            className="hero"
          />
          <strong>{t("app.name")}</strong>
          <span>{t("settings.title")}</span>
        </div>
        <nav
          role="tablist"
          aria-orientation="vertical"
          aria-label={t("settings.title")}
        >
          {tabs.map(([id, name]) => (
            <button
              key={id}
              id={`tab-${id}`}
              type="button"
              role="tab"
              aria-selected={tab === id}
              aria-controls="tab-body"
              tabIndex={tab === id ? 0 : -1}
              className="tab"
              onClick={() => setTab(id)}
              onKeyDown={move}
            >
              <svg viewBox="0 0 24 24" aria-hidden>
                <path d={ICONS[id] ?? more.find((x) => x.id === id)?.icon} />
              </svg>
              {name}
            </button>
          ))}
        </nav>
        <p className="version">
          {t("settings.version", { version: state.version })}
        </p>
      </aside>
      <main
        className="settings"
        id="tab-body"
        role="tabpanel"
        aria-labelledby={`tab-${tab}`}
      >
        {tab === "account" && (
          <>
            <Account state={state} />
            {state.account && <TaskOptions state={state} />}
          </>
        )}
        {tab === "calling" && <Calling state={state} />}
        {tab === "app" && (
          <>
            <AppOptions state={state} />
            {isWeb() && <WebExtras state={state} />}
            <HistorySettings state={state} />
          </>
        )}
        {tab === "control" && state.control && <ControlSettings state={state} control={state.control} />}
        {tab === "update" && <UpdateOptions state={state} />}
        {Extra && <Extra />}
      </main>
    </div>
  );
}
