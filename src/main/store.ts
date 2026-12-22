import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { defaults, sanitize } from "@shared/settings";
import type { Settings } from "@shared/types";
import type { TokenVault } from "./client";

/** Writes through a temporary file, so a crash never leaves half a file. */
export function writeAtomic(file: string, data: string | Buffer): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, data);
  renameSync(tmp, file);
}

export { defaults, sanitize };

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
