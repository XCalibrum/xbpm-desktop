#!/bin/sh
# Installs the latest XBPM Desktop for the current user on macOS or Linux (no sudo).
#   curl -fsSL https://raw.githubusercontent.com/XCalibrum/xbpm-desktop/main/scripts/install/install.sh | sh
# Downloads from GitHub Releases and checks the file against the SHA-256 sums of the same release.
set -eu
repo="XCalibrum/xbpm-desktop"
# Files for macOS may come later than the others, so the newest release that has the file is taken.
api="https://api.github.com/repos/$repo/releases?per_page=30"

os="$(uname -s)"
cpu="$(uname -m)"
case "$os" in
  Darwin) pattern="mac-$( [ "$cpu" = "arm64" ] && echo arm64 || echo x64 ).zip" ;;
  Linux)
    [ "$cpu" = "x86_64" ] || { echo "Only x86_64 Linux is built." >&2; exit 1; }
    pattern="linux-x86_64.AppImage" ;;
  *) echo "Unsupported system: $os (on Windows use install.ps1)." >&2; exit 1 ;;
esac

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
curl -fsSL "$api" -o "$tmp/release.json"
urls="$(grep -o '"browser_download_url": *"[^"]*"' "$tmp/release.json" | sed 's/.*: *"\(.*\)"/\1/')"
url="$(printf '%s\n' "$urls" | grep -- "$pattern\$" | head -n 1 || true)"
[ -n "$url" ] || { echo "No file for this system in the releases." >&2; exit 1; }
sums_urls="$(printf '%s\n' "$urls" | grep -F "${url%/*}/SHA256SUMS" || true)"
[ -n "$sums_urls" ] || { echo "The release has no SHA-256 sums, not installing." >&2; exit 1; }
name="$(basename "$url")"

echo "Downloading $name (${url%/*}) ..."
curl -fSL "$url" -o "$tmp/$name"
for sums_url in $sums_urls; do curl -fsSL "$sums_url" >> "$tmp/SHA256SUMS.txt"; done
expected="$(grep " $name\$" "$tmp/SHA256SUMS.txt" | awk '{print $1}' | head -n 1)"
if command -v sha256sum >/dev/null 2>&1; then actual="$(sha256sum "$tmp/$name" | awk '{print $1}')"
else actual="$(shasum -a 256 "$tmp/$name" | awk '{print $1}')"; fi
[ -n "$expected" ] && [ "$expected" = "$actual" ] || { echo "Checksum mismatch, not installing." >&2; exit 1; }

if [ "$os" = "Darwin" ]; then
  dest="$HOME/Applications"
  mkdir -p "$dest"
  rm -rf "$dest/XBPM Desktop.app"
  ditto -x -k "$tmp/$name" "$dest"
  xattr -cr "$dest/XBPM Desktop.app" 2>/dev/null || true
  echo "Installed in $dest/XBPM Desktop.app"
else
  bin="$HOME/.local/bin"
  apps="$HOME/.local/share/applications"
  mkdir -p "$bin" "$apps"
  install -m 755 "$tmp/$name" "$bin/xbpm-desktop.AppImage"
  cat > "$apps/xbpm-desktop.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=XBPM Desktop
Exec=$bin/xbpm-desktop.AppImage
Categories=Utility;
Terminal=false
DESKTOP
  echo "Installed in $bin/xbpm-desktop.AppImage (menu entry added)"
fi
