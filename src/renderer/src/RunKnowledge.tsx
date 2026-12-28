import { useEffect, useState } from "react";
import type { RunKnowledge as Knowledge } from "@shared/types";
import { bridge, type T } from "./bridge";

const Item = ({ title, url, detail }: { title: string; url: string | null; detail?: string }) => (
  <li>
    {url ? (
      <a href={url} target="_blank" rel="noreferrer noopener">
        {title}
      </a>
    ) : (
      title
    )}
    {detail && <span className="muted"> {detail}</span>}
  </li>
);

/** What knowledge a result came from and what it is related to. Nothing is drawn without it, or on an older XBPM. */
export function RunKnowledge({ runId, t }: { runId: string; t: T }) {
  const [found, setFound] = useState<Knowledge | null>(null);
  useEffect(() => {
    let alive = true;
    setFound(null);
    bridge()
      .runKnowledge(runId)
      .then(
        (k) => alive && setFound(k),
        () => undefined,
      );
    return () => {
      alive = false;
    };
  }, [runId]);
  // the run pinned to a source: what matters is the source
  const itself = found?.relations.filter((r) => r.kind === "process_run" && r.url?.endsWith(`/runs/${runId}`)) ?? [];
  const related = found?.relations.filter((r) => !itself.includes(r)) ?? [];
  if (!found || found.documents.length + found.relations.length === 0) return null;
  return (
    <details className="knowledge">
      <summary>
        {t("panel.knowledge")} ({found.documents.length + found.relations.length})
      </summary>
      <ul aria-label={t("panel.knowledge")}>
        {found.documents.map((d) => (
          <Item key={d.url} title={d.title} url={d.url} detail={d.source} />
        ))}
        {itself.map((r, n) => (
          <Item key={`i${n}`} title={t("panel.knowledgePinned", { name: r.source })} url={null} />
        ))}
        {related.map((r, n) => (
          <Item key={`r${n}`} title={r.title} url={r.url} detail={r.note} />
        ))}
      </ul>
    </details>
  );
}
