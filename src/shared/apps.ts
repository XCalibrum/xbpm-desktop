/** Excluded apps: program file names compared without the folder and without case. */

export const MAX_EXCLUDED = 40;

/** Password managers, terminals and remote desktop: places where a popup next to the selection does not belong. */
export const DEFAULT_EXCLUDED: readonly string[] = [
  "keepass.exe",
  "keepassxc.exe",
  "1password.exe",
  "bitwarden.exe",
  "windowsterminal.exe",
  "cmd.exe",
  "powershell.exe",
  "pwsh.exe",
  "mstsc.exe",
];

/** `C:\Tools\KeePass.EXE ` becomes `keepass.exe`, a name without letters or too long becomes an empty string. */
export function normalizeApp(raw: string): string {
  const name = raw.trim().split(/[\\/]/).pop()?.trim().toLowerCase() ?? "";
  if (!name || name.length > 100 || !/[\p{L}\p{N}]/u.test(name)) return "";
  return name;
}

/** Clean list: normalized, without repeats, at most `MAX_EXCLUDED` names. */
export function cleanExcluded(list: readonly unknown[]): string[] {
  const out: string[] = [];
  for (const item of list) {
    const name = typeof item === "string" ? normalizeApp(item) : "";
    if (name && !out.includes(name)) out.push(name);
    if (out.length >= MAX_EXCLUDED) break;
  }
  return out;
}

/** True when the program path (or name) is on the list. */
export function isExcluded(exePath: string, excluded: readonly string[]): boolean {
  const name = normalizeApp(exePath);
  return Boolean(name) && excluded.includes(name);
}
