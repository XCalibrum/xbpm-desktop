/**
 * Draws the app icons from the neural octopus mesh: `npx electron scripts/icons.cjs`.
 * Output: resources/icon.png (512), resources/icon.ico, resources/tray.png (32) and resources/tray@2x.png (64).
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
  await draw(win, "icon", neuroSvg(4.5, 2.6, 99, true), [[512, "icon.png"], [256, "icon-256.png"], [128, "icon-128.png"], [64, "icon-64.png"]]);
  // title bar and task bar sizes: a bolder mesh with short arms, so the octopus fills the tile
  await draw(win, "icon-small", neuroSvg(10, 5.5, 3, true, 2), [[48, "icon-48.png"], [32, "icon-32.png"], [24, "icon-24.png"], [16, "icon-16.png"]]);
  await draw(win, "tray", neuroSvg(7, 4.5, 3), [[32, "tray.png"], [64, "tray@2x.png"]]);
  // icon.ico: PNG frames from 16 to 256 px
  const { readFileSync, unlinkSync } = require("node:fs");
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const frames = sizes.map((n) => readFileSync(join(root, "resources", `icon-${n}.png`)));
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(sizes.length, 4);
  let offset = head.length;
  sizes.forEach((n, i) => {
    const at = 6 + i * 16;
    head[at] = n === 256 ? 0 : n;
    head[at + 1] = n === 256 ? 0 : n;
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(frames[i].length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += frames[i].length;
  });
  writeFileSync(join(root, "resources", "icon.ico"), Buffer.concat([head, ...frames]));
  for (const n of sizes) unlinkSync(join(root, "resources", `icon-${n}.png`));
  win.destroy();
  app.quit();
});
