import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { installTooltips } from "./tooltips";
import "./styles.css";

installTooltips(document);

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <App view={window.location.hash.slice(1)} />
  </StrictMode>,
);
