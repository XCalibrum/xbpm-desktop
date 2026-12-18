import { existsSync } from "node:fs";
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

  installNow(): void {
    if (this.ready) updater.autoUpdater.quitAndInstall(true, true);
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer);
  }
}
