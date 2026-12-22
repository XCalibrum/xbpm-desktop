import { useEffect, useState, type ReactNode } from "react";
import { useAppState, useT } from "../renderer/src/bridge";
import { InstallBanner } from "./InstallBanner";

/** The screen asked for in the address (`#tasks`, `#settings`, `#chat?agent=…`), the panel when empty. */
function useView(): string {
  const [view, setView] = useState(() => window.location.hash.slice(1));
  useEffect(() => {
    const on = () => setView(window.location.hash.slice(1));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return view;
}

/**
 * The only chrome the browser app adds to the desktop windows: a way back from the screens that are separate
 * windows on the desktop (settings, chat), and the offline notice.
 */
export function WebChrome({ render }: { render: (view: string) => ReactNode }) {
  const view = useView();
  const state = useAppState();
  const t = useT(state?.settings.lang);
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);
  const back = view === "settings" || view.startsWith("chat?");
  return (
    <>
      {!online && (
        <p className="web-offline" role="status">
          {t("web.offline")}
        </p>
      )}
      {back && (
        <button type="button" className="web-back" onClick={() => (window.location.hash = "")}>
          ← {t("web.back")}
        </button>
      )}
      {render(view)}
      {view === "" && <InstallBanner t={t} />}
    </>
  );
}
