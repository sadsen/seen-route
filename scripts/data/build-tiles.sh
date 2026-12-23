#!/bin/sh
# Vector basemap (PMTiles) from the same extract. planetiler: Apache-2.0, https://github.com/onthegomap/planetiler
set -e
cd "$(dirname "$0")/../.."
mkdir -p data/tiles tools
[ -s tools/planetiler.jar ] || curl -fL -o tools/planetiler.jar https://github.com/onthegomap/planetiler/releases/download/v0.9.3/planetiler.jar
[ -s data/raw/ne_10m_ocean.zip ] || curl -fL -o data/raw/ne_10m_ocean.zip https://naturalearth.s3.amazonaws.com/10m_physical/ne_10m_ocean.zip
java -Xmx${TILES_MEM:-4g} -jar tools/planetiler.jar tiles/seen-basemap.yml --osm_path="$PWD/${1:-data/ksa/region.osm.pbf}" --ocean_path="$PWD/data/raw/ne_10m_ocean.zip" --output="$PWD/data/tiles/${2:-basemap}.pmtiles" --force --nodemap-type=sparsearray --storage=mmap --tmpdir="$PWD/data/tiles/tmp" ${3:+--bounds=$3}
rm -rf data/tiles/tmp
