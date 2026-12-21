# Wayfinder · Tsukuba Station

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
