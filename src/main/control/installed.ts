import { execFile } from "node:child_process";
import { cleanProgram, type ControlProgram } from "@shared/control";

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

/** Programs from the Microsoft Store in the Start menu. Ordinary programs are chosen by their file. */
export async function storePrograms(): Promise<ControlProgram[]> {
  return parseApps(await powershell("Get-StartApps | Where-Object AppID -like '*!*' | Select-Object Name,AppID | ConvertTo-Json -Compress"));
}

export function parseApps(json: string): ControlProgram[] {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return [];
  }
  const list = (Array.isArray(raw) ? raw : [raw]) as { Name?: unknown; AppID?: unknown }[];
  return list
    .map((x) => cleanProgram({ name: x?.Name, app: x?.AppID }))
    .filter((x): x is ControlProgram => x !== null)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The name the maker gave the program, otherwise the name of its file. */
export async function programFromFile(path: string): Promise<ControlProgram | null> {
  const described = (await powershell("(Get-Item -LiteralPath $env:XBPM_INPUT).VersionInfo.FileDescription", path)).trim();
  return cleanProgram({ name: described || path.split(/[\\/]/).pop()!.replace(/\.exe$/i, ""), path });
}
