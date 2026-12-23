#!/usr/bin/env python3
"""Stream the weekly OSM planet from the official AWS Open Data mirror to stdout.

Parallel ranged GETs, emitted in order, so an extract can be cut without ever
storing the ~96 GB file:
    stream_planet.py planet/pbf/2026/planet-261214.osm.pbf | osmium extract ... -F pbf -
"""
import collections, concurrent.futures as cf, sys, time, urllib.request
BASE = "https://osm-planet-eu-central-1.s3.amazonaws.com/"
CHUNK = 32 << 20
WORKERS = 12

def fetch(url, start, end):
    for attempt in range(8):
        try:
            req = urllib.request.Request(url, headers={"Range": f"bytes={start}-{end}"})
            with urllib.request.urlopen(req, timeout=60) as r:
                data = r.read()
            if len(data) == end - start + 1:
                return data
        except Exception as e:  # network hiccup: retry the same range
            print(f"retry {start}: {e}", file=sys.stderr)
        time.sleep(2 ** attempt)
    raise SystemExit(f"range {start}-{end} failed")

def main():
    url = BASE + sys.argv[1]
    size = int(urllib.request.urlopen(urllib.request.Request(url, method="HEAD")).headers["Content-Length"])
    t0, pos, done, q = time.time(), 0, 0, collections.deque()
    with cf.ThreadPoolExecutor(WORKERS) as ex:
        while pos < size or q:
            while pos < size and len(q) < WORKERS * 2:
                end = min(pos + CHUNK, size) - 1
                q.append(ex.submit(fetch, url, pos, end)); pos = end + 1
            data = q.popleft().result()
            sys.stdout.buffer.write(data); done += len(data)
            if done % (CHUNK * 64) < CHUNK:
                print(f"{done/1e9:.1f}/{size/1e9:.1f} GB {done/1e6/(time.time()-t0):.0f} MB/s", file=sys.stderr, flush=True)
main()
