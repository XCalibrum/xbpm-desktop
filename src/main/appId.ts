import { execFileSync } from "node:child_process";
import { app } from "electron";

/** The Windows AppUserModelID: groups the task bar button and names the app on notifications. Dev runs get their own. */
export function appId(): string {
  return app.isPackaged ? "com.calibrum.xbpm.desktop" : "com.calibrum.xbpm.desktop.dev";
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
