import { useCallback, useEffect, useRef, useState } from "react";
import { TERMINAL, type AppState, type BridgeError, type Chat, type ChatBrief, type ChatMessage } from "@shared/types";
import { AttachmentBar, filesOf, useAttachments } from "./Attachments";
import { extras } from "./extras";
import { Icon } from "./Icons";
import { Rich } from "./Rich";
import { SeasonLayer } from "./Season";
import { bridge, errorText, useT, type T } from "./bridge";

/** An answer being written: its text so far and the tools the agent used. */
interface Live {
  runId: string;
  text: string;
  tools: string[];
}

type History = { status: "loading" } | { status: "ready"; items: ChatBrief[]; total: number } | { status: "error"; error: BridgeError };

/** Agent and its name from the address of the window (`#chat?agent=<id>&name=<name>`). */
export function chatTarget(view: string): { agentId: string; name: string } {
  const params = new URLSearchParams(view.split("?")[1] ?? "");
  return { agentId: params.get("agent") ?? "", name: params.get("name") ?? "" };
}

function when(iso: string | null, lang: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString(lang);
}

function Message({ m, live, t }: { m: ChatMessage; live: Live | null; t: T }) {
  const writing = !TERMINAL.has(m.status);
  const text = writing && live?.runId === m.id ? live.text : m.answer;
  return (
    <li className="msg-pair">
      <div className="msg mine" aria-label={t("chat.you")}>
        {m.text && <p>{m.text}</p>}
        {m.attachments.length > 0 && (
          <ul className="msg-files">
            {m.attachments.map((name) => (
              <li key={name}>
                <Icon name="attach" /> {name}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="msg agent" aria-live={writing ? "polite" : undefined}>
        {writing && live?.runId === m.id && live.tools.length > 0 && <p className="muted tool-line">{t("chat.tool", { name: live.tools[live.tools.length - 1]! })}</p>}
        {text ? <Rich markdown={text} t={t} /> : null}
        {writing && (
          <p className="working">
            <span className="spinner" aria-hidden />
            {t("chat.thinking")}
          </p>
        )}
        {m.status === "cancelled" && <p className="note">{t("chat.cancelled")}</p>}
        {m.status === "failed" && (
          <p className="error" role="alert">
            {t("chat.failed")}
            {m.error ? `: ${m.error}` : ""}
          </p>
        )}
      </div>
    </li>
  );
}

function HistoryView({ agentId, state, t, onOpen, onBack }: { agentId: string; state: AppState; t: T; onOpen: (id: string) => void; onBack: () => void }) {
  const [query, setQuery] = useState("");
  const [starred, setStarred] = useState(false);
  const [list, setList] = useState<History>({ status: "loading" });
  const asked = useRef(0);

  useEffect(() => {
    const n = ++asked.current;
    const timer = window.setTimeout(() => {
      void bridge()
        .listChats({ agentId, q: query.trim(), favorite: starred, offset: 0 })
        .then((r) => {
          if (n === asked.current) setList(r.ok ? { status: "ready", items: r.value.items, total: r.value.total } : { status: "error", error: r.error });
        });
    }, query ? 250 : 0);
    return () => window.clearTimeout(timer);
  }, [agentId, query, starred]);

  const more = async () => {
    if (list.status !== "ready") return;
    const n = asked.current;
    const r = await bridge().listChats({ agentId, q: query.trim(), favorite: starred, offset: list.items.length });
    if (n === asked.current && r.ok) setList({ status: "ready", items: [...list.items, ...r.value.items], total: r.value.total });
  };

  return (
    <section aria-label={t("chat.history")}>
      <div className="task-head row">
        <h2>{t("chat.history")}</h2>
        <span className="row-buttons">
          <button type="button" onClick={onBack}>
            <Icon name="back" /> {t("chat.back")}
          </button>
        </span>
      </div>
      <input type="search" className="search" placeholder={t("chat.historySearch")} aria-label={t("chat.historySearch")} value={query} onChange={(e) => setQuery(e.target.value)} />
      <label className="field inline">
        <span>{t("chat.favorites")}</span>
        <input type="checkbox" checked={starred} onChange={(e) => setStarred(e.target.checked)} />
      </label>
      {list.status === "loading" && <p className="muted">{t("chat.loading")}</p>}
      {list.status === "error" && (
        <p className="error" role="alert">
          {errorText(t, list.error)}
        </p>
      )}
      {list.status === "ready" && list.items.length === 0 && <p className="muted">{query.trim() ? t("panel.noMatch", { query }) : t("chat.historyEmpty")}</p>}
      {list.status === "ready" && (
        <ul className="history-list">
          {list.items.map((c) => (
            <li key={c.id}>
              <button type="button" className="run-link" onClick={() => onOpen(c.id)}>
                <span className="line">
                  {c.favorite && (
                    <span className="star-on" aria-label={t("chat.star")}>
                      <Icon name="star" />
                    </span>
                  )}
                  <span className="name">{c.title}</span>
                  <span className="muted">{when(c.updated_at, state.settings.lang)}</span>
                </span>
                {c.tags.length > 0 && <span className="sub">{c.tags.map((tag) => `#${tag}`).join(" ")}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {list.status === "ready" && list.items.length < list.total && (
        <button type="button" className="link" onClick={() => void more()}>
          {t("chat.more")}
        </button>
      )}
    </section>
  );
}

/**
 * The chat window of one agent: messages with formatted answers, the answer appearing as the agent writes it,
 * stopping it, a new chat and the history of earlier chats (opened and continued here). The same chats as in XBPM.
 */
export function ChatWindow({ state, view }: { state: AppState; view: string }) {
  const t = useT(state.settings.lang);
  const { agentId, name: givenName } = chatTarget(view);
  const [chat, setChat] = useState<Chat | null>(null);
  const [live, setLive] = useState<Live | null>(null);
  const [mode, setMode] = useState<"chat" | "history">("chat");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState("");
  const chatId = useRef<string | null>(null);
  /** Answers that ended before the message came back from sending (a very quick agent). */
  const finished = useRef(new Map<string, ChatMessage>());
  chatId.current = chat?.id ?? null;
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const filesOn = state.features.files && (chat?.can_attach ?? true);
  const att = useAttachments(t, filesOn);
  const { TextTools } = extras();
  const name = chat?.agent.name || givenName;
  const writing = chat?.messages.some((m) => !TERMINAL.has(m.status)) ?? false;

  useEffect(() => {
    document.title = name ? `${t("app.name")}: ${name}` : `${t("app.name")}: ${t("chat.title")}`;
  }, [name, t]);

  useEffect(
    () =>
      bridge().onChatEvent((e) => {
        if (e.chatId !== chatId.current) return;
        if (e.kind === "text") setLive((l) => (l && l.runId === e.runId ? { ...l, text: l.text + e.text } : { runId: e.runId, text: e.text, tools: [] }));
        else if (e.kind === "tool")
          setLive((l) => {
            const base = l && l.runId === e.runId ? l : { runId: e.runId, text: "", tools: [] };
            return { ...base, tools: [...base.tools, e.name], text: base.text && !base.text.endsWith("\n\n") ? `${base.text}\n\n` : base.text };
          });
        else if (e.kind === "done") {
          finished.current.set(e.message.id, e.message);
          setChat((c) => (c ? { ...c, active_run_id: null, messages: c.messages.map((m) => (m.id === e.message.id ? e.message : m)) } : c));
          setLive(null);
        } else {
          setLive(null);
          setProblem(t("chat.lost"));
        }
      }),
    [t],
  );

  useEffect(() => {
    end.current?.scrollIntoView?.({ block: "end" });
  }, [chat?.messages.length, live?.text]);

  useEffect(() => {
    if (mode === "chat") input.current?.focus();
  }, [mode, chat?.id]);

  const open = useCallback(
    async (id: string) => {
      setMode("chat");
      setLoading(true);
      setProblem("");
      setLive(null);
      const r = await bridge().getChat(id);
      setLoading(false);
      if (!r.ok) return setProblem(errorText(t, r.error));
      setChat(r.value);
      if (r.value.active_run_id) setLive({ runId: r.value.active_run_id, text: "", tools: [] });
    },
    [t],
  );

  const fresh = () => {
    setChat(null);
    setLive(null);
    setProblem("");
    setText("");
    att.clear();
    setMode("chat");
  };

  const send = async () => {
    const body = text.trim();
    if ((!body && !att.ids.length) || busy || writing) return;
    if (att.uploading) return setProblem(t("panel.attachUploading"));
    setBusy(true);
    setProblem("");
    let current = chat;
    if (!current) {
      const started = await bridge().startChat(agentId);
      if (!started.ok) {
        setBusy(false);
        return setProblem(errorText(t, started.error));
      }
      current = started.value;
      chatId.current = current.id;
      setChat(current);
    }
    const target = current.id;
    const r = await bridge().sendChat(target, body, att.ids);
    setBusy(false);
    if (!r.ok) return setProblem(errorText(t, r.error));
    setText("");
    att.clear();
    const done = finished.current.get(r.value.id);
    const message = done ?? r.value;
    const title = body.split("\n")[0]!.slice(0, 60);
    setChat((c) => (c && c.id === target ? { ...c, title: c.messages.length || !title ? c.title : title, active_run_id: done ? null : message.id, messages: [...c.messages, message] } : c));
    if (!done) setLive({ runId: message.id, text: "", tools: [] });
  };

  const stop = async () => {
    if (!chat) return;
    const r = await bridge().cancelChat(chat.id);
    if (!r.ok) setProblem(errorText(t, r.error));
  };

  const star = async () => {
    if (!chat) return;
    const r = await bridge().updateChat(chat.id, { favorite: !chat.favorite });
    if (r.ok) setChat((c) => (c ? { ...c, favorite: r.value.favorite } : c));
    else setProblem(errorText(t, r.error));
  };

  const remove = async () => {
    if (!chat || writing) return;
    const r = await bridge().deleteChat(chat.id);
    if (r.ok) fresh();
    else setProblem(errorText(t, r.error));
  };

  if (!state.account)
    return (
      <main className="tasks chat">
        <p className="muted">{t("panel.signin")}</p>
      </main>
    );

  return (
    <main
      className="tasks chat"
      onDragOver={(e) => {
        if (filesOn && e.dataTransfer?.types.includes("Files")) e.preventDefault();
      }}
      onDrop={(e) => {
        e.preventDefault();
        if (filesOn) void att.add(filesOf(e.dataTransfer));
      }}
    >
      <SeasonLayer />
      {mode === "history" ? (
        <HistoryView agentId={agentId} state={state} t={t} onOpen={(id) => void open(id)} onBack={() => setMode("chat")} />
      ) : (
        <section className="chat-view" aria-label={name || t("chat.title")}>
          <div className="task-head row">
            <div className="chat-title">
              <h2>{name || t("chat.title")}</h2>
              {chat && chat.messages.length > 0 && <p className="muted">{chat.title}</p>}
            </div>
            <span className="row-buttons">
              {chat && (
                <>
                  <button type="button" className={chat.favorite ? "star-on" : ""} aria-pressed={chat.favorite} aria-label={chat.favorite ? t("chat.unstar") : t("chat.star")} title={chat.favorite ? t("chat.unstar") : t("chat.star")} onClick={() => void star()}>
                    <Icon name="star" />
                  </button>
                  <button type="button" aria-label={t("chat.delete")} title={t("chat.delete")} disabled={writing} onClick={() => void remove()}>
                    <Icon name="trash" />
                  </button>
                </>
              )}
              <button type="button" onClick={fresh}>
                <Icon name="plus" /> {t("chat.new")}
              </button>
              <button type="button" onClick={() => setMode("history")}>
                <Icon name="history" /> {t("chat.history")}
              </button>
            </span>
          </div>
          <ul className="messages" aria-label={t("chat.title")}>
            {loading && <li className="muted">{t("chat.loading")}</li>}
            {!loading && (!chat || chat.messages.length === 0) && <li className="muted">{t("chat.start")}</li>}
            {chat?.messages.map((m) => <Message key={m.id} m={m} live={live} t={t} />)}
          </ul>
          <div ref={end} />
          <div className="composer">
            <label className="field">
              <span>{t("chat.message")}</span>
              <textarea
                ref={input}
                rows={3}
                value={text}
                placeholder={t("chat.placeholder", { name: name || t("chat.title") })}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void send();
                  }
                }}
                onPaste={(e) => {
                  const files = filesOn ? filesOf(e.clipboardData) : [];
                  if (!files.length) return;
                  e.preventDefault();
                  void att.add(files);
                }}
              />
            </label>
            {TextTools && <TextTools id="message" value={text} onChange={setText} main="message" attach={filesOn ? (files) => void att.add(files) : undefined} />}
            <AttachmentBar items={att.items} onRemove={att.remove} t={t} />
            {att.problem && (
              <p className="error" role="alert">
                {att.problem}
              </p>
            )}
            {chat && !chat.can_attach && state.features.files && <p className="muted">{t("chat.noFiles")}</p>}
            {problem && (
              <p className="error" role="alert">
                {problem}
              </p>
            )}
            <div className="actions">
              {filesOn && (
                <button type="button" onClick={() => void att.pick()}>
                  <Icon name="attach" /> {t("panel.attach")}
                </button>
              )}
              <span className="spacer" />
              {writing ? (
                <button type="button" className="danger" onClick={() => void stop()}>
                  <Icon name="stop" /> {t("chat.stop")}
                </button>
              ) : (
                <button type="button" className="primary" disabled={busy || (!text.trim() && !att.ids.length)} onClick={() => void send()}>
                  <Icon name="send" /> {t("chat.send")}
                </button>
              )}
            </div>
          </div>
        </section>
      )}
    </main>
  );
}
