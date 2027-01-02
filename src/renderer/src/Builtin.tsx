import type { ClipState } from "@shared/types";
import type { T } from "./bridge";
import { ClipTile } from "./ClipQueue";
import { Icon } from "./Icons";

const TILE = {
  record: { name: "record.open", help: "record.openHelp", icon: "record" },
  saved: { name: "saved.open", help: "saved.openHelp", icon: "play" },
  test: { name: "auto.open", help: "auto.openHelp", icon: "flask" },
} as const;

/** What the application does on its own, without a process of XBPM. */
export function BuiltinView({ clip, tests, t, onOpen }: { clip?: ClipState; tests: boolean; t: T; onOpen: (kind: "clip" | "record" | "saved" | "test") => void }) {
  return (
    <div className="builtin">
      {clip && <ClipTile clip={clip} t={t} onOpen={() => onOpen("clip")} />}
      {tests &&
        (["record", "saved", "test"] as const).map((kind) => (
          <button key={kind} type="button" className="addon" onClick={() => onOpen(kind)}>
            <Icon name={TILE[kind].icon} />
            <span className="text">
              <span className="name">{t(TILE[kind].name)}</span>
              <span className="sub">{t(TILE[kind].help)}</span>
            </span>
          </button>
        ))}
    </div>
  );
}
