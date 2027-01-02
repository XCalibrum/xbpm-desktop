import { useEffect, useRef, useState, type PointerEvent } from "react";
import { TERMINAL, type AppState, type Capture } from "@shared/types";
import { type Mood } from "./Octopus";
import { NeuroOctopus } from "./NeuroOctopus";
import { Panel } from "./Panel";
import { ClipArt } from "./ClipQueue";
import { bridge, useT } from "./bridge";

/** Mood of the idle octopus from the runs: working, a fresh result, a fresh failure, or resting. */
export function moodOf(state: AppState): Mood {
  if (state.runs.some((r) => !TERMINAL.has(r.status) && r.status !== "waiting_human")) return "busy";
  const fresh = state.runs.filter((r) => !r.seen);
  if (fresh.some((r) => r.status === "failed")) return "oops";
  if (fresh.length) return "happy";
  return "idle";
}

export function unseenCount(state: AppState): number {
  return state.runs.filter((r) => !r.seen && (TERMINAL.has(r.status) || r.status === "waiting_human")).length;
}

const DRAG_START = 4;

/** The idle octopus: drag it anywhere, click (or Enter) to open the panel. */
function IdleOctopus({ state }: { state: AppState }) {
  const t = useT(state.settings.lang);
  const press = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const unseen = unseenCount(state);
  const queue = state.clipQueue && state.clipQueue.mode !== "off" ? state.clipQueue : null;
  const pasting = Boolean(queue && (queue.mode === "paste" || (queue.auto && queue.next > 0)));
  const clipCount = queue ? queue.items.length - (pasting ? queue.next : 0) : 0;
  // the automatic mode is always on, so it shows up only while something waits
  const clip = queue && (!queue.auto || clipCount > 0) ? queue : null;
  const clipText = clip ? t(pasting ? "clip.left" : "clip.count", { count: clipCount }) : "";

  const down = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    // keeps the moves coming while the window follows the pointer (missing only in test DOMs)
    e.currentTarget.setPointerCapture?.(e.pointerId);
    press.current = { x: e.screenX, y: e.screenY, moved: false };
  };
  const move = (e: PointerEvent<HTMLButtonElement>) => {
    const p = press.current;
    if (!p) return;
    const dx = e.screenX - p.x;
    const dy = e.screenY - p.y;
    if (!p.moved && Math.hypot(dx, dy) >= DRAG_START) {
      p.moved = true;
      bridge().dragStart();
    }
    if (p.moved) bridge().drag(dx, dy);
  };
  const up = () => {
    const p = press.current;
    press.current = null;
    if (!p) return;
    if (p.moved) bridge().dragEnd();
    else bridge().openPanel();
  };

  const testing = state.control?.run ?? null;
  const name = [testing ? t("control.running", { test: testing.test, name: testing.startedBy }) : t("octo.label"), unseen ? t("octo.unseen", { count: unseen }) : "", clipText].filter(Boolean).join(" ");
  const mascot = (
    <button
      type="button"
      className="idle"
      aria-label={name}
      title={name}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => (press.current = null)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") bridge().openPanel();
      }}
    >
      <NeuroOctopus mood={testing ? "busy" : moodOf(state)} electrify />
      {testing && <CrystalBall />}
      {unseen > 0 && (
        <span className="badge" data-testid="badge">
          {unseen}
        </span>
      )}
      {clip && (
        <span className={`clip-badge ${pasting ? "paste" : "collect"}`} data-testid="clip-badge">
          <ClipArt />
          {clipCount}
        </span>
      )}
    </button>
  );
  if (!testing) return mascot;
  return (
    <div className="testing">
      {mascot}
      <button type="button" className="icon stop-test" aria-label={t("control.stopTest", { test: testing.test })} title={t("control.stopTest", { test: testing.test })} onClick={() => void bridge().control?.stop()}>
        <svg viewBox="0 0 24 24" aria-hidden>
          <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" />
        </svg>
      </button>
    </div>
  );
}

/** The sign that XBPM is running a test here: the mascot looks into a crystal ball with an eye in it. */
function CrystalBall() {
  return (
    <svg className="crystal" viewBox="0 0 48 52" aria-hidden data-testid="crystal">
      <path d="M12 44h24l4 6H8z" fill="#0b3954" stroke="#36c5b8" strokeWidth="1.5" />
      <circle cx="24" cy="24" r="21" fill="#0b2f4a" fillOpacity="0.88" stroke="#7fd8ff" strokeWidth="2" />
      <path d="M8 24c6-9 26-9 32 0-6 9-26 9-32 0Z" fill="#e8f4fb" />
      <g className="eye">
        <circle cx="24" cy="24" r="6.5" fill="#36c5b8" />
        <circle cx="24" cy="24" r="3" fill="#04192a" />
      </g>
      <path d="M12 13c3-4 7-6 11-6" fill="none" stroke="#fff" strokeOpacity="0.7" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export interface Opening {
  /** Changes on every call of the octopus, so the panel starts fresh. */
  seq: number;
  capture: Capture | null;
  runId: string | null;
}

/**
 * Listens for the main process all the time (the text captured by the shortcut can arrive before the panel is on
 * screen) and hands each opening to a fresh panel.
 */
export function OctopusWindow({ state }: { state: AppState }) {
  const [opening, setOpening] = useState<Opening>({ seq: 0, capture: null, runId: null });
  const panel = state.mode === "panel";

  useEffect(() => {
    const offCapture = bridge().onCapture((capture) => setOpening((o) => ({ seq: o.seq + 1, capture, runId: null })));
    const offRun = bridge().onShowRun((runId) => setOpening((o) => ({ seq: o.seq + 1, capture: o.capture, runId })));
    return () => {
      offCapture();
      offRun();
    };
  }, []);

  // closing the panel forgets the text, the next click starts empty
  useEffect(() => {
    if (!panel) setOpening((o) => (o.capture || o.runId ? { seq: o.seq + 1, capture: null, runId: null } : o));
  }, [panel]);

  return panel ? <Panel key={opening.seq} state={state} opening={opening} /> : <IdleOctopus state={state} />;
}
