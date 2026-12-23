package com.seen.route;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.regex.Pattern;

/** In-memory index over places.tsv (search + points of interest) and nodes.tsv (point features on roads). */
public class PlaceIndex {
    public static final class Place {
        public String id, kind, name, nameAr, nameEn, detail;
        public double lat, lon;
        transient int weight;
    }

    public static final class RoadNode {
        public String type, subtype;
        public double lat, lon;
        transient long[] ways;
    }

    private static final Set<String> SERVICE = Set.of("fuel", "restaurant", "mosque", "rest_area", "hospital", "workshop", "lodging", "supermarket", "charging", "cafe", "toilets");
    private static final double CELL = 0.05, NODE_CELL = 0.002;
    private final List<Place> places = new ArrayList<>();
    private final Map<String, Map<Long, List<Place>>> byKind = new HashMap<>();
    private final TreeMap<String, int[]> tokens = new TreeMap<>();
    private final Map<Long, List<RoadNode>> nodes = new HashMap<>();
    private int nodeCount;

    public PlaceIndex(String placesFile, String nodesFile) {
        try {
            if (placesFile != null && Files.exists(Path.of(placesFile))) loadPlaces(Path.of(placesFile));
            if (nodesFile != null && Files.exists(Path.of(nodesFile))) loadNodes(Path.of(nodesFile));
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    public int size() { return places.size(); }
    public int nodeCount() { return nodeCount; }

    private void loadPlaces(Path file) throws IOException {
        Map<String, List<Integer>> tmp = new HashMap<>();
        Map<String, String> intern = new HashMap<>();
        try (BufferedReader r = Files.newBufferedReader(file, StandardCharsets.UTF_8)) {
            for (String line; (line = r.readLine()) != null; ) {
                String[] c = line.split("\t", -1);
                if (c.length < 9) continue;
                Place p = new Place();
                p.id = c[0]; p.kind = intern.computeIfAbsent(c[1], k -> k);
                p.lat = Double.parseDouble(c[2]); p.lon = Double.parseDouble(c[3]);
                p.weight = Integer.parseInt(c[4]); p.name = c[5];
                p.nameAr = c[6]; p.nameEn = c[7]; p.detail = c[8];
                int idx = places.size();
                places.add(p);
                add(p.kind, p);
                if (SERVICE.contains(p.kind)) add("service", p);
                if (p.kind.equals("viewpoint") || p.kind.equals("attraction") || p.kind.equals("park")) add("scenic", p);
                Set<String> ts = new HashSet<>();
                for (String s : new String[]{p.name, p.nameAr, p.nameEn}) ts.addAll(tokenize(s));
                for (String t : ts) tmp.computeIfAbsent(t, k -> new ArrayList<>()).add(idx);
            }
        }
        tmp.forEach((k, v) -> tokens.put(k, v.stream().mapToInt(i -> i).toArray()));
    }

    private void add(String kind, Place p) {
        byKind.computeIfAbsent(kind, k -> new HashMap<>()).computeIfAbsent(key(p.lat, p.lon, CELL), k -> new ArrayList<>()).add(p);
    }

    private void loadNodes(Path file) throws IOException {
        try (BufferedReader r = Files.newBufferedReader(file, StandardCharsets.UTF_8)) {
            for (String line; (line = r.readLine()) != null; ) {
                String[] c = line.split("\t", -1);
                if (c.length < 5) continue;
                RoadNode n = new RoadNode();
                n.type = c[0].intern(); n.subtype = c[1].intern();
                n.lat = Double.parseDouble(c[2]); n.lon = Double.parseDouble(c[3]);
                n.ways = Arrays.stream(c[4].split(",")).filter(s -> !s.isEmpty()).mapToLong(Long::parseLong).toArray();
                nodes.computeIfAbsent(key(n.lat, n.lon, NODE_CELL), k -> new ArrayList<>()).add(n);
                nodeCount++;
            }
        }
    }

    static long key(double lat, double lon, double cell) {
        return cellKey((long) Math.floor(lat / cell), (long) Math.floor(lon / cell));
    }

    private static long cellKey(long y, long x) { return y * 1_000_003L + x; }

    /** Distance to the nearest place of a group; expands ring by ring, returns max when nothing is nearby. */
    public double distanceKm(String kind, double lat, double lon, double max) {
        Map<Long, List<Place>> grid = byKind.get(kind);
        if (grid == null) return max;
        long cy = (long) Math.floor(lat / CELL), cx = (long) Math.floor(lon / CELL);
        double cellKm = CELL * 111.2 * Math.cos(Math.toRadians(lat)), best = max;
        for (int r = 0; (r - 1) * cellKm < best; r++)
            for (long y = cy - r; y <= cy + r; y++)
                for (long x = cx - r; x <= cx + r; x += (y == cy - r || y == cy + r || r == 0) ? 1 : 2 * r)
                    for (Place p : grid.getOrDefault(cellKey(y, x), List.of()))
                        best = Math.min(best, meters(lat, lon, p.lat, p.lon) / 1000);
        return best;
    }

    public List<Place> near(Set<String> kinds, double lat, double lon, double radius) {
        List<Place> out = new ArrayList<>();
        double dLat = radius / 111200, dLon = dLat / Math.cos(Math.toRadians(lat));
        for (String kind : kinds) {
            Map<Long, List<Place>> grid = byKind.get(kind);
            if (grid == null) continue;
            for (long y = (long) Math.floor((lat - dLat) / CELL); y <= (long) Math.floor((lat + dLat) / CELL); y++)
                for (long x = (long) Math.floor((lon - dLon) / CELL); x <= (long) Math.floor((lon + dLon) / CELL); x++)
                    for (Place p : grid.getOrDefault(cellKey(y, x), List.of()))
                        if (meters(lat, lon, p.lat, p.lon) <= radius) out.add(p);
        }
        return out;
    }

    /** Road nodes within maxDist of the segment a-b that belong to the given OSM way. */
    public void nodesOnSegment(double aLat, double aLon, double bLat, double bLon, long way, double maxDist, java.util.function.BiConsumer<RoadNode, Double> sink) {
        double pad = maxDist / 111200 * 1.2;
        for (long y = (long) Math.floor((Math.min(aLat, bLat) - pad) / NODE_CELL); y <= (long) Math.floor((Math.max(aLat, bLat) + pad) / NODE_CELL); y++)
            for (long x = (long) Math.floor((Math.min(aLon, bLon) - pad) / NODE_CELL); x <= (long) Math.floor((Math.max(aLon, bLon) + pad) / NODE_CELL); x++)
                for (RoadNode n : nodes.getOrDefault(cellKey(y, x), List.of())) {
                    boolean on = false;
                    for (long w : n.ways) on |= w == way;
                    if (!on) continue;
                    double k = 111200, kx = k * Math.cos(Math.toRadians(aLat));
                    double dx = (bLon - aLon) * kx, dy = (bLat - aLat) * k, px = (n.lon - aLon) * kx, py = (n.lat - aLat) * k;
                    double len2 = dx * dx + dy * dy, t = len2 == 0 ? 0 : Math.max(0, Math.min(1, (px * dx + py * dy) / len2));
                    if (Math.hypot(px - t * dx, py - t * dy) <= maxDist) sink.accept(n, t);
                }
    }

    public List<Place> search(String q, Double lat, Double lon, int limit) {
        List<String> qs = new ArrayList<>(tokenizeQuery(q));
        List<Place> out = search(qs, q, lat, lon, limit);
        // nothing matches every word: drop the least telling word (unknown first, then the most common) and try again
        while (out.isEmpty() && qs.size() > 1) {
            qs.remove(qs.stream().max(Comparator.comparingInt(t -> { int n = tokens.getOrDefault(t, new int[0]).length; return n == 0 ? Integer.MAX_VALUE : n; })).get());
            out = search(qs, q, lat, lon, limit);
        }
        return out;
    }

    private List<Place> search(List<String> qs, String q, Double lat, Double lon, int limit) {
        if (qs.isEmpty()) return List.of();
        Map<Integer, Double> score = null;
        for (int i = 0; i < qs.size(); i++) {
            String t = qs.get(i);
            Map<Integer, Double> hit = new HashMap<>();
            int visited = 0;
            for (Map.Entry<String, int[]> e : tokens.subMap(t, true, t + Character.MAX_VALUE, true).entrySet()) {
                double s = e.getKey().equals(t) ? 3 : 1.5;
                for (int idx : e.getValue())
                    if (score == null || score.containsKey(idx)) hit.merge(idx, s, Math::max);
                if (++visited > 400) break;
            }
            if (score != null) { Map<Integer, Double> prev = score; hit.replaceAll((k, v) -> v + prev.get(k)); }
            score = hit;
            if (hit.isEmpty()) return List.of();
        }
        String full = normalize(q);
        List<Map.Entry<Integer, Double>> list = new ArrayList<>(score.entrySet());
        for (Map.Entry<Integer, Double> e : list) {
            Place p = places.get(e.getKey());
            double s = e.getValue() + p.weight * 0.4;
            if (normalize(p.name).equals(full) || normalize(p.nameAr).equals(full) || normalize(p.nameEn).equals(full)) s += 4;
            if (lat != null && lon != null) s -= Math.log10(1 + meters(lat, lon, p.lat, p.lon) / 1000) * 2.2;
            e.setValue(s);
        }
        list.sort((a, b) -> Double.compare(b.getValue(), a.getValue()));
        List<Place> out = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        for (Map.Entry<Integer, Double> e : list) {
            Place p = places.get(e.getKey());
            if (seen.add(p.name + p.kind + Math.round(p.lat * 50) + "," + Math.round(p.lon * 50))) out.add(p);
            if (out.size() >= limit) break;
        }
        return out;
    }

    private static final Pattern MARKS = Pattern.compile("[\\u064B-\\u065F\\u0670\\u0640]");

    static String normalize(String s) {
        if (s == null) return "";
        s = MARKS.matcher(s.toLowerCase(Locale.ROOT)).replaceAll("");
        StringBuilder b = new StringBuilder(s.length());
        for (char ch : s.toCharArray()) {
            if (ch == 'أ' || ch == 'إ' || ch == 'آ' || ch == 'ٱ') ch = 'ا';
            else if (ch == 'ى' || ch == 'ئ') ch = 'ي';
            else if (ch == 'ة') ch = 'ه';
            else if (ch == 'ؤ') ch = 'و';
            else if (ch >= '٠' && ch <= '٩') ch = (char) ('0' + ch - '٠');
            b.append(Character.isLetterOrDigit(ch) ? ch : ' ');
        }
        return b.toString().trim().replaceAll("\\s+", " ");
    }

    private static String stem(String t) { return t.length() > 4 && t.startsWith("ال") ? t.substring(2) : t; }

    private static List<String> tokenize(String s) {
        List<String> out = new ArrayList<>();
        for (String t : normalize(s).split(" ")) if (!t.isEmpty()) out.add(stem(t));
        return out;
    }

    private static final Set<String> STOP = Set.of("شارع", "طريق", "حي", "street", "road", "st", "rd", "the");

    private static List<String> tokenizeQuery(String s) {
        List<String> all = tokenize(s), core = new ArrayList<>(all);
        core.removeAll(STOP);
        return core.isEmpty() ? all : core;
    }

    static double meters(double aLat, double aLon, double bLat, double bLon) {
        double dy = (bLat - aLat) * 111195, dx = (bLon - aLon) * 111195 * Math.cos(Math.toRadians((aLat + bLat) / 2));
        return Math.hypot(dx, dy);
    }
}
