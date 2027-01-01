import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createKeyboard, VK, type User32 } from "../keyboard";
import { BUBBLE, IDLE, PANEL, bubbleSize, clampPoint, defaultIdle, panelFromOctopus, panelNearCursor } from "../placement";
import { captureSelection, type Clip } from "../selection";
import { SettingsStore, SystemVault, defaults, sanitize } from "../store";

const dir = () => mkdtempSync(join(tmpdir(), "xbpm-desktop-"));

describe("settings", () => {
  it("checks every field and keeps the rest from defaults", () => {
    const base = defaults("pl");
    const s = sanitize({ lang: "de", shortcut: 5, recent: ["a", 3, "b"], position: { x: 10.4, y: "x" }, server: "https://x" }, base);
    expect(s).toMatchObject({ lang: "pl", shortcut: base.shortcut, recent: ["a", "b"], position: null, server: "https://x" });
  });

  it("survives a damaged file and keeps recent processes first", () => {
    const file = join(dir(), "settings.json");
    writeFileSync(file, "{broken");
    const store = new SettingsStore(file, defaults("en"));
    expect(store.get().lang).toBe("en");
    expect(store.fresh).toBe(false);
    store.used("a");
    store.used("b");
    store.used("a");
    expect(store.get().recent).toEqual(["a", "b"]);
    expect(JSON.parse(readFileSync(file, "utf8")).recent).toEqual(["a", "b"]);
  });

  it("knows the very first start", () => {
    const file = join(dir(), "settings.json");
    expect(new SettingsStore(file, defaults("pl")).fresh).toBe(true);
    new SettingsStore(file, defaults("pl")).update({ autostart: true });
    expect(new SettingsStore(file, defaults("pl")).fresh).toBe(false);
  });

  it("checks the calling mode, the pause and the excluded apps", () => {
    const base = defaults("pl");
    expect(base).toMatchObject({ trigger: "selection", paused: false });
    expect(base.excluded).toContain("keepass.exe");
    const s = sanitize({ trigger: "always", paused: "yes", excluded: ["C:\\Tools\\KeePass.EXE", "keepass.exe", 5, " ", "Teams.exe"] }, base);
    expect(s).toMatchObject({ trigger: "selection", paused: false, excluded: ["keepass.exe", "teams.exe"] });
    expect(sanitize({ trigger: "ctrlRight", excluded: [] }, base)).toMatchObject({ trigger: "ctrlRight", excluded: [] });
    // a file from part 1 has no new fields and gets the defaults
    expect(sanitize({ server: "https://x" }, base).excluded).toEqual(base.excluded);
  });
});

describe("size of the small octopus", () => {
  it("stays in range and scales the window", () => {
    const base = defaults("pl");
    expect(sanitize({ bubbleSize: 5 }, base).bubbleSize).toBe(30);
    expect(sanitize({ bubbleSize: 900 }, base).bubbleSize).toBe(200);
    expect(sanitize({ bubbleSize: "big" }, base).bubbleSize).toBe(100);
    expect(bubbleSize(100)).toEqual(BUBBLE);
    expect(bubbleSize(150)).toEqual({ width: 156, height: 135 });
  });
});

describe("vault", () => {
  const crypto = (available: boolean) => ({
    isEncryptionAvailable: () => available,
    encryptString: (t: string) => Buffer.from(`enc:${t}`),
    decryptString: (b: Buffer) => b.toString().replace(/^enc:/, ""),
  });

  it("keeps the refresh token encrypted by the system", () => {
    const file = join(dir(), "session.bin");
    new SystemVault(file, crypto(true)).save("r1");
    expect(readFileSync(file, "utf8")).toBe("enc:r1");
    expect(new SystemVault(file, crypto(true)).load()).toBe("r1");
    new SystemVault(file, crypto(true)).save(null);
    expect(existsSync(file)).toBe(false);
  });

  it("never writes plain text when the system cannot encrypt", () => {
    const file = join(dir(), "session.bin");
    const vault = new SystemVault(file, crypto(false));
    vault.save("r1");
    expect(vault.load()).toBe("r1");
    expect(existsSync(file)).toBe(false);
  });
});

function fakeUser32(heldFor = 0) {
  const events: string[] = [];
  let polls = 0;
  const u: User32 = {
    GetForegroundWindow: () => "hwnd-1",
    GetClipboardSequenceNumber: () => 1,
    hasClipboardFormat: () => false,
    SetForegroundWindow: () => true,
    IsWindow: (h) => h === "hwnd-1",
    GetAsyncKeyState: (vk) => (vk === VK.MENU && polls++ < heldFor ? 0x8000 : 0),
    keybd_event: (vk, _s, flags) => events.push(`${vk.toString(16)}${flags & 2 ? "↑" : "↓"}`),
    address: (h) => BigInt(String(h).length),
    GetWindowThreadProcessId: (h, pid) => {
      pid[0] = h === "hwnd-1" ? 4242 : 0;
      return h === "hwnd-1" ? 77 : 0;
    },
    threadMenuFlags: (thread) => (thread === 77 ? menuFlags : 0),
    processPath: (pid) => (pid === 4242 ? "C:\\Program Files\\KeePass\\KeePass.exe" : ""),
  };
  let menuFlags = 0;
  return { u, events, menu: (flags: number) => (menuFlags = flags) };
}

