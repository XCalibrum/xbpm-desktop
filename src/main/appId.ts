import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { app } from "electron";

let devId: string | null = null;

/**
 * The Windows AppUserModelID: groups the task bar button and names the app on notifications.
 * Windows keeps the first icon it saw for an id, even across Explorer restarts. A dev run has no installer shortcut
 * to correct it, so its id carries a hash of the icon: a new icon gets a new id and shows up right away.
 */
export function appId(iconFile?: string): string {
  if (app.isPackaged) return "com.calibrum.xbpm.desktop";
  if (!devId) {
    let tag = "0";
    try {
      if (iconFile) tag = createHash("sha1").update(readFileSync(iconFile)).digest("hex").slice(0, 8);
    } catch {
      // no icon: the plain dev id
    }
    devId = `com.calibrum.xbpm.desktop.dev.${tag}`;
  }
  return devId;
}

/**
 * The installer's Start menu shortcut tells Windows the name and icon behind the packaged app's id.
 * A dev run has no shortcut, so without this Windows shows electron.exe's name and logo on notifications.
 */
export function registerDevAppId(name: string, iconPng: string): void {
  if (app.isPackaged || process.platform !== "win32") return;
  const key = `HKCU\\Software\\Classes\\AppUserModelId\\${appId()}`;
  try {
    execFileSync("reg", ["add", key, "/v", "DisplayName", "/t", "REG_SZ", "/d", name, "/f"], { windowsHide: true, stdio: "ignore" });
    execFileSync("reg", ["add", key, "/v", "IconUri", "/t", "REG_SZ", "/d", iconPng, "/f"], { windowsHide: true, stdio: "ignore" });
  } catch {
    // only cosmetics of a dev run
  }
}
