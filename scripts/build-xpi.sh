#!/usr/bin/env bash
# Build the extension into dist/youtube-mpv.xpi.
set -euo pipefail
cd "$(dirname "$0")/.."

rm -rf dist
mkdir -p dist

npx --yes web-ext@latest build \
  --source-dir . \
  --artifacts-dir dist \
  --filename youtube-mpv.xpi \
  --overwrite-dest \
  --ignore-files \
  "docs/**" \
  "tests/**" \
  "tools/**" \
  "scripts/**" \
  "native-host/**" \
  ".github/**" \
  "README.md" \
  "AGENTS.md" \
  "package.json" \
  "package-lock.json" \
  ".gitignore" \
  "dist/**" \
  "web-ext-artifacts/**"

ls -lh dist/youtube-mpv.xpi
