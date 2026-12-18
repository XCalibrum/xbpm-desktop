import { describe, expect, it } from "vitest";
import { fromKeyPress, label, type KeyPress } from "./accelerator";
import { TEXTS, matchLang, systemLang, translate } from "./i18n";

const press = (code: string, mods: Partial<KeyPress> = {}): KeyPress => ({
  key: code,
  code,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  ...mods,
});

describe("shortcuts", () => {
  it("turns a key press into an accelerator by the physical key", () => {
    expect(fromKeyPress(press("Space", { ctrlKey: true, altKey: true }))).toBe("Control+Alt+Space");
    expect(fromKeyPress({ ...press("KeyY", { ctrlKey: true, shiftKey: true }), key: "Z" })).toBe("Control+Shift+Y");
    expect(fromKeyPress(press("F8"))).toBe("F8");
  });

  it("refuses combinations that would eat normal typing", () => {
    expect(fromKeyPress(press("KeyA"))).toBeNull();
    expect(fromKeyPress(press("KeyA", { shiftKey: true }))).toBeNull();
    expect(fromKeyPress({ ...press("ControlLeft", { ctrlKey: true }), key: "Control" })).toBeNull();
    expect(fromKeyPress(press("IntlBackslash", { ctrlKey: true }))).toBeNull();
  });

  it("shows a readable label", () => {
    expect(label("Control+Alt+Space", "win32")).toBe("Ctrl + Alt + Space");
    expect(label("Control+Alt+Space", "darwin")).toBe("⌃⌥Space");
  });
});

describe("texts", () => {
  it("has the same keys in both languages", () => {
    expect(Object.keys(TEXTS.en).sort()).toEqual(Object.keys(TEXTS.pl).sort());
  });

  it("uses no long dash and no semicolon between sentences", () => {
    for (const lang of ["pl", "en"] as const) {
      for (const [key, text] of Object.entries(TEXTS[lang])) {
        expect(text, `${lang} ${key}`).not.toContain("—");
        expect(text, `${lang} ${key}`).not.toMatch(/;\s/);
      }
    }
  });

  it("fills parameters and picks the system language", () => {
    expect(translate("en", "notify.done", { name: "Fix" })).toBe("Done: Fix");
    expect(translate("pl", "panel.noMatch")).toBe("Nic nie pasuje do „{query}”.");
    expect(systemLang("pl-PL")).toBe("pl");
    expect(systemLang("de-DE")).toBe("en");
    expect(matchLang("pl_PL")).toBe("pl");
    expect(matchLang("EN-gb")).toBe("en");
    expect(matchLang("de")).toBeNull();
    expect(matchLang(undefined)).toBeNull();
  });
});
