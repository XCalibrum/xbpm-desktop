import type { AppState } from "@shared/types";
import { Octopus } from "./Octopus";
import { bridge, useT } from "./bridge";

/**
 * The small octopus next to a selection. Its window never takes the focus (the app in front keeps the selection),
 * so it reacts to the mouse only.
 */
export function BubbleWindow({ state }: { state: AppState }) {
  const t = useT(state.settings.lang);
  return (
    <button type="button" className="bubble" aria-label={t("bubble.label")} title={t("bubble.label")} onClick={() => bridge().bubbleClick()}>
      <Octopus mood="happy" />
    </button>
  );
}
