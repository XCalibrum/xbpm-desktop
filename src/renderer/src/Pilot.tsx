import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { TextKey } from "@shared/i18n";
import type { AppState, BridgeError, Pilot, PilotAction, PilotActivity, PilotBrief, PilotElement } from "@shared/types";
import { IconButton } from "./Icons";
import { useRemembered } from "./remember";
import { pilotStore, type PressEntry } from "./pilotStore";
import { bridge, errorText, type T } from "./bridge";

/**
 * The Pilot tab of the panel (the Pilot add-on of XBPM): pick a remote and press its buttons. The action runs on the
 * server with the rights of the person. Below the remote: what is happening and what the buttons run. Colours are the
 * ones of the app, so the remote follows the chosen theme.
 */

export const SEARCH_DELAY = 250;
export const POLL_MS = 2000;
const WAITING_POLL_MS = 6000;
const FAILURES = 5;
const FLASH_MS = 1400;

// --- faces of the buttons ---------------------------------------------------------------------------------

/** Line icons (24 x 24) of arrows and of the icons a custom button may carry in the add-on. */
const FACES: Record<string, string> = {
  up: "M12 19V5M5 12l7-7 7 7",
  down: "M12 5v14M5 12l7 7 7-7",
  left: "M19 12H5M12 5l-7 7 7 7",
  right: "M5 12h14M12 5l7 7-7 7",
  play: "M8 5l11 7-11 7z",
  pause: "M8 5v14M16 5v14",
  stop: "M7 7h10v10H7z",
  power: "M12 3v9M6.5 7a8 8 0 1 0 11 0",
  home: "M4 11l8-7 8 7M6 10v10h12V10",
  back: "M9 8L4 12l5 4M4 12h10a5 5 0 0 1 0 10",
  refresh: "M20 12a8 8 0 1 1-2.5-5.8M20 4v4h-4",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM16 16l5 5",
  mail: "M4 6h16v12H4zM4 7l8 6 8-6",
  bell: "M6 16v-5a6 6 0 0 1 12 0v5l2 2H4zM10 21h4",
  star: "M12 3.5l2.6 5.3 5.9.9-4.2 4.1 1 5.8L12 16.9l-5.3 2.7 1-5.8-4.2-4.1 5.9-.9z",
  heart: "M12 20s-8-5-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 9c0 6-8 11-8 11Z",
  check: "M5 12.5l4.5 4.5L19 7.5",
  close: "M6 6l12 12M18 6L6 18",
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  upload: "M12 16V4M7 9l5-5 5 5M4 20h16",
  download: "M12 4v12M7 11l5 5 5-5M4 20h16",
  printer: "M7 9V4h10v5M7 17H4V9h16v8h-3M7 14h10v6H7z",
  light: "M9 17h6M10 21h4M12 3a6 6 0 0 0-3 11v1h6v-1a6 6 0 0 0-3-11Z",
  lock: "M6 11h12v9H6zM9 11V8a3 3 0 0 1 6 0v3",
  volume: "M4 9h4l5-4v14l-5-4H4zM16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11",
  mic: "M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3ZM6 11a6 6 0 0 0 12 0M12 17v4",
  camera: "M4 8h4l2-3h4l2 3h4v11H4zM12 16.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z",
};

const CAPTIONS: Record<string, string> = { tab: "Tab", enter: "Enter", esc: "Esc" };

function Glyph({ name }: { name: string }) {
  const path = FACES[name];
  return path ? (
    <svg className="ico" viewBox="0 0 24 24" aria-hidden>
      <path d={path} />
    </svg>
  ) : null;
}

function Face({ element, t }: { element: PilotElement; t: T }) {
  const { type, value } = element;
  if (type === "arrow") return <Glyph name={value ?? ""} />;
  if (type === "letter" || type === "digit") return <span className="pilot-big">{value}</span>;
  if (type === "fn") return <span>F{value}</span>;
  if (type === "button")
    return (
      <>
        <Glyph name={element.icon ?? ""} />
        {element.label && <span className="pilot-cap">{element.label}</span>}
      </>
    );
  return <span className="pilot-cap">{type === "space" ? t("pilot.key.space") : (CAPTIONS[type] ?? type)}</span>;
}

/** Name of a button for screen readers and tooltips. */
export function keyName(element: PilotElement, t: T): string {
  const { type, value } = element;
  if (type === "arrow") return t(`pilot.key.arrow.${value}` as TextKey);
  if (type === "letter" || type === "digit") return value ?? "";
  if (type === "fn") return `F${value}`;
  if (type === "button") return element.label || element.icon || t("pilot.key.button");
  return type === "space" ? t("pilot.key.space") : (CAPTIONS[type] ?? type);
}

