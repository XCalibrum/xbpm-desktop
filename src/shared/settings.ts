import { DEFAULT_SHORTCUT } from "./accelerator";
import { DEFAULT_EXCLUDED, cleanExcluded } from "./apps";
import { cleanHosts, cleanPrograms } from "./control";
import { isLang } from "./i18n";
import { BUBBLE_SIZE, DEFAULT_HISTORY_LIMIT, OCTOPUS_SIZE, THEMES, TRIGGERS, type Lang, type Settings, type Theme, type Trigger } from "./types";

/** Settings defaults and checks, shared by the Electron app (file on disk) and the browser app (local storage). */
export const MAX_RECENT = 8;

export function defaults(lang: Lang): Settings {
  return {
    server: "",
    lang,
    langAuto: true,
    shortcut: DEFAULT_SHORTCUT,
    autostart: false,
    position: null,
    recent: [],
    showOctopus: true,
    panelPinned: false,
    trigger: "selection",
    bubbleSize: BUBBLE_SIZE.normal,
    octopusSize: OCTOPUS_SIZE.normal,
    clipAuto: false,
    excluded: [...DEFAULT_EXCLUDED],
    paused: false,
    historyLimit: DEFAULT_HISTORY_LIMIT,
    taskNotify: true,
    theme: "system",
    seasonEffects: true,
    control: false,
    controlHosts: [],
    controlPrograms: [],
  };
}

const percent = (v: unknown, range: { min: number; max: number }, fallback: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(range.max, Math.max(range.min, Math.round(v))) : fallback;

/** Settings read from disk, with every field checked (a damaged file falls back to defaults field by field). */
export function sanitize(raw: unknown, fallback: Settings): Settings {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const pos = o.position as { x?: unknown; y?: unknown } | null | undefined;
  return {
    server: typeof o.server === "string" ? o.server.slice(0, 500) : fallback.server,
    lang: isLang(o.lang) ? o.lang : fallback.lang,
    langAuto: typeof o.langAuto === "boolean" ? o.langAuto : fallback.langAuto,
    shortcut: typeof o.shortcut === "string" && o.shortcut.length < 60 ? o.shortcut : fallback.shortcut,
    autostart: typeof o.autostart === "boolean" ? o.autostart : fallback.autostart,
    position:
      pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)
        ? { x: Math.round(Number(pos.x)), y: Math.round(Number(pos.y)) }
        : fallback.position,
    recent: Array.isArray(o.recent)
      ? o.recent.filter((x): x is string => typeof x === "string" && x.length <= 36).slice(0, MAX_RECENT)
      : fallback.recent,
    showOctopus: typeof o.showOctopus === "boolean" ? o.showOctopus : fallback.showOctopus,
    panelPinned: typeof o.panelPinned === "boolean" ? o.panelPinned : fallback.panelPinned,
    trigger: TRIGGERS.includes(o.trigger as Trigger) ? (o.trigger as Trigger) : fallback.trigger,
    bubbleSize: percent(o.bubbleSize, BUBBLE_SIZE, fallback.bubbleSize),
    octopusSize: percent(o.octopusSize, OCTOPUS_SIZE, fallback.octopusSize),
    clipAuto: typeof o.clipAuto === "boolean" ? o.clipAuto : fallback.clipAuto,
    excluded: Array.isArray(o.excluded) ? cleanExcluded(o.excluded) : [...fallback.excluded],
    paused: typeof o.paused === "boolean" ? o.paused : fallback.paused,
    historyLimit:
      typeof o.historyLimit === "number" && Number.isFinite(o.historyLimit)
        ? Math.min(5000, Math.max(0, Math.round(o.historyLimit)))
        : fallback.historyLimit,
    taskNotify: typeof o.taskNotify === "boolean" ? o.taskNotify : fallback.taskNotify,
    theme: THEMES.includes(o.theme as Theme) ? (o.theme as Theme) : fallback.theme,
    seasonEffects: typeof o.seasonEffects === "boolean" ? o.seasonEffects : fallback.seasonEffects,
    control: typeof o.control === "boolean" ? o.control : fallback.control,
    controlHosts: Array.isArray(o.controlHosts) ? cleanHosts(o.controlHosts) : [...fallback.controlHosts],
    controlPrograms: Array.isArray(o.controlPrograms) ? cleanPrograms(o.controlPrograms) : [...fallback.controlPrograms],
  };
}
