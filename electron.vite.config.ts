import { resolve } from "node:path";
import { defineConfig, externalizeDepsPlugin } from "electron-vite";
import type { Plugin } from "vite";
import react from "@vitejs/plugin-react";

/**
 * Content Security Policy for the built renderer. Development keeps Vite's inline React refresh preamble working,
 * so the policy is added only to the production bundle (loaded from file://, nothing remote).
 */
const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

function csp(): Plugin {
  return {
    name: "xbpm-csp",
    apply: "build",
    transformIndexHtml: (html: string) =>
      html.replace("<head>", `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
  };
}

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: { "@shared": resolve("src/shared") } },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: { "@shared": resolve("src/shared") } },
  },
  renderer: {
    plugins: [react(), csp()],
    resolve: { alias: { "@shared": resolve("src/shared") } },
  },
});
