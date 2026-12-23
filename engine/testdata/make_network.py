#!/usr/bin/env python3
"""Synthetic road network with fully known properties (NOT real geography). Parallel corridors link West (A) and East (B)."""
import sys
LAT0, LON0, KX, KY = 24.70, 46.60, 1 / 101000, 1 / 111195   # metres -> degrees
nodes, ways, rels = [], [], []
def N(x, y, **t): nodes.append((len(nodes) + 1, LAT0 - y * KY, LON0 + x * KX, t)); return len(nodes)
def W(refs, **t): ways.append((1000 + len(ways), refs, t)); return ways[-1][0]
rows = 8; W0, E0 = [], []
for r in range(rows): W0.append(N(0, 600 * r)); E0.append(N(3000, 600 * r))
A = dict(surface="asphalt")
def corridor(r, name, mid, base, midnode={}):
    a, b = N(1300, 600 * r, **midnode), N(1700, 600 * r)
    W([W0[r], a], name=name, **base); w = W([a, b], name=name, **{**base, **mid}); W([b, E0[r]], name=name, **base); return w
corridor(0, "Bridge Road", dict(bridge="yes", layer="2"), dict(highway="primary", maxspeed="90", **A))
corridor(1, "Tunnel Road", dict(tunnel="yes", layer="-1"), dict(highway="primary", maxspeed="90", **A))
corridor(2, "Dirt Road", dict(surface="dirt"), dict(highway="secondary", maxspeed="70"))
corridor(3, "Bump Street", {}, dict(highway="secondary", maxspeed="70", **A), dict(traffic_calming="bump"))
corridor(4, "Low Road", dict(maxheight="2.5"), dict(highway="secondary", maxspeed="70", **A))
corridor(5, "Signal Avenue", dict(lit="yes"), dict(highway="secondary", maxspeed="70", lanes="4", **A), dict(highway="traffic_signals"))
corridor(6, "Toll Highway", dict(toll="yes"), dict(highway="trunk", maxspeed="100", oneway="no", **A))
corridor(7, "Long Way", {}, dict(highway="tertiary", maxspeed="60", **A))
for r in range(rows - 1):
    W([W0[r], W0[r + 1]], name="West Street", highway="secondary", maxspeed="60", **A)
    W([E0[r], E0[r + 1]], name="East Street", highway="secondary", maxspeed="60", **A)
sW, sE = N(-600, 0), N(3600, 0)                       # start / end stubs (parking of the trip)
W([sW, W0[0]], name="West Gate", highway="secondary", maxspeed="60", **A)
W([E0[0], sE], name="East Gate", highway="secondary", maxspeed="60", **A)
isl, isl2 = N(3600, -500), N(3600, -900)              # island reachable only over a bridge
W([sE, isl], name="Island Bridge", highway="secondary", bridge="yes", layer="1", maxspeed="60", **A)
W([isl, isl2], name="Island Road", highway="residential", **A)
o1, o2 = N(-600, 600), N(-600, 1200)                  # one-way street: only northbound (o2 -> sW)
W([o2, o1, sW], name="Oneway Street", highway="tertiary", oneway="yes", maxspeed="50", **A)
W([o2, W0[2]], name="Legal Return", highway="tertiary", maxspeed="50", **A)
c1, c2, c3, c4 = N(5000, 0), N(5800, 0), N(5800, 25), N(5000, 25)   # divided road + median u-turn connector
c0, c5 = N(4400, 0), N(4400, 25)
W([sE, c0], name="Median Road", highway="primary", maxspeed="80", **A)
W([c0, c1, c2], name="Median Road", highway="primary", oneway="yes", maxspeed="80", **A)
W([c3, c4, c5], name="Median Road", highway="primary", oneway="yes", maxspeed="80", **A)
W([c5, c0], highway="secondary", **A); ut = W([c1, c4], highway="primary_link", oneway="yes", **A)
far = N(6200, 0); W([c2, far], name="Median Road", highway="primary", **A); W([far, c3], name="Median Road", highway="primary", **A)
N(1500, 620, amenity="fuel", name="Test Fuel"); N(1500, 3020, amenity="fuel", name="Fuel Signal Avenue"); N(10, 4200, amenity="restaurant", name="Test Restaurant")
out = ['<?xml version="1.0" encoding="UTF-8"?>', '<osm version="0.6" generator="seen-test">']
tg = lambda t: "".join(f'<tag k="{k}" v="{v}"/>' for k, v in t.items())
for i, la, lo, t in nodes: out.append(f'<node id="{i}" version="1" timestamp="2026-01-01T00:00:00Z" lat="{la:.7f}" lon="{lo:.7f}">{tg(t)}</node>')
for i, refs, t in ways: out.append(f'<way id="{i}" version="1" timestamp="2026-01-01T00:00:00Z">' + "".join(f'<nd ref="{r}"/>' for r in refs) + tg(t) + '</way>')
out.append("</osm>"); open(sys.argv[1], "w").write("\n".join(out))
