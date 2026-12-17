#!/usr/bin/env bash
# Build TempMail-Setup-<version>.exe (+ .blockmap + latest.yml for GitHub
# Releases / electron-updater). Reuses electron + electron-builder from the
# AkunHub checkout when available to avoid a large reinstall.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
ISTANA="${ISTANA_NODE_MODULES:-$HOME/workspace/istana-virtual-windows/node_modules}"
if [ -d "$ISTANA" ]; then
  for m in electron electron-builder; do
    if [ ! -e "node_modules/$m" ] && [ -d "$ISTANA/$m" ]; then
      ln -s "$ISTANA/$m" "node_modules/$m"
      echo "linked $m from AkunHub checkout"
    fi
  done
fi
if [ -x "node_modules/.bin/electron-builder" ]; then
  BUILDER="node_modules/.bin/electron-builder"
elif [ -x "$ISTANA/.bin/electron-builder" ]; then
  BUILDER="$ISTANA/.bin/electron-builder"
else
  BUILDER="npx electron-builder"
fi
# NSIS on Linux needs Wine to generate the uninstaller.
if [ -x "$HOME/workspace/.toolchains/wine/bin/wine" ]; then
  export PATH="$HOME/workspace/.toolchains/wine/bin:$PATH"
  export WINEPREFIX="${WINEPREFIX:-$HOME/workspace/.toolchains/wineprefix}"
  export WINEDEBUG="${WINEDEBUG:--all}"
fi
# --publish never: only build artifacts (exe + blockmap + latest.yml).
# Publishing to GitHub Releases happens in CI on tag v* (or manually).
$BUILDER --win --x64 --publish never
ls -lh dist/
echo "PC_OK"
