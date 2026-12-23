package com.seen.route;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.graphhopper.GraphHopper;
import com.graphhopper.routing.ev.*;
import com.graphhopper.routing.util.AllEdgesIterator;
import com.graphhopper.routing.util.EncodingManager;
import com.graphhopper.storage.BaseGraph;
import com.graphhopper.storage.NodeAccess;
import com.graphhopper.storage.TurnCostStorage;
import com.graphhopper.util.*;
import com.graphhopper.util.shapes.BBox;

import java.io.*;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.*;
import java.util.*;

/**
 * Writes the part of the graph inside a bounding box to one file for the on-device engine (packages/core/src/local/).
 * Layout, little endian: uint32 header length, JSON header, then the columns the header lists as name -> [offset, bytes].
 */
final class RegionExport {
    private static final Set<String> COLUMNS = Set.of(OSMWayID.KEY, "average_slope", "max_slope", "curvature", "orientation", "country");

    static void write(GraphHopper hopper, BBox box, Path out) throws IOException {
        BaseGraph g = hopper.getBaseGraph();
        NodeAccess na = g.getNodeAccess();
        EncodingManager em = hopper.getEncodingManager();
        BooleanEncodedValue access = em.getBooleanEncodedValue("car_access"), sub = em.getBooleanEncodedValue("car_subnetwork");
        IntEncodedValue way = em.getIntEncodedValue(OSMWayID.KEY);
        DecimalEncodedValue avg = em.getDecimalEncodedValue("average_slope"), max = em.getDecimalEncodedValue("max_slope"), curv = em.getDecimalEncodedValue("curvature");
        List<EncodedValue> evs = em.getEncodedValues().stream().filter(e -> !COLUMNS.contains(e.getName()) && !e.getName().contains("subnetwork") && !e.getName().contains("turn_") && !(e instanceof StringEncodedValue)).toList();

        Map<Integer, Integer> node = new HashMap<>();
        Map<Integer, Integer> edge = new HashMap<>();
        Map<String, Integer> names = new LinkedHashMap<>(Map.of("", 0));
        Map<List<Object>, Integer> combos = new LinkedHashMap<>();
        Col nodes = new Col(), ends = new Col(), dist = new Col(), geoAt = new Col(), geo = new Col(), name = new Col(), ref = new Col(), fwd = new Col(), rev = new Col(), ways = new Col(), slope = new Col(), curve = new Col(), turns = new Col();
        AllEdgesIterator it = g.getAllEdges();
        while (it.next()) {
            int a = it.getBaseNode(), b = it.getAdjNode();
            if (!box.contains(na.getLat(a), na.getLon(a)) && !box.contains(na.getLat(b), na.getLon(b))) continue;
            boolean f = it.get(access) && !it.get(sub), r = it.getReverse(access) && !it.getReverse(sub);
            if (!f && !r) continue;
            edge.put(it.getEdge(), edge.size());
            for (int n : new int[]{a, b}) {
                if (node.putIfAbsent(n, node.size()) == null) { nodes.i32((int) Math.round(na.getLat(n) * 1e6)); nodes.i32((int) Math.round(na.getLon(n) * 1e6)); }
                ends.i32(node.get(n));
            }
            dist.i32((int) Math.round(it.getDistance() * 1000));
            geoAt.i32(geo.size());
            PointList pl = it.fetchWayGeometry(FetchMode.ALL);
            int y = (int) Math.round(na.getLat(a) * 1e6), x = (int) Math.round(na.getLon(a) * 1e6), z = 0;
            geo.var(pl.size());
            for (int i = 0; i < pl.size(); i++) {
                int ny = (int) Math.round(pl.getLat(i) * 1e6), nx = (int) Math.round(pl.getLon(i) * 1e6), nz = (int) Math.round(pl.getEle(i) * 10);
                geo.zig(ny - y); geo.zig(nx - x); geo.zig(nz - z);
                y = ny; x = nx; z = nz;
            }
            name.i32(names.computeIfAbsent(Objects.requireNonNullElse(it.getName(), ""), k -> names.size()));
            ref.i32(names.computeIfAbsent(String.valueOf(Objects.requireNonNullElse(it.getValue(Parameters.Details.STREET_REF), "")), k -> names.size()));
            fwd.i32(f ? combos.computeIfAbsent(combo(it, evs, false), k -> combos.size()) : -1);
            rev.i32(r ? combos.computeIfAbsent(combo(it, evs, true), k -> combos.size()) : -1);
            ways.i32(it.get(way));
            slope.i8((int) Math.round(it.get(avg))); slope.i8((int) Math.round(it.get(max))); slope.i8((int) Math.round(it.getReverse(avg))); slope.i8((int) Math.round(it.getReverse(max)));
            curve.i8((int) Math.round(it.get(curv) * 100));
        }
        BooleanEncodedValue banned = em.getTurnBooleanEncodedValue(TurnRestriction.key("car"));
        TurnCostStorage.Iterator t = g.getTurnCostStorage().getAllTurnCosts();
        int count = 0;
        while (t.next()) {
            if (!t.get(banned)) continue;
            Integer from = edge.get(t.getFromEdge()), via = node.get(t.getViaNode()), to = edge.get(t.getToEdge());
            if (from == null || via == null || to == null) continue;
            turns.i32(from); turns.i32(via); turns.i32(to); count++;
        }

        Map<String, Col> cols = new LinkedHashMap<>();
        cols.put("nodes", nodes); cols.put("ends", ends); cols.put("dist", dist); cols.put("geoAt", geoAt); cols.put("name", name); cols.put("ref", ref);
        cols.put("fwd", fwd); cols.put("rev", rev); cols.put("ways", ways); cols.put("turns", turns); cols.put("slope", slope); cols.put("curve", curve); cols.put("geo", geo);
        Map<String, Object> head = new LinkedHashMap<>();
        head.put("version", 1); head.put("bbox", new double[]{box.minLon, box.minLat, box.maxLon, box.maxLat});
        head.put("dataDate", hopper.getProperties().get("datareader.data.date"));
        head.put("attributes", evs.stream().map(EncodedValue::getName).toList());
        head.put("combos", combos.keySet()); head.put("names", names.keySet());
        Map<String, int[]> at = new LinkedHashMap<>();
        int pos = 0;
        for (Map.Entry<String, Col> e : cols.entrySet()) { at.put(e.getKey(), new int[]{pos, e.getValue().size()}); pos += (e.getValue().size() + 3) / 4 * 4; }
        head.put("columns", at);
        byte[] json = new ObjectMapper().writeValueAsBytes(head);
        int padded = (json.length + 3) / 4 * 4;
        json = Arrays.copyOf(json, padded);
        for (int i = 0; i < padded; i++) if (json[i] == 0) json[i] = ' ';
        try (OutputStream o = new BufferedOutputStream(Files.newOutputStream(out))) {
            o.write(ByteBuffer.allocate(4).order(ByteOrder.LITTLE_ENDIAN).putInt(padded).array());
            o.write(json);
            for (Col c : cols.values()) { o.write(c.toByteArray()); for (int i = c.size(); i % 4 != 0; i++) o.write(0); }
        }
        System.out.printf("%s: %d nodes, %d edges, %d turn restrictions, %d attribute sets, %d names%n", out, node.size(), edge.size(), count, combos.size(), names.size());
    }

    private static List<Object> combo(EdgeIteratorState e, List<EncodedValue> evs, boolean reverse) {
        List<Object> l = new ArrayList<>(evs.size());
        for (EncodedValue ev : evs) {
            if (ev instanceof EnumEncodedValue<?> x) l.add((reverse ? e.getReverse(x) : e.get(x)).toString());
            else if (ev instanceof DecimalEncodedValue x) { double v = reverse ? e.getReverse(x) : e.get(x); l.add(Double.isInfinite(v) ? null : Math.round(v * 100) / 100.0); }
            else if (ev instanceof BooleanEncodedValue x) l.add(reverse ? e.getReverse(x) : e.get(x));
            else if (ev instanceof IntEncodedValue x) l.add(reverse ? e.getReverse(x) : e.get(x));
        }
        return l;
    }

    private static final class Col extends ByteArrayOutputStream {
        void i8(int v) { write(v); }
        void i32(int v) { write(v); write(v >> 8); write(v >> 16); write(v >> 24); }
        void var(int v) { while ((v & ~0x7f) != 0) { write(v & 0x7f | 0x80); v >>>= 7; } write(v); }
        void zig(int v) { var(v << 1 ^ v >> 31); }
    }
}
