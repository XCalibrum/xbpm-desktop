import { useEffect } from "react";
import { BubbleWindow } from "./BubbleWindow";
import { ChatWindow } from "./ChatWindow";
import { OctopusWindow } from "./OctopusWindow";
import { isSeason, setSeason } from "./Season";
import { setLook } from "./Look";
import { SettingsWindow } from "./SettingsWindow";
import { TasksWindow } from "./TasksWindow";
import { useAppState, useT } from "./bridge";

/**
 * One page, several windows: `#octopus` (transparent, always on top), `#bubble` (next to a selection), `#settings`,
 * `#tasks` and `#chat?agent=<id>` (a chat with one agent).
 */
export function App({ view }: { view: string }) {
  const state = useAppState();
  const t = useT(state?.settings.lang);
  // the season of the XBPM system, unless the person turned the extras off
  const season = state?.settings.seasonEffects === false ? "none" : state?.account?.season;
  useEffect(() => {
    setSeason(isSeason(season) ? season : "none");
  }, [season]);
  const look = state?.account?.look ?? "";
  useEffect(() => {
    setLook(look);
  }, [look]);
  useEffect(() => {
    document.documentElement.lang = state?.settings.lang ?? "pl";
    document.body.dataset.view = view.split("?")[0]!;
    // the page title is the window title (taskbar, Alt+Tab, screen readers)
    // a chat window names its agent itself
    if (view.startsWith("chat?")) return;
    document.title = view === "settings" ? `${t("app.name")}: ${t("settings.title")}` : view === "tasks" ? `${t("app.name")}: ${t("tasks.title")}` : t("app.name");
  }, [state?.settings.lang, view, t]);
  if (!state) return null;
  if (view === "settings") return <SettingsWindow state={state} />;
  if (view === "tasks") return <TasksWindow state={state} />;
  if (view.startsWith("chat?")) return <ChatWindow state={state} view={view} />;
  if (view === "bubble") return <BubbleWindow state={state} />;
  return <OctopusWindow state={state} />;
}
