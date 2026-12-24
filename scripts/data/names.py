#!/usr/bin/env python3
"""names.py <region.osm.pbf>: adds the Arabic road names of names.tsv to the extract, for the map, search and instructions. The public map is not touched."""
import os, re, subprocess, sys
import osmium
src, here = sys.argv[1], os.path.dirname(os.path.abspath(__file__))
want = {}
for l in open(os.path.join(here, "names.tsv"), encoding="utf-8"):
    if l.startswith("#") or not l.strip(): continue
    ids, ar, en = l.rstrip("\n").split("\t")[:3]
    for i in ids.split(","): want[int(i)] = (ar, en)
tmp, osc, out = src + ".names.osm.pbf", src + ".names.osc.gz", src + ".new.osm.pbf"
subprocess.run(["osmium", "getid", src, *[f"w{i}" for i in want], "-o", tmp, "--overwrite"])  # ids that no longer exist are skipped
done = 0
if os.path.exists(osc): os.remove(osc)
with osmium.SimpleWriter(osc) as w:
    for o in osmium.FileProcessor(tmp, osmium.osm.WAY):
        if re.search("[\u0600-\u06ff]", o.tags.get("name", "")): continue
        ar, en = want[o.id]; t = dict(o.tags); t.update({"name": ar, "name:ar": ar}); t.setdefault("name:en", en)
        w.add(o.replace(tags=t, version=o.version + 1)); done += 1
if done:
    subprocess.run(["osmium", "apply-changes", src, osc, "-o", out, "--overwrite"], check=True)
    os.replace(out, src)
os.remove(tmp); os.remove(osc)
print("names added", done, "of", len(want))
