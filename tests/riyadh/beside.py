"""Independent check: which one-way lower-class roads lie 6-60 m to the right of each probe [[at], [next point]], by brute force over the raw roads."""
import json, math, sys
import osmium
probes = json.load(sys.stdin); found = [set() for _ in probes]
x0, x1 = min(p[0][0] for p in probes) - .01, max(p[0][0] for p in probes) + .01; y0, y1 = min(p[0][1] for p in probes) - .01, max(p[0][1] for p in probes) + .01
LOW = {"primary", "secondary", "tertiary", "unclassified", "residential", "service", "living_street", "road"}
for w in osmium.FileProcessor(sys.argv[1]).with_locations():
    if not w.is_way() or w.tags.get("highway") not in LOW or w.tags.get("oneway") not in ("yes", "1"): continue
    p = [(n.location.lon, n.location.lat) for n in w.nodes if n.location.valid()]
    if not p or not (x0 < p[0][0] < x1 and y0 < p[0][1] < y1): continue
    state = "closed" if w.tags.get("access") in ("no", "private") else "open"
    for i, (at, to) in enumerate(probes):
        k = 111195 * math.cos(math.radians(at[1])); hx, hy = (to[0] - at[0]) * k, (to[1] - at[1]) * 111195; h = math.hypot(hx, hy) or 1; hx, hy = hx / h, hy / h
        for a, b in zip(p, p[1:]):
            ax, ay, bx, by = (a[0] - at[0]) * k, (a[1] - at[1]) * 111195, (b[0] - at[0]) * k, (b[1] - at[1]) * 111195; dx, dy = bx - ax, by - ay; L = math.hypot(dx, dy)
            if not L or (dx * hx + dy * hy) / L < .9: continue
            q = min(1, max(0, -(ax * dx + ay * dy) / L ** 2)); ex, ey = ax + dx * q, ay + dy * q; right = ex * hy - ey * hx
            if 6 <= right <= 60 and abs(ex * hx + ey * hy) < 30: found[i].add(state)
print(json.dumps([sorted(f) for f in found]))
