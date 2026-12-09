#!/bin/bash
# Visual check of every layout at its character limits, on all three themes.
# usage: scripts/visual-check/run.sh [tag] [port]
# Output: .slidoo/visual-check/<tag>/shots/*.png and sheet-<tag>.png (contact sheet).
# Needs: npm ci done in the repo root, Google Chrome (or CHROME=/path/to/chrome).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"; HERE="$ROOT/scripts/visual-check"
TAG="${1:-now}"; PORT="${2:-4799}"
WORK="$ROOT/.slidoo/visual-check/$TAG"; rm -rf "$WORK"; mkdir -p "$WORK/slides" "$WORK/shots"
node "$HERE/gen.mjs" "$ROOT" "$WORK/slides" "$TAG" >/dev/null
SLIDOO_SLIDES_DIR="$WORK/slides" OPEN_SLIDE_BASE=/ node "$ROOT/node_modules/@open-slide/core/bin.js" build --out-dir "$WORK/dist" >/dev/null 2>&1
node "$HERE/serve.mjs" "$WORK/dist" "$PORT" >/dev/null 2>&1 & SERVER=$!
trap 'kill $SERVER 2>/dev/null || true' EXIT
sleep 1
for t in official midnight heritage; do node "$HERE/shoot.mjs" "http://127.0.0.1:$PORT/s/uji-$t-$TAG" "$WORK/shots/$t" 12; done
S="$WORK/shots"
node "$HERE/sheet.mjs" "$WORK/sheet-$TAG.png" 3 "$S/official-04.png" "$S/official-05.png" "$S/official-06.png" "$S/official-08.png" "$S/official-10.png" "$S/official-11.png" "$S/midnight-04.png" "$S/midnight-10.png" "$S/heritage-05.png"
sleep 2; echo "contact sheet: $WORK/sheet-$TAG.png"
