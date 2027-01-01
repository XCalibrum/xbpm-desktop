import { useSyncExternalStore } from "react";
import { isWorldId, type WorldId } from "./mascots";

/**
 * The visual style of the XBPM system (`look` of `/me`). `egypt` gives a camel, `volcano` a dinosaur, `space` a rocket, `dungeon` a dwarf, `elves` an elf, `cats` a cat, `dogs` a dog, `christmas` Santa, `penguins` swaps the neural octopus for a penguin; every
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

/** The `volcano`, `space`, `dungeon`, `elves`, `cats`, `dogs` and `christmas` looks, drawn from `mascots.ts`; null in every other look. */
export function useWorld(): WorldId | null {
  return useSyncExternalStore(subscribe, () => (isWorldId(current) ? current : null), () => null);
}

/** The `egypt` look: the mascot is a camel. */
export function useEgypt(): boolean {
  return useSyncExternalStore(subscribe, () => current === "egypt", () => false);
}
