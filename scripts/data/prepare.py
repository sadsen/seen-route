#!/usr/bin/env python3
"""OSM extract -> inputs of the SEEN engine.

    prepare.py <in.osm.pbf> <outdir>

Writes  roads.osm.pbf  highways/ferries + their nodes + turn restrictions, with one derived tag
                       (seen:uturn=yes on short one-way connectors that reverse the direction of travel,
                       seen:smallbridge=yes on short bridges over no road or railway, e.g. wadi crossings, and on short
                       bridges that carry an ordinary street straight across a highway below it; the latter also get seen:crossing=yes)
        places.tsv     id kind lat lon weight name name_ar name_en detail   (search + POIs)
        nodes.tsv      type subtype lat lon way_ids                         (signals, bumps, barriers ...; bridge/tunnel rows carry recorded facts)
Everything is ODbL (c) OpenStreetMap contributors.
"""
import math, os, subprocess, sys
import osmium

src, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
P = lambda n: os.path.join(out, n)
tmp_roads, tmp_poi = P("tmp-roads.osm.pbf"), P("tmp-poi.osm.pbf")
run = lambda *a: subprocess.run(["osmium", *a, "--overwrite"], check=True)
run("tags-filter", src, "w/highway", "w/route=ferry", "r/type=restriction", "n/traffic_calming", "n/barrier", "n/highway=traffic_signals,stop,give_way,mini_roundabout,speed_camera", "n/crossing=traffic_signals", "n/railway=level_crossing", "n/ford", "-o", tmp_roads)

# --- pass 1: way geometry + topology -------------------------------------------------
NOT_CAR = {"footway", "path", "steps", "cycleway", "pedestrian", "bridleway", "corridor", "construction", "proposed", "platform", "elevator"}
def bearing(a, b):
    return math.degrees(math.atan2((b[0] - a[0]) * math.cos(math.radians(a[1])), b[1] - a[1])) % 360
def dist(a, b):
    return math.hypot((b[0] - a[0]) * 111195 * math.cos(math.radians(a[1])), (b[1] - a[1]) * 111195)
def angdiff(a, b):
    return abs((a - b + 180) % 360 - 180)

arr, dep, cand, node_ways = {}, {}, [], {}
newest = None   # newest edit in the extract = effective data date
interesting = {}   # node id -> (type, subtype, lat, lon)
for n in osmium.FileProcessor(tmp_roads, osmium.osm.NODE):
    t = n.tags
    k = None
    if "traffic_calming" in t and t["traffic_calming"] != "no": k = ("bump", t["traffic_calming"])
    elif t.get("highway") == "traffic_signals" or t.get("crossing") == "traffic_signals": k = ("signal", t.get("crossing", ""))
    elif t.get("railway") == "level_crossing": k = ("level_crossing", t.get("crossing:barrier", ""))
    elif t.get("highway") in ("stop", "give_way", "mini_roundabout", "speed_camera"): k = (t["highway"], "")
    elif "barrier" in t: k = ("barrier", t["barrier"])
    elif "ford" in t: k = ("ford", t["ford"])
    if k: interesting[n.id] = (*k, n.lat, n.lon)

for w in osmium.FileProcessor(tmp_roads).with_locations():
    if not w.is_way(): continue
    if newest is None or w.timestamp > newest: newest = w.timestamp
    hw = w.tags.get("highway")
    if not hw or hw in NOT_CAR: continue
    pts = [(n.ref, (n.location.lon, n.location.lat)) for n in w.nodes if n.location.valid()]
    for ref, _ in pts:
        if ref in interesting: node_ways.setdefault(ref, []).append(w.id)
    if len(pts) < 2: continue
    one = w.tags.get("oneway")
    if one == "-1": pts.reverse()
    if one not in ("yes", "1", "-1") or w.tags.get("junction") in ("roundabout", "circular"): continue
    length = sum(dist(pts[i][1], pts[i + 1][1]) for i in range(len(pts) - 1))
    if length < 90 and hw in ("motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link", "service", "unclassified"):
        cand.append((w.id, pts[0][0], pts[-1][0]))
        continue
    if hw.endswith("_link"): continue
    for i, (ref, c) in enumerate(pts):   # one-way main carriageways only
        if i: arr.setdefault(ref, []).append(bearing(pts[i - 1][1], c))
        if i < len(pts) - 1: dep.setdefault(ref, []).append(bearing(c, pts[i + 1][1]))
