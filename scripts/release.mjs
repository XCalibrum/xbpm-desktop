// One command for a new version: npm run release -- patch | minor | major | 1.2.3
// Needs a clean main branch that is up to date. Bumps package.json and the lock file, commits "Release vX.Y.Z",
// tags it and pushes both; the tag starts .github/workflows/release.yml, which builds Windows, macOS and Linux.
// Add --dry to only print what would happen.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const dry = args.includes("--dry");
const bump = args.find((a) => !a.startsWith("--"));
const git = (...a) => execFileSync("git", a, { encoding: "utf8" }).trim();

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const [major, minor, patch] = pkg.version.split(".").map(Number);
const next =
  bump === "patch" ? `${major}.${minor}.${patch + 1}`
  : bump === "minor" ? `${major}.${minor + 1}.0`
  : bump === "major" ? `${major + 1}.0.0`
  : /^\d+\.\d+\.\d+$/.test(bump ?? "") ? bump
  : null;
if (!next) {
  console.error("Usage: npm run release -- <patch|minor|major|x.y.z> [--dry]");
  process.exit(1);
}
const tag = `v${next}`;

const fail = (msg) => {
  console.error(msg);
  process.exit(1);
};
if (git("branch", "--show-current") !== "main") fail("Release only from the main branch.");
if (git("status", "--porcelain")) fail("The working tree is not clean: commit or stash your changes first.");
git("fetch", "origin", "main", "--tags");
if (git("rev-parse", "HEAD") !== git("rev-parse", "origin/main")) fail("main differs from origin/main: pull or push first.");
if (git("tag", "-l", tag)) fail(`Tag ${tag} already exists.`);

console.log(`${pkg.version} -> ${next} (tag ${tag})`);
if (dry) process.exit(0);

pkg.version = next;
writeFileSync("package.json", `${JSON.stringify(pkg, null, 2)}\n`);
const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
lock.version = next;
if (lock.packages?.[""]) lock.packages[""].version = next;
writeFileSync("package-lock.json", `${JSON.stringify(lock, null, 2)}\n`);

git("add", "package.json", "package-lock.json");
git("commit", "-m", `Release ${tag}`);
git("tag", "-a", tag, "-m", `XBPM Desktop ${next}`);
git("push", "origin", "main", tag);
console.log(`Pushed ${tag}. Build: https://github.com/XCalibrum/xbpm-desktop/actions`);
