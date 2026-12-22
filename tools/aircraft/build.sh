#!/bin/bash
# Full aircraft asset build: geometry + sheets (parallel), then packing.
set -e
here="$(cd "$(dirname "$0")" && pwd)"; PY=${BPY:-/opt/bpyenv/bin/python}
mkdir -p "$here/out"
[ -f "$here/.cache/b612-700.ttf" ] || $PY "$here/fonts.py"
$PY "$here/export.py" "$here/out" 2>&1 | grep -E "meshes|done|Error|Traceback|line" &
$PY "$here/textures.py" "$here/out" &
wait
(cd "$here/../.." && node tools/aircraft/pack.mjs)