uturn = {wid for wid, a, b in cand if a in arr and b in dep and any(angdiff(x, y) > 150 for x in arr[a] for y in dep[b])}

# --- pass 2: what does every bridge pass over? Small = short, on an ordinary road, one level up, and either no road or railway below,
# or a street that simply continues across a motorway/trunk (there is no other way straight on, and it is not a flyover that skips a junction) ---
SMALL_M, BIG_ROADS, STREETS = 130, {"motorway", "motorway_link", "trunk", "trunk_link"}, {"secondary", "tertiary", "unclassified", "residential", "living_street", "service"}
RAILS = {"rail", "light_rail", "subway", "tram", "narrow_gauge"}
tmp_under = P("tmp-under.osm.pbf")
run("tags-filter", src, "w/highway", "w/waterway", "w/natural=water", "w/railway", "-o", tmp_under)
def on(t, k): return t.get(k, "no") not in ("no", "culvert")
def layer(t):
    try: return int(float(t["layer"])) if "layer" in t else 1 if on(t, "bridge") else -1 if on(t, "tunnel") else 0
    except ValueError: return 0
def cells(a, b):
    x0, x1 = sorted((int(a[0] * 400), int(b[0] * 400))); y0, y1 = sorted((int(a[1] * 400), int(b[1] * 400)))
    return [(x, y) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1)]
