import { useEffect } from "react";
import { OctopusWindow } from "./OctopusWindow";
import { SettingsWindow } from "./SettingsWindow";
import { useAppState, useT } from "./bridge";

/** One page, two windows: `#octopus` (transparent, always on top) and `#settings`. */
export function App({ view }: { view: string }) {
  const state = useAppState();
  const t = useT(state?.settings.lang);
  useEffect(() => {
    document.documentElement.lang = state?.settings.lang ?? "pl";
    document.body.dataset.view = view;
    // the page title is the window title (taskbar, Alt+Tab, screen readers)
    document.title = view === "settings" ? `${t("app.name")}: ${t("settings.title")}` : t("app.name");
  }, [state?.settings.lang, view, t]);
  if (!state) return null;
  return view === "settings" ? <SettingsWindow state={state} /> : <OctopusWindow state={state} />;
}
