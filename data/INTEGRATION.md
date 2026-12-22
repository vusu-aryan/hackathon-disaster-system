# Wayfinder Data Integration (2026-12-22)

> Application integration update: the current Japan-wide build integrates this handoff's flood replay, risk rules, sources, USGS query and JMA typhoon adapters. The app independently retrieved the national GSI designated-location CSV and verified official flood and tsunami raster responses, USGS, Open-Meteo, JMA regional warning and JMA tsunami bulletin responses in a browser. See the root [README](../README.md) for the current implementation and coverage. The research notes below retain the findings and limitations of the original handoff environment.

## First: What is already in the repo
Repository: https://github.com/vusu-aryan/hackathon-disaster-system, inspected at tree `332ab3865ae1fe030a6f93c83a2362ea973d8240` (main HEAD during inspection).

- `tsukuba-map.js` (~1 MB): offline projected street/walking graph and visual map layers, built from OSM. `scripts/build-map.py` documents projection: x=(longitude-140.11141)*111320*cos(36.08265°), y=(36.08265-latitude)*111320. Coordinates are **not** GeoJSON longitude/latitude.
- `hazard-data.js` (~34 KB): ready-to-render maximum-scale flood inundation and landslide warning polygons clipped to Tsukuba station area, already indexed against walking graph edges. MLIT A31a (2025) Ibaraki and MLIT A33 (2025) source archives. Flood depth classes were **not preserved** in the bundled layer. `scripts/build-hazards.py` is regeneration script.
- `app.js`: route engine excludes hazard-intersecting graph edges and supports explicitly fictional closure drill. This preview is *not* live hazard routing. Uses estimated 75m/min walking pace. **Do not** overwrite current data without checking that projected graph and exclusion indices match.
- `README.md`: source attribution and commands for fetching full original MLIT GeoJSON archives.

Official flood original archive URLs:
- https://nlftp.mlit.go.jp/ksj/gml/data/A31a/A31a-25/A31a-25_08_10_GEOJSON.zip
- https://nlftp.mlit.go.jp/ksj/gml/data/A31a/A31a-25/A31a-25_08_20_GEOJSON.zip

Current repository demo area is about lon 140.084–140.1385, lat 36.074–36.0913. The **entire app is not Japan-wide**. Keep this explicit in the UI.

## Package file inventory and blockers

| File | Status | How to integrate |
|---|---|---|
| `live-api-adapters.js` | Written; USGS source response independently viewed, other functions have not been executed successfully against upstream in this runtime | Import as ES module from an ordinary HTML `<script type="module">` or bundler; request live data with error handling |
| `risk-rules.json` | Complete as illustrative, scientifically **unvalidated** heuristic rules | Load JSON and apply along graph edges; never label heuristic intersections as confirmed closures |
| `historical-replay.json` | Complete, deliberately **simulated** | Use existing `TSUKUBA_LAYERS.flood` for baseline/scenario/recompute stages; not historical observations |
| `sources.json` | Verified-source inventory with per-endpoint verification notes | Show provenance and keep URLs/terms with each layer |
| `flood-hazard.geojson` | **Not generated** | Raw MLIT ZIP cannot be retrieved with available network access. Existing `hazard-data.js` is usable and avoids duplication; source polygons are projected bespoke data and lack depth classification. |
| `evacuation-sites.geojson` | **Not generated** | GSI tiles are publicly catalogued but remote tile requests failed in runtime network. Run `evacuationSites()` in a browser with network access and save resulting `geojson`; inspect all errors. |
| `tsunami-hazard.geojson` | **Not generated** | No official coastal inundation polygons were independently downloaded. Warning-area boundaries do not equal inundation zones. |

## Shared feature contract

All generated hazard Feature properties must contain `id`, `disasterType` (flood|earthquake|tsunami|typhoon), `evidenceType` (static|observed|forecast|confirmed|simulated|unknown), `severity` (low|moderate|high|extreme|unknown), `source`, `sourceUrl`, `observedAt`, `validFrom`, `validUntil`, and `description`. Missing values are `null`, except `severity` which is `unknown`. Additional metadata is permitted. Feature geometry is WGS84 longitude-latitude order; depth in USGS native data is km and belongs in properties after adaptation.

Evacuation sites are **not** themselves a hazard. `disasterType:null`, `evidenceType:static`, and `suitability:[...]` appropriately represent that distinction. No site is assumed open.

## Browser integration example

