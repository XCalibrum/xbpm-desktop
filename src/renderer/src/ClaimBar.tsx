import { useEffect, useState } from "react";
import type { TaskClaim } from "@shared/types";
import type { T } from "./bridge";

export function holderName(t: T, claim: TaskClaim): string {
  return claim.name || t("claim.someone");
}

function time(iso: string, lang: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString(lang, { hour: "2-digit", minute: "2-digit" });
}

export function claimText(t: T, claim: TaskClaim, lang: string): string {
  return claim.mine ? t("claim.mine", { time: time(claim.since, lang) }) : t("claim.other", { name: holderName(t, claim), time: time(claim.since, lang) });
}

interface Props {
  claim: TaskClaim | null;
  canDecide: boolean;
  /** A free task is offered: the person decides it and is not the only one who can. */
  canTake: boolean;
  busy: boolean;
  lang: string;
  t: T;
  /** `takeFrom` when the task is taken over from another person. */
  onTake: (takeFrom?: string) => void;
  onRelease: () => void;
}

/** "I'll take it" above an open task: who has it and since when, giving it back and taking it over after a question. */
export function ClaimBar({ claim, canDecide, canTake, busy, lang, t, onTake, onRelease }: Props) {
  const [asking, setAsking] = useState(false);
  // the question is about one holder: it closes when the holder changes
  useEffect(() => setAsking(false), [claim?.user_id]);
  if (!claim && !canTake) return null;
  return (
    <div className="claim-bar callout info">
      {claim && <span>{claimText(t, claim, lang)}</span>}
      {!claim && (
        <button type="button" disabled={busy} onClick={() => onTake()}>
          {t("claim.take")}
        </button>
      )}
      {claim?.mine && (
        <button type="button" disabled={busy} onClick={onRelease}>
          {t("claim.release")}
        </button>
      )}
      {claim && !claim.mine && canDecide && !asking && (
        <button type="button" disabled={busy} onClick={() => setAsking(true)}>
          {t("claim.takeOver")}
        </button>
      )}
      {claim && !claim.mine && asking && (
        <>
          <span role="alert">{t("claim.confirm", { name: holderName(t, claim) })}</span>
          <button type="button" className="primary" disabled={busy} onClick={() => onTake(claim.user_id)}>
            {t("claim.takeOver")}
          </button>
          <button type="button" onClick={() => setAsking(false)}>
            {t("claim.cancel")}
          </button>
        </>
      )}
    </div>
  );
}
