import { useState } from "react";
import { isStandalone, useInstall } from "./pwa";
import type { T } from "../renderer/src/bridge";

const DISMISS_KEY = "xbpm.installBannerDismissed";

function dismissed(): boolean {
  try {
    return localStorage.getItem(DISMISS_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * A big install prompt for phones: shown on the panel until the app is installed or the person closes it.
 * The same install lives in Settings for everyone else.
 */
export function InstallBanner({ t }: { t: T }) {
  const pwa = useInstall();
  const [hidden, setHidden] = useState(dismissed);
  const [busy, setBusy] = useState(false);
  if (hidden || pwa.installed || isStandalone() || pwa.platform === "desktop") return null;

  const close = () => {
    try {
      localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      /* private mode: the banner just returns next time */
    }
    setHidden(true);
  };

  let body;
  if (pwa.canPrompt) {
    body = (
      <button
        type="button"
        className="primary web-install-go"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void pwa.install().finally(() => setBusy(false));
        }}
      >
        {t("web.install")}
      </button>
    );
  } else if (pwa.platform === "ios-safari") {
    body = (
      <ol className="steps">
        <li>{t("web.iosStep1")}</li>
        <li>{t("web.iosStep2")}</li>
        <li>{t("web.iosStep3")}</li>
      </ol>
    );
  } else if (pwa.platform === "ios-other") {
    body = <p className="note">{t("web.iosOther")}</p>;
  } else {
    body = <p className="muted">{t("web.manual")}</p>;
  }

  return (
    <aside className="web-install-banner" aria-label={t("web.install")}>
      <img src={`${import.meta.env.BASE_URL}icons/maskable-192.png`} alt="" width={48} height={48} />
      <div className="web-install-text">
        <strong>{t("web.installTitle")}</strong>
        {body}
      </div>
      <button type="button" className="web-install-close" aria-label={t("web.installLater")} onClick={close}>
        ×
      </button>
    </aside>
  );
}
