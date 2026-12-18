import type { Worker } from "node:worker_threads";
import workerFile from "./mouse.worker?modulePath";
import { startWorker } from "./workerPath";
import type { MouseEvt } from "./gesture";
import type { MouseMessage } from "./mouse.worker";

/** The mouse hook thread, started only while a mouse trigger is on (Windows only). */
export class MouseHook {
  private worker: Worker | null = null;
  private control: Int32Array | null = null;

  get running(): boolean {
    return this.worker !== null;
  }

  /** Starts the thread, resolves false when the hook cannot be set (other systems, or refused by policy). */
  start(onEvent: (e: MouseEvt) => void, onLost: () => void): Promise<boolean> {
    if (process.platform !== "win32") return Promise.resolve(false);
    if (this.worker) return Promise.resolve(true);
    const shared = new SharedArrayBuffer(8);
    const control = new Int32Array(shared);
    let worker: Worker;
    try {
      worker = startWorker(workerFile, { workerData: { control: shared } });
    } catch {
      return Promise.resolve(false);
    }
    this.worker = worker;
    this.control = control;
    return new Promise((resolve) => {
      let ready = false;
      const lost = () => {
        if (this.worker !== worker) return;
        this.worker = null;
        this.control = null;
        if (ready) onLost();
        else resolve(false);
      };
      worker.on("message", (m: MouseMessage) => {
        if (m.type === "ready") {
          ready = m.ok;
          resolve(m.ok);
          if (!m.ok) lost();
        } else if (m.type === "event") onEvent(m.event);
      });
      worker.on("error", lost);
      worker.on("exit", lost);
    });
  }

  /** Moves are sent only while something waits for them (the small octopus next to a selection). */
  watchMoves(on: boolean): void {
    if (this.control) Atomics.store(this.control, 1, on ? 1 : 0);
  }

  stop(): void {
    if (this.control) Atomics.store(this.control, 0, 1);
    this.worker = null;
    this.control = null;
  }
}
