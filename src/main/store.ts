import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { DEFAULT_SHORTCUT } from "@shared/accelerator";
import { DEFAULT_EXCLUDED, cleanExcluded } from "@shared/apps";
import { isLang } from "@shared/i18n";
import { DEFAULT_HISTORY_LIMIT, THEMES, TRIGGERS, type Lang, type Settings, type Theme, type Trigger } from "@shared/types";
import type { TokenVault } from "./client";

const MAX_RECENT = 8;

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
    trigger: "selection",
    excluded: [...DEFAULT_EXCLUDED],
    paused: false,
    historyLimit: DEFAULT_HISTORY_LIMIT,
    taskNotify: true,
    theme: "system",
    seasonEffects: true,
  };
}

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
    trigger: TRIGGERS.includes(o.trigger as Trigger) ? (o.trigger as Trigger) : fallback.trigger,
    excluded: Array.isArray(o.excluded) ? cleanExcluded(o.excluded) : [...fallback.excluded],
    paused: typeof o.paused === "boolean" ? o.paused : fallback.paused,
    historyLimit:
      typeof o.historyLimit === "number" && Number.isFinite(o.historyLimit)
        ? Math.min(5000, Math.max(0, Math.round(o.historyLimit)))
        : fallback.historyLimit,
    taskNotify: typeof o.taskNotify === "boolean" ? o.taskNotify : fallback.taskNotify,
    theme: THEMES.includes(o.theme as Theme) ? (o.theme as Theme) : fallback.theme,
    seasonEffects: typeof o.seasonEffects === "boolean" ? o.seasonEffects : fallback.seasonEffects,
  };
}

/** Writes through a temporary file, so a crash never leaves half a file. */
export function writeAtomic(file: string, data: string | Buffer): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, data);
  renameSync(tmp, file);
}

export class SettingsStore {
  private value: Settings;
  /** True on the very first start: there was no settings file yet. */
  readonly fresh: boolean;

  constructor(
    private readonly file: string,
    fallback: Settings,
  ) {
    let raw: unknown = null;
    let found = true;
    try {
      raw = JSON.parse(readFileSync(file, "utf8"));
    } catch (err) {
      // first start or damaged file
      found = (err as NodeJS.ErrnoException).code !== "ENOENT";
    }
    this.fresh = !found;
    this.value = sanitize(raw, fallback);
  }

  get(): Settings {
    return { ...this.value, recent: [...this.value.recent], excluded: [...this.value.excluded] };
  }

  update(patch: Partial<Settings>): Settings {
    this.value = sanitize({ ...this.value, ...patch }, this.value);
    writeAtomic(this.file, JSON.stringify(this.value, null, 2));
    return this.get();
  }

  /** Moves a process to the top of the recently used list. */
  used(processId: string): Settings {
    return this.update({ recent: [processId, ...this.value.recent.filter((id) => id !== processId)] });
  }
}

/** The part of Electron `safeStorage` the vault needs (DPAPI on Windows, Keychain on macOS). */
export interface Crypto {
  isEncryptionAvailable(): boolean;
  encryptString(text: string): Buffer;
  decryptString(data: Buffer): string;
}

/**
 * Refresh token in the system store. When the system cannot encrypt (Linux without a keyring), the token stays
 * in memory only and the person signs in again after a restart. It never lands on disk in plain text.
 */
export class SystemVault implements TokenVault {
  private cached: string | null | undefined;

  constructor(
    private readonly file: string,
    private readonly crypto: Crypto,
  ) {}

  load(): string | null {
    if (this.cached !== undefined) return this.cached;
    this.cached = null;
    if (this.crypto.isEncryptionAvailable()) {
      try {
        this.cached = this.crypto.decryptString(readFileSync(this.file)) || null;
      } catch {
        // no token yet or it was encrypted for another account
      }
    }
    return this.cached;
  }

  save(token: string | null): void {
    this.cached = token;
    if (token && this.crypto.isEncryptionAvailable()) {
      writeAtomic(this.file, this.crypto.encryptString(token));
    } else {
      rmSync(this.file, { force: true });
    }
  }
}
