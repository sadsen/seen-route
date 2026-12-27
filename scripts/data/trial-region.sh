#!/bin/sh
# Data for the server-free trial: roads from the built graph, places, road nodes and the basemap of one bounding box.
set -eu
B=${1:-46.45,24.50,46.95,25.02}; cd "$(dirname "$0")/../.."; mkdir -p data/local
SEEN_EXPORT_BBOX=$B SEEN_EXPORT_OUT=$PWD/data/local/roads.bin SEEN_JAVA_OPTS="${SEEN_JAVA_OPTS:--Xmx5g}" engine/run.sh ksa export
for f in places nodes; do awk -F'\t' -v b="$B" 'BEGIN{split(b,x,",")} $4>x[1]&&$4<x[3]&&$3>x[2]&&$3<x[4]' data/ksa/$f.tsv > data/local/$f.tsv; done
python3 - "$B" <<'E'
import json, sys
w, s, e, n = map(float, sys.argv[1].split(','))
rows = [r for r in json.load(open('data/tiles/service-roads.json')) if w < r[1][0] < e and s < r[1][1] < n]
json.dump(rows, open('data/local/service-roads.json', 'w'), separators=(',', ':'))
E
sh scripts/data/build-tiles.sh data/ksa/region.osm.pbf riyadh "$B"
