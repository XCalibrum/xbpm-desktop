import { clipboard, ClipboardItem } from "electron";
import type { Clip } from "./selection";

/**
 * The Electron clipboard as a `Clip`. Items from `clipboard.read()` may read the system clipboard lazily, so every
 * format is read right away into a new item (a format that cannot be read is skipped).
 */
export const electronClip: Clip<ClipboardItem[]> = {
  async snapshot() {
    const items = await clipboard.read();
    if (!items.length) return null;
    const copies = await Promise.all(
      items.map(async (item) => {
        const entries: [string, Blob | Electron.ClipboardBookmark][] = [];
        for (const type of item.types) {
          try {
            entries.push([type, (await item.getType(type as string)) as Blob | Electron.ClipboardBookmark]);
          } catch {
            // format offered but not readable
          }
        }
        return entries.length ? new ClipboardItem(Object.fromEntries(entries)) : null;
      }),
    );
    const kept = copies.filter((c): c is ClipboardItem => c !== null);
    return kept.length ? kept : null;
  },
  restore: (saved) => clipboard.write(saved),
  clear: () => clipboard.clear(),
  readText: () => clipboard.readText(),
};
