import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const { version } = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };

/** Same policy as the XBPM site serves for this path (frame-ancestors only works as a header, nginx sends it): scripts of its own origin only, calls to XBPM on the same origin. */
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

function csp(): Plugin {
  return {
    name: "xbpm-web-csp",
    apply: "build",
    transformIndexHtml: (html: string) => html.replace("<head>", `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
  };
}

/**
 * The browser build of the desktop windows (PWA). It is served by XBPM under `/desktop/`, so the XBPM address is
 * the page's own origin: no CORS, no address to type. `npm run build:web` writes `dist-web`, which XBPM takes over
 * (`scripts/sync-desktop-pwa.mjs` in the abpm repository).
 */
export default defineConfig({
  root: resolve("src/web"),
  base: "/desktop/",
  publicDir: resolve("src/web/public"),
  plugins: [react(), csp()],
  resolve: { alias: { "@shared": resolve("src/shared") } },
  define: { __APP_VERSION__: JSON.stringify(version) },
  server: { port: 5190, strictPort: true, proxy: { "/api": "http://127.0.0.1:8100", "/.well-known": "http://127.0.0.1:8100" } },
  build: { outDir: resolve("dist-web"), emptyOutDir: true, sourcemap: false },
});
