#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
master=public/brand/page-to-ai.svg

for size in 16 32 48 128; do
  icon="public/brand/icon${size}"
  if [[ "$size" != 16 ]]; then
    cp "$master" "$icon.svg"
  fi
  inkscape "$icon.svg" --export-width="$size" --export-height="$size" --export-filename="$icon.png"
  cp "$icon.png" "extension/icons/icon${size}.png"
done

cp "$master" public/favicon.svg
magick public/brand/icon16.png public/brand/icon32.png public/favicon.ico

# The Store listing uses 16 px of clear space around the 96 px tile.
sed 's/viewBox="0 0 128 128"/viewBox="-16 -16 160 160"/' "$master" |
  inkscape --pipe --export-width=128 --export-height=128 --export-filename=store-assets/icon-128.png
