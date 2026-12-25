#!/bin/sh
set -e
cd "$(dirname "$0")"
VER=$(date +%Y%m%d%H%M)
rm -rf dist && mkdir dist
npx esbuild src/main.js --bundle --minify --format=esm --target=safari15 --outfile=dist/app.js --log-level=warning
cp public/* dist/
sed -i "s/__VERSION__/$VER/g" dist/app.js dist/index.html dist/sw.js
echo "build $VER"; ls -la dist
