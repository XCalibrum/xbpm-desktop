/**
 * Draws the app icons from the octopus component: `npx electron scripts/icons.cjs`.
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
  entryPoints: [join(__dirname, "octopus-svg.tsx")],
  bundle: true,
  platform: "node",
  format: "cjs",
  jsx: "automatic",
  outfile: bundle,
  logLevel: "error",
});
const { svg } = require(bundle);

/** Square canvas: the head and arms fill it (the drawing is 240 by 150, arms reach the sides). */
function page(size, crop) {
  const inner = svg.replace('viewBox="0 0 240 150"', `viewBox="${crop}" width="${size}" height="${size}"`);
  const style = "margin:0;overflow:hidden;background:transparent";
  return `<!doctype html><html style="${style}"><body style="${style}">${inner.replace("<svg ", '<svg style="display:block" ')}</body></html>`;
}

const SIZE = 512;

/** Draws at 512 px in one offscreen window and scales down (sharper small icons than drawing them small). */
async function draw(win, crop, outputs) {
  const html = join(tmp, `${crop.replace(/\W+/g, "_")}.html`);
  writeFileSync(html, page(SIZE, crop));
  await win.loadFile(html);
  await new Promise((r) => setTimeout(r, 300));
  const image = await win.webContents.capturePage({ x: 0, y: 0, width: SIZE, height: SIZE });
  for (const [size, file] of outputs) {
    writeFileSync(join(root, "resources", file), image.resize({ width: size, height: size, quality: "best" }).toPNG());
  }
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: SIZE, height: SIZE, show: false, transparent: true, backgroundColor: "#00000000", frame: false, webPreferences: { offscreen: true } });
  // full octopus for the app icon, head with arm roots for the small tray icon
  await draw(win, "4 -40 232 232", [[512, "icon.png"]]);
  await draw(win, "62 0 116 116", [[32, "tray.png"], [64, "tray@2x.png"]]);
  win.destroy();
  app.quit();
});
