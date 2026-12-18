import { Worker, type WorkerOptions } from "node:worker_threads";

/**
 * Starts a worker from its built file. In the installed app the files sit in `app.asar.unpacked` (see
 * `asarUnpack` in electron-builder.yml), because worker threads do not read from the asar archive.
 */
export function startWorker(path: string, options: WorkerOptions = {}): Worker {
  return new Worker(unpacked(path), options);
}

export function unpacked(path: string): string {
  return path.replace(/([\\/])app\.asar([\\/])/, "$1app.asar.unpacked$2");
}
