# Changelog

## 1.5.0 — 2026-12-27

- Service roads beside highways: a strip while driving says whether one is open on the right and for how far, the route lists every stretch, and a map layer shows them all (green open, red closed, under construction or private). Derived from the map by scripts/data/frontage.py; temporary closures are not known.
- Map layers: satellite, satellite with roads, and terrain now also in the server-free site; imagery is Sentinel-2 (10 m) by EOX.
- Preferences and layers chosen by the person stay the defaults on every visit; a round trip or a saved route no longer replaces them.

## 1.4.0 — 2026-12-24

- A street that goes straight on over a highway is now its own kind of bridge with its own preference. Avoiding small bridges and wadi crossings, or forbidding bridges, no longer blocks As Sil Al Kabeer road and no longer sends drivers down to Laban.
- Forbidden items weigh distance the same way as avoided ones.
- Routes stored by an older version are calculated again on opening.
- Creating a round trip calculated it twice.
- Arabic road names missing from the map can be added in scripts/data/names.tsv; first entry: السيل الكبير.

## 1.3.0 — 2026-12-23

- A short bridge that carries an ordinary street straight across a highway counts as a small bridge, not a flyover. Before, avoiding bridges sent drivers from Al Mahdiyah south through Laban instead of straight on over the Western Ring Road to Wadi Hanifa.
- Routes that keep something out also weigh distance (one kilometre is worth 90 seconds), so they no longer go many kilometres around to save a minute. The quicker, longer road stays in the list.
- Navigation: a start bar is always visible under the route; position, map and counters move continuously between fixes; the driven part leaves the blue line; time and distance left, arrival and distance driven are shown with a progress bar.
- Fixed: an old cached position near the destination ended navigation at once.

## 1.2.0 — 2026-12-23

- The start is the real position. If location was allowed before, it is read once on opening; otherwise an "Allow location" button asks for it, and a refusal explains how to turn it back on. Nothing is read before permission and positions are not stored.
- Trip details follow the selected route: time, distance, arrival, average speed, estimated use, signals, turns, roundabouts, bridges and tunnels.
- The selected route is blue. All other routes stay on the map in a dark grey with their time and distance, and pressing a line, its label or its card selects it.

## 1.1.0 — 2026-12-23

- From / to box like common map apps: the start defaults to the current location, both ends can be typed, chosen on the map or swapped.
- Avoided bridges, tunnels, highways, tolls and flood-prone roads are now kept out completely wherever the road network allows it. Previously the default "5 extra minutes" of a profile silently weakened them. The time-limited route is still listed. A limit the user sets personally keeps priority.
- When not everything can be avoided, items give way in order of importance, the rest is minimised, and the app names what is left.
- Small bridges (up to 130 m, not over a road or railway, not on highways) are separate from flyovers. Wadi Hanifa crossings are therefore accepted in place of ring road flyovers, with length, what they cross, level, lanes and limits shown. Heights are shown only when recorded.
- "Ferries" was labelled with an Arabic word that also means culverts; the label is now unambiguous.
- Suggested routes must differ in at least 30 % of their length, and the shortest compliant road is offered.
- The match score counts every avoided bridge and tunnel instead of only their share of the length.

## 1.0.0 — 2026-12-23

First release.

- Routing engine: GraphHopper 11.1 with strict bans, soft preferences inside a time budget, arrival side, exclusions, truck limits, round trips and same-road return.
- Web app: Arabic and English, light and dark, installable, offline maps and saved routes, turn-by-turn navigation, assistant, pre-trip analysis.
- API worker with optional accounts, sync, road reports and an admin panel.
- iOS and Android projects (Capacitor 9).
- Server-free trial build of Riyadh: the planner runs on an on-device engine that is checked against the server engine.
- Data pipeline for Saudi Arabia from OpenStreetMap, with a completeness report for Riyadh.
