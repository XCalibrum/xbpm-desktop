import { useCallback, useEffect, useState } from "react";
import type { XbpmBridge } from "@shared/bridge";
import { translate, type TextKey } from "@shared/i18n";
import type { AppState, BridgeError, Lang } from "@shared/types";

declare global {
  interface Window {
    xbpm: XbpmBridge;
    /** The browser build only: the bridge object itself (login error, notification permission). */
    xbpmWeb?: import("../../web/bridge").WebBridge;
  }
}

export const isWeb = (): boolean => window.xbpm.platform === "web";

/** Inside VS Code (the XBPM extension draws these windows in a webview). */
export const isVsCode = (): boolean => window.xbpm.platform === "vscode";

/** The Electron app: it has its own windows and reaches the operating system (shortcut, selection, autostart, updates). */
export const isDesktop = (): boolean => !isWeb() && !isVsCode();

export const bridge = (): XbpmBridge => window.xbpm;

/** App state from the main process, kept fresh by its `state` events. */
export function useAppState(): AppState | null {
  const [state, setState] = useState<AppState | null>(null);
  useEffect(() => {
    let alive = true;
    void bridge()
      .getState()
      .then((s) => alive && setState(s));
    const off = bridge().onState(setState);
    return () => {
      alive = false;
      off();
    };
  }, []);
  return state;
}

export type T = (key: TextKey, params?: Record<string, string | number>) => string;

export function useT(lang: Lang | undefined): T {
  return useCallback((key, params) => translate(lang ?? "pl", key, params), [lang]);
}

export function errorText(t: T, err: BridgeError): string {
  return t(`error.${err.code}` as TextKey, err.params ?? {});
}
