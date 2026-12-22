import { cleanEntry } from "../main/historyEntry";
import type { TokenVault } from "../main/client";
import { defaults, sanitize } from "@shared/settings";
import { systemLang } from "@shared/i18n";
import { TERMINAL, type HistoryEntry, type Settings } from "@shared/types";

/** What the browser app keeps on the device: settings, the refresh token, the history. All in local storage. */

const SETTINGS_KEY = "xbpm.web.settings";
const TOKEN_KEY = "xbpm.web.token";
const HISTORY_KEY = "xbpm.web.history";

export interface KeyValue {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function read(store: KeyValue, key: string): unknown {
  try {
    return JSON.parse(store.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

function write(store: KeyValue, key: string, value: unknown): void {
  try {
    store.setItem(key, JSON.stringify(value));
  } catch {
    // storage full or blocked: the app keeps working with what it has in memory
  }
}

export class WebSettings {
  private value: Settings;

  constructor(
    private readonly store: KeyValue,
    locale: string,
  ) {
    this.value = sanitize(read(store, SETTINGS_KEY), defaults(systemLang(locale)));
  }

  get(): Settings {
    return { ...this.value, recent: [...this.value.recent], excluded: [...this.value.excluded] };
  }

  update(patch: Partial<Settings>): Settings {
    this.value = sanitize({ ...this.value, ...patch }, this.value);
    write(this.store, SETTINGS_KEY, this.value);
    return this.get();
  }

  used(processId: string): Settings {
    return this.update({ recent: [processId, ...this.value.recent.filter((id) => id !== processId)] });
  }
}

/**
 * The refresh token in local storage. The page is served from XBPM itself under a strict content security policy
 * (scripts of its own origin only), which is the protection a browser offers. Several tabs share the token, so
 * the client renews it under a lock (see `exclusive`).
 */
export class WebVault implements TokenVault {
  constructor(private readonly store: KeyValue) {}

  load(): string | null {
    try {
      return this.store.getItem(TOKEN_KEY) || null;
    } catch {
      return null;
    }
  }

  save(token: string | null): void {
    try {
      if (token) this.store.setItem(TOKEN_KEY, token);
      else this.store.removeItem(TOKEN_KEY);
    } catch {
      // blocked storage: the person signs in again next time
    }
  }
}

/** Runs one renewal at a time across tabs (Web Locks), plain when the browser has none. */
export function exclusive<T>(job: () => Promise<T>): Promise<T> {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  return locks ? locks.request("xbpm-token-renewal", job) : job();
}

export class WebHistory {
  private entries: HistoryEntry[];

  constructor(
    private readonly store: KeyValue,
    private readonly limit: () => number,
  ) {
    const raw = read(store, HISTORY_KEY);
    this.entries = Array.isArray(raw) ? raw.map(cleanEntry).filter((e): e is HistoryEntry => e !== null) : [];
    for (const e of this.entries) if (!TERMINAL.has(e.status) && e.status !== "waiting_human") e.status = "interrupted";
    this.trim();
  }

  list(): HistoryEntry[] {
    return this.entries.map((e) => ({ ...e }));
  }

  save(entry: HistoryEntry): void {
    if (this.limit() <= 0) return;
    const at = this.entries.findIndex((e) => e.id === entry.id);
    if (at >= 0) this.entries[at] = entry;
    else this.entries.unshift(entry);
    this.trim();
    write(this.store, HISTORY_KEY, this.entries);
  }

  remove(id: string): void {
    this.entries = this.entries.filter((e) => e.id !== id);
    write(this.store, HISTORY_KEY, this.entries);
  }

  clear(): void {
    this.entries = [];
    write(this.store, HISTORY_KEY, this.entries);
  }

  trim(): void {
    const max = Math.max(0, this.limit());
    if (this.entries.length > max) {
      this.entries = this.entries.slice(0, max);
      write(this.store, HISTORY_KEY, this.entries);
    }
  }
}
