import { useState } from "react";
import { CLIP_LIMITS, type ClipState } from "@shared/types";
import { bridge, type T } from "./bridge";
import { Icon, IconButton } from "./Icons";

/** The picture of the add-on: two sheets behind a clipboard, numbered in the order they go out. */
export function ClipArt() {
  return (
    <svg className="clip-art" viewBox="0 0 40 40" aria-hidden>
      <rect x="4" y="9" width="21" height="26" rx="4" fill="#7fb2ff" transform="rotate(-9 14 22)" />
      <rect x="11" y="6" width="23" height="29" rx="4" fill="#36c5b8" />
      <rect x="17" y="3" width="11" height="7" rx="2.5" fill="#f5c451" />
      <path d="M16 17h13M16 23h13M16 29h8" stroke="#032a26" strokeWidth="2.6" strokeLinecap="round" />
    </svg>
  );
}

function summary(clip: ClipState, t: T): string {
  if (clip.auto) return clip.next < clip.items.length ? t("clip.left", { count: clip.items.length - clip.next }) : t("clip.auto");
  if (clip.mode === "paste") return t("clip.left", { count: clip.items.length - clip.next });
  if (clip.mode === "collect" || clip.items.length) return t("clip.count", { count: clip.items.length });
  return t("clip.paste");
}

/** The entry of the add-on on the list of processes. */
export function ClipTile({ clip, t, onOpen }: { clip: ClipState; t: T; onOpen: () => void }) {
  return (
    <div role="group" aria-label={t("clip.addons")}>
      <button type="button" className="addon" onClick={onOpen}>
        <ClipArt />
        <span className="text">
          <span className="name">{t("clip.title")}</span>
          <span className="sub">{summary(clip, t)}</span>
        </span>
        {clip.mode !== "off" && <span className={`dot ${clip.mode === "paste" ? "succeeded" : "running"}`} aria-hidden />}
      </button>
    </div>
  );
}

export function ClipView({ clip, t, onBack }: { clip: ClipState; t: T; onBack: () => void }) {
  const [busy, setBusy] = useState(false);
  const count = clip.items.length;
  // the items are marked as pasted and next while they go out
  const going = clip.mode === "paste" || Boolean(clip.auto);
  const status = clip.auto
    ? clip.next >= count && count > 0
      ? t("clip.autoDone")
      : clip.next > 0
        ? t("clip.pasting", { number: clip.next + 1, count })
        : t("clip.autoOn")
    : clip.mode === "collect"
      ? t("clip.collecting")
      : clip.mode === "paste"
        ? t("clip.pasting", { number: clip.next + 1, count })
        : t("clip.intro");
  const paste = async () => {
    setBusy(!(await bridge().clipQueue({ kind: "paste" })));
  };
  return (
    <section className="clip" aria-label={t("clip.title")}>
      <div className="title">
        <ClipArt />
        <h2>{t("clip.title")}</h2>
      </div>
      <label className="check">
        <input type="checkbox" checked={Boolean(clip.auto)} onChange={(e) => void bridge().saveSettings({ clipAuto: e.target.checked })} />
        {t("clip.auto")}
      </label>
      <p className={clip.mode === "off" ? "muted" : "note"} aria-live="polite">
        {status}
      </p>
      <div className="actions" hidden={clip.auto}>
        {clip.mode === "off" ? (
          <button type="button" className={count ? undefined : "primary"} onClick={() => void bridge().clipQueue({ kind: "collect" })}>
            <Icon name="play" /> {t("clip.collect")}
          </button>
        ) : (
          <button type="button" onClick={() => void bridge().clipQueue({ kind: "stop" })}>
            <Icon name="stop" /> {t("clip.stop")}
          </button>
        )}
        {count > 0 && clip.mode !== "paste" && (
          <button type="button" className="primary" onClick={() => void paste()}>
            <Icon name="paste" /> {t("clip.paste")}
          </button>
        )}
      </div>
      {(clip.auto ? clip.busy : busy) && (
        <p className="error" role="alert">
          {t("clip.busy")}
        </p>
      )}
      {count === 0 && <p className="muted">{t("clip.empty")}</p>}
      <ol>
        {clip.items.map((item, i) => (
          <li key={item.id} className={!going ? undefined : i < clip.next ? "pasted" : i === clip.next ? "next" : undefined}>
            <span className="number">{i + 1}</span>
            <span className="text">
              <span className="preview">{item.preview}</span>
              {item.length > CLIP_LIMITS.preview && <small>{t("clip.length", { count: item.length })}</small>}
            </span>
            <IconButton
              icon="close"
              label={t("clip.remove", { number: i + 1 })}
              onClick={() => void bridge().clipQueue({ kind: "remove", id: item.id })}
            />
          </li>
        ))}
      </ol>
      {clip.skipped > 0 && <p className="note">{t("clip.skipped", { count: clip.skipped })}</p>}
      <p className="privacy">{t("clip.privacy", { items: CLIP_LIMITS.items })}</p>
      <div className="actions">
        {count > 0 && <IconButton icon="trash" label={t("clip.clear")} onClick={() => void bridge().clipQueue({ kind: "clear" })} />}
        <span className="spacer" />
        <IconButton icon="back" label={t("panel.back")} onClick={onBack} />
      </div>
    </section>
  );
}
