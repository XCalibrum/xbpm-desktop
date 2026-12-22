import { useState } from "react";
import type { AppState } from "@shared/types";
import { isStandalone, useInstall } from "../../web/pwa";
import { bridge, useT } from "./bridge";

/** Settings that exist only in the browser app: notifications on this device and installing the app (PWA). */
export function WebExtras({ state }: { state: AppState }) {
  const t = useT(state.settings.lang);
  const pwa = useInstall();
  const [done, setDone] = useState(false);
  const permission = window.xbpmWeb?.notificationPermission() ?? "unsupported";

  let install;
  if (pwa.installed || done || isStandalone()) {
    install = <p role="status">{t("web.installed")}</p>;
  } else if (pwa.canPrompt) {
    install = (
      <button type="button" className="primary" onClick={() => void pwa.install().then(setDone)}>
        {t("web.install")}
      </button>
    );
  } else if (pwa.platform === "ios-safari") {
    install = (
      <ol className="steps">
        <li>{t("web.iosStep1")}</li>
        <li>{t("web.iosStep2")}</li>
        <li>{t("web.iosStep3")}</li>
      </ol>
    );
  } else if (pwa.platform === "ios-other") {
    install = <p className="note">{t("web.iosOther")}</p>;
  } else {
    install = <p className="muted">{t("web.manual")}</p>;
  }

  return (
    <>
      <section aria-labelledby="s-web-install">
        <h2 id="s-web-install">{t("web.install")}</h2>
        <div className="install">
          <img src={`${import.meta.env.BASE_URL}icons/maskable-192.png`} alt="" width={56} height={56} />
          <small>{t("web.installHelp")}</small>
        </div>
        {install}
      </section>
      {permission !== "unsupported" && (
        <section aria-labelledby="s-web-notify">
          <h2 id="s-web-notify">{t("web.notifications")}</h2>
          <label className="check">
            <input
              type="checkbox"
              checked={state.settings.taskNotify && permission === "granted"}
              disabled={permission === "denied"}
              onChange={(e) => void bridge().saveSettings({ taskNotify: e.target.checked })}
            />
            {t("settings.taskNotify")}
          </label>
          <small>{t(permission === "denied" ? "web.notificationsDenied" : "web.notificationsHelp")}</small>
        </section>
      )}
    </>
  );
}

