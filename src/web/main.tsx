import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "../renderer/src/App";
import "../renderer/src/styles.css";
import "./web.css";
import { WebBridge } from "./bridge";
import { browserEnv } from "./env";
import { WebChrome } from "./WebChrome";
import { registerWorker } from "./pwa";

const web = new WebBridge(browserEnv());
window.xbpm = web as unknown as typeof window.xbpm;
window.xbpmWeb = web;
registerWorker();

// the sign in comes back here with a code: finish it, then drop the code from the address
void web.boot(window.location.search).finally(() => {
  if (window.location.search) window.history.replaceState(null, "", `${window.location.pathname}${window.location.hash}`);
  createRoot(document.getElementById("root") as HTMLElement).render(
    <StrictMode>
      <WebChrome render={(view) => <App view={view} />} />
    </StrictMode>,
  );
});
