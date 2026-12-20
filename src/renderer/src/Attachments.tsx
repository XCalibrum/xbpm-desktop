import { useCallback, useEffect, useRef, useState } from "react";
import { MAX_ATTACHMENTS, MAX_ATTACHMENT_BYTES } from "@shared/types";
import { bridge, errorText, type T } from "./bridge";

/** A file attached to the prompt. It is uploaded to XBPM as soon as it is added, so problems show at once. */
export interface Attached {
  key: string;
  name: string;
  size: number;
  type: string;
  status: "uploading" | "ready" | "error";
  /** Id of the file in XBPM, once uploaded. */
  id?: string;
  error?: string;
  /** Small picture of an image. */
  preview?: string;
}

let counter = 0;

/** Bytes of a file (`arrayBuffer` where the page has it, a reader elsewhere). */
async function readBytes(file: File): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === "function") return new Uint8Array(await file.arrayBuffer());
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(file);
  });
}

/** Screenshots pasted from the clipboard arrive as `image.png`: a name with the time says more. */
export function niceName(file: { name: string; type: string }, label: string, now = new Date()): string {
  const generic = !file.name || /^image\.(png|jpe?g|gif|webp|bmp)$/i.test(file.name);
  if (!generic) return file.name;
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
  const ext = file.type.split("/")[1]?.replace("jpeg", "jpg") || "png";
  return `${label} ${stamp}.${ext}`;
}

export function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Files pasted into the prompt (Ctrl+V of a picture or of files copied in the file manager). */
export function useAttachments(t: T, enabled: boolean) {
  const [items, setItems] = useState<Attached[]>([]);
  const [problem, setProblem] = useState("");
  const live = useRef(items);
  live.current = items;

  useEffect(
    () => () => {
      for (const a of live.current) if (a.preview?.startsWith("blob:")) URL.revokeObjectURL(a.preview);
    },
    [],
  );

  const patch = useCallback((key: string, change: Partial<Attached>) => setItems((list) => list.map((a) => (a.key === key ? { ...a, ...change } : a))), []);

  const add = useCallback(
    async (files: File[]) => {
      if (!enabled) return;
      setProblem("");
      for (const file of files) {
        if (live.current.length >= MAX_ATTACHMENTS) {
          setProblem(t("panel.attachTooMany", { max: MAX_ATTACHMENTS }));
          break;
        }
        const name = niceName(file, t("panel.attachPasted"));
        const key = `a${++counter}`;
        const preview = file.type.startsWith("image/") && typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : undefined;
        const base: Attached = { key, name, size: file.size, type: file.type, status: "uploading", ...(preview ? { preview } : {}) };
        if (file.size > MAX_ATTACHMENT_BYTES) {
          setItems((l) => [...l, { ...base, status: "error", error: errorText(t, { code: "fileTooBig", params: { max: String(MAX_ATTACHMENT_BYTES / 1024 / 1024) } }) }]);
          continue;
        }
        setItems((l) => [...l, base]);
        live.current = [...live.current, base];
        try {
          const data = await readBytes(file);
          const r = await bridge().upload({ name, type: file.type, data });
          if (r.ok) patch(key, { status: "ready", id: r.value.id });
          else patch(key, { status: "error", error: errorText(t, r.error) });
        } catch {
          patch(key, { status: "error", error: errorText(t, { code: "fileEmpty" }) });
        }
      }
    },
    [enabled, patch, t],
  );

  /** The system dialog files: bytes come from the main process (null when too big). */
  const pick = useCallback(async () => {
    const picked = await bridge().pickFiles();
    const ok = picked.filter((f) => f.data !== null).map((f) => new File([f.data as unknown as ArrayBuffer], f.name, { type: f.type }));
    const tooBig = picked.filter((f) => f.data === null);
    if (tooBig.length) {
      setItems((l) => [
        ...l,
        ...tooBig.map((f): Attached => ({ key: `a${++counter}`, name: f.name, size: f.size, type: f.type, status: "error", error: errorText(t, { code: f.size === 0 ? "fileEmpty" : "fileTooBig", params: { max: String(MAX_ATTACHMENT_BYTES / 1024 / 1024) } }) })),
      ]);
    }
    if (ok.length) await add(ok);
  }, [add, t]);

  const remove = useCallback((key: string) => {
    setItems((list) => {
      const gone = list.find((a) => a.key === key);
      if (gone?.preview?.startsWith("blob:")) URL.revokeObjectURL(gone.preview);
      return list.filter((a) => a.key !== key);
    });
  }, []);

  const clear = useCallback(() => setItems([]), []);

  return {
    items,
    problem,
    add,
    pick,
    remove,
    clear,
    uploading: items.some((a) => a.status === "uploading"),
    ids: items.filter((a) => a.status === "ready" && a.id).map((a) => a.id as string),
  };
}

/** What a paste or a drop carries as files (a screenshot, or files copied in the file manager). */
export function filesOf(data: DataTransfer | null): File[] {
  if (!data) return [];
  const direct = Array.from(data.files ?? []);
  if (direct.length) return direct;
  return Array.from(data.items ?? [])
    .filter((i) => i.kind === "file")
    .map((i) => i.getAsFile())
    .filter((f): f is File => f !== null);
}

export function AttachmentBar({ items, onRemove, t }: { items: Attached[]; onRemove: (key: string) => void; t: T }) {
  if (!items.length) return null;
  return (
    <ul className="attachments" aria-label={t("panel.attach")} style={{ listStyle: "none", margin: 0, padding: 0 }}>
      {items.map((a) => (
        <li key={a.key} className={a.status === "error" ? "att error" : "att"} title={a.error ?? `${a.name} (${sizeLabel(a.size)})`}>
          {a.preview && <img src={a.preview} alt="" />}
          <span className="att-name">{a.name}</span>
          <span className="muted">{a.status === "uploading" ? t("panel.attachUploading") : a.status === "error" ? a.error : sizeLabel(a.size)}</span>
          <button type="button" className="att-x" aria-label={t("panel.attachRemove", { name: a.name })} onClick={() => onRemove(a.key)}>
            ×
          </button>
        </li>
      ))}
    </ul>
  );
}
