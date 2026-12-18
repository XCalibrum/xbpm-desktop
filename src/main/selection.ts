import type { Keyboard } from "./keyboard";

/** The clipboard operations the capture needs. `S` is a full copy of the clipboard content. */
export interface Clip<S = unknown> {
  snapshot(): Promise<S | null>;
  restore(saved: S): Promise<void>;
  clear(): void;
  readText(): Promise<string>;
}

const MAX_TEXT = 20_000;

/**
 * Selected text of the window in front: Ctrl+C, read, then the earlier clipboard content goes back whole (every
 * format, also images and files). Used only after the person called the octopus, never on every selection.
 */
export async function captureSelection<S>(
  keyboard: Keyboard,
  clip: Clip<S>,
  opts: { waitMs?: number; step?: number } = {},
): Promise<string> {
  const waitMs = opts.waitMs ?? 600;
  const step = opts.step ?? 20;
  let saved: S | null = null;
  try {
    saved = await clip.snapshot();
  } catch {
    saved = null;
  }
  clip.clear();
  let text = "";
  try {
    await keyboard.copy();
    for (let waited = 0; waited <= waitMs; waited += step) {
      text = await clip.readText();
      if (text) break;
      await new Promise((r) => setTimeout(r, step));
    }
  } finally {
    if (saved !== null) await clip.restore(saved).catch(() => undefined);
    else clip.clear();
  }
  return text.slice(0, MAX_TEXT);
}
