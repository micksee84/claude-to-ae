#!/bin/sh
# Compares the ExtendScript patcher (ae/pushPatch.jsx, run in node) against tools/push.py on the same input.
cd "$(dirname "$0")/../.." || exit 1
python3 tools/push.py patch examples/poster/poster.html tests/pushpatch/changes.json --out /tmp/pp_py.html > /tmp/pp_py.json
node tests/pushpatch/run.js
