import { useEffect, useRef, useState, type ReactNode } from "react";
import type { TextKey } from "@shared/i18n";
import type { ControlState, RecordCommand, Recording, SavedTests } from "@shared/control";
import type { BridgeError } from "@shared/types";
import { NotReady } from "./AutoTest";
import { Icon, IconButton } from "./Icons";
import { useRemembered } from "./remember";
import { bridge, errorText, type T } from "./bridge";

type Send = (command: RecordCommand) => Promise<boolean>;

/** The person records a path by hand: they use the application, remove what is not needed and send it to XBPM. */
export function RecordView({ control, t, onBack, onProcesses }: { control: ControlState; t: T; onBack: () => void; onProcesses: () => void }) {
  const [problem, setProblem] = useState<BridgeError | null>(null);
  const [busy, setBusy] = useState(false);
  const door = bridge().control!;
  const recording = control.recording;
  const ready = control.status === "ready";

  const send: Send = async (command) => {
    setProblem(null);
    setBusy(true);
    const r = await door.record(command);
    setBusy(false);
    if (!r.ok) setProblem(r.error);
    return r.ok;
  };
  const refused = problem?.code === "control.host" ? problem.params?.host : undefined;
  const error = problem && (
    <p className="error" role="alert">
      {errorText(t, problem)}
    </p>
  );
  /** Nothing is left to keep after sending, the next visit starts anew. */
  const leave = async () => {
    await send({ do: "discard" });
    onProcesses();
  };

  return (
    <section className="record" aria-label={t("record.open")}>
      <header className="record-head">
        <IconButton icon="back" label={t("panel.back")} onClick={onBack} />
        <h2>{t("record.open")}</h2>
        {recording?.on && (
          <span className="record-badge" role="status">
            <span className="dot" aria-hidden />
            {t("record.badge")}
          </span>
        )}
      </header>
      {recording?.sent ? (
        <div className="record-scroll">
          <div role="status" className="record-done">
            <span className="tick">
              <Icon name="check" />
            </span>
            <strong>{t("record.sent")}</strong>
            <span className="muted">{t("record.sentCount", { n: recording.sent.added })}</span>
            <p>{t("record.sentHelp")}</p>
            <button type="button" className="primary" onClick={() => void send({ do: "open" })}>
              {t("auto.result")}
            </button>
            <button type="button" onClick={() => void send({ do: "discard" })}>
              {t("record.again")}
            </button>
            <button type="button" onClick={() => void leave()}>
              {t("record.toProcesses")}
            </button>
          </div>
          {error}
        </div>
      ) : recording ? (
        <Steps recording={recording} control={control} t={t} send={send} busy={busy} error={error} />
      ) : (
        <div className="record-scroll">
          {!ready && (control.run ? <p role="status">{t("record.busy")}</p> : <NotReady control={control} t={t} />)}
          {ready && <Begin control={control} t={t} send={send} busy={busy} refused={refused} />}
          {error}
        </div>
      )}
    </section>
  );
}

/** What to record: a page from an address, or an allowed program. */
function Begin({ control, t, send, busy, refused }: { control: ControlState; t: T; send: Send; busy: boolean; refused?: string }) {
  const [where, setWhere] = useRemembered("record.where", "");
  const [fresh, setFresh] = useState(true);
  const door = bridge().control!;
  const program = control.programs.find((p) => p.name.toLocaleLowerCase() === where.trim().toLocaleLowerCase());
  const places = [...control.programs.map((p) => p.name), ...control.hosts.filter((h) => !h.startsWith("*"))];
  const start = () => send(program ? { do: "program", name: program.name } : { do: "web", address: where.trim(), fresh });

  return (
    <form
      className="auto-test"
      onSubmit={(e) => {
        e.preventDefault();
        void start();
      }}
    >
      <p className="muted">{t("record.help")}</p>
      <div className="field">
        <label htmlFor="record-where">{t("record.where")}</label>
        <input id="record-where" list="record-places" maxLength={1000} value={where} onChange={(e) => setWhere(e.target.value)} autoFocus />
        <datalist id="record-places">
          {places.map((p) => (
            <option key={p} value={p} />
          ))}
        </datalist>
      </div>
      {!program && (
        <label className="check">
          <input type="checkbox" checked={fresh} onChange={(e) => setFresh(e.target.checked)} />
          <span>
            <strong>{t("record.fresh")}</strong>
            <small className="muted">{t("record.freshHelp")}</small>
          </span>
        </label>
      )}
      <p className="note">{t("record.secretWarning")}</p>
      {refused && (
        <button type="button" disabled={busy} onClick={() => void door.setHosts([...control.hosts, refused]).then(start)}>
          {t("auto.allow", { host: refused })}
        </button>
      )}
      <button type="submit" className="primary" disabled={busy || !where.trim()}>
        {t("record.start")}
      </button>
    </form>
  );
}

