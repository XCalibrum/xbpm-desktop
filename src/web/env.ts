import type { WebEnv } from "./bridge";

declare const __APP_VERSION__: string;

function permission(): "granted" | "denied" | "default" | "unsupported" {
  return typeof Notification === "undefined" ? "unsupported" : Notification.permission;
}

/** A system notification: the page's own when the browser allows it, through the service worker otherwise (Android). */
function show(title: string, body: string, onClick: () => void): void {
  const icon = `${import.meta.env.BASE_URL}icons/icon-192.png`;
  try {
    const n = new Notification(title, { body, icon });
    n.onclick = () => {
      window.focus();
      onClick();
      n.close();
    };
  } catch {
    void navigator.serviceWorker?.getRegistration().then((reg) => reg?.showNotification(title, { body, icon, data: { hash: "" } }));
  }
}

function pickFiles(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.onchange = () => resolve([...(input.files ?? [])]);
    input.oncancel = () => resolve([]);
    input.click();
  });
}

/** The real page the bridge works on. */
export function browserEnv(): WebEnv {
  return {
    origin: window.location.origin,
    home: `${window.location.origin}${import.meta.env.BASE_URL}`,
    local: window.localStorage,
    session: window.sessionStorage,
    locale: navigator.language || "pl",
    version: __APP_VERSION__,
    fetchFn: (input, init) => fetch(input, init),
    navigate: (url) => window.location.assign(url),
    go: (hash) => {
      window.location.hash = hash;
    },
    open: (url) => void window.open(url, "_blank", "noopener,noreferrer"),
    hasFocus: () => document.hasFocus() && document.visibilityState === "visible",
    copy: (text) => navigator.clipboard.writeText(text),
    pickFiles,
    notifications: {
      permission,
      request: async () => {
        if (typeof Notification !== "undefined") await Notification.requestPermission();
      },
      show,
    },
  };
}
