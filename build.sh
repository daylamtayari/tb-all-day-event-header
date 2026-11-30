#!/usr/bin/env bash
# Package the add-on as an installable .xpi.
set -euo pipefail

cd "$(dirname "$0")"

version=$(python3 -c 'import json;print(json.load(open("manifest.json"))["version"])')
out="dist/tb-all-day-event-header-${version}.xpi"

mkdir -p dist
rm -f "$out"

zip -qr -FS "$out" \
  manifest.json \
  src \
  experiments \
  LICENSE \
  -x '*.DS_Store'

echo "$out"
