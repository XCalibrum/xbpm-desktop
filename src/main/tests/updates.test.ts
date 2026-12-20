import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { planSetup, runSetup, setupExtensions, verifySetup } from "../updates";

const dir = () => mkdtempSync(join(tmpdir(), "xbpm-updates-"));
const sum = (text: string) => createHash("sha256").update(text).digest("hex");

describe("verifySetup", () => {
  it("is missing without a checksum file", () => {
    const file = join(dir(), "Setup.exe");
    writeFileSync(file, "x");
    expect(verifySetup(file)).toBe("missing");
  });

  it("accepts a matching sum in both file formats and rejects the rest", () => {
    const d = dir();
    const file = join(d, "Setup.exe");
    writeFileSync(file, "payload");
    writeFileSync(`${file}.sha256`, `${sum("payload").toUpperCase()}  Setup.exe\n`);
    expect(verifySetup(file)).toBe("ok");
    writeFileSync(`${file}.sha256`, sum("payload"));
    expect(verifySetup(file)).toBe("ok");
    writeFileSync(`${file}.sha256`, sum("other"));
    expect(verifySetup(file)).toBe("bad");
    writeFileSync(`${file}.sha256`, "not a sum");
    expect(verifySetup(file)).toBe("bad");
  });
});

describe("planSetup", () => {
  it("runs the Windows setup silently and refuses other files", () => {
    expect(planSetup("C:\\a\\Setup.EXE", "win32", undefined)).toEqual({ kind: "run", file: "C:\\a\\Setup.EXE", args: ["/S"] });
    expect(planSetup("a.dmg", "win32", undefined).kind).toBe("unsupported");
  });

  it("opens a DMG or ZIP on macOS", () => {
    expect(planSetup("/a/X.dmg", "darwin", undefined).kind).toBe("open");
    expect(planSetup("/a/X.zip", "darwin", undefined).kind).toBe("open");
    expect(planSetup("/a/X.exe", "darwin", undefined).kind).toBe("unsupported");
  });

  it("replaces the running AppImage on Linux, only when it runs as one", () => {
    expect(planSetup("/a/X.AppImage", "linux", "/opt/X.AppImage")).toEqual({ kind: "replace", file: "/a/X.AppImage", target: "/opt/X.AppImage" });
    expect(planSetup("/a/X.AppImage", "linux", undefined).kind).toBe("unsupported");
    expect(planSetup("/a/X.AppImage", "freebsd", "/x").kind).toBe("unsupported");
  });

  it("offers the right file types", () => {
    expect(setupExtensions("win32")).toEqual(["exe"]);
    expect(setupExtensions("darwin")).toEqual(["dmg", "zip"]);
    expect(setupExtensions("linux")).toEqual(["AppImage"]);
  });
});

describe("runSetup", () => {
  it("does not quit for an unsupported plan or a failed open", async () => {
    expect(await runSetup({ kind: "unsupported" }, async () => "")).toBe(false);
    expect(await runSetup({ kind: "open", file: "x.dmg" }, async () => "error")).toBe(false);
  });

  it("fails softly when the file to copy is missing", () => {
    expect(runSetup({ kind: "replace", file: join(dir(), "none"), target: join(dir(), "t") }, async () => "")).toBe(false);
  });
});
