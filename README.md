# Wayfinder · Hackathon Disaster System

Wayfinder is a browser-based evacuation routing and disaster awareness demo. It uses a fictional flood in Alder Bay to illustrate how road closures affect routes to shelters.

## Run it

Open `index.html` directly in a modern browser. The map, scenario, and routing all work offline with zero dependencies or API keys.

## Demo it

1. Start at Alder Library with **Nearest reachable shelter** selected.
2. Point out the dashed red closures and the green route to Alder High School.
3. Turn on **Simulate a closure**. Market Street closes and the route updates around it.
4. Pick another starting point or click a shelter on the map. Open **Preparedness** to show the guide.

The estimated walking time uses 4.5 km/h. Dijkstra's algorithm excludes closed roads and selects the shortest remaining path to the chosen shelter or the nearest reachable one.

## Edit it

- `index.html` contains the layout and preparedness copy.
- `style.css` contains the responsive layout and colors.
- `app.js` contains the road network, shelter locations, routing, and canvas map.

The locations, closures, distances, and walking times are illustrative and intended for demonstration only. Follow local authorities during an emergency.