function Steps({ recording, control, t, send, busy, error }: { recording: Recording; control: ControlState; t: T; send: Send; busy: boolean; error: ReactNode }) {
  const [check, setCheck] = useState("");
  const door = bridge().control!;
  const { on, points, kind } = recording;
  const list = useRef<HTMLDivElement>(null);
  const total = points.reduce((n, p) => n + p.steps.length, 0);
  const done = points.at(-1)!.steps.some((s) => s.action !== "open");
  // the newest step is the one the person wants to see
  useEffect(() => {
    if (on && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [on, total]);
  const addCheck = async () => {
    if (await send({ do: "check", text: check })) setCheck("");
  };

  return (
    <>
      <div className="record-scroll" ref={list}>
        {!on && <p role="status">{t("record.stopped")}</p>}
        {on && <p className="muted">{t(kind === "program" ? "record.programHelp" : "record.on")}</p>}
        {on && recording.sensitive && (
          <p className="note" role="alert">
            {t("record.sensitive", { name: recording.sensitive })}
          </p>
        )}
      {points.map((point, p) => (
        <div key={p} className="record-point">
          <div className="record-title">
            <input key={point.title} aria-label={t("record.pointLabel", { n: p + 1 })} maxLength={200} defaultValue={point.title} onBlur={(e) => e.target.value !== point.title && void send({ do: "rename", point: p, title: e.target.value })} />
            {points.length > 1 && <IconButton icon="close" label={t("record.removePoint", { name: point.title })} onClick={() => void send({ do: "removePoint", point: p })} />}
          </div>
          <ol>
            {point.steps.map((step, n) => (
              <li key={step.id}>
                <span className="num">{n + 1}.</span>
                <span className="text">
                  <span>
                    <strong>{t(`control.action.${step.action}` as TextKey)}</strong> {step.action === "expect" ? step.expected : step.target}
                    {step.action !== "open" && step.value && ` „${step.value}”`}
                  </span>
                  {step.secret && <Password missing={Boolean(step.missing)} t={t} onSave={(value) => send({ do: "value", point: p, id: step.id, value })} />}
                  {step.action === "type" && !step.secret && (
                    <button type="button" className="linklike" onClick={() => void send({ do: "secret", point: p, id: step.id, secret: true })}>
                      {t("record.markSecret")}
                    </button>
                  )}
                </span>
                <IconButton icon="close" label={t("record.remove", { n: n + 1 })} onClick={() => void send({ do: "remove", point: p, id: step.id })} />
              </li>
            ))}
          </ol>
        </div>
      ))}
      </div>
      <div className="record-foot">
        {error}
        {on ? (
          <>
            <div className="record-check">
              <input
                aria-label={t("record.check")}
                placeholder={t("record.check")}
                maxLength={900}
                value={check}
                onChange={(e) => setCheck(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && void addCheck()}
              />
              <button type="button" disabled={!check.trim()} onClick={() => void addCheck()}>
                {t("record.checkAdd")}
              </button>
            </div>
            {kind === "web" && (
              <button type="button" disabled={recording.picking} onClick={() => void send({ do: "pick" })}>
                {t(recording.picking ? "record.picking" : "record.pick")}
              </button>
            )}
            <div className="record-row">
              <button type="button" disabled={!done} title={done ? undefined : t("record.nextPointHelp")} onClick={() => void send({ do: "point" })}>
                {t("record.nextPoint")}
              </button>
              <button type="button" disabled={busy} onClick={() => void send({ do: "discard" })}>
                {t("record.discard")}
              </button>
            </div>
            <button type="button" className="primary" disabled={busy} onClick={() => void send({ do: "stop" })}>
              {t("record.stop")}
            </button>
          </>
        ) : (
          <>
            <SendForm recording={recording} t={t} send={send} busy={busy} />
            {recording.hosts.length > 0 && (
              <button type="button" onClick={() => void door.setHosts([...control.hosts, ...recording.hosts])}>
                {t("record.allowHosts", { hosts: recording.hosts.join(", ") })}
              </button>
            )}
            <button type="button" disabled={busy} onClick={() => void send({ do: "discard" })}>
              {t("record.discard")}
            </button>
          </>
        )}
      </div>
    </>
  );
}

/** A password: typed here when it could not be read, never shown again. */
function Password({ missing, t, onSave }: { missing: boolean; t: T; onSave: (value: string) => Promise<boolean> }) {
  const [value, setValue] = useState("");
  const save = async () => {
    if (value && (await onSave(value))) setValue("");
  };
  return (
    <>
      <span className="note">{t(missing ? "record.passwordMissing" : "record.passwordSaved")}</span>
      <span className="record-check">
        <input type="password" autoComplete="off" aria-label={t("record.password")} placeholder={t("record.password")} maxLength={1000} value={value} onChange={(e) => setValue(e.target.value)} onBlur={() => void save()} onKeyDown={(e) => e.key === "Enter" && void save()} />
      </span>
    </>
  );
}

/** A new test, or new points of one the person may change. */
function SendForm({ recording, t, send, busy }: { recording: Recording; t: T; send: Send; busy: boolean }) {
  const [name, setName] = useRemembered("record.name", "");
  const [testId, setTestId] = useState("");
  const [tests, setTests] = useState<SavedTests["editable"]>();
  const load = async () => {
    if (tests) return;
    const r = await bridge().control!.tests();
    if (r.ok) setTests(r.value.editable ?? []);
  };
  const hasCheck = recording.points.every((p) => p.steps.some((s) => s.action === "expect"));
  return (
    <form
      className="auto-test"
      onSubmit={(e) => {
        e.preventDefault();
        void send({ do: "send", name: testId ? "" : name, testId });
      }}
    >
      {!hasCheck && <p className="note">{t("record.noCheck")}</p>}
      <div className="field">
        <label htmlFor="record-test">{t("record.target")}</label>
        <select id="record-test" value={testId} onFocus={() => void load()} onMouseDown={() => void load()} onChange={(e) => setTestId(e.target.value)}>
          <option value="">{t("record.newTest")}</option>
          {tests?.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      </div>
      {!testId && (
        <div className="field">
          <label htmlFor="record-name">{t("record.name")}</label>
          <input id="record-name" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
      )}
      <button type="submit" className="primary" disabled={busy || (!testId && !name.trim())}>
        {t("record.send")}
      </button>
    </form>
  );
}
