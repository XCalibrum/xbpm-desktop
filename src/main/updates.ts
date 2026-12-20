import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, readFileSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";
import updater from "electron-updater";

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

/**
 * True for the app installed with the setup file (it has an uninstaller next to it). The portable ZIP is updated
 * by hand: it must not turn itself into an installed app.
 */
export function installedWithSetup(exePath: string, productName: string): boolean {
  return existsSync(join(dirname(exePath), `Uninstall ${productName}.exe`));
}

/**
 * Checks a setup file against the .sha256 file next to it ("<hex>  name" or just "<hex>").
 * "missing" when there is no checksum file, nothing is verified then.
 */
export function verifySetup(file: string): "ok" | "bad" | "missing" {
  const sumFile = `${file}.sha256`;
  if (!existsSync(sumFile)) return "missing";
  const expected = /[0-9a-f]{64}/i.exec(readFileSync(sumFile, "utf8"))?.[0].toLowerCase();
  if (!expected) return "bad";
  return createHash("sha256").update(readFileSync(file)).digest("hex") === expected ? "ok" : "bad";
}

export type SetupPlan =
  | { kind: "run"; file: string; args: string[] }
  | { kind: "replace"; file: string; target: string }
  | { kind: "open"; file: string }
  | { kind: "unsupported" };

/**
 * What to do with a downloaded file on this system: Windows runs the setup silently, a Linux AppImage replaces the
 * running one (`$APPIMAGE`), macOS opens the DMG or ZIP so the person drags the app to Applications (it is not
 * notarized, so it cannot replace itself).
 */
export function planSetup(file: string, platform: NodeJS.Platform, appImage: string | undefined): SetupPlan {
  const lower = file.toLowerCase();
  if (platform === "win32") return lower.endsWith(".exe") ? { kind: "run", file, args: ["/S"] } : { kind: "unsupported" };
  if (platform === "darwin") return lower.endsWith(".dmg") || lower.endsWith(".zip") ? { kind: "open", file } : { kind: "unsupported" };
  if (platform === "linux") return lower.endsWith(".appimage") && appImage ? { kind: "replace", file, target: appImage } : { kind: "unsupported" };
  return { kind: "unsupported" };
}

/** File extensions the open dialog offers on this system. */
export function setupExtensions(platform: NodeJS.Platform): string[] {
  return platform === "win32" ? ["exe"] : platform === "darwin" ? ["dmg", "zip"] : ["AppImage"];
}

/** Carries a plan out. Returns true when the app should quit now (false: nothing to quit for or it failed). */
export function runSetup(plan: SetupPlan, openPath: (p: string) => Promise<string>): boolean | Promise<boolean> {
  try {
    if (plan.kind === "run") {
      const child = spawn(plan.file, plan.args, { detached: true, stdio: "ignore" });
      child.on("error", () => undefined);
      child.unref();
      return true;
    }
    if (plan.kind === "replace") {
      copyFileSync(plan.file, `${plan.target}.new`);
      chmodSync(`${plan.target}.new`, 0o755);
      renameSync(`${plan.target}.new`, plan.target);
      const child = spawn(plan.target, [], { detached: true, stdio: "ignore" });
      child.on("error", () => undefined);
      child.unref();
      return true;
    }
    if (plan.kind === "open") return openPath(plan.file).then((err) => err === "" && false);
  } catch {
    return false;
  }
  return false;
}

/**
 * New versions from the GitHub releases of the public repository: downloaded in the background, installed when the
 * app quits or right away on request. Errors (no network, no release yet) are silent, the next check tries again.
 */
export class Updates {
  private ready: string | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly changed: () => void) {}

  /** Version waiting to be installed, null when there is none. */
  get downloaded(): string | null {
    return this.ready;
  }

  /** True once the background checks run, that is for an installed app only. */
  get enabled(): boolean {
    return this.timer !== null;
  }

  start(): void {
    const { autoUpdater } = updater;
    autoUpdater.logger = null;
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.allowPrerelease = false;
    autoUpdater.on("update-downloaded", (info) => {
      this.ready = info.version;
      this.changed();
    });
    autoUpdater.on("error", () => undefined);
    const check = () => void autoUpdater.checkForUpdates().catch(() => undefined);
    check();
    this.timer = setInterval(check, CHECK_EVERY_MS);
  }

  /**
   * Asks GitHub right now. "ready": a new version is downloaded (install it with installNow); "latest": nothing new;
   * "unsupported": the portable build or a dev run, which cannot update itself; "error": no network or no release.
   */
  async checkNow(): Promise<"ready" | "latest" | "unsupported" | "error"> {
    if (!this.timer) return "unsupported";
    try {
      const result = await updater.autoUpdater.checkForUpdates();
      if (!result) return "unsupported";
      if (result.isUpdateAvailable) {
        await result.downloadPromise;
        return this.ready ? "ready" : "error";
      }
      return this.ready ? "ready" : "latest";
    } catch {
      return "error";
    }
  }

  installNow(): void {
    if (this.ready) updater.autoUpdater.quitAndInstall(true, true);
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer);
  }
}
