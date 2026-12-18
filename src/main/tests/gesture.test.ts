import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { installedWithSetup } from "../updates";
import { unpacked } from "../workerPath";

vi.mock("electron-updater", () => ({ default: { autoUpdater: {} } }));
import { cleanExcluded, isExcluded, normalizeApp } from "@shared/apps";
import { GestureReader, bubbleGone, type MouseEvt } from "../gesture";

const ev = (kind: MouseEvt["kind"], x: number, y: number, t: number, more: Partial<MouseEvt> = {}): MouseEvt => ({
  kind,
  button: kind === "move" ? null : "left",
  x,
  y,
  t,
  ctrl: false,
  ibeam: false,
  ...more,
});

const feed = (reader: GestureReader, events: MouseEvt[]) => events.map((e) => reader.feed(e)).filter(Boolean);

describe("gestures", () => {
  it("reads a left drag as a selection and remembers if it started over text", () => {
    const r = new GestureReader("selection", { doubleClickMs: 500 });
    expect(feed(r, [ev("down", 10, 10, 0, { ibeam: true }), ev("move", 60, 12, 50), ev("up", 80, 12, 100)])).toEqual([
      { kind: "select", x: 80, y: 12, overText: true },
    ]);
    // a short wobble is a click, not a selection
    expect(feed(r, [ev("down", 200, 200, 1000), ev("up", 203, 201, 1080)])).toEqual([]);
  });

  it("reads a double click as a selection, but not two slow or distant clicks", () => {
    const r = new GestureReader("selection", { doubleClickMs: 500 });
    const click = (x: number, t: number) => [ev("down", x, 50, t), ev("up", x, 50, t + 40)];
    expect(feed(r, [...click(100, 0), ...click(101, 200)])).toHaveLength(1);
    expect(feed(r, [...click(100, 5000), ...click(100, 5800)])).toEqual([]);
    expect(feed(r, [...click(100, 9000), ...click(160, 9200)])).toEqual([]);
  });

  it("reads Ctrl with the right button only in its mode", () => {
    const right = (ctrl: boolean) => [ev("down", 5, 5, 0, { button: "right", ctrl }), ev("up", 5, 5, 30, { button: "right", ctrl })];
    const ctrlRight = new GestureReader("ctrlRight", { doubleClickMs: 500 });
    expect(feed(ctrlRight, right(true))).toEqual([{ kind: "ctrlRight", x: 5, y: 5, overText: false }]);
    expect(feed(ctrlRight, right(false))).toEqual([]);
    // drags do not count in this mode
    expect(feed(ctrlRight, [ev("down", 0, 0, 100), ev("up", 90, 0, 200)])).toEqual([]);
    const selection = new GestureReader("selection", { doubleClickMs: 500 });
    expect(feed(selection, right(true))).toEqual([]);
  });

  it("ignores everything in shortcut mode and forgets a half gesture when the mode changes", () => {
    const r = new GestureReader("shortcut", { doubleClickMs: 500 });
    expect(feed(r, [ev("down", 0, 0, 0), ev("up", 90, 0, 100)])).toEqual([]);
    r.setTrigger("selection");
    r.feed(ev("down", 0, 0, 200));
    r.setTrigger("selection");
    expect(r.feed(ev("up", 90, 0, 300))).toBeNull();
  });

  it("hides the small octopus on a click outside it or when the pointer goes far", () => {
    const bubble = { x: 100, y: 100, width: 46, height: 46 };
    const anchor = { x: 90, y: 90 };
    expect(bubbleGone(ev("down", 120, 120, 0), bubble, anchor)).toBe(false);
    expect(bubbleGone(ev("down", 10, 10, 0), bubble, anchor)).toBe(true);
    expect(bubbleGone(ev("move", 150, 150, 0), bubble, anchor)).toBe(false);
    expect(bubbleGone(ev("move", 400, 90, 0), bubble, anchor)).toBe(true);
    expect(bubbleGone(ev("up", 10, 10, 0), bubble, anchor)).toBe(false);
  });
});

describe("packaged files", () => {
  it("starts workers from the unpacked folder of the installed app", () => {
    expect(unpacked("C:\\Apps\\XBPM\\resources\\app.asar\\out\\main\\uia.worker-1.js")).toBe(
      "C:\\Apps\\XBPM\\resources\\app.asar.unpacked\\out\\main\\uia.worker-1.js",
    );
    expect(unpacked("C:/dev/xbpm-desktop/out/main/uia.worker-1.js")).toBe("C:/dev/xbpm-desktop/out/main/uia.worker-1.js");
  });

  it("updates only the app installed with the setup file", () => {
    const dir = mkdtempSync(join(tmpdir(), "xbpm-setup-"));
    const exe = join(dir, "XBPM Desktop.exe");
    expect(installedWithSetup(exe, "XBPM Desktop")).toBe(false);
    writeFileSync(join(dir, "Uninstall XBPM Desktop.exe"), "");
    expect(installedWithSetup(exe, "XBPM Desktop")).toBe(true);
  });
});

describe("excluded apps", () => {
  it("compares program names without folder and case", () => {
    expect(normalizeApp("  C:\\Tools\\KeePass.EXE ")).toBe("keepass.exe");
    expect(normalizeApp("/usr/bin/foo")).toBe("foo");
    expect(normalizeApp("...")).toBe("");
    expect(normalizeApp("x".repeat(101))).toBe("");
    expect(isExcluded("C:\\Program Files\\KeePass\\KeePass.exe", ["keepass.exe"])).toBe(true);
    expect(isExcluded("C:\\Windows\\notepad.exe", ["keepass.exe"])).toBe(false);
    expect(isExcluded("", ["keepass.exe"])).toBe(false);
  });

  it("keeps a clean list without repeats and with a limit", () => {
    expect(cleanExcluded(["A.exe", "a.EXE", 3, "", "b.exe"])).toEqual(["a.exe", "b.exe"]);
    expect(cleanExcluded(Array.from({ length: 60 }, (_, i) => `app${i}.exe`))).toHaveLength(40);
  });
});
