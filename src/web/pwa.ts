import { useEffect, useState } from "react";

/** Event of Chromium, Edge and Android: the browser lets the page ask for its own install window. */
interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let deferred: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

export function registerWorker(): void {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferred = e as InstallPromptEvent;
    notify();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    notify();
  });
  if (import.meta.env.PROD && "serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL }).catch(() => undefined);
    });
  }
}

export type Platform = "ios-safari" | "ios-other" | "android" | "desktop";

export function detectPlatform(ua: string, maxTouch: number, platform: string): Platform {
  const ios = /iPad|iPhone|iPod/.test(ua) || (platform === "MacIntel" && maxTouch > 1);
  if (ios) return /CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo/.test(ua) ? "ios-other" : "ios-safari";
  return /Android/i.test(ua) ? "android" : "desktop";
}

export function isStandalone(): boolean {
  const nav = navigator as Navigator & { standalone?: boolean };
  return window.matchMedia?.("(display-mode: standalone)").matches === true || nav.standalone === true;
}

export interface Install {
  platform: Platform;
  installed: boolean;
  canPrompt: boolean;
  install(): Promise<boolean>;
}

export function useInstall(): Install {
  const [, tick] = useState(0);
  useEffect(() => {
    const l = () => tick((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  return {
    platform: detectPlatform(navigator.userAgent, navigator.maxTouchPoints, navigator.platform),
    installed: isStandalone(),
    canPrompt: deferred !== null,
    async install() {
      const e = deferred;
      if (!e) return false;
      await e.prompt();
      const { outcome } = await e.userChoice;
      deferred = null;
      notify();
      return outcome === "accepted";
    },
  };
}
