#!/usr/bin/env bash
# Publish YouTube → mpv to GitHub under activatethefud:
#   - runs Node + Python tests, lint, builds dist/youtube-mpv.xpi
#   - creates the repo if missing, pushes main
#   - creates/updates the v<version> release with the .xpi asset
# Requires: gh authenticated (gh auth status) and git identity configured.
set -euo pipefail
cd "$(dirname "$0")/.."

OWNER="activatethefud"
REPO="youtube-mpv"
VERSION="$(node -p "JSON.parse(require('fs').readFileSync('manifest.json','utf8')).version")"
TAG="v${VERSION}"

command -v gh >/dev/null || { echo "gh CLI not found"; exit 1; }
gh auth status >/dev/null

echo "== tests / lint =="
npm test
npm run lint

echo "== build xpi =="
./scripts/build-xpi.sh

echo "== git =="
if [ ! -d .git ]; then
  git init -b main
fi
git add -A
if ! git diff --cached --quiet; then
  git commit -m "Release ${TAG}"
fi

if ! git remote get-url origin >/dev/null 2>&1; then
  git remote add origin "https://github.com/${OWNER}/${REPO}.git"
fi

if ! gh repo view "${OWNER}/${REPO}" >/dev/null 2>&1; then
  echo "== creating ${OWNER}/${REPO} =="
  gh repo create "${OWNER}/${REPO}" --public \
    --description "Firefox-family extension + native host that opens YouTube links directly in mpv"
fi
git push -u origin main

echo "== release ${TAG} =="
if gh release view "${TAG}" --repo "${OWNER}/${REPO}" >/dev/null 2>&1; then
  gh release upload "${TAG}" dist/youtube-mpv.xpi --repo "${OWNER}/${REPO}" --clobber
else
  gh release create "${TAG}" dist/youtube-mpv.xpi \
    --repo "${OWNER}/${REPO}" \
    --target main \
    --title "YouTube → mpv ${VERSION}" \
    --notes "First working version: click YouTube links anywhere to open them in mpv, with queueing via mpv's IPC socket, context menu, quality cap, and optional browser cookies for yt-dlp. Extension is unsigned until AMO review; see README for LibreWolf/Firefox install instructions."
fi

echo "Done: https://github.com/${OWNER}/${REPO}/releases/latest/download/youtube-mpv.xpi"
