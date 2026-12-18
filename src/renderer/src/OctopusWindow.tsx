import { useEffect, useRef, useState, type PointerEvent } from "react";
import { TERMINAL, type AppState, type Capture } from "@shared/types";
import { type Mood } from "./Octopus";
import { NeuroOctopus } from "./NeuroOctopus";
import { Panel } from "./Panel";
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

  const name = unseen ? `${t("octo.label")} ${t("octo.unseen", { count: unseen })}` : t("octo.label");
  return (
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
      <NeuroOctopus mood={moodOf(state)} electrify />
      {unseen > 0 && (
        <span className="badge" data-testid="badge">
          {unseen}
        </span>
      )}
    </button>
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
