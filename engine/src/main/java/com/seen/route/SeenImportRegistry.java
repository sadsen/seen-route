package com.seen.route;

import com.graphhopper.reader.ReaderWay;
import com.graphhopper.routing.ev.*;
import com.graphhopper.routing.util.parsers.TagParser;
import com.graphhopper.storage.IntsRef;
import com.graphhopper.util.PointList;

import java.util.*;
import java.util.function.ToIntFunction;
import java.util.function.Function;

/** Adds the SEEN road properties to GraphHopper's encoded values. All of them come from OSM tags or OSM places. */
public class SeenImportRegistry extends DefaultImportRegistry {
    private static final Set<String> CALMING = Set.of("bump", "hump", "table", "cushion", "mini_bumps", "rumble_strip", "dip", "double_dip", "yes");
    private final PlaceIndex places;

    public SeenImportRegistry(PlaceIndex places) {
        this.places = places;
    }

    @Override
    public ImportUnit createImportUnit(String name) {
        switch (name) {
            case "seen_bump":
                return tri(name, w -> onRoad(w, "bump") || isCalming(w.getTag("traffic_calming")) ? Tri.YES
                        : "no".equals(w.getTag("traffic_calming")) ? Tri.NO : Tri.MISSING);
            case "seen_signal":
                return tri(name, w -> onRoad(w, "signal") ? Tri.YES : Tri.MISSING);
            case "seen_lit":
                return tri(name, w -> w.hasTag("lit", "no") || w.hasTag("lit", "disused") ? Tri.NO : w.hasTag("lit") ? Tri.YES : Tri.MISSING);
            case "seen_flood":
                return tri(name, w -> w.hasTag("flood_prone", "yes") || w.hasTag("hazard", "flood") || w.hasTag("hazard", "flooding") || w.hasTag("ford")
                        || onRoad(w, "ford") ? Tri.YES
                        : w.hasTag("flood_prone", "no") ? Tri.NO : Tri.MISSING);
            case "seen_elevated": // bridge with layer>=2, or explicitly a viaduct/flyover
                return tri(name, w -> !w.hasTag("bridge") || w.hasTag("bridge", "no") ? Tri.NO
                        : w.hasTag("bridge", "viaduct") || layer(w) >= 2 ? Tri.YES : w.hasTag("layer") ? Tri.NO : Tri.MISSING);
            case "seen_small_bridge": // derived in scripts/data/prepare.py: short bridge over no road or railway (wadi crossings)
                return tri(name, w -> w.hasTag("seen:smallbridge", "yes") ? Tri.YES : Tri.NO);
            case "seen_crossing": // derived in scripts/data/prepare.py: short bridge that carries a street straight across a highway
                return tri(name, w -> w.hasTag("seen:crossing", "yes") ? Tri.YES : Tri.NO);
            case "seen_works":
                return tri(name, w -> w.hasTag("construction") && !w.hasTag("construction", "no") || w.hasTag("hazard", "roadworks") ? Tri.YES : Tri.MISSING);
            case "seen_link":
                return tri(name, w -> String.valueOf((Object) w.getTag("highway")).endsWith("_link") ? Tri.YES : Tri.NO);
            case "seen_rb":
                return tri(name, w -> w.hasTag("junction", "roundabout") || w.hasTag("junction", "circular") ? Tri.YES : Tri.NO);
            case "seen_uturn": // derived in scripts/data/prepare.py from geometry + one-way topology
                return tri(name, w -> w.hasTag("seen:uturn", "yes") ? Tri.YES : Tri.NO);
            case "seen_scenic":
                return tri(name, w -> near(w, "scenic", 1) == 0 ? Tri.YES : Tri.MISSING);
            case "seen_lanes": // lanes in driving direction, 0 = unknown
                return integer(name, 3, w -> {
                    int fwd = num(w.getTag("lanes:forward"));
                    if (fwd > 0) return fwd;
                    int all = num(w.getTag("lanes"));
                    return w.hasTag("oneway", "yes", "-1", "1") || w.hasTag("junction", "roundabout") ? all : all == 0 ? 0 : Math.max(1, all / 2);
                });
            case "seen_width": // recorded carriageway width in dm, 0 = unknown
                return integer(name, 9, w -> {
                    try {
                        String s = w.getTag("width", w.getTag("est_width", "0"));
                        return (int) Math.round(Double.parseDouble(s.replace("m", "").trim()) * 10);
                    } catch (RuntimeException e) {
                        return 0;
                    }
                });
            case "seen_service_km":
                return integer(name, 6, w -> near(w, "service", 63));
            case "seen_fuel_km":
                return integer(name, 6, w -> near(w, "fuel", 63));
            default:
                return super.createImportUnit(name);
        }
    }

    private int near(ReaderWay w, String group, int max) {
        PointList pl = w.getTag("point_list", null);
        if (pl == null || pl.isEmpty()) return max;
        int mid = pl.size() / 2;
        return Math.min(max, (int) places.distanceKm(group, pl.getLat(mid), pl.getLon(mid), max));
    }

    private static boolean isCalming(Object v) {
        return v != null && CALMING.contains(v.toString());
    }

    /**
     * Is there a recorded point feature of this type on this very edge (end points included)? We use our own node index because
     * GraphHopper only hands over node tags from a fixed whitelist, which does not contain traffic_calming.
     */
    private boolean onRoad(ReaderWay way, String type) {
        PointList pl = way.getTag("point_list", null);
        if (pl == null) return false;
        boolean[] hit = {false};
        for (int i = 1; i < pl.size() && !hit[0]; i++)
            places.nodesOnSegment(pl.getLat(i - 1), pl.getLon(i - 1), pl.getLat(i), pl.getLon(i), way.getId(), 2, (n, t) -> hit[0] |= n.type.equals(type));
        return hit[0];
    }

    private static int layer(ReaderWay w) {
        return num(w.getTag("layer"));
    }

    private static int num(Object v) {
        try {
            return v == null ? 0 : (int) Double.parseDouble(v.toString().split(";")[0].trim());
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    private static ImportUnit tri(String name, Function<ReaderWay, Tri> f) {
        return ImportUnit.create(name, p -> new EnumEncodedValue<>(name, Tri.class), (lookup, p) -> {
            EnumEncodedValue<Tri> enc = lookup.getEnumEncodedValue(name, Tri.class);
            return (TagParser) (int edge, EdgeIntAccess access, ReaderWay way, IntsRef rel) -> enc.setEnum(false, edge, access, f.apply(way));
        });
    }

    private static ImportUnit integer(String name, int bits, ToIntFunction<ReaderWay> f) {
        return ImportUnit.create(name, p -> new IntEncodedValueImpl(name, bits, false), (lookup, p) -> {
            IntEncodedValue enc = lookup.getIntEncodedValue(name);
            int max = (1 << bits) - 1;
            return (TagParser) (int edge, EdgeIntAccess access, ReaderWay way, IntsRef rel) ->
                    enc.setInt(false, edge, access, Math.max(0, Math.min(max, f.applyAsInt(way))));
        });
    }
}
