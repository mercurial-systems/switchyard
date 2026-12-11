#!/bin/sh
# Render check: the scripted stand-in engine, then the Electron test host.
# usage: sh embed-host/render-check.sh <electron-binary> <outDir>
# WORKBENCH_LOOK=<prefix> takes the look shots instead; WORKBENCH_ROOT=<dir> hosts another copy of the bundle.
# Scratch lives in a temporary folder (under /tmp, short enough for a Unix socket path) and is removed at the end.
set -eu
electron=$1
out=$2
here=$(cd "$(dirname "$0")" && pwd)
scratch=$(mktemp -d /tmp/render-check.XXXXXX)
rm -rf "$scratch"; mkdir -p "$scratch/gym" "$scratch/home" "$scratch/electron" "$out"
(
    cd "$here/../../engine"
    HOME=$scratch/home VERITY_HARNESS_GYM_SCRATCH_DIRECTORY=$scratch/gym \
        exec node --import "$PWD"/node_modules/tsx/dist/esm/index.mjs \
        "$here/gym-serve.ts" "$scratch/serve.json"
) > "$out/gym-serve.log" 2>&1 &
gym=$!
trap 'kill $gym 2>/dev/null || true; wait $gym 2>/dev/null || true; rm -rf "$scratch"' EXIT
i=0; while [ ! -f "$scratch/serve.json" ]; do i=$((i + 1)); [ $i -gt 60 ] && { echo "engine did not start"; exit 1; }; sleep 1; done
rm -f "$out"/*.png "$out/host.log"
"$electron" --user-data-dir="$scratch/electron" "$here/test-host.cjs" "$scratch/serve.json" "$out" > "$out/electron.out" 2>&1
echo "render check done: $out"