```js
import { earthquakes, weather, evacuationSites } from './live-api-adapters.js';

try {
  const recent = await earthquakes({days:7,minMagnitude:2.5});
  // recent.features has Point coordinates [longitude,latitude] and property depthKm, magnitude.
  console.log('USGS earthquakes in Japan bounding rectangle:', recent.features.length);
} catch (err) { console.error('Earthquake feed unavailable',err); }

try {
  const forecast = await weather(36.083,140.111,3);
  console.log(forecast.hourly.time, forecast.hourly.precipitation);
} catch (err) { console.error('Weather feed unavailable',err); }

try {
  const {geojson,errors} = await evacuationSites();
  if(errors.length) console.warn('Missing/blocked GSI tiles',errors);
  // Require manual checking and display designation-only label; do not assert shelter is open.
  console.log(geojson.features.length);
} catch (err) { console.error('GSI failed',err); }
```

To create an actual evacuation file after confirming browser access:
```js
const {geojson,errors} = await evacuationSites();
if(errors.length) throw new Error(`Cannot claim complete coverage: ${errors.length} tile errors`);
const blob = new Blob([JSON.stringify(geojson)],{type:'application/geo+json'});
const a = document.createElement('a');a.href=URL.createObjectURL(blob);a.download='evacuation-sites.geojson';a.click();
```

Note GSI z10 tile boundaries yield whole tiles; this adapter filters sites by lon-lat box and deduplicates by published ID when present. Different municipal IDs can collide, and some providers use Japanese property keys. Review resulting originalProperties against one real tile before shipping. GSI has separate layers for `skhb01` flood, `skhb03` storm surge, `skhb04` earthquake, `skhb05` tsunami, `skhb07` inland flood. Typhoon is not a designated GSI type. The per-layer API is explicitly published at https://maps.gsi.go.jp/development/ichiran.html .

**Important integration pitfall**: The current app is *not* a GIS library, and existing routing uses a local meter projection. To display a WGS84 coordinate on existing canvas, use the same projection as `scripts/build-map.py`; do not directly assign lon/lat to x/y. For full Japan routing, replace the local graph first and use spatial indexing, vector tiles and scalable route graph acquisition.

## Live endpoints and exact usage

- USGS confirmed JSON response: https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson . Response `FeatureCollection` with `metadata.generated`, `features[].properties.{mag,time,mmi,cdi,status,url,place}` and `features[].geometry.coordinates` `[lon,lat,depthKm]`. Worldwide, recent, no key; fields `mmi`/`cdi` are often `null` and are NOT JMA seismic-intensity classes. Japan bounds requested via https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&minlatitude=24&maxlatitude=46&minlongitude=122&maxlongitude=154&minmagnitude=2.5 . Feed update is dynamic, not guaranteed fixed latency. Query itself not directly retrieved here; adapter untested in executing browser.
- JMA recent quake JSON: https://www.jma.go.jp/bosai/quake/data/list.json . The endpoint was reachable by a web reader, but the array fields were not inspected successfully. Use raw fetch and inspect one record before building adapter. Official JMA shaking intensity must not be synthesized from magnitude.
- JMA tsunami event list: https://www.jma.go.jp/bosai/tsunami/data/list.json . Not independently accessible during this run. Coastal region shapes reported at https://www.jma.go.jp/bosai/common/const/geojson/tsunami.json , also not retrieved. **Do not** turn these administrative warning polygons into tsunami inundation footprints. Forecast arrival timestamps can only come from actual JMA messages.
- Open-Meteo: `https://api.open-meteo.com/v1/forecast?latitude=36.083&longitude=140.111&hourly=precipitation,wind_speed_10m,wind_gusts_10m&timezone=Asia%2FTokyo&forecast_days=3`. Expected `hourly.time[]`, `hourly.precipitation[]`, `hourly.wind_speed_10m[]`, `hourly.wind_gusts_10m[]`; `hourly_units` needed for units. No key, public provider declares CORS; free noncommercial API with attribution, CC BY 4.0. Provider docs confirmed, live request **not independently fetched**.
- GSI official designated evacuation source tile template: `https://cyberjapandata.gsi.go.jp/xyz/skhb01/10/910/403.geojson` (illustrative tile URL for flood category, tile may be outside demo and must not be taken as a verified response). Published z10, GeoJSON FeatureCollection, no key documented, CORS unverified. Publication and municipality coverage vary; these are not live occupancy data.

CORS was **not verified** for JMA, USGS or GSI because no browser network execution is available in this environment. If browser CORS fails, proxy with a free serverless function and cache; never mislabel a browser failure as a missing emergency.