def crosses(a, b, c, d):
    o = lambda p, q, r: (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
    return o(a, b, c) * o(a, b, d) < 0 and o(c, d, a) * o(c, d, b) < 0
built, near = {}, {}     # bridges and tunnels; grid cell -> bridge segments
for w in osmium.FileProcessor(tmp_roads).with_locations():
    if not w.is_way() or not (on(w.tags, "bridge") or on(w.tags, "tunnel")) or w.tags.get("highway", "footway") in NOT_CAR: continue
    pts = [(n.location.lon, n.location.lat) for n in w.nodes if n.location.valid()]
    if len(pts) < 2: continue
    built[w.id] = {"t": dict(w.tags), "pts": pts, "len": sum(dist(a, b) for a, b in zip(pts, pts[1:])), "over": {}, "across": ""}
    if on(w.tags, "bridge"):
        for a, b in zip(pts, pts[1:]):
            for c in cells(a, b): near.setdefault(c, []).append((w.id, a, b))
for w in osmium.FileProcessor(tmp_under).with_locations():
    if not w.is_way(): continue
    t = w.tags; hw = t.get("highway")
    kind = "road" if hw and hw not in NOT_CAR else "rail" if t.get("railway") in RAILS else "water" if "waterway" in t or t.get("natural") == "water" else None
    if not kind: continue
    pts, l = [(n.location.lon, n.location.lat) for n in w.nodes if n.location.valid()], layer(t)
    for a, b in zip(pts, pts[1:]):
        for c in cells(a, b):
            for wid, p, q in near.get(c, ()):
                if wid != w.id and (kind == "water" or l < layer(built[wid]["t"])) and crosses(p, q, a, b):
                    built[wid]["over"].setdefault(kind, t.get("name", ""))
                    if hw in ("motorway", "trunk"): built[wid]["across"] = built[wid]["over"]["road"] = t.get("name", "") or "-"
small = {i for i, b in built.items() if on(b["t"], "bridge") and "rail" not in b["over"] and ("road" not in b["over"] or b["across"] and b["t"]["highway"] in STREETS) and b["len"] <= SMALL_M and layer(b["t"]) <= 1 and b["t"]["bridge"] != "viaduct"
         and b["t"]["highway"] not in BIG_ROADS}
crossing = {i for i in small if built[i]["across"]}   # a street that goes straight on over a highway: told apart from wadi bridges
def facts(i, b):
    t, over = b["t"], next((k for k in ("road", "rail", "water") if k in b["over"]), "")
    d = {"len": round(b["len"]), "small": "1" if i in small else "", "cross": "1" if i in crossing else "", "over": over, "overName": b["over"].get(over, "").strip("-"), "layer": t.get("layer", ""), "height": t.get("height", ""), "width": t.get("width", ""), "lanes": t.get("lanes", ""),
         "maxheight": t.get("maxheight", ""), "maxweight": t.get("maxweight", ""), "maxspeed": t.get("maxspeed", ""), "name": t.get("bridge:name") or t.get("tunnel:name") or t.get("name", ""), "surface": t.get("surface", "")}
    return ";".join(f"{k}={str(v).replace(';', ',').replace(chr(9), ' ')}" for k, v in d.items() if v not in ("", None))
print("bridges", sum(on(b["t"], "bridge") for b in built.values()), "small", len(small), flush=True)

with open(P("nodes.tsv"), "w") as f:
    for i, b in built.items():
        lo, la = b["pts"][len(b["pts"]) // 2] if len(b["pts"]) > 2 else ((b["pts"][0][0] + b["pts"][1][0]) / 2, (b["pts"][0][1] + b["pts"][1][1]) / 2)
        f.write(f"{'bridge' if on(b['t'], 'bridge') else 'tunnel'}\t{facts(i, b)}\t{la:.7f}\t{lo:.7f}\t{i}\n")
    for nid, (k, s, la, lo) in interesting.items():
        if nid in node_ways:
            f.write(f"{k}\t{s}\t{la:.7f}\t{lo:.7f}\t{','.join(map(str, node_ways[nid]))}\n")
print("road nodes", len(node_ways), "u-turn connectors", len(uturn), flush=True)

if os.path.exists(P("roads.osm.pbf")): os.remove(P("roads.osm.pbf"))
reader = osmium.io.Reader(src)
header = reader.header(); reader.close()
if newest and not header.get("osmosis_replication_timestamp", ""): header.set("osmosis_replication_timestamp", newest.strftime("%Y-%m-%dT%H:%M:%SZ"))
with osmium.SimpleWriter(P("roads.osm.pbf"), header=header) as wr:
    for o in osmium.FileProcessor(tmp_roads):
        if o.is_way() and (o.id in uturn or o.id in small):
            t = dict(o.tags)
            if o.id in uturn: t["seen:uturn"] = "yes"
            if o.id in small: t["seen:smallbridge"] = "yes"
            if o.id in crossing: t["seen:crossing"] = "yes"
            wr.add(o.replace(tags=t))
        else:
            wr.add(o)

# --- places ---------------------------------------------------------------------------
run("tags-filter", src, "nwr/amenity", "nwr/shop", "nwr/tourism", "nwr/leisure=park,stadium,garden,nature_reserve,sports_centre", "nwr/office", "nwr/historic",
    "nwr/highway=rest_area,services", "n/place", "nwr/place=neighbourhood,suburb,quarter", "n/entrance", "n/barrier=gate,lift_gate", "nwr/addr:housenumber",
    "nwr/aeroway=aerodrome,terminal", "nwr/public_transport=station", "nwr/railway=station", "nwr/building=mosque,hospital,university", "n/natural=peak,spring", "nwr/landuse=education,retail,commercial", "w/highway", "-o", tmp_poi)
PLACE_W = {"city": 12, "town": 9, "village": 6, "suburb": 6, "neighbourhood": 5, "quarter": 5, "hamlet": 3, "locality": 1, "island": 4, "region": 6, "state": 6}
def classify(t):
    a, s, tr, h = t.get("amenity"), t.get("shop"), t.get("tourism"), t.get("highway")
    if a == "fuel": return "fuel", 2
    if a == "charging_station": return "charging", 2
    if a == "place_of_worship": return ("mosque" if t.get("religion", "muslim") == "muslim" else "place"), 2
    if t.get("building") == "mosque": return "mosque", 2
    if a in ("restaurant", "fast_food", "food_court"): return "restaurant", 1
    if a == "cafe": return "cafe", 1
    if a in ("hospital", "clinic") or t.get("building") == "hospital": return "hospital", 4 if a != "clinic" else 2
    if a == "toilets": return "toilets", 0
    if h in ("rest_area", "services"): return "rest_area", 3
    if s in ("car_repair", "tyres", "car_parts") or a == "car_repair": return "workshop", 1
    if tr in ("hotel", "motel", "guest_house", "apartment", "chalet", "hostel", "camp_site", "caravan_site"): return "lodging", 2
    if tr == "viewpoint": return "viewpoint", 2
    if tr in ("attraction", "museum", "theme_park", "zoo", "gallery") or "historic" in t: return "attraction", 4
    if t.get("leisure") in ("park", "garden", "nature_reserve"): return "park", 3
    if a == "parking": return "parking", 0
    if s in ("supermarket", "convenience"): return "supermarket", 1
    if "entrance" in t and t["entrance"] != "no": return "entrance", 0
    if t.get("barrier") in ("gate", "lift_gate"): return "gate", 0
    if "place" in t: return "place", PLACE_W.get(t["place"], 1)
    if "aeroway" in t: return "transport", 8 if t["aeroway"] == "aerodrome" and "iata" in t else 3
    if t.get("public_transport") == "station" or t.get("railway") == "station": return "transport", 4
    if a in ("university", "townhall", "courthouse", "stadium") or t.get("leisure") == "stadium": return "facility", 4
    if s == "mall": return "facility", 5
    if a or s or tr or "office" in t or "leisure" in t or "natural" in t or "landuse" in t: return "facility", 1
    if "addr:housenumber" in t: return "address", 0
    return None
clean = lambda s: (s or "").replace("\t", " ").replace("\n", " ").strip()
KEEP_UNNAMED = {"fuel", "charging", "mosque", "restaurant", "hospital", "toilets", "rest_area", "workshop", "lodging", "viewpoint", "parking", "entrance", "gate", "supermarket", "cafe"}
streets, n_places, counts = set(), 0, {}
ROAD_W = {"motorway": 4, "trunk": 4, "primary": 3, "secondary": 3, "tertiary": 2}
with open(P("places.tsv"), "w") as f:
    def emit(pid, kind, la, lo, w, t, detail=""):
        global n_places
        name = clean(t.get("name") or t.get("name:ar") or t.get("name:en") or t.get("brand"))
        if kind == "address": name = f"{t['addr:housenumber']} {t.get('addr:street', '')}".strip()
        if t.get("wikidata"): w += 1
        f.write("\t".join([pid, kind, f"{la:.6f}", f"{lo:.6f}", str(w), clean(name), clean(t.get("name:ar")), clean(t.get("name:en") or t.get("int_name")), clean(detail)]) + "\n")
        n_places += 1; counts[kind] = counts.get(kind, 0) + 1
    def detail(t):
        return ";".join(f"{k}={clean(t[k]).replace(';', ',')}" for k in ("opening_hours", "phone", "wheelchair", "access", "entrance", "ref", "place", "addr:street", "addr:city", "socket:type2", "fuel:diesel", "parking", "wikidata") if k in t)
    done = set()
    for o in osmium.FileProcessor(tmp_poi).with_locations():
        t = dict(o.tags)
        if o.is_node(): la, lo, pid = o.lat, o.lon, f"n{o.id}"
        elif o.is_way():
            ps = [n.location for n in o.nodes if n.location.valid()]
            if not ps: continue
            if "highway" in t and t["highway"] not in ("rest_area", "services"):
                nm = t.get("name") or t.get("name:en")
                if not nm: continue
                m = ps[len(ps) // 2]
                key = (nm, round(m.lat / 0.02), round(m.lon / 0.02))
                if key in streets: continue
                streets.add(key)
                emit(f"w{o.id}", "street", m.lat, m.lon, ROAD_W.get(t["highway"], 1), t, f"ref={t['ref']}" if "ref" in t else "")
                continue
            la, lo, pid = sum(p.lat for p in ps) / len(ps), sum(p.lon for p in ps) / len(ps), f"w{o.id}"
        else: continue
        c = classify(t)
        if not c or pid in done: continue
        if c[0] != "address" and c[0] not in KEEP_UNNAMED and not (t.get("name") or t.get("name:ar") or t.get("name:en")): continue
        done.add(pid); emit(pid, c[0], la, lo, c[1], t, detail(t))
print("places", n_places, counts)
os.remove(tmp_roads); os.remove(tmp_poi); os.remove(tmp_under)