const reasonText = (action: PilotAction, t: T) => t(`pilot.reason.${action.reason}` as TextKey);
const shown = (value: unknown) => (typeof value === "object" && value !== null ? JSON.stringify(value) : String(value));

// --- what is happening ------------------------------------------------------------------------------------

/** Follows the process or the agent a press started until it ends. */
function useFollow(entry: PressEntry, t: T) {
  const runId = entry.press?.run_id ?? entry.press?.agent_run_id;
  const kind = entry.press?.run_id ? "process" : "agent";
  const live = Boolean(runId) && (entry.status === "working" || entry.status === "waiting");
  const failures = useRef(0);
  useEffect(() => {
    if (!live || !runId) return;
    let alive = true;
    let timer = 0;
    const tick = async () => {
      const r = await bridge().pilotActivity(kind, runId);
      if (!alive) return;
      let delay = POLL_MS;
      if (r.ok) {
        failures.current = 0;
        const a: PilotActivity = r.value;
        const status = a.finished ? (a.status === "succeeded" ? "ok" : "error") : a.waiting_for_human ? "waiting" : "working";
        pilotStore.update(entry.n, { activity: a, status, error: a.error ?? undefined });
        if (a.finished) return;
        if (status === "waiting") delay = WAITING_POLL_MS;
      } else if (++failures.current >= FAILURES) {
        pilotStore.update(entry.n, { status: "error", error: errorText(t, r.error) });
        return;
      }
      timer = window.setTimeout(() => void tick(), delay);
    };
    void tick();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [live, runId, kind, entry.n, t]);
}

function Pairs({ pairs }: { pairs: [string, unknown][] }) {
  if (!pairs.length) return null;
  return (
    <dl className="pilot-args">
      {pairs.map(([name, value]) => (
        <div key={name}>
          <dt>{name}: </dt>
          <dd>{shown(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** What exactly a button does: saved values, the instruction or the arguments. */
function Details({ action, t }: { action: PilotAction; t: T }) {
  const d = action.details;
  if (!d) return null;
  if (action.kind === "agent") return <p className="pilot-pre">{d.prompt}</p>;
  if (action.kind === "mcp") return <Pairs pairs={Object.entries(d.arguments ?? {})} />;
  const pairs: [string, unknown][] = (d.values ?? []).map((v) => [v.label, v.value]);
  if (d.input) pairs.push([t("pilot.input"), d.input]);
  return <Pairs pairs={pairs} />;
}

function Entry({ entry, t, lang }: { entry: PressEntry; t: T; lang: string }) {
  useFollow(entry, t);
  const { activity, press, status } = entry;
  const result = press?.kind === "mcp" && press.ok ? (press.result ?? "") : (activity?.result ?? activity?.answer);
  return (
    <li className="pilot-entry" data-state={status}>
      <p className="pilot-entry-head">
        <strong>{press?.target || entry.action.target}</strong>
        <span className="muted">
          {t(`pilot.status.${status}`)} · {new Date(entry.at).toLocaleTimeString(lang)}
        </span>
      </p>
      {status === "working" && (
        <p className="working">
          <span className="spinner" aria-hidden />
          {t("pilot.status.working")}
        </p>
      )}
      {activity?.steps && activity.steps.length > 0 && (
        <ol className="pilot-steps">
          {activity.steps.map((s) => (
            <li key={s.id}>
              <span className={`dot ${s.status === "done" ? "succeeded" : s.status}`} aria-hidden />
              {s.title}
            </li>
          ))}
        </ol>
      )}
      {activity?.tools && activity.tools.length > 0 && <p className="muted">{t("pilot.tools", { names: [...new Set(activity.tools)].join(", ") })}</p>}
      {(status === "ok" || result) && result !== undefined && (
        <>
          <p className="muted">{t("pilot.result")}</p>
          <pre className="pilot-pre">{result || t("pilot.noResult")}</pre>
        </>
      )}
      {entry.error && (
        <p className="error" role="alert">
          {entry.error}
        </p>
      )}
    </li>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="pilot-section" open>
      <summary>{title}</summary>
      {children}
    </details>
  );
}

// --- one remote -------------------------------------------------------------------------------------------

function Remote({ id, t, lang, onBack }: { id: string; t: T; lang: string; onBack: () => void }) {
  const [pilot, setPilot] = useState<Pilot | null>(null);
  const [problem, setProblem] = useState<BridgeError | null>(null);
  const [flash, setFlash] = useState<Record<string, "working" | "ok" | "error">>({});
  const busy = useRef(new Set<string>());
  const timers = useRef<number[]>([]);
  const all = useSyncExternalStore(pilotStore.subscribe, pilotStore.entries);
  const log = all.filter((e) => e.pilotId === id);

  const load = useCallback(async () => {
    const r = await bridge().getPilot(id);
    if (r.ok) {
      setPilot(r.value);
      setProblem(null);
    } else setProblem(r.error);
  }, [id]);
  useEffect(() => {
    void load();
    const pending = timers.current;
    return () => pending.forEach((x) => window.clearTimeout(x));
  }, [load]);

  const press = async (element: PilotElement) => {
    const action = element.action;
    if (!action?.available || busy.current.has(element.id)) return;
    busy.current.add(element.id);
    setFlash((f) => ({ ...f, [element.id]: "working" }));
    const n = pilotStore.add({ pilotId: id, element, action });
    const r = await bridge().pressPilot(id, element.id, action.key ?? "");
    busy.current.delete(element.id);
    let ok = false;
    if (!r.ok) {
      pilotStore.update(n, { status: "error", error: errorText(t, r.error) });
      // somebody may have changed or removed the button meanwhile
      void load();
    } else if (!r.value.ok) {
      pilotStore.update(n, { press: r.value, status: "error", error: r.value.error });
    } else {
      ok = true;
      const followed = Boolean(r.value.run_id ?? r.value.agent_run_id);
      pilotStore.update(n, { press: r.value, status: followed ? "working" : "ok" });
    }
    setFlash((f) => ({ ...f, [element.id]: ok ? "ok" : "error" }));
    timers.current.push(
      window.setTimeout(() => {
        if (!busy.current.has(element.id)) setFlash(({ [element.id]: _done, ...rest }) => rest);
      }, FLASH_MS),
    );
  };

  const elements = pilot?.rows.flatMap((r) => r.columns.flatMap((c) => c.elements)) ?? [];
  const bound = elements.filter((e): e is PilotElement & { action: PilotAction } => e.action !== null);

  return (
    <section className="pilot" aria-label={pilot?.name ?? t("pilot.open")}>
      {pilot && <h2>{pilot.name}</h2>}
      {!pilot && !problem && (
        <p className="working" role="status">
          <span className="spinner" aria-hidden />
          {t("pilot.loading")}
        </p>
      )}
      {problem && (
        <p className="error" role="alert">
          {errorText(t, problem)}{" "}
          <button type="button" className="link" onClick={() => void load()}>
            {t("panel.retry")}
          </button>
        </p>
      )}
      {pilot && (
        <>
          <div className="pilot-remote" role="group" aria-label={t("pilot.remote", { name: pilot.name })}>
            {pilot.rows.map((row) => (
              <div key={row.id} className="pilot-columns">
                {row.columns.map((column) => (
                  <div key={column.id} className="pilot-column">
                    {column.elements.map((element) => {
                      const a = element.action;
                      const name = keyName(element, t);
                      const label = a?.available ? `${name}: ${a.target}` : a ? `${name}: ${reasonText(a, t)}` : name;
                      return (
                        <button
                          key={element.id}
                          type="button"
                          className="pilot-key"
                          data-kind={element.type}
                          data-state={flash[element.id]}
                          disabled={!a?.available}
                          aria-busy={flash[element.id] === "working" || undefined}
                          aria-label={label}
                          title={label}
                          onClick={() => void press(element)}
                        >
                          <Face element={element} t={t} />
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            ))}
          </div>
          <Section title={t("pilot.log")}>
            {log.length === 0 ? (
              <p className="muted">{t("pilot.logEmpty")}</p>
            ) : (
              <ol className="pilot-log" aria-live="polite">
                {log.map((entry) => (
                  <Entry key={entry.n} entry={entry} t={t} lang={lang} />
                ))}
              </ol>
            )}
          </Section>
          <Section title={t("pilot.legend")}>
            {bound.length === 0 ? (
              <p className="muted">{t("pilot.noActions")}</p>
            ) : (
              <ul className="pilot-legend">
                {bound.map((element) => (
                  <li key={element.id}>
                    <span className="pilot-face" aria-hidden>
                      <Face element={element} t={t} />
                    </span>
                    <div>
                      <span className="sr-only">{keyName(element, t)}: </span>
                      {element.action.target && <strong>{element.action.target}</strong>}
                      <p className="muted">{t(`pilot.kind.${element.action.kind}`)}</p>
                      {!element.action.available && <p className="error">{reasonText(element.action, t)}</p>}
                      <Details action={element.action} t={t} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </>
      )}
      <div className="actions">
        <span className="spacer" />
        <IconButton icon="back" label={t("panel.back")} onClick={onBack} />
      </div>
    </section>
  );
}

// --- the list ---------------------------------------------------------------------------------------------

type Loaded = { status: "loading" } | { status: "ready"; items: PilotBrief[]; total: number } | { status: "error"; error: BridgeError };

function PilotList({ t, onOpen, onBack }: { t: T; onOpen: (id: string) => void; onBack: () => void }) {
  const [query, setQuery] = useRemembered("pilot.query", "");
  const [loaded, setLoaded] = useState<Loaded>({ status: "loading" });
  const [more, setMore] = useState(false);
  const [tick, setTick] = useState(0);
  const search = useRef<HTMLInputElement>(null);
  const asked = useRef(0);

  useEffect(() => {
    search.current?.focus();
  }, []);

  useEffect(() => {
    const n = ++asked.current;
    const timer = window.setTimeout(() => {
      void bridge()
        .listPilots(query.trim(), 0)
        .then((r) => {
          if (n !== asked.current) return;
          setLoaded(r.ok ? { status: "ready", items: r.value.items, total: r.value.total } : { status: "error", error: r.error });
        });
    }, query ? SEARCH_DELAY : 0);
    return () => window.clearTimeout(timer);
  }, [query, tick]);

  const loadMore = async () => {
    if (loaded.status !== "ready") return;
    setMore(true);
    const n = asked.current;
    const r = await bridge().listPilots(query.trim(), loaded.items.length);
    setMore(false);
    if (n !== asked.current || !r.ok) return;
    setLoaded({ status: "ready", items: [...loaded.items, ...r.value.items], total: r.value.total });
  };

  const items = loaded.status === "ready" ? loaded.items : [];
  return (
    <>
      <input
        ref={search}
        type="search"
        className="search"
        placeholder={t("pilot.search")}
        aria-label={t("pilot.search")}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && items[0]) onOpen(items[0].id);
        }}
      />
      <ul className="processes" aria-label={t("pilot.list")} aria-busy={loaded.status === "loading"}>
        {loaded.status === "loading" && (
          <li className="working">
            <span className="spinner" aria-hidden />
            {t("pilot.loading")}
          </li>
        )}
        {loaded.status === "error" && (
          <li className="error" role="alert">
            {errorText(t, loaded.error)}{" "}
            <button type="button" className="link" onClick={() => setTick((x) => x + 1)}>
              {t("panel.retry")}
            </button>
          </li>
        )}
        {loaded.status === "ready" && items.length === 0 && <li className="muted">{query.trim() ? t("panel.noMatch", { query }) : t("pilot.empty")}</li>}
        {items.map((p) => (
          <li key={p.id}>
            <button type="button" className="process" onClick={() => onOpen(p.id)}>
              <span className="name">{p.name}</span>
              <span className="desc">{[t("pilot.buttons", { count: p.buttons }), p.owner_name].filter(Boolean).join(" · ")}</span>
            </button>
          </li>
        ))}
        {loaded.status === "ready" && items.length < loaded.total && (
          <li>
            <button type="button" className="link" disabled={more} onClick={() => void loadMore()}>
              {t("pilot.more")}
            </button>
          </li>
        )}
      </ul>
      <div className="actions">
        <span className="spacer" />
        <IconButton icon="back" label={t("panel.back")} onClick={onBack} />
      </div>
    </>
  );
}

export function PilotView({ state, t, onBack }: { state: AppState; t: T; onBack: () => void }) {
  pilotStore.forAccount(state.account?.username ?? "");
  const [open, setOpen] = useState<string | null>(pilotStore.chosen());
  const [problem, setProblem] = useState("");
  const scopes = state.account?.scopes;
  const choose = (id: string | null) => {
    pilotStore.choose(id);
    setOpen(id);
  };

  // signed in before the app knew remotes: the person has to allow it
  if (scopes && !scopes.includes("pilots.use")) {
    const signIn = async () => {
      setProblem("");
      const r = await bridge().signIn(state.settings.server);
      if (!r.ok && r.error.code !== "cancelled") setProblem(errorText(t, r.error));
    };
    return (
      <section className="empty">
        <p>{t("pilot.consent")}</p>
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
            {t("settings.signInAgain")}
          </button>
        )}
        <button type="button" className="link" onClick={onBack}>
          {t("panel.back")}
        </button>
      </section>
    );
  }
  return open ? (
    <Remote key={open} id={open} t={t} lang={state.settings.lang} onBack={() => choose(null)} />
  ) : (
    <PilotList t={t} onOpen={choose} onBack={onBack} />
  );
}
