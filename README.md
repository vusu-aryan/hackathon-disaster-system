# Wayfinder · Tsukuba Station

An offline disaster-awareness demo centered on Tsukuba Station in Ibaraki, Japan. The map uses real streets and pedestrian paths. The heavy-rain incident, closure, and route suggestions are for a drill.

## Run it

Open `index.html` in a modern browser. The map and route planning work offline, with zero dependencies or API keys. The preparedness links open official Tsukuba City resources online.

## Demo it

1. Start at **Tsukuba Station** with **Central Park** selected.
2. Enable **Simulate path closure**. Wayfinder excludes a mapped footpath north of the station and redraws the walking route.
3. Select **Oshimizu Park** on the map or choose **Nearest drill destination** to let the demo pick the shortest available route.
4. Pan or zoom the map. Use the target button to return to Tsukuba Station.

Walking times use an illustrative pace of 75 m/min. Routes use a limited local extract and mapped pedestrian access. The simulator does not supply official evacuation routes, current hazard information, or live destination availability. For emergency information, consult [Tsukuba City’s hazard maps and disaster guide](https://www.city.tsukuba.lg.jp/kurashi/anshin/bousai/1000602.html).

## Edit it

- `index.html` and `style.css` contain the interface.
- `app.js` contains the drill setup, canvas renderer, and Dijkstra routing.
- `tsukuba-map.js` contains the local offline map and routing graph.
- `scripts/build-map.py` converts an OSM XML extract to the bundled dataset with Python’s standard library.

### Map data

The bundled map and derived routing graph contain data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), licensed under the [Open Data Commons Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/). This license applies to the map dataset.

To rebuild from the current OpenStreetMap data:

```sh
curl --compressed --fail --location 'https://api.openstreetmap.org/api/0.6/map?bbox=140.099,36.074,140.1238,36.0913' -o tsukuba.osm
python3 scripts/build-map.py tsukuba.osm tsukuba-map.js
```

After rebuilding, check that the simulated closure still changes the default route. OpenStreetMap contributors can edit or split the footpath represented by the configured way ID.
