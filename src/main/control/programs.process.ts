/** Process of the program driver: one question at a time, answered with the result or the error. */
import { ProgramDriver } from "./programDriver";

export interface DriverQuestion {
  id: number;
  method: "launch" | "look" | "act" | "shot" | "title" | "close" | "isOpen" | "end";
  args: unknown[];
}
export type DriverAnswer = { id: number; value: unknown } | { id: number; error: string };

let driver: ProgramDriver | null = null;

const port = process.parentPort;

port.on("message", ({ data: q }: { data: DriverQuestion }) => {
  try {
    driver ??= new ProgramDriver();
    const value = (driver[q.method] as (...args: unknown[]) => unknown).apply(driver, q.args);
    port.postMessage({ id: q.id, value } satisfies DriverAnswer);
  } catch (err) {
    port.postMessage({ id: q.id, error: String(err) } satisfies DriverAnswer);
  }
});
