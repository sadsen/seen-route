#!/bin/sh
# run.sh <config> [import|server]
cd "$(dirname "$0")" && exec java ${SEEN_JAVA_OPTS:--Xmx6g} -cp "target/seen-route-engine.jar:target/lib/*" com.seen.route.SeenApplication "${2:-server}" "config/${1:-ksa}.yml"
