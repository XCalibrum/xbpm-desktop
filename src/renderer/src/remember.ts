import { useEffect, useState, type Dispatch, type SetStateAction } from "react";

/**
 * What the panel had on screen (the tab and what was typed) lives on after it closes, so the next opening from the tray
 * continues there. Only in memory: nothing typed goes to the disk, and quitting the app forgets it.
 */
const memory = new Map<string, unknown>();
let owner = "";

/** Another account (or nobody) signed in: what the previous person typed is gone. */
export function memoryFor(account: string): void {
  if (account === owner) return;
  owner = account;
  memory.clear();
}

export function forget(...keys: string[]): void {
  for (const key of keys) memory.delete(key);
}

export function forgetAll(): void {
  memory.clear();
  owner = "";
}

/** `useState` that starts from what was there last time. `brought` wins over it (a selection, a run to show). */
export function useRemembered<T>(key: string, initial: T, brought?: T): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => brought ?? (memory.has(key) ? (memory.get(key) as T) : initial));
  useEffect(() => {
    memory.set(key, value);
  }, [key, value]);
  return [value, setValue];
}
