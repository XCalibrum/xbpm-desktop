import { execFile } from "node:child_process";
import { cleanProgram, programKey, type ControlProgram } from "@shared/control";

/** Runs a fixed PowerShell command, `input` only through the environment. */
function powershell(command: string, input = ""): Promise<string> {
  return new Promise((resolve) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", `[Console]::OutputEncoding=[Text.Encoding]::UTF8; ${command}`],
      { windowsHide: true, timeout: 20_000, maxBuffer: 5_000_000, env: { ...process.env, XBPM_INPUT: input } },
      (err, stdout) => resolve(err ? "" : stdout),
    );
  });
}

/**
 * Programs of the Start menu: shortcuts to .exe files and programs from the Microsoft Store. A shortcut with arguments
 * starts something else than its file alone would, so it is left out.
 */
const LIST = [
  "$shell = New-Object -ComObject WScript.Shell",
  "$menus = @([Environment]::GetFolderPath('CommonPrograms'), [Environment]::GetFolderPath('Programs'))",
  "$files = Get-ChildItem -LiteralPath $menus -Recurse -Filter *.lnk -ErrorAction SilentlyContinue | ForEach-Object { $link = $shell.CreateShortcut($_.FullName); if ($link.TargetPath -like '*.exe' -and -not $link.Arguments -and (Test-Path -LiteralPath $link.TargetPath)) { @{ Name = $_.BaseName; Path = $link.TargetPath } } }",
  "$apps = Get-StartApps | Where-Object AppID -like '*!*' | ForEach-Object { @{ Name = $_.Name; AppID = $_.AppID } }",
  "ConvertTo-Json -Compress -InputObject @(@($files) + @($apps))",
].join("; ");

export async function installedPrograms(): Promise<ControlProgram[]> {
  return parseApps(await powershell(LIST));
}

const UNINSTALLER = /uninstall|odinstal|^unins\d*\.exe$/i;

export function parseApps(json: string): ControlProgram[] {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return [];
  }
  const list = (Array.isArray(raw) ? raw : [raw]) as { Name?: unknown; AppID?: unknown; Path?: unknown }[];
  const found = list
    .filter((x) => !UNINSTALLER.test(String(x?.Name)) && !UNINSTALLER.test(String(x?.Path ?? "").split("\\").pop()!))
    .map((x) => cleanProgram({ name: x?.Name, path: x?.Path, app: x?.AppID }))
    .filter((x): x is ControlProgram => x !== null)
    .sort((a, b) => a.name.localeCompare(b.name));
  return [...new Map(found.map((p) => [programKey(p), p])).values()];
}

/** The name the maker gave the program, otherwise the name of its file. */
export async function programFromFile(path: string): Promise<ControlProgram | null> {
  const described = (await powershell("(Get-Item -LiteralPath $env:XBPM_INPUT).VersionInfo.FileDescription", path)).trim();
  return cleanProgram({ name: described || path.split(/[\\/]/).pop()!.replace(/\.exe$/i, ""), path });
}
