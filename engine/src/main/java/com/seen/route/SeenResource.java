package com.seen.route;

import com.graphhopper.GraphHopper;
import com.graphhopper.GraphHopperConfig;
import com.graphhopper.routing.ev.*;
import com.graphhopper.routing.util.EdgeFilter;
import com.graphhopper.storage.BaseGraph;
import com.graphhopper.storage.NodeAccess;
import com.graphhopper.storage.index.Snap;
import com.graphhopper.util.*;
import jakarta.inject.Inject;
import jakarta.ws.rs.*;
import jakarta.ws.rs.core.MediaType;

import java.util.*;

@Path("seen")
@Produces(MediaType.APPLICATION_JSON)
public class SeenResource {
    private final GraphHopper hopper;
    private final GraphHopperConfig config;
    private final PlaceIndex places;

    @Inject
    public SeenResource(GraphHopper hopper, GraphHopperConfig config, PlaceIndex places) {
        this.hopper = hopper;
        this.config = config;
        this.places = places;
    }

    @GET
    @Path("meta")
    public Map<String, Object> meta() {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("engine", "graphhopper " + Constants.VERSION);
        m.put("dataset", config.getString("seen.dataset", "unknown"));
        m.put("dataDate", hopper.getProperties().get("datareader.data.date"));
        m.put("importDate", hopper.getProperties().get("datareader.import.date"));
        com.graphhopper.util.shapes.BBox b = hopper.getBaseGraph().getBounds();
        m.put("bbox", new double[]{b.minLon, b.minLat, b.maxLon, b.maxLat});
        m.put("elevation", hopper.hasElevation());
        m.put("places", places.size());
        m.put("roadNodes", places.nodeCount());
        return m;
    }

    @GET
    @Path("search")
    public List<PlaceIndex.Place> search(@QueryParam("q") String q, @QueryParam("lat") Double lat, @QueryParam("lon") Double lon,
                                         @QueryParam("limit") @DefaultValue("12") int limit) {
        if (q == null || q.isBlank() || q.length() > 200) return List.of();
        return places.search(q, lat, lon, Math.min(limit, 40));
    }

    @GET
    @Path("places")
    public List<Map<String, Object>> near(@QueryParam("kinds") String kinds, @QueryParam("lat") double lat, @QueryParam("lon") double lon,
                                          @QueryParam("radius") @DefaultValue("1000") double radius) {
        List<PlaceIndex.Place> l = places.near(new HashSet<>(Arrays.asList(kinds.split(","))), lat, lon, Math.min(radius, 50000));
        l.sort(Comparator.comparingDouble(p -> PlaceIndex.meters(lat, lon, p.lat, p.lon)));
        return l.stream().limit(60).map(p -> view(p, PlaceIndex.meters(lat, lon, p.lat, p.lon), -1)).toList();
    }

