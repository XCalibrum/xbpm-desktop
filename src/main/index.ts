import { join } from "node:path";
import { app, session } from "electron";
import { DesktopApp } from "./app";
import { appId, registerDevAppId } from "./appId";

/** Entry point: one instance, locked down web contents, then the desktop app. */

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let desktop: DesktopApp | null = null;

  app.on("second-instance", () => desktop?.openSettings());

  app.on("web-contents-created", (_e, contents) => {
    // windows never navigate away and never open other windows (links go to the browser through the main process)
    contents.on("will-navigate", (e) => e.preventDefault());
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
  });

  // the tray app keeps running with every window closed
  app.on("window-all-closed", () => {});

  app.on("before-quit", () => desktop?.shutdown());

  void app.whenReady().then(async () => {
    const resources = app.isPackaged ? join(process.resourcesPath, "resources") : join(__dirname, "../../resources");
    app.setAppUserModelId(appId(join(resources, "icon.ico")));
    registerDevAppId("XBPM (dev)", join(resources, "icon.png"));
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, done) => done(false));
    desktop = new DesktopApp(process.env.ELECTRON_RENDERER_URL, resources);
    await desktop.start();
  });
}
