import type { Worker } from "node:worker_threads";
import workerFile from "./uia.worker?modulePath";
import { startWorker } from "./workerPath";
import type { Selection, UiaMessage } from "./uia.worker";

export type { Selection };

/**
 * Reads the selection of the focused element through UI Automation in its own thread. One question at a time: while
 * a question waits (a slow app), the next one gets `unknown` at once. Started on first use.
 */
export class Uia {
  private worker: Worker | null = null;
  private broken = false;
  private next = 1;
  private waiting: { id: number; done: (s: Selection) => void } | null = null;

  constructor(private readonly timeoutMs = 700) {}

  private ensure(): Worker | null {
    if (process.platform !== "win32" || this.broken) return null;
    if (this.worker) return this.worker;
    try {
      const worker = startWorker(workerFile);
      worker.on("message", (m: UiaMessage) => {
        if (m.type === "ready" && !m.ok) this.broken = true;
        if (m.type === "result" && this.waiting?.id === m.id) {
          this.waiting.done(m.selection);
          this.waiting = null;
        }
      });
      const gone = () => {
        if (this.worker === worker) this.worker = null;
        this.waiting?.done({ status: "unknown" });
        this.waiting = null;
      };
      worker.on("error", gone);
      worker.on("exit", gone);
      this.worker = worker;
      return worker;
    } catch {
      this.broken = true;
      return null;
    }
  }

  read(): Promise<Selection> {
    const worker = this.ensure();
    if (!worker || this.waiting) return Promise.resolve({ status: "unknown" });
    const id = this.next++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (this.waiting?.id === id) this.waiting = null;
        resolve({ status: "unknown" });
      }, this.timeoutMs);
      this.waiting = {
        id,
        done: (s) => {
          clearTimeout(timer);
          resolve(s);
        },
      };
      worker.postMessage({ id });
    });
  }

  dispose(): void {
    void this.worker?.terminate();
    this.worker = null;
  }
}