    private static Map<String, Object> view(PlaceIndex.Place p, double offset, double along) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", p.id); m.put("kind", p.kind); m.put("name", p.name); m.put("nameAr", p.nameAr); m.put("nameEn", p.nameEn);
        m.put("detail", p.detail); m.put("lat", p.lat); m.put("lon", p.lon); m.put("offsetM", Math.round(offset));
        if (along >= 0) m.put("alongM", Math.round(along));
        return m;
    }

    public static class Corridor {
        public List<double[]> points; // [lon, lat]
        public List<String> kinds;
        public double radius = 1000;
    }

    @POST
    @Path("corridor")
    @Consumes(MediaType.APPLICATION_JSON)
    public List<Map<String, Object>> corridor(Corridor c) {
        if (c == null || c.points == null || c.points.size() < 2 || c.kinds == null) throw new IllegalArgumentException("points and kinds are required");
        double radius = Math.max(50, Math.min(c.radius, 20000)), step = Math.max(200, radius * 0.8), along = 0, last = -1e9;
        Set<String> kinds = new HashSet<>(c.kinds);
        Map<String, double[]> best = new LinkedHashMap<>();
        Map<String, PlaceIndex.Place> found = new HashMap<>();
        for (int i = 1; i < c.points.size(); i++) {
            double[] a = c.points.get(i - 1), b = c.points.get(i);
            double len = PlaceIndex.meters(a[1], a[0], b[1], b[0]);
            int n = Math.max(1, (int) Math.ceil(len / step));
            for (int k = 0; k <= n; k++) {
                double t = (double) k / n, at = along + t * len;
                if (at - last < step && !(i == c.points.size() - 1 && k == n)) continue;
                last = at;
                for (PlaceIndex.Place p : places.near(kinds, a[1] + (b[1] - a[1]) * t, a[0] + (b[0] - a[0]) * t, radius * 1.5)) found.putIfAbsent(p.id, p);
            }
            along += len;
        }
        // exact offset and position along the route
        double[] cum = new double[c.points.size()];
        for (int i = 1; i < cum.length; i++) cum[i] = cum[i - 1] + PlaceIndex.meters(c.points.get(i - 1)[1], c.points.get(i - 1)[0], c.points.get(i)[1], c.points.get(i)[0]);
        List<Map<String, Object>> out = new ArrayList<>();
        for (PlaceIndex.Place p : found.values()) {
            double bd = Double.MAX_VALUE, ba = 0, kx = 111195 * Math.cos(Math.toRadians(p.lat));
            for (int i = 1; i < cum.length; i++) {
                double[] a = c.points.get(i - 1), b = c.points.get(i);
                double ax = (a[0] - p.lon) * kx, ay = (a[1] - p.lat) * 111195, dx = (b[0] - a[0]) * kx, dy = (b[1] - a[1]) * 111195;
                double l2 = dx * dx + dy * dy, t = l2 == 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2));
                double d = Math.hypot(ax + t * dx, ay + t * dy);
                if (d < bd) { bd = d; ba = cum[i - 1] + t * (cum[i] - cum[i - 1]); }
            }
            if (bd <= radius) out.add(view(p, bd, ba));
        }
        out.sort(Comparator.comparingDouble(m -> ((Long) m.get("alongM"))));
        return out.size() > 2000 ? out.subList(0, 2000) : out;
    }

    public static class Annotate {
        public List<double[]> points;
        public List<List<Object>> ways; // [from, to, osm_way_id] as returned by the osm_way_id path detail
    }

    /** Point features (signals, bumps, barriers...) that lie on the ways the route really uses, so nodes on roads above/below are not counted. */
    @POST
    @Path("annotate")
    @Consumes(MediaType.APPLICATION_JSON)
    public List<Map<String, Object>> annotate(Annotate req) {
        if (req == null || req.points == null || req.ways == null) throw new IllegalArgumentException("points and ways are required");
        double[] cum = new double[req.points.size()];
        for (int i = 1; i < cum.length; i++) cum[i] = cum[i - 1] + PlaceIndex.meters(req.points.get(i - 1)[1], req.points.get(i - 1)[0], req.points.get(i)[1], req.points.get(i)[0]);
        Set<PlaceIndex.RoadNode> seen = Collections.newSetFromMap(new IdentityHashMap<>());
        List<Map<String, Object>> out = new ArrayList<>();
        for (List<Object> w : req.ways) {
            if (w.size() < 3 || w.get(2) == null) continue;
            int from = ((Number) w.get(0)).intValue(), to = Math.min(((Number) w.get(1)).intValue(), cum.length - 1);
            long way = ((Number) w.get(2)).longValue();
            for (int i = Math.max(0, from); i < to; i++) {
                double[] a = req.points.get(i), b = req.points.get(i + 1);
                final int idx = i;
                places.nodesOnSegment(a[1], a[0], b[1], b[0], way, 4, (n, t) -> {
                    if (!seen.add(n)) return;
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("type", n.type); m.put("subtype", n.subtype); m.put("lat", n.lat); m.put("lon", n.lon);
                    m.put("alongM", Math.round(cum[idx] + t * (cum[idx + 1] - cum[idx])));
                    out.add(m);
                });
            }
        }
        out.sort(Comparator.comparingLong(m -> (Long) m.get("alongM")));
        return out;
    }

    /** The street under a point, and every connected way that carries the same name (or ref). */
    @GET
    @Path("street")
    public Map<String, Object> street(@QueryParam("lat") double lat, @QueryParam("lon") double lon) {
        Snap snap = hopper.getLocationIndex().findClosest(lat, lon, EdgeFilter.ALL_EDGES);
        if (!snap.isValid()) throw new NotFoundException("no road near this point");
        EdgeIteratorState edge = snap.getClosestEdge();
        IntEncodedValue wayEnc = hopper.getEncodingManager().getIntEncodedValue(OSMWayID.KEY);
        String name = edge.getName(), ref = String.valueOf(Objects.requireNonNullElse(edge.getValue(Parameters.Details.STREET_REF), ""));
        Set<Integer> ways = new LinkedHashSet<>(List.of(edge.get(wayEnc)));
        List<List<double[]>> lines = new ArrayList<>(List.of(line(edge)));
        if (!name.isEmpty() || !ref.isEmpty()) {
            BaseGraph g = hopper.getBaseGraph();
            EdgeExplorer ex = g.createEdgeExplorer();
            ArrayDeque<int[]> q = new ArrayDeque<>(List.of(new int[]{edge.getBaseNode(), 0}, new int[]{edge.getAdjNode(), 0}));
            Set<Integer> nodes = new HashSet<>(List.of(edge.getBaseNode(), edge.getAdjNode()));
            Set<Integer> edges = new HashSet<>(List.of(edge.getEdge()));
            while (!q.isEmpty() && edges.size() < 4000) {
                int[] cur = q.poll();
                EdgeIterator it = ex.setBaseNode(cur[0]);
                while (it.next()) {
                    String r = String.valueOf(Objects.requireNonNullElse(it.getValue(Parameters.Details.STREET_REF), ""));
                    boolean same = !name.isEmpty() ? name.equals(it.getName()) : ref.equals(r);
                    // hop over up to 2 unnamed connectors so both carriageways of a divided road are found
                    int gap = same ? 0 : cur[1] + 1;
                    if (gap > 2 || !edges.add(it.getEdge())) continue;
                    if (same) { ways.add(it.get(wayEnc)); lines.add(line(it.detach(false))); } else edges.remove(it.getEdge());
                    if (nodes.add(it.getAdjNode())) q.add(new int[]{it.getAdjNode(), gap});
                }
            }
        }
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("name", name); m.put("ref", ref); m.put("wayId", edge.get(wayEnc)); m.put("wayIds", ways);
        m.put("distanceM", Math.round(snap.getQueryDistance()));
        m.put("snapped", new double[]{snap.getSnappedPoint().getLon(), snap.getSnappedPoint().getLat()});
        m.put("segment", line(edge)); m.put("lines", lines);
        Map<String, String> tags = new LinkedHashMap<>();
        for (EncodedValue ev : hopper.getEncodingManager().getEncodedValues()) {
            if (ev.getName().startsWith("turn") || ev.getName().contains("subnetwork")) continue;
            if (ev instanceof EnumEncodedValue<?> e) tags.put(ev.getName(), String.valueOf(edge.get(e)));
            else if (ev instanceof StringEncodedValue) continue;
            else if (ev instanceof DecimalEncodedValue d) tags.put(ev.getName(), String.valueOf(edge.get(d)));
            else if (ev instanceof IntEncodedValue i) tags.put(ev.getName(), String.valueOf(edge.get(i)));
        }
        m.put("properties", tags);
        return m;
    }

    /** Nearest real junction (3+ roads) with the ways that meet there. */
    @GET
    @Path("junction")
    public Map<String, Object> junction(@QueryParam("lat") double lat, @QueryParam("lon") double lon) {
        Snap snap = hopper.getLocationIndex().findClosest(lat, lon, EdgeFilter.ALL_EDGES);
        if (!snap.isValid()) throw new NotFoundException("no road near this point");
        BaseGraph g = hopper.getBaseGraph();
        NodeAccess na = g.getNodeAccess();
        IntEncodedValue wayEnc = hopper.getEncodingManager().getIntEncodedValue(OSMWayID.KEY);
        EdgeExplorer ex = g.createEdgeExplorer();
        int best = -1; double bd = Double.MAX_VALUE;
        ArrayDeque<Integer> q = new ArrayDeque<>(List.of(snap.getClosestEdge().getBaseNode(), snap.getClosestEdge().getAdjNode()));
        Set<Integer> seen = new HashSet<>(q);
        while (!q.isEmpty() && seen.size() < 300) {
            int n = q.poll(), deg = 0;
            EdgeIterator it = ex.setBaseNode(n);
            while (it.next()) { deg++; if (seen.add(it.getAdjNode())) q.add(it.getAdjNode()); }
            double d = PlaceIndex.meters(lat, lon, na.getLat(n), na.getLon(n));
            if (deg >= 3 && d < bd) { bd = d; best = n; }
        }
        if (best < 0) throw new NotFoundException("no junction near this point");
        Set<Integer> ways = new LinkedHashSet<>();
        Set<String> names = new LinkedHashSet<>();
        EdgeIterator it = ex.setBaseNode(best);
        while (it.next()) { ways.add(it.get(wayEnc)); if (!it.getName().isEmpty()) names.add(it.getName()); }
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("lat", na.getLat(best)); m.put("lon", na.getLon(best)); m.put("wayIds", ways); m.put("names", names); m.put("distanceM", Math.round(bd));
        return m;
    }

    private static List<double[]> line(EdgeIteratorState e) {
        PointList pl = e.fetchWayGeometry(FetchMode.ALL);
        List<double[]> l = new ArrayList<>(pl.size());
        for (int i = 0; i < pl.size(); i++) l.add(new double[]{pl.getLon(i), pl.getLat(i)});
        return l;
    }
}
