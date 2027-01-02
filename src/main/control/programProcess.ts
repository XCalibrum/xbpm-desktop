import { utilityProcess, type UtilityProcess } from "electron";
import { unpacked } from "../workerPath";
import type { ActResult, Picture, ProgramAct, ProgramStart, ProgramView } from "./programDriver";
import processFile from "./programs.process?modulePath";
import type { DriverAnswer, DriverQuestion } from "./programs.process";

/** The driver as seen from the main process. */
export interface Driver {
  launch(start: ProgramStart): Promise<boolean>;
  look(): Promise<ProgramView | null>;
  act(i: number, action: ProgramAct, value?: string): Promise<ActResult>;
  shot(): Promise<Picture | null>;
  title(): Promise<string>;
  close(): Promise<void>;
  isOpen(): Promise<boolean>;
  end(): Promise<void>;
  dispose(): void;
}

/** Longer than the limits of UI Automation inside the process. */
const ANSWER_MS = 30_000;

/** Runs the driver in its process. One that ended or does not answer is dropped, the next question starts a new one. */
export function programProcess(): Driver {
  let child: UtilityProcess | null = null;
  let next = 1;
  const waiting = new Map<number, { done: (v: unknown) => void; fail: (e: Error) => void }>();

  const drop = (why: string) => {
    child?.kill();
    child = null;
    for (const { fail } of waiting.values()) fail(new Error(why));
    waiting.clear();
  };
  const ensure = (): UtilityProcess => {
    if (child) return child;
    const fresh = utilityProcess.fork(unpacked(processFile), [], { serviceName: "XBPM Control", stdio: "ignore" });
    fresh.on("message", (a: DriverAnswer) => {
      const one = waiting.get(a.id);
      waiting.delete(a.id);
      if ("error" in a) one?.fail(new Error(a.error));
      else one?.done(a.value);
    });
    fresh.on("exit", () => {
      if (child === fresh) drop("the process ended");
    });
    return (child = fresh);
  };
  const ask = <T>(method: DriverQuestion["method"], ...args: unknown[]): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const id = next++;
      const timer = setTimeout(() => drop("no answer"), ANSWER_MS);
      const settle =
        <A>(then: (x: A) => void) =>
        (x: A) => {
          clearTimeout(timer);
          then(x);
        };
      waiting.set(id, { done: settle(resolve as (v: unknown) => void), fail: settle(reject) });
      ensure().postMessage({ id, method, args } satisfies DriverQuestion);
    });
  return {
    launch: (start) => ask("launch", start),
    look: () => ask("look"),
    act: (i, action, value) => ask("act", i, action, value),
    shot: () => ask("shot"),
    title: () => ask("title"),
    close: () => ask("close"),
    isOpen: () => ask("isOpen"),
    end: () => ask("end"),
    dispose: () => drop("closed"),
  };
}
