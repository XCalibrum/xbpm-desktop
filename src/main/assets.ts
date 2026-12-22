import { isLocalHost } from "./server";

/** Images of a task are shown only after the main process fetched and checked them. */
export const MAX_ASSET_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/bmp"]);
const XBPM_FILE = /^\/api\/ext\/v1\/files\/[0-9a-f-]{32,36}$/i;
const PUBLIC_IMAGE = /^\/api\/images\/[0-9a-f-]{32,36}\/file$/i;
const DATA_IMAGE = /^data:image\/(png|jpeg|gif|webp|bmp);base64,[A-Za-z0-9+/]+=*$/i;

/** Where an image address in a task comes from and how it may be fetched. */
export type AssetPlan =
  | { kind: "xbpm"; path: string }
  | { kind: "public"; url: string }
  | { kind: "inline"; src: string };

/**
 * The only addresses fetched: a file of XBPM (with the token), a public picture of XBPM or of any https site
 * outside the local network (no credentials at all), and a small inline picture. Everything else is dropped.
 */
export function planAsset(src: string, serverOrigin: string): AssetPlan | null {
  const text = src.trim();
  if (DATA_IMAGE.test(text) && text.length <= MAX_ASSET_BYTES * 1.4) return { kind: "inline", src: text };
  let url: URL;
  try {
    url = new URL(text, serverOrigin);
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  if (url.origin === serverOrigin) {
    if (XBPM_FILE.test(url.pathname) && !url.search) return { kind: "xbpm", path: url.pathname };
    if (PUBLIC_IMAGE.test(url.pathname)) return { kind: "public", url: url.href };
    return null;
  }
  if (url.protocol === "https:" && !isLocalHost(url.hostname)) return { kind: "public", url: url.href };
  return null;
}

export function isImageType(type: string): boolean {
  return IMAGE_TYPES.has(type.toLowerCase());
}

export function toDataUri(type: string, bytes: Uint8Array): string {
  // btoa exists in Node and in the browser (the browser app shares this file)
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${type};base64,${btoa(binary)}`;
}
