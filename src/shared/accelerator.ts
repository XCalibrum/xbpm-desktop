/** Keyboard shortcuts: from a key press in the settings window to an Electron accelerator and back to a label. */

export const DEFAULT_SHORTCUT = "Control+Alt+Space";

export interface KeyPress {
  key: string;
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

const NAMED: Record<string, string> = {
  Space: "Space",
  Enter: "Enter",
  NumpadEnter: "Enter",
  Tab: "Tab",
  Backspace: "Backspace",
  Delete: "Delete",
  Insert: "Insert",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  Backquote: "`",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
};

const MODIFIER_KEYS = new Set(["Control", "Alt", "Shift", "Meta", "AltGraph", "OS"]);

/** Key part of the accelerator from the physical key (`code`), so the keyboard layout does not matter. */
function keyName(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^Numpad[0-9]$/.test(code)) return `num${code.slice(6)}`;
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code;
  return NAMED[code] ?? null;
}

/**
 * Accelerator for a key press, or null while only modifiers are held or the combination would swallow normal
 * typing (a plain key or Shift with a key). Function keys may stand alone.
 */
export function fromKeyPress(e: KeyPress): string | null {
  if (MODIFIER_KEYS.has(e.key)) return null;
  const key = keyName(e.code);
  if (!key) return null;
  const mods = [e.ctrlKey && "Control", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Super"].filter(
    (m): m is string => Boolean(m),
  );
  const strong = e.ctrlKey || e.altKey || e.metaKey;
  if (!strong && !/^F\d+$/.test(key)) return null;
  return [...mods, key].join("+");
}

/** Label for the user: `Ctrl + Alt + Space` on Windows and Linux, symbols on macOS. */
export function label(accelerator: string, platform: string): string {
  const mac = platform === "darwin";
  const names: Record<string, string> = mac
    ? { Control: "⌃", Alt: "⌥", Shift: "⇧", Super: "⌘", CommandOrControl: "⌘" }
    : { Control: "Ctrl", Alt: "Alt", Shift: "Shift", Super: "Win", CommandOrControl: "Ctrl" };
  const parts = accelerator.split("+").map((p) => names[p] ?? p);
  return mac ? parts.join("") : parts.join(" + ");
}
