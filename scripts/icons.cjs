/**
 * Draws the app icons from the neural octopus mesh: `npx electron scripts/icons.cjs`.
 * Output: resources/icon.png (512), resources/tray.png (32) and resources/tray@2x.png (64).
 */
const { join } = require("node:path");
const { mkdtempSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { buildSync } = require("esbuild");
const { app, BrowserWindow } = require("electron");

const root = join(__dirname, "..");
const tmp = mkdtempSync(join(tmpdir(), "xbpm-icons-"));
const bundle = join(tmp, "svg.cjs");
buildSync({
  entryPoints: [join(__dirname, "neuro-svg.tsx")],
  bundle: true,
  platform: "node",
  format: "cjs",
  jsx: "automatic",
  outfile: bundle,
  logLevel: "error",
});
const { neuroSvg } = require(bundle);

const SIZE = 512;

/** Draws at 512 px in one offscreen window and scales down (sharper small icons than drawing them small). */
async function draw(win, name, svg, outputs) {
  const style = "margin:0;overflow:hidden;background:transparent";
  const inner = svg.replace("<svg ", `<svg width="${SIZE}" height="${SIZE}" style="display:block" `);
  const html = join(tmp, `${name}.html`);
  writeFileSync(html, `<!doctype html><html style="${style}"><body style="${style}">${inner}</body></html>`);
  await win.loadFile(html);
  await new Promise((r) => setTimeout(r, 300));
  const image = await win.webContents.capturePage({ x: 0, y: 0, width: SIZE, height: SIZE });
  for (const [size, file] of outputs) {
    writeFileSync(join(root, "resources", file), image.resize({ width: size, height: size, quality: "best" }).toPNG());
  }
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: SIZE, height: SIZE, show: false, transparent: true, backgroundColor: "#00000000", frame: false, webPreferences: { offscreen: true } });
  // the neural octopus: fine mesh for the app icon, bolder mesh for the small tray icon
  await draw(win, "icon", neuroSvg(1.6, 1.3), [[512, "icon.png"]]);
  await draw(win, "tray", neuroSvg(7, 4.5, 3), [[32, "tray.png"], [64, "tray@2x.png"]]);
  win.destroy();
  app.quit();
});
