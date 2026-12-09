#!/usr/bin/env bash
# Builds the bridge as a single executable for the platform this runs on: build-binary.sh <name>,
# written to bridge/dist/<name>.
set -euo pipefail
cd "$(dirname "$0")"
name=$1
mkdir -p dist
# ws loads its optional native helpers in try/catch; the bundle runs without them.
pnpm exec esbuild server.mjs --bundle --platform=node --format=esm --target=node26 \
  --external:bufferutil --external:utf-8-validate \
  --banner:js="import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" \
  --outfile=dist/bridge.mjs --log-level=warning
cat > dist/sea.json <<JSON
{ "main": "dist/bridge.mjs", "mainFormat": "module", "output": "dist/$name", "disableExperimentalSEAWarning": true }
JSON
node --build-sea dist/sea.json
if [[ $(uname) == Darwin ]]; then codesign --sign - --force "dist/$name"; fi
