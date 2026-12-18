import type { BridgeError } from "@shared/types";

/** An error the user should see: a translation key (`error.<code>`) and its parameters. */
export class AppError extends Error {
  constructor(
    readonly code: string,
    readonly params: Record<string, string> = {},
  ) {
    super(`${code} ${JSON.stringify(params)}`);
    this.name = "AppError";
  }
}

export function toBridge(err: unknown): BridgeError {
  if (err instanceof AppError) return { code: err.code, params: err.params };
  const message = err instanceof Error ? err.message : String(err);
  return { code: "unknown", params: { message } };
}

/** Message from an XBPM error body (`{"error": {"code", "message"}}`), when there is one. */
export async function serverMessage(res: Response): Promise<{ code: string; message: string } | null> {
  try {
    const body = (await res.json()) as { error?: unknown };
    const err = body.error;
    if (typeof err === "string") return { code: err, message: "" };
    if (err && typeof err === "object") {
      const e = err as { code?: unknown; message?: unknown };
      return { code: String(e.code ?? ""), message: typeof e.message === "string" ? e.message : "" };
    }
  } catch {
    // not JSON
  }
  return null;
}
