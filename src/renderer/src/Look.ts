import { useSyncExternalStore } from "react";

/**
 * The visual style of the XBPM system (`look` of `/me`). `egypt` gives an ibis, `penguins` swaps the neural octopus for a penguin; every
 * other value (and an older XBPM, which tells nothing) keeps the octopus.
 */
let current = "";
const listeners = new Set<() => void>();

export function setLook(look: string): void {
  if (look === current) return;
  current = look;
  listeners.forEach((cb) => cb());
}

const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
};

export function usePenguins(): boolean {
  return useSyncExternalStore(subscribe, () => current === "penguins", () => false);
}

/** The `egypt` look: the mascot is an ibis. */
export function useEgypt(): boolean {
  return useSyncExternalStore(subscribe, () => current === "egypt", () => false);
}
