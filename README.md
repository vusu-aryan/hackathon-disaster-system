# Wayfinder · Japan disaster navigation

[Open the live site](https://vusu-aryan.github.io/hackathon-disaster-system/). The project is a free, browser-based hackathon planning prototype. It opens on a Japan-wide interactive map with a ready-to-run demonstration in Tsukuba, Ibaraki. Deployments use GitHub Pages from the root of `main`.

## Demonstrate

1. Open the app and choose **Walking** or **Driving**. Select your start and destination through the search fields, a map pin or GPS. The default route is Tsukuba Station to Central Park.
2. Toggle disaster types and the **Static maps**, **Current**, **Forecast** or **Replay** mode. The controls distinguish published susceptibility, observed conditions, model forecasts, and replay.
3. Select **Find evacuation site** to choose a reachable GSI-designated emergency location for the selected hazards. Sites have applicable hazard designations, but their opening status is unverified.
4. Select **Replay**, choose a scenario, then play. The station closure changes the walking route from approximately 350 m to 595 m. The supplied flood scenario changes the Katsuragi Park route from about 962 m to 1.30 km. The original route remains visible as a grey comparison. Both are explicitly illustrative and isolated from live routes.
5. Select **View all Japan** to explore the national map. Local routes near other Japanese locations can request an OpenStreetMap graph on demand, within a 5 km planning radius. The original offline Tsukuba demo remains available at `station-demo.html` and includes the existing saved route workflow.

## How the app works

- `engine.js` — a WGS84 road graph, segment-to-geometry intersections, evidence-aware classification and Dijkstra routing. Confirmed road closures and observed/high-risk segments are excluded from recommended routes. Moderate-risk segments are penalized by a default factor of 3. Unknown-accessibility roads may be included and explicitly remain unverified. Time-limited geometries are assessed at approximate arrival time.
- `data.js` — adapters for the bundled MLIT susceptibility data, GSI emergency evacuation sites, USGS earthquake observations, Open-Meteo point forecasts, JMA regional warning headlines and tsunami bulletin references, local OSM networks and incoming GeoJSON datasets.
- `raster.js` — approximate road-segment sampling of official flood and tsunami susceptibility rasters at zoom 15 outside the bundled vector coverage. Published flood depths below 0.5 m receive a moderate-exposure penalty; deeper flood and tsunami cells are treated as estimated high exposure. Transparent or unavailable tiles remain unknown.
- `main.js` — Leaflet map rendering, layer and timeline controls, route comparison, site search, GPS tracking and route recalculation. GPS guidance is approximate, browser-dependent path guidance.
- `gsi-sites.json` — 115,997 designated emergency evacuation locations from the official GSI public national CSV, downloaded 22 December 2026. Data is static and designation-specific. Local authorities control actual opening and evacuation instructions.
- `local-road-network.json` — OpenStreetMap road-network extract for the bundled Tsukuba area, including vehicle-access and one-way tags. Regenerate using `scripts/build-road-network.py` and the OSM map extracts documented below.

### Integration contract

Place new files in `data/` or the repository root. The app handles absent files and null optional properties, and the **Refresh data** control reloads available handoffs. GeoJSON coordinates are WGS84 `[longitude, latitude]`.

| File | Content |
| --- | --- |
| `flood-hazard.geojson` | Static, observed or forecast flood features |
| `tsunami-hazard.geojson` | Tsunami hazard features |
| `earthquake-hazard.geojson`, `typhoon-hazard.geojson` | Optional additional hazard features |
| `evacuation-sites.geojson` | Designated emergency sites with `name`, `id`, `disasterTypes` and source metadata |
| `historical-replay.json` | `{ "title": "...", "simulated": true, "frames": [{ "label": "...", "features": [] }] }` or the supplied `timeline`/`activeZones` structure. Use `simulated: false` only for documented historical data. |
| `risk-rules.json` | Supplied demonstration rules and optional `{ "moderateMultiplier": 3 }` routing weight |
| `sources.json` | Source documentation associated with the handoff |
| `live-api-adapters.js` | ES module supporting `fetchHazards()`, `adapters`, the supplied `earthquakes()` query and JMA typhoon target/forecast functions |

Feature properties include `disasterType`, `evidenceType`, `severity`, `source`, `sourceUrl`, `observedAt`, `validFrom`, `validUntil`, and `description`. Closures require `roadClosed: true`, `accessibility: "closed"` or `classification: "confirmed-closed"`, plus confirmed or simulated evidence. A confirmed closure with an observation older than 24 hours and no explicit validity end is treated as estimated high exposure. Observed earthquake epicenters and tsunami bulletin source locations are shown as points; they never imply a road closure. Static susceptibility is estimated exposure. Replay features cannot enter current mode.

### Supplied disaster-data handoff

The original research package is in [`data/`](data/), including the [integration notes](data/INTEGRATION.md), source inventory, illustrative risk rules, replay timeline and API adapters. The integration notes describe the earlier Tsukuba-only snapshot. The Japan-wide app integrates the supplied flood timeline, reads the source inventory, applies the modeled 0.5 m flood-depth threshold and optional weather-exposure thresholds, and calls the supplied USGS and JMA typhoon adapters. Verified official national GSI CSV data and MLIT/GSI raster feeds provide the coverage that was blocked in the earlier research environment. Missing GeoJSON deliverables and remaining limitations are described below.

The supplied live patch is in [`live-integration/`](live-integration/) and is loaded by `station-demo.html`, which has the legacy map and routing interface it targets. Run `node live-integration/test.mjs` to check its adapters with mock responses.

### Data coverage and limitations

- Japan-wide map, search and designation data; detailed bundled vector hazard intersection and road graph are centered on Tsukuba (approximately 5 km × 2 km). Official nationwide flood and tsunami rasters supplement local route assessment where vector coverage is unavailable. Pixel sampling at zoom 15 approximates susceptibility and can miss very narrow features. Raster tiles preserve the publishers' hazard map colors. Transparent or unavailable tiles remain unknown. On-demand routing depends on the reachability and size limits of the public OSM/Overpass services.
- USGS provides earthquake epicenters, Open-Meteo supplies forecast weather at the selected location, and JMA supplies regional warning headlines, recent tsunami bulletin references, and published typhoon target identifiers with freshness checks. No active typhoon track geometry was available to verify during testing. These sources do not establish actual road conditions. Additional verified hazard geometries can be integrated through the handoff.
- Walking uses an approximate 75 m/min pace. Driving respects common mapped road access and one-way tags, with approximate speed estimates. Turn restrictions, lane-level data, traffic, and real-world access are not verified. Endpoints may snap to a nearby road node in a connected network; the gap is disclosed when substantial.
- The prototype does not guarantee safe routes or evacuation-site access. Verify official emergency instructions from local authorities and JMA. It may return no viable route when mapped hazards, road access or available data prevent a recommendation.

## Run and test

Use a local static server from the repository root (ES module imports require HTTP/HTTPS):

```sh
python -m http.server 8000
# Open http://localhost:8000/
node --test scripts/test-engine.mjs
```

Tests check polygon/line intersection and holes, confirmed closure exclusion, forecast validity, directional road restrictions, malformed and missing data, no-route cases, official site designation checks, and the existing Tsukuba walking/driving examples.

## Sources and licenses

- [GSI designated emergency evacuation sites](https://www.gsi.go.jp/bousaichiri/hinanbasho.html) · [National CSV download page](https://hinanmap.gsi.go.jp/hinanjocp/hinanbasho/koukaidate.html) ([CSV endpoint](https://hinanmap.gsi.go.jp/hinanjocp/defaultFtpData/csv/mergeFromCity_2.csv)). Rebuild: `python scripts/build-evacuation-sites.py mergeFromCity_2.csv gsi-sites.json`.
- [Japan hazard map portal](https://disaportal.gsi.go.jp/) · national MLIT flood maximum-scale imagery; published static hazard data.
- [GSI pale tiles](https://maps.gsi.go.jp/development/ichiran.html) · base map.
- [USGS earthquake feed](https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php) · observed earthquake locations.
- [Open-Meteo](https://open-meteo.com/en/docs) · model-based weather forecast (free non-commercial use).
- [JMA regional disaster guidance](https://www.jma.go.jp/bosai/warning/) · source report headlines and publication times, with direct links to official guidance.
- [OpenStreetMap](https://www.openstreetmap.org/copyright) · road network and fallback map, ODbL 1.0.
- [Leaflet](https://leafletjs.com/) · vendored Leaflet 1.9.4 (BSD-2-Clause); license in `vendor/leaflet/LICENSE`.

The original repository documentation and offline data regeneration commands follow.

---
# Original offline demonstration · Tsukuba Station

[Open the live site](https://vusu-aryan.github.io/hackathon-disaster-system/).

Wayfinder is a disaster route-planning preview centered on Tsukuba Station. It uses an approximately 5 km by 2 km walking network with published flood and landslide zones. It does not track live flooding, road closures, evacuation instructions, or shelter availability.

## Plan and save a route

1. Choose a landmark, select **Pin start**, or grant permission to **Use my location**. Choose or pin a destination.
2. Select a disaster scenario. The map shades the published zones, and routing excludes mapped path segments that touch or cross them. **Show mapped zones** fits the coverage area. If there is no route with the selected exclusions, the site says so.
3. Select **Save route**. The browser stores one plan locally. **Open saved** restores the endpoints and scenario and recalculates the route with the map currently loaded. **Delete saved** removes the plan.

Routes end at a mapped walking point, which may be separated from the point you select. Walking times use an illustrative pace of 75 m/min. Follow [Tsukuba City’s hazard maps and disaster guidance](https://www.city.tsukuba.lg.jp/kurashi/anshin/bousai/1000602.html) for official information.

### Demo routes

Click **Run simulation** to trace the original route, highlight the selected hazard, and trace the resulting route. In the station drill, the orange closure and dashed original remain visible beside the solid blue detour. Use the same button to advance either stage early or replay the sequence. Reduced-motion mode shows each stage immediately and preserves the reading pauses.


- **Landslide** · Tsukuba Station to Kokonoe Children’s Center. Compare with **No hazard** to see the modeled detour.
- **Flood** · Katsuragi Park to Katsuragi Fureai Forest. Select **No hazard** and then **Flood inundation** to see the route change.
- **Simulated closure** · Tsukuba Station to Central Park. This fictional station closure is selected by default. The route goes from 350 m to 590 m.

## Data and credits

- [MLIT National Land Numerical Information A31a (2025)](https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-A31a-2025.html) · Ibaraki river flood maximum-scale inundation polygons from both A31a GeoJSON archives.
- [MLIT National Land Numerical Information A33 (2025)](https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-A33-2025.html) · Ibaraki landslide warning area polygons.
- [CODH Geoshape 2020 census boundaries](https://geoshape.ex.nii.ac.jp/ka/resource/08220.html) · CODH processed Japan's 2020 census small-area boundaries from e-Stat, DOI [10.20676/00000450](https://doi.org/10.20676/00000450).
- [Geospatial Information Authority of Japan tiles](https://maps.gsi.go.jp/development/ichiran.html) · The optional **GSI basemap** uses GSI's pale tiles online.
- [Tsukuba City Hazard Map and Disaster Prevention Guide](https://www.city.tsukuba.lg.jp/kurashi/anshin/bousai/1000602.html) · Official city reference, updated May 29, 2026.
- Walking graph and offline map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/).

Hazard polygons and census boundaries are clipped and projected from the source datasets, attributed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The bundled graph and its derived edge lookup use OSM data under ODbL.

## Run or rebuild

Open `index.html` in a modern browser. The route graph and hazard layers are bundled. GSI tiles and official source links are online. Device location requests require a supported browser and permission. GitHub Pages deploys from the root of `main`.

To regenerate the two data files, download the raw inputs and run:

```sh
curl --compressed --fail --location 'https://api.openstreetmap.org/api/0.6/map?bbox=140.099,36.074,140.1238,36.0913' -o tsukuba-central.osm
curl --compressed --fail --location 'https://api.openstreetmap.org/api/0.6/map?bbox=140.084,36.074,140.0995,36.0913' -o tsukuba-west.osm
curl --compressed --fail --location 'https://api.openstreetmap.org/api/0.6/map?bbox=140.1233,36.074,140.1385,36.0913' -o tsukuba-east.osm
curl --fail --location 'https://nlftp.mlit.go.jp/ksj/gml/data/A31a/A31a-25/A31a-25_08_10_GEOJSON.zip' -o flood-10.zip
curl --fail --location 'https://nlftp.mlit.go.jp/ksj/gml/data/A31a/A31a-25/A31a-25_08_20_GEOJSON.zip' -o flood-20.zip
curl --fail --location 'https://nlftp.mlit.go.jp/ksj/gml/data/A33/A33-25/A33-25_08_GEOJSON.zip' -o landslide.zip
curl --fail --location 'https://geoshape.ex.nii.ac.jp/ka/topojson/2020/08/r2ka08220.topojson' -o census.topojson
python3 scripts/build-map.py tsukuba-central.osm tsukuba-west.osm tsukuba-east.osm tsukuba-map.js
# Install Shapely 2 in your Python environment for this build step.
python3 scripts/build-hazards.py tsukuba-map.js flood-10.zip flood-20.zip landslide.zip census.topojson hazard-data.js
```

Rebuild the hazard data whenever the walking graph changes because the edge exclusions reference that graph’s ordering. Check that the simulated closure still changes the station route after updating OpenStreetMap.
