#!/bin/sh
# Builds the synthetic network and serves it on :8991
set -e
cd "$(dirname "$0")/.."
python3 engine/testdata/make_network.py engine/testdata/network.osm
rm -rf data/test && python3 scripts/data/prepare.py engine/testdata/network.osm data/test
SEEN_ENGINE_PORT=8991 SEEN_ENGINE_ADMIN_PORT=8992 SEEN_JAVA_OPTS="${SEEN_JAVA_OPTS:--Xmx1g}" exec engine/run.sh test
