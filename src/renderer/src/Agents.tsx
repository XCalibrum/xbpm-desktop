import { useEffect, useRef, useState } from "react";
import type { BridgeError, ChatAgent } from "@shared/types";
import { IconButton } from "./Icons";
import { initial, tint } from "./Panel";
import { useRemembered } from "./remember";
import { bridge, errorText, type T } from "./bridge";

type Loaded = { status: "loading" } | { status: "ready"; items: ChatAgent[]; total: number } | { status: "error"; error: BridgeError };

/** Wait this long after the last key before asking XBPM (the list is searched on the server, it may be long). */
export const SEARCH_DELAY = 250;

/** What the tile of an agent says under its name: folder, role and description. */
export function agentLine(agent: ChatAgent): string {
  return [agent.folder, agent.role, agent.description].filter(Boolean).join(" · ");
}

/**
 * The Agents tab of the panel: the same list as the processes, with a search box. The list comes page by page from
 * XBPM (searched there). Clicking an agent opens its chat window.
 */
export function AgentsView({ t, onBack }: { t: T; onBack: () => void }) {
  const [query, setQuery] = useRemembered("agents.query", "");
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
        .listAgents(query.trim(), 0)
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
    const r = await bridge().listAgents(query.trim(), loaded.items.length);
    setMore(false);
    if (n !== asked.current || !r.ok) return;
    setLoaded({ status: "ready", items: [...loaded.items, ...r.value.items], total: r.value.total });
  };

  const open = (agent: ChatAgent) => bridge().openChat(agent.id, agent.name);
  const items = loaded.status === "ready" ? loaded.items : [];

  return (
    <>
      <input
        ref={search}
        type="search"
        className="search"
        placeholder={t("agents.search")}
        aria-label={t("agents.search")}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && items[0]) open(items[0]);
        }}
      />
      <ul className="processes" aria-label={t("agents.list")} aria-busy={loaded.status === "loading"}>
        {loaded.status === "loading" && <li className="muted">{t("agents.loading")}</li>}
        {loaded.status === "error" && (
          <li className="error" role="alert">
            {errorText(t, loaded.error)}{" "}
            <button type="button" className="link" onClick={() => setTick((x) => x + 1)}>
              {t("panel.retry")}
            </button>
          </li>
        )}
        {loaded.status === "ready" && loaded.items.length === 0 && <li className="muted">{query.trim() ? t("panel.noMatch", { query }) : t("agents.empty")}</li>}
        {items.map((a) => (
          <li key={a.id}>
            <button type="button" className="process agent" onClick={() => open(a)}>
              <span className="agent-row">
                <span className="badge-ico" style={{ background: tint(a.name) }} aria-hidden>
                  {initial(a.name)}
                </span>
                <span className="agent-text">
                  <span className="name">{a.name}</span>
                  {agentLine(a) && <span className="desc">{agentLine(a)}</span>}
                </span>
              </span>
            </button>
          </li>
        ))}
        {loaded.status === "ready" && loaded.items.length < loaded.total && (
          <li>
            <button type="button" className="link" disabled={more} onClick={() => void loadMore()}>
              {t("agents.more")}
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
