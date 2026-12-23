"""Independent reference for the Riyadh tests: reads raw OSM tags/nodes of the given ways, without going through the engine."""
import json, sys, osmium
want = set(json.load(sys.stdin)); out = {}
class H(osmium.SimpleHandler):
    def way(self, w):
        if w.id in want: out[w.id] = {'tags': dict(w.tags), 'line': [[n.lon, n.lat] for n in w.nodes if n.location.valid()]}
H().apply_file(sys.argv[1], locations=True, idx='flex_mem')
json.dump(out, sys.stdout)
