#!/usr/bin/env python3
"""Service (frontage) roads beside highways, derived from geometry because the map does not name them as such.

    frontage.py <roads.osm.pbf> <dir with nodes.tsv> <service-roads.json>

A service road here is a one-way road of a lower class that runs in the same direction (within 22 degrees), 6-45 m to the
right of a motorway or trunk carriageway. In Riyadh 92 % of the matches lie 10-40 m away. It is "closed" where it is under construction or
recorded as private or no access. Temporary closures are not in the map and so not known.
Adds rows  frontage  <state>;was=<state before>  lat  lon  way  to nodes.tsv: at every change and at intervals between.
Writes the service roads themselves as [[state, [lon, lat, lon, lat ...]], ...] for the map layer. ODbL (c) OpenStreetMap contributors."""
import json, math, os, sys
import osmium

src, out, layer_file = sys.argv[1:4]
MAX_M, MIN_M, ANGLE, STEP, SHORT = 45, 6, 22, 50, 150
BESIDE = {"primary", "secondary", "tertiary", "unclassified", "residential", "service", "living_street", "road"}
G, MY = 900, 111195
kx = lambda lat: MY * math.cos(math.radians(lat))
bearing = lambda a, b, k: math.degrees(math.atan2((b[0] - a[0]) * k, (b[1] - a[1]) * MY)) % 360
span = lambda a, b, k: math.hypot((b[0] - a[0]) * k, (b[1] - a[1]) * MY)
grid, highways, beside = {}, [], []
for w in osmium.FileProcessor(src).with_locations():
    if not w.is_way(): continue
    t = w.tags; hw = t.get("highway")
    if not hw or t.get("junction") in ("roundabout", "circular"): continue
    one = t.get("oneway")
    big = hw in ("motorway", "trunk")
    if not (one in ("yes", "1", "-1") or hw == "motorway"): continue
    if not big and hw not in BESIDE and not (hw == "construction" and not t.get("construction", "").endswith("_link")): continue
    p = [(n.location.lon, n.location.lat) for n in w.nodes if n.location.valid()]
    if len(p) < 2: continue
    if one == "-1": p.reverse()
    if big: highways.append((w.id, p)); continue
    if t.get("service") in ("driveway", "parking_aisle", "drive-through"): continue
    closed = hw == "construction" or t.get("access") in ("no", "private") or t.get("motor_vehicle") in ("no", "private")
    k, me = kx(p[0][1]), len(beside); beside.append((p, closed))
    for s, (a, b) in enumerate(zip(p, p[1:])):
        n = max(1, int(span(a, b, k) // 60) + 1)
        for c in {(int((a[0] + (b[0] - a[0]) * i / n) * G), int((a[1] + (b[1] - a[1]) * i / n) * G)) for i in range(n + 1)}:
            grid.setdefault(c, []).append((a, b, bearing(a, b, k), closed, me, s))
def look(x, y, g, k):
    best, cx, cy, r = None, int(x * G), int(y * G), math.radians(g)
    for i in (-1, 0, 1):
        for j in (-1, 0, 1):
            for a, b, h, closed, me, s in grid.get((cx + i, cy + j), ()):
                if abs((h - g + 180) % 360 - 180) > ANGLE: continue
                dx, dy, px, py = (b[0] - a[0]) * k, (b[1] - a[1]) * MY, (x - a[0]) * k, (y - a[1]) * MY
                q = min(1, max(0, (px * dx + py * dy) / ((dx * dx + dy * dy) or 1))); ex, ey = dx * q - px, dy * q - py
                right, d = ex * math.cos(r) - ey * math.sin(r), math.hypot(ex, ey)
                if MIN_M <= right and d <= MAX_M and right >= 0.8 * d and (best is None or (closed, d) < best[0]): best = ((closed, d), me, s)   # an open one counts before a closed one
    return best
used, rows, km = {}, [], {"open": 0, "closed": 0, "none": 0}
for wid, p in highways:
    k, s = kx(p[0][1]), []   # samples: [metres, state, point]
    for a, b in zip(p, p[1:]):
        L, g = span(a, b, k), bearing(a, b, k); n = max(1, round(L / STEP))
        for i in range(n):
            f = look(a[0] + (b[0] - a[0]) * (i + .5) / n, a[1] + (b[1] - a[1]) * (i + .5) / n, g, k)
            if f: used.setdefault(f[1], set()).add(f[2])
            s.append([L / n, "none" if not f else "closed" if f[0][0] else "open", (a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n)])
    runs = []
    for m, st, at in s:
        if runs and runs[-1][1] == st: runs[-1][0] += m
        else: runs.append([m, st])
    for i in range(1, len(runs) - 1):   # a ramp or a side street interrupts the service road for a moment
        if runs[i][0] < SHORT and runs[i - 1][1] == runs[i + 1][1]: runs[i][1] = runs[i - 1][1]
    ends, at = [], 0
    for m, st in runs: at += m; ends.append((at, st))
    along, was, since, r = 0, None, 0, 0
    for m, _, at in s:
        while r < len(ends) - 1 and along + m / 2 > ends[r][0]: r += 1
        st = ends[r][1]; km[st] += m / 1000
        if st != was or since >= (1000 if st == "none" else 300): rows.append(f"frontage\t{st};was={was or st}\t{at[1]:.7f}\t{at[0]:.7f}\t{wid}\n"); since = 0
        was = st; along += m; since += m
nodes = os.path.join(out, "nodes.tsv")
with open(nodes) as f: keep = [l for l in f if not l.startswith("frontage\t")]
with open(nodes, "w") as f: f.writelines(keep + rows)
lines = []
for me, segs in used.items():
    p, closed = beside[me]; cur = None
    for i in sorted(segs):
        if cur and i - cur[1] <= 2: cur[1] = i
        else:
            if cur: lines.append((closed, p[cur[0]:cur[1] + 2]))
            cur = [i, i]
    lines.append((closed, p[cur[0]:cur[1] + 2]))
os.makedirs(os.path.dirname(layer_file) or ".", exist_ok=True)
with open(layer_file, "w") as f: json.dump([["closed" if c else "open", [round(v, 5) for q in l for v in q]] for c, l in lines], f, separators=(",", ":"))
print("service roads: highway km", {a: round(b) for a, b in km.items()}, "rows", len(rows), "lines", len(lines))