## Tsunami, typhoon, satellite, road closures

- Tsunami: use *official warning* as a live separate layer and *published coastal inundation* as static scenario. Ibaraki coast is outside current inland Tsukuba demo footprint, so do not draw imaginary Tsukuba tsunami susceptibility.
- Typhoon: forecast rain and wind can be sampled with Open-Meteo, but this is **not** official storm-track or JMA warning feed. No official typhoon tracks validated here, so don't display invented tracks or cyclone center positions.
- Copernicus Sentinel-1 (https://dataspace.copernicus.eu/): SAR can help map actual inundation but requires scene selection, acquisition timing, processing and validation. Not a hackathon-time live route blocker feed. No data retrieved.
- NASA Worldview/GIBS (https://gibs.earthdata.nasa.gov/): raster satellite imagery as context only; not road closures or automatically verified flood polygons. No usable tiles retrieved in this run.
- OSM road network represents mapped topology; it does **not** supply authoritative closures. MLIT/JARTIC/local municipal road status portals require separate discovery and data verification. No confirmed real-time road-closure endpoint validated here.

## Risk scoring: key distinctions

1. A **confirmed closure** requires a current authoritative road-specific source; only then disable an edge as genuinely closed.
2. Static MLIT maximum flood scenario intersecting a road only establishes modeled exposure, not current inundation. In the existing Tsukuba demo it may be excluded as a conservative *scenario*, explicitly labeled.
3. Observed rainfall, forecast wind and earthquakes do not directly establish road failure. Show advisory overlays and optional user-selected avoidance behavior. `risk-rules.json` provides unvalidated demonstration thresholds, not measured probabilities.
4. A route computed as hazard-avoiding is **not verified safe**. Accessibility, bridge health, landslide risk, official instructions, and unreported conditions are unknown.

## License and attribution

- MLIT 2025 A31a/A33: repository references CC BY 4.0, retain MLIT dataset IDs and year and describe clipping/modifications.
- GSI: government standard terms of use, retain data source and municipal publication caveat.
- OSM: © OpenStreetMap contributors, ODbL 1.0; graph derivations may carry share-alike obligations.
- Open-Meteo: weather data by Open-Meteo.com, CC BY 4.0, commercial restrictions on free access.
- USGS: cite event URL and USGS feed; review current attribution terms before production deployment.

## Truthfulness requirements for the UI

Keep labels `Published maximum flood scenario`, `Live earthquake reports`, `Forecast weather`, `Designated evacuation location (operational status unknown)` and `Illustrative rerouting simulation`. Do not show `Live floods`, `Verified safe route`, `Confirmed closure` or `Current evacuation center open` without specific verified data sources.

## Further source discoveries (not live-retrieved)

- **JMA typhoon** discovered official-host structured endpoints from a 2026 independent walkthrough: `https://www.jma.go.jp/bosai/typhoon/data/targetTc.json` for currently published storm identifiers; `/bosai/typhoon/data/{tcCode}/forecast.json` for forecast geometries; `/bosai/typhoon/data/{tcCode}/specifications.json` for specifications; `/bosai/typhoon/data/pastTracks.json` for tracks. Their live bodies, schema and browser CORS are **not independently validated here**; do not assume a storm is active when list is empty. See https://qiita.com/KAI_Mutsumi/items/85ccf14fb89ae94a7b4c .
- **2015 Joso flood actual observation**: GSI produced *estimated* inundation extent maps from interpreted aerial photography of the September 2015 Kinu River floods. This is a real historic event, not a hypothetical storm. The published map is not a complete verified machine-readable time-series in this handoff, so `historical-replay.json` is explicitly illustrative and does **not** claim to reconstruct this event. GSI source: https://www.gsi.go.jp/REPORT/JIHO/vol128-abst-11.html .
- **Official national flood visual tiles**: MLIT/GSI hazard map portal documents max-scale flood inundation tile template `https://disaportaldata.gsi.go.jp/raster/01_flood_l2_shinsuisihin_data/{z}/{x}/{y}.png` (check portal terms and availability). These are raster colors classed by modeled flood depth, not polygons and not actual observed flooding. Official illustration: https://www.mlit.go.jp/toshi/daisei/content/001880838.pdf .
- **NASA GIBS** WMS root `https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi` and WMTS capabilities `https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/getCapabilities.xml`. Documentation: https://nasa-gibs.github.io/gibs-api-docs/access-basics/ . This is satellite **imagery**, not validated road or flood extent.