describe("keyboard", () => {
  it("waits until the shortcut keys are released, then presses Ctrl+C", async () => {
    const { u, events } = fakeUser32(3);
    await createKeyboard(u, { step: 1 }).copy();
    expect(events).toEqual(["11↓", "43↓", "43↑", "11↑"]);
  });

  it("lifts keys still held after the limit", async () => {
    const { u, events } = fakeUser32(1000);
    await createKeyboard(u, { step: 1, releaseMs: 5 }).paste();
    expect(events).toEqual(["12↑", "11↓", "56↓", "56↑", "11↑"]);
  });

  it("brings back only a window that still exists", () => {
    const { u } = fakeUser32();
    const kb = createKeyboard(u);
    expect(kb.focus("hwnd-1")).toBe(true);
    expect(kb.focus("closed")).toBe(false);
  });

  it("names the program of a window and sees its context menu", () => {
    const { u, menu } = fakeUser32();
    const kb = createKeyboard(u);
    expect(kb.appOf("hwnd-1")).toEqual({ pid: 4242, exe: "C:\\Program Files\\KeePass\\KeePass.exe" });
    expect(kb.appOf("gone")).toEqual({ pid: 0, exe: "" });
    expect(kb.menuOpen("hwnd-1")).toBe(false);
    menu(0x10);
    expect(kb.menuOpen("hwnd-1")).toBe(true);
    expect(kb.menuOpen("gone")).toBe(false);
  });

  it("compares windows by handle value and presses Escape after the keys are released", async () => {
    const { u, events } = fakeUser32(2);
    const kb = createKeyboard(u, { step: 1 });
    expect(kb.same("hwnd-1", "hwnd-2")).toBe(true); // same length, so the same fake address
    expect(kb.same("hwnd-1", "other")).toBe(false);
    expect(kb.same(null, "hwnd-1")).toBe(false);
    await kb.escape();
    expect(events).toEqual(["1b↓", "1b↑"]);
  });
});

describe("selection", () => {
  function clip(initial: string[] | null, copied: string) {
    let content: string[] | null = initial;
    const c: Clip<string[]> & { content: () => string[] | null } = {
      snapshot: async () => (content ? [...content] : null),
      restore: async (s) => {
        content = s;
      },
      clear: () => {
        content = null;
      },
      readText: async () => content?.[0] ?? "",
      content: () => content,
    };
    const keyboard = {
      foreground: () => null,
      focus: () => true,
      same: () => false,
      appOf: () => ({ pid: 0, exe: "" }),
      menuOpen: () => false,
      escape: async () => {},
      paste: async () => {},
      pasteHeld: async () => {},
      clipboardSequence: () => 0,
      clipboardConcealed: () => false,
      copy: vi.fn(async () => {
        if (copied) setTimeout(() => (content = [copied]), 5);
      }),
    };
    return { c, keyboard };
  }

  it("reads the selection and puts the old clipboard back", async () => {
    const { c, keyboard } = clip(["old", "<b>old</b>"], "selected");
    expect(await captureSelection(keyboard, c, { step: 2 })).toBe("selected");
    expect(c.content()).toEqual(["old", "<b>old</b>"]);
  });

  it("returns empty text when nothing is selected and leaves an empty clipboard empty", async () => {
    const { c, keyboard } = clip(null, "");
    expect(await captureSelection(keyboard, c, { waitMs: 10, step: 2 })).toBe("");
    expect(c.content()).toBeNull();
  });
});

describe("placement", () => {
  const work = { x: 0, y: 0, width: 1920, height: 1040 };

  it("starts bottom right and stays on screen", () => {
    const p = defaultIdle(work);
    expect(p.x + IDLE.width).toBeLessThanOrEqual(1920);
    expect(p.y + IDLE.height).toBeLessThanOrEqual(1040);
    expect(clampPoint({ x: 5000, y: -40 }, IDLE, work)).toEqual({ x: 1920 - IDLE.width, y: 0 });
  });

  it("opens the panel next to the pointer and flips at the screen edge", () => {
    expect(panelNearCursor({ x: 100, y: 100 }, work)).toMatchObject({ x: 112, y: 112 });
    const edge = panelNearCursor({ x: 1900, y: 1000 }, work);
    expect(edge.x + PANEL.width).toBeLessThanOrEqual(1900);
    expect(edge.y + PANEL.height).toBeLessThanOrEqual(1000);
  });

  it("grows the panel from the octopus towards the middle", () => {
    const octo = { ...defaultIdle(work), ...IDLE };
    const panel = panelFromOctopus(octo, work);
    expect(panel.x + panel.width).toBe(octo.x + octo.width);
    expect(panel.y + panel.height).toBe(octo.y + octo.height);
  });
});
