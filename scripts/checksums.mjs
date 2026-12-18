// Writes SHA256SUMS.txt for the release files in a folder (setup, ZIP, update metadata), in the format of `sha256sum`.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2] ?? "dist";
const release = /\.(exe|zip|dmg|AppImage|yml|blockmap)$/i;
const files = readdirSync(dir)
  .filter((name) => release.test(name) && name !== "builder-debug.yml" && statSync(join(dir, name)).isFile())
  .sort();
if (!files.length) {
  console.error(`No release files in ${dir}`);
  process.exit(1);
}
const lines = files.map((name) => `${createHash("sha256").update(readFileSync(join(dir, name))).digest("hex")}  ${name}`);
writeFileSync(join(dir, "SHA256SUMS.txt"), `${lines.join("\n")}\n`);
console.log(lines.join("\n"));
