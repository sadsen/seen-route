#!/bin/sh
# Full data pipeline for Saudi Arabia. Needs: osmium-tool, python3 + `pip install osmium`, java 21, ~8 GB RAM.
#   scripts/data/build-ksa.sh            uses data/raw/ksa-region.osm.pbf when present, otherwise downloads
# Sources: Geofabrik (preferred when reachable) or the weekly planet on AWS Open Data. Both are ODbL.
set -e
cd "$(dirname "$0")/../.."
mkdir -p data/raw data/ksa data/tiles data/elevation
RAW=data/raw/ksa-region.osm.pbf
if [ ! -s "$RAW" ]; then
  if ! curl -fL --retry 3 -o "$RAW" https://download.geofabrik.de/asia/gcc-states-latest.osm.pbf; then
    rm -f "$RAW"
    KEY=$(curl -fs 'https://osm-planet-eu-central-1.s3.amazonaws.com/?list-type=2&prefix=planet/pbf/'"$(date +%Y)"'/' | grep -o 'planet/pbf/[0-9]*/planet-[0-9]*\.osm\.pbf<' | tr -d '<' | tail -1)
    python3 scripts/data/stream_planet.py "$KEY" | osmium extract -b 34.4,16.2,56.1,32.4 -s simple -F pbf - -o "$RAW" --overwrite
  fi
fi
# clip to the national boundary (relation 307584) so the engine only loads what it needs
osmium getid -r -t "$RAW" r307584 -o data/raw/sa-boundary.osm.pbf --overwrite
osmium extract -p data/raw/sa-boundary.osm.pbf -s complete_ways "$RAW" -o data/ksa/region.osm.pbf --overwrite
python3 scripts/data/names.py data/ksa/region.osm.pbf
python3 scripts/data/prepare.py data/ksa/region.osm.pbf data/ksa
python3 scripts/data/frontage.py data/ksa/roads.osm.pbf data/ksa data/tiles/service-roads.json
rm -rf data/ksa/graph-cache
[ "$1" = "--no-import" ] || engine/run.sh ksa import
