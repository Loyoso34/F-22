#!/bin/bash
# parallel preview: pv.sh outdir view1 view2 ...
out=$1; shift; mkdir -p $out
here=$(dirname "$0")
for v in "$@"; do ( OMP_NUM_THREADS=2 timeout 170 ${BPY:-/opt/bpyenv/bin/python} $here/${SCRIPT:-preview.py} $out $v > $out/$v.log 2>&1 || echo "FAIL $v" ) & done; wait
grep -h -E "Error|Traceback|built|^[a-z0-9_]+ [0-9.]+$" $out/*.log | sort | uniq
