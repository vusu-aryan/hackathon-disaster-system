"use strict";

const map = document.querySelector("#map");
const canvas = document.querySelector("#canvas");
const ctx = canvas.getContext("2d");
const start = document.querySelector("#start");
const end = document.querySelector("#end");
const scenario = document.querySelector("#scenario");
const locationStatus = document.querySelector("#location-status");
const saveStatus = document.querySelector("#save-status");
const runButton = document.querySelector("#run-simulation");
const runLabel = runButton.querySelector("span");
const simulationStatus = document.querySelector("#simulation-status");
const comparison = document.querySelector("#simulation-comparison");
const routeLayer = document.querySelector("#route-transform");
const traceLine = document.querySelector("#route-trace");
const stages = [...document.querySelectorAll(".stages li")];
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
let traceAnimation;
const saveButton = document.querySelector("#save-route");
const openButton = document.querySelector("#open-route");
const clearButton = document.querySelector("#clear-route");
const basemap = document.querySelector("#map-style");
const mapPrompt = document.querySelector("#map-prompt");
const showHazard = document.querySelector("#show-hazard");
const result = document.querySelector("#result");
const notice = document.querySelector("#alert-text");
const { geometry, nodes, edges, places } = TSUKUBA_MAP;

// OpenStreetMap way used for this fictional closure. Other paths stay open in the drill.
const closedWay = 884293147;
const destinations = ["central", "oshimizu", "katsuragi", "forest", "kokonoe"];
const origins = ["station", "bus", "expo", ...destinations];
const view = { width: 0, height: 0, zoom: 1, x: 0, y: 0 };
let drag;
let route;
let simulationPhase = "ready";
let simulationTimer;
let originalRoute;
let picking;
let requestedLocation = 0;
let customPoints = {};
let showGsi = false;
const storageKey = "wayfinder-tsukuba-route-v1";

start.replaceChildren(...origins.map(id => new Option(places[id].name, id)));
end.replaceChildren(...destinations.map(id => new Option(places[id].name, id)), new Option("Nearest listed destination", ""));

const [west, north, east, south] = TSUKUBA_LAYERS.bounds;
const insideMap = ([x, y]) => x >= west && x <= east && y >= north && y <= south;
const published = {
  flood: { name: "Flood inundation", source: "MLIT A31a · 2025", layer: TSUKUBA_LAYERS.flood },
  landslide: { name: "Landslide warning areas", source: "MLIT A33 · 2025", layer: TSUKUBA_LAYERS.landslide },
};
for (const hazard of Object.values(published)) hazard.blocked = new Set(hazard.layer.blocked);

const adjacency = nodes.map(() => []);
for (const [index, [a, b, way]] of edges.entries()) {
  if (!insideMap(nodes[a]) || !insideMap(nodes[b])) continue;
  const length = Math.hypot(nodes[b][0] - nodes[a][0], nodes[b][1] - nodes[a][1]);
  adjacency[a].push({ to: b, length, way, index });
  adjacency[b].push({ to: a, length, way, index });
}

class MinQueue {
  items = [];

  push(item) {
    let index = this.items.length;
    this.items.push(item);
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (this.items[parent].distance <= item.distance) break;
      this.items[index] = this.items[parent];
      index = parent;
    }
    this.items[index] = item;
  }

  pop() {
    const head = this.items[0];
    const tail = this.items.pop();
    if (!this.items.length) return head;

    let index = 0;
    while (2 * index + 1 < this.items.length) {
      let child = 2 * index + 1;
      if (this.items[child + 1]?.distance < this.items[child].distance) child++;
      if (this.items[child].distance >= tail.distance) break;
      this.items[index] = this.items[child];
      index = child;
    }
    this.items[index] = tail;
    return head;
  }
}

function resolvePoint(id) {
  return places[id] || customPoints[id];
}

function findRoute(origin, destination, mode) {
  const hazard = published[mode];
  const from = resolvePoint(origin);
  if (hazard && blockedPoint(hazard, from)) return null;
  const first = from.node;

  const targets = new Map();
  for (const id of destination ? [destination] : destinations) {
    const point = resolvePoint(id);
    if (!hazard || !blockedPoint(hazard, point)) targets.set(point.node, id);
  }
  if (!targets.size) return null;
  const distance = new Map([[first, 0]]);
  const previous = new Map();
  const queue = new MinQueue();
  queue.push({ node: first, distance: 0 });

  while (queue.items.length) {
    const current = queue.pop();
    if (current.distance !== distance.get(current.node)) continue;
    if (targets.has(current.node)) {
      const path = [];
      for (let node = current.node; node !== undefined; node = previous.get(node)) path.push(nodes[node]);
      return { path: path.reverse(), distance: current.distance, destination: targets.get(current.node) };
    }
    for (const edge of adjacency[current.node]) {
      if (hazard?.blocked.has(edge.index) || (mode === "drill" && edge.way === closedWay)) continue;
      const next = current.distance + edge.length;
      if (next >= (distance.get(edge.to) ?? Infinity)) continue;
      distance.set(edge.to, next);
      previous.set(edge.to, current.node);
      queue.push({ node: edge.to, distance: next });
    }
  }
  return null;
}

function roundDistance(distance) {
  const step = distance < 1000 ? 10 : 100;
  return Math.round(distance / step) * step;
}

function meters(distance) {
  const rounded = roundDistance(distance);
  return rounded < 1000 ? `${rounded} m` : `${(rounded / 1000).toFixed(1)} km`;
}

function activeScenario() {
  return simulationPhase === "original" ? "none" : scenario.value;
}

function stopSimulation() {
  clearTimeout(simulationTimer);
  traceAnimation?.cancel();
  simulationPhase = "ready";
}

function runSimulation() {
  if (scenario.value === "none") return;
  clearTimeout(simulationTimer);
  traceAnimation?.cancel();
  if (simulationPhase === "original") {
    simulationPhase = "closure";
  } else if (simulationPhase === "closure") {
    simulationPhase = "applied";
  } else {
    requestedLocation++;
    stopPicking();
    simulationPhase = "original";
    saveStatus.textContent = "";
  }
  updateRoute();
  if (simulationPhase !== "closure" && route && !reduceMotion.matches) {
    traceAnimation = traceLine.animate([{ strokeDashoffset: "1" }, { strokeDashoffset: "0" }],
      { duration: 1250, easing: "linear" });
  }
  if (simulationPhase !== "applied") simulationTimer = setTimeout(runSimulation, 2400);
}

function renderSimulation(baseline) {
  const isOriginal = simulationPhase === "original";
  const isApplied = simulationPhase === "applied";
  const hasChange = baseline?.path.length !== route?.path.length
    || baseline?.path.some((point, index) => point !== route?.path[index]);

  const isClosure = simulationPhase === "closure";
  originalRoute = isClosure || (isApplied && hasChange) ? baseline : null;
  stages.forEach((stage, i) => {
    const current = ["original", "closure", "applied"][i] === simulationPhase;
    if (current) stage.setAttribute("aria-current", "step");
    else stage.removeAttribute("aria-current");
  });
  stages[1].textContent = scenario.value === "drill" ? "Closure" : "Hazard zones";
  stages[2].textContent = isApplied && !hasChange ? "Route checked" : "Detour";
  document.querySelector(".simulation-strip").dataset.phase = simulationPhase;
  runButton.disabled = scenario.value === "none";
  runLabel.textContent = isOriginal ? "Highlight hazard" : isClosure ? "Show result" : isApplied ? "Replay simulation" : "Run simulation";
  comparison.hidden = simulationPhase === "ready";
  simulationStatus.textContent = "See the original route, then watch the selected hazard take effect.";
  if (isOriginal) {
    simulationStatus.textContent = "Tracing the original walking route.";
  } else if (isClosure) {
    simulationStatus.textContent = scenario.value === "drill" ? "Footpath closed north of Tsukuba Station."
      : published[scenario.value]?.layer.polygons.length ? "Mapped hazard zones highlighted." : "No mapped zones in this area.";
  } else if (isApplied) {
    const outcome = !route ? "No route found around the hazard"
      : !baseline ? "Route found" : hasChange ? "Detour shown" : "Route unchanged";
    simulationStatus.textContent = `Scenario applied. ${outcome}.`;
  } else if (runButton.disabled) {
    simulationStatus.textContent = "Select a disaster scenario to run a simulation.";
  }

  if (!comparison.hidden) {
    document.querySelector("#original-distance").textContent = baseline ? meters(baseline.distance) : "No route";
    document.querySelector("#scenario-distance").textContent = isOriginal || isClosure ? "Pending" : route ? meters(route.distance) : "No route";
  }
  document.querySelector("#original-key").hidden = !(isOriginal && baseline) && !originalRoute;
  document.querySelector("#planned-key").hidden = isOriginal || isClosure || !route;
  document.querySelector("#route-legend").textContent = isApplied ? "With scenario" : "Route";
}

function updateRoute() {
  const mode = activeScenario();
  const hazard = published[mode];
  const baseline = findRoute(start.value, end.value, "none");
  route = mode === "none" ? baseline : findRoute(start.value, end.value, mode);
  let scenarioStatus = "Comparison route";
  let introduction = "Hazard exclusions are off.";
  let legend = "Hazard excluded";
  if (mode === "drill") {
    scenarioStatus = "Simulated closure applied";
    introduction = "A footpath north of Tsukuba Station is excluded.";
    legend = "Simulated closure";
  } else if (hazard) {
    const hasZones = hazard.layer.polygons.length > 0;
    scenarioStatus = hasZones ? `${hazard.name} applied` : `${hazard.name} checked`;
    introduction = hasZones
      ? `${hazard.source}. Route excludes paths that touch shaded zones.`
      : `${hazard.source}. No mapped zones overlap this preview area.`;
    legend = hazard.name;
  }
  const scenarioHeading = document.createElement("strong");
  scenarioHeading.textContent = scenarioStatus;
  notice.replaceChildren(scenarioHeading, document.createElement("br"), document.createTextNode(introduction));
  showHazard.hidden = !hazard?.layer.polygons.length;
  document.querySelector(".map-footer").dataset.scenario = mode;
  document.querySelector("#hazard-legend").textContent = legend;
  result.classList.toggle("unavailable", !route);
  saveButton.disabled = !route || ["original", "closure"].includes(simulationPhase);
  renderSimulation(baseline);
  document.querySelector(".mobile-map-link").hidden = !route;

  const headline = document.createElement("strong");
  const metrics = document.createElement("p");
  metrics.className = "metrics";
  const details = document.createElement("p");
  details.className = "estimate";
  if (route) {
    const minutes = Math.max(1, Math.round(route.distance / 75));
    headline.textContent = resolvePoint(route.destination).name;
    if (route.distance) {
      const length = document.createElement("span");
      length.textContent = meters(route.distance);
      const divider = document.createElement("span");
      divider.className = "metric-divider";
      divider.setAttribute("aria-hidden", "true");
      const duration = document.createElement("span");
      duration.textContent = `~${minutes} min`;
      metrics.append(length, divider, duration);
    } else {
      metrics.textContent = "Same mapped point";
    }
    details.textContent = "Estimated walking distance and time";
    if (mode !== "none" && baseline?.destination !== route.destination) {
      details.textContent = "Destination changed after applying the scenario";
    } else if (mode !== "none" && baseline) {
      const extra = roundDistance(route.distance) - roundDistance(baseline.distance);
      details.textContent = extra > 0
        ? `${meters(extra)} longer with the scenario applied`
        : "No added distance for these locations";
    }
    result.replaceChildren(headline, metrics, details);
  } else {
    headline.textContent = mode === "none" ? "No route in the mapped area" : "No route found that avoids the selected hazard";
    if (hazard && blockedPoint(hazard, resolvePoint(start.value))) {
      details.textContent = "The starting point or its mapped path is in the selected zone. Check official guidance.";
    } else if (hazard && end.value && blockedPoint(hazard, resolvePoint(end.value))) {
      details.textContent = "The destination or its mapped path is in the selected zone. Choose another destination.";
    } else {
      details.textContent = "Check official guidance or choose another mapped destination.";
    }
    result.replaceChildren(headline, details);
  }

  for (const [id, pin] of destinationPins) {
    pin.setAttribute("aria-pressed", String(id === (end.value || route?.destination)));
  }
  if (simulationPhase === "closure") {
    result.replaceChildren(scenarioHeading.cloneNode(true), document.createTextNode("Checking the walking route…"));
  }
  updateRouteOverlay();
  revealRoute();
  draw();
}

function nearestPoint(point) {
  if (!point.every(Number.isFinite) || !insideMap(point)) return null;
  let closest = null;
  let distance = 75;
  for (const [node, [x, y]] of nodes.entries()) {
    if (!adjacency[node].length) continue;
    const offset = Math.hypot(point[0] - x, point[1] - y);
    if (offset > distance) continue;
    closest = node;
    distance = offset;
  }
  return closest === null ? null : { node: closest, distance };
}

function setCustomPoint(field, point, name) {
  const nearest = nearestPoint(point);
  if (!nearest) {
    locationStatus.textContent = "Choose a point within the preview area and near a mapped walking path.";
    return false;
  }
  const id = field === start ? "custom-start" : "custom-end";
  customPoints[id] = { name, point, node: nearest.node };
  field.querySelector(`option[value="${id}"]`)?.remove();
  field.add(new Option(name, id));
  field.value = id;
  const adjustment = Math.round(nearest.distance);
  locationStatus.textContent = adjustment >= 5
    ? `${name} matched to a mapped path ${adjustment} m away.`
    : `${name} selected.`;
  return true;
}

function getSaved() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (!saved || !Array.isArray(saved.endpoints) || saved.endpoints.length !== 2) return null;
    return saved;
  } catch {
    return null;
  }
}

function updateSavedControls() {
  const saved = getSaved();
  openButton.hidden = !saved;
  clearButton.hidden = !saved;
  return saved;
}

function startPicking(field) {
  if (simulationPhase !== "ready") {
    stopSimulation();
    updateRoute();
  }
  requestedLocation++;
  picking = field;
  locationStatus.textContent = "";
  map.classList.add("picking");
  mapPrompt.hidden = false;
  document.querySelector("#pick-instruction").textContent = field === start
    ? "Pick your start on the map"
    : "Pick your destination on the map";
  map.focus();
  map.scrollIntoView({ block: "nearest" });
}

function stopPicking() {
  picking = null;
  mapPrompt.hidden = true;
  map.classList.remove("picking");
}

function viewTransform() {
  const widthRange = view.width < 600 ? 760 : 1100;
  const heightRange = view.width < 600 ? 660 : 890;
  return {
    scale: Math.min(view.width / widthRange, view.height / heightRange) * view.zoom,
    centerX: view.width / 2 + view.x,
    centerY: view.height / 2 + view.y,
  };
}

function fitBounds(left, top, right, bottom) {
  const base = viewTransform().scale / view.zoom;
  const padding = view.width < 600 ? 65 : 108;
  const fit = Math.min((view.width - padding) / Math.max(120, right - left),
    (view.height - padding) / Math.max(120, bottom - top));
  view.zoom = Math.min(fit / base, 2);
  const scale = base * view.zoom;
  view.x = -(left + right) * scale / 2;
  view.y = -(top + bottom) * scale / 2;
}

function revealRoute() {
  const points = [...(route?.path ?? []), ...(originalRoute?.path ?? [])];
  if (!view.width || !view.height || !points.length) return;
  const { scale, centerX, centerY } = viewTransform();
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const [left, top, right, bottom] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  if (simulationPhase === "original" || left * scale + centerX < 16 || right * scale + centerX > view.width - 16
      || top * scale + centerY < 16 || bottom * scale + centerY > view.height - 16) {
    fitBounds(left, top, right, bottom);
  }
}

function selectMapPoint(x, y) {
  const field = picking;
  const { scale, centerX, centerY } = viewTransform();
  const name = field === start ? "Pinned start" : "Pinned destination";
  const point = [(x - centerX) / scale, (y - centerY) / scale];
  if (setCustomPoint(field, point, name)) {
    stopSimulation();
    stopPicking();
    saveStatus.textContent = "";
    updateRoute();
    field.focus();
  } else {
    document.querySelector("#pick-instruction").textContent = "Pick a point near a mapped path";
  }
}

const latitude = 36.08265;
const longitude = 140.11141;
const metersPerDegree = 111320;
const longitudeScale = metersPerDegree * Math.cos(latitude * Math.PI / 180);
const project = (lat, lon) => [(lon - longitude) * longitudeScale, (latitude - lat) * metersPerDegree];

function trace(path, points, close = false) {
  path.moveTo(points[0], points[1]);
  for (let i = 2; i < points.length; i += 2) path.lineTo(points[i], points[i + 1]);
  if (close) path.closePath();
}

const filledGroups = ["green", "water", "buildings", "plazas"];
const mapPaths = Object.fromEntries(Object.entries(geometry).map(([name, shapes]) => {
  const path = new Path2D();
  for (const points of shapes) trace(path, points, filledGroups.includes(name));
  return [name, path];
}));
const closureGeometry = edges.filter(([, , way]) => way === closedWay)
  .map(([a, b]) => `M${nodes[a]}L${nodes[b]}`).join(" ");
for (const id of ["closure-line", "closure-casing"]) {
  document.getElementById(id).setAttribute("d", closureGeometry);
}

for (const hazard of Object.values(published)) {
  hazard.path = new Path2D();
  for (const polygon of hazard.layer.polygons) {
    for (const ring of polygon) trace(hazard.path, ring, true);
  }
}

function inHazard(hazard, [x, y]) {
  ctx.save();
  ctx.resetTransform();
  const inside = ctx.isPointInPath(hazard.path, x, y, "evenodd");
  ctx.restore();
  return inside;
}

function blockedPoint(hazard, point) {
  return inHazard(hazard, point.point) || inHazard(hazard, nodes[point.node]);
}

const boundaryPath = new Path2D();
for (const boundary of TSUKUBA_LAYERS.boundaries) trace(boundaryPath, boundary);

const tileCache = new Map();

function tilePosition(x, y, tileCount) {
  const lon = x / tileCount * 360 - 180;
  const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * y / tileCount))) * 180 / Math.PI;
  return project(lat, lon);
}

function tileIndex(x, y, tileCount) {
  const lon = longitude + x / longitudeScale;
  const lat = (latitude - y / metersPerDegree) * Math.PI / 180;
  return [
    Math.floor((lon + 180) / 360 * tileCount),
    Math.floor((1 - Math.asinh(Math.tan(lat)) / Math.PI) / 2 * tileCount),
  ];
}

function drawGsi({ scale, centerX, centerY }) {
  const zoom = scale >= .75 ? 17 : scale >= .35 ? 16 : 15;
  const count = 2 ** zoom;
  const [minX, minY] = tileIndex(-centerX / scale, -centerY / scale, count);
  const [maxX, maxY] = tileIndex((view.width - centerX) / scale, (view.height - centerY) / scale, count);
  ctx.save();
  ctx.filter = "grayscale(1) brightness(.56)";
  for (let x = minX; x <= maxX; x++) {
    for (let y = minY; y <= maxY; y++) {
      const key = `${zoom}/${x}/${y}`;
      if (!tileCache.has(key)) {
        const tile = new Image();
        tile.onload = draw;
        tile.src = `https://cyberjapandata.gsi.go.jp/xyz/pale/${key}.png`;
        tileCache.set(key, tile);
      }
      const tile = tileCache.get(key);
      if (!tile.naturalWidth) continue;
      const [left, top] = tilePosition(x, y, count);
      const [right, bottom] = tilePosition(x + 1, y + 1, count);
      ctx.drawImage(tile, left, top, right - left + .5, bottom - top + .5);
    }
  }
  ctx.restore();
}

function stroke(path, color, width, dash = []) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash(dash);
  ctx.stroke(path);
  ctx.setLineDash([]);
}

const labels = [
  ["Tsukuba Station", -19, 1, -1],
  ["Tsukuba Center", 97, 43],
  ["Expo Center", -80, -402, -1],
  ["Central Park", -54, -288, -1],
  ["Oshimizu Park", 345, 155],
  ["Takezono Park", 542, 524],
  ["Katsuragi Park", -1275, -456, -1],
  ["Katsuragi Fureai Forest", -1913, -225],
  ["Kokonoe Children’s Center", 1665, -182],
  ["Azuma", 389, -300],
  ["Takezono", -30, 480, -1],
  ["Gakuenchuo-dori", -299, 81, 0, -.47],
  ["Gakuen-higashi-odori", 732, -143, 0, .96],
];

function paintLabel(value, x, y, scale, align = 1, rotation = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  ctx.font = `600 ${12 / scale}px system-ui, sans-serif`;
  ctx.textAlign = align === -1 ? "right" : align === 0 ? "center" : "left";
  ctx.textBaseline = "middle";
  ctx.strokeStyle = "#232428";
  ctx.lineWidth = 4 / scale;
  ctx.strokeText(value, 0, 0);
  ctx.fillStyle = "#f1f2f6";
  ctx.fillText(value, 0, 0);
  ctx.restore();
}

function updateRouteOverlay() {
  const geometry = plan => plan?.path.length ? "M" + plan.path.join("L") : "";
  const active = simulationPhase === "closure" ? "" : geometry(route);
  for (const id of ["active-line", "route-casing", "route-trace"]) {
    document.getElementById(id).setAttribute("d", active);
  }
  document.querySelector("#baseline-line").setAttribute("d", geometry(originalRoute));
  routeLayer.dataset.phase = simulationPhase;
  routeLayer.dataset.scenario = activeScenario();
}

function draw() {
  if (!view.width || !view.height) return;
  const ratio = window.devicePixelRatio || 1;
  const { scale, centerX, centerY } = viewTransform();

  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.fillStyle = "#27282c";
  ctx.fillRect(0, 0, view.width, view.height);
  ctx.translate(centerX, centerY);
  ctx.scale(scale, scale);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  const fills = { green: "#3c3d41", water: "#2b5266", buildings: "#37383c", plazas: "#414246" };
  for (const name of filledGroups) {
    ctx.fillStyle = fills[name];
    ctx.fill(mapPaths[name]);
  }
  stroke(mapPaths.paths, "#606165", 2.5);
  stroke(mapPaths.roads, "#65666a", 5.5);
  stroke(mapPaths.major, "#202125", 15);
  stroke(mapPaths.major, "#8d8e92", 10);
  stroke(mapPaths.major, "#616266", 7);

  if (showGsi) drawGsi({ scale, centerX, centerY });
  stroke(boundaryPath, "#c0c1c573", 1.1 / scale, [5 / scale, 4 / scale]);
  const mode = activeScenario();
  const hazard = published[mode];
  if (hazard) {
    ctx.fillStyle = mode === "flood" ? "#54adf667" : "#ff98786b";
    ctx.fill(hazard.path, "evenodd");
    stroke(hazard.path, mode === "flood" ? "#81cafa" : "#ff9878", (simulationPhase === "closure" ? 4 : 1.4) / scale);
  }

  traceLine.style.strokeWidth = 14 / scale;
  routeLayer.setAttribute("transform", `translate(${centerX} ${centerY}) scale(${scale})`);

  for (const label of labels) {
    if (scale < .31 && !["Tsukuba Station", "Katsuragi Fureai Forest", "Kokonoe Children’s Center"].includes(label[0])) continue;
    if (view.width < 600 && ["Tsukuba Center", "Gakuenchuo-dori", "Gakuen-higashi-odori"].includes(label[0])) continue;
    const adjusted = [...label];
    if (view.width < 600 && label[0] === "Oshimizu Park") {
      adjusted[1] = 275;
      adjusted[3] = -1;
    }
    const labelY = adjusted[2] * scale + centerY;
    if (labelY > 11 && labelY < view.height - 11) {
      paintLabel(adjusted[0], adjusted[1], adjusted[2], scale, adjusted[3], adjusted[4]);
    }
  }

  customEndPin.hidden = end.value !== "custom-end";
  const mapPins = [...destinationPins, [start.value, startPin]];
  if (!customEndPin.hidden) mapPins.push([end.value, customEndPin]);
  for (const [id, pin] of mapPins) {
    const [x, y] = nodes[resolvePoint(id).node];
    const left = x * scale + centerX;
    const top = y * scale + centerY;
    pin.hidden = left < 22 || top < 22 || left > view.width - 22 || top > view.height - 22;
    pin.style.left = `${left}px`;
    pin.style.top = `${top}px`;
  }
  const scaleBar = document.querySelector("#scale");
  const interval = scale >= .7 ? 100 : scale >= .32 ? 200 : scale >= .14 ? 500 : 1000;
  scaleBar.style.width = `${interval * scale}px`;
  scaleBar.textContent = `${interval} m`;
}

const pins = document.querySelector("#pins");
const mapPinIcon = document.querySelector("#map-pin-icon");
const destinationPins = new Map(destinations.map(id => {
  const pin = document.createElement("button");
  pin.className = "pin";
  pin.type = "button";
  pin.title = places[id].name;
  pin.setAttribute("aria-label", `Route to ${places[id].name}`);
  pin.append(mapPinIcon.content.cloneNode(true));
  pin.addEventListener("click", () => {
    stopSimulation();
    if (picking) {
      const field = picking;
      stopPicking();
      const named = Array.from(field.options).some(option => option.value === id);
      if (named) field.value = id;
      else setCustomPoint(field, places[id].point, places[id].name);
      field.focus();
    } else {
      end.value = id;
    }
    updateRoute();
  });
  pins.append(pin);
  return [id, pin];
}));
const startPin = document.createElement("span");
startPin.className = "pin start";
startPin.setAttribute("aria-hidden", "true");
pins.append(startPin);
const customEndPin = document.createElement("span");
customEndPin.className = "pin custom-end";
customEndPin.append(mapPinIcon.content.cloneNode(true));
customEndPin.setAttribute("aria-hidden", "true");
pins.append(customEndPin);

function pan(dx, dy) {
  const { scale } = viewTransform();
  view.x = Math.max(-east * scale, Math.min(-west * scale, view.x + dx));
  view.y = Math.max(-south * scale, Math.min(-north * scale, view.y + dy));
  draw();
}

function zoom(multiplier) {
  const previous = view.zoom;
  view.zoom = Math.max(.14, Math.min(3, view.zoom * multiplier));
  view.x *= view.zoom / previous;
  view.y *= view.zoom / previous;
  draw();
}

map.addEventListener("pointerdown", event => {
  if (event.target.closest("button") || event.button !== 0) return;
  drag = { x: event.clientX, y: event.clientY, id: event.pointerId, travel: 0 };
  map.setPointerCapture(event.pointerId);
  map.classList.add("dragging");
});
map.addEventListener("pointermove", event => {
  if (event.pointerId !== drag?.id) return;
  const dx = event.clientX - drag.x;
  const dy = event.clientY - drag.y;
  drag.travel += Math.hypot(dx, dy);
  if (!picking || drag.travel > 4) pan(dx, dy);
  drag.x = event.clientX;
  drag.y = event.clientY;
});
map.addEventListener("pointerup", event => {
  if (!picking || event.pointerId !== drag?.id || drag.travel > 4) return;
  const bounds = map.getBoundingClientRect();
  selectMapPoint(event.clientX - bounds.left, event.clientY - bounds.top);
});
map.addEventListener("lostpointercapture", () => { drag = undefined; map.classList.remove("dragging"); });
map.addEventListener("keydown", event => {
  if (event.target !== map) return;
  if (picking && event.key === "Enter") {
    event.preventDefault();
    selectMapPoint(view.width / 2, view.height / 2);
    return;
  }
  if (picking && event.key === "Escape") {
    const field = picking;
    stopPicking();
    field.focus();
    return;
  }
  const shifts = { ArrowUp: [0, 35], ArrowDown: [0, -35], ArrowLeft: [35, 0], ArrowRight: [-35, 0] };
  if (!Object.hasOwn(shifts, event.key)) return;
  event.preventDefault();
  pan(...shifts[event.key]);
});

function changePlan() {
  stopSimulation();
  requestedLocation++;
  stopPicking();
  locationStatus.textContent = "";
  saveStatus.textContent = "";
  updateRoute();
}

start.addEventListener("change", changePlan);
end.addEventListener("change", changePlan);
scenario.addEventListener("change", changePlan);
runButton.addEventListener("click", runSimulation);
document.querySelector("#pick-start").addEventListener("click", () => startPicking(start));
document.querySelector("#pick-end").addEventListener("click", () => startPicking(end));
document.querySelector("#cancel-pick").addEventListener("click", () => {
  const field = picking;
  stopPicking();
  field.focus();
});
document.querySelector("#locate").addEventListener("click", () => {
  stopPicking();
  if (!navigator.geolocation) {
    locationStatus.textContent = "Device location is unavailable. Pin your start on the map.";
    return;
  }
  const request = ++requestedLocation;
  locationStatus.textContent = "Finding your location…";
  navigator.geolocation.getCurrentPosition(({ coords }) => {
    if (request !== requestedLocation) return;
    if (coords.accuracy > 100) {
      locationStatus.textContent = "The location estimate is too broad. Pin your start on the map.";
      return;
    }
    if (setCustomPoint(start, project(coords.latitude, coords.longitude), "My location")) {
      stopSimulation();
      saveStatus.textContent = "";
      updateRoute();
    }
  }, () => {
    if (request === requestedLocation) {
      locationStatus.textContent = "Could not access your location. Pin your start on the map.";
    }
  }, { enableHighAccuracy: true, timeout: 10000 });
});
saveButton.addEventListener("click", () => {
  if (!route || ["original", "closure"].includes(simulationPhase)) return;
  try {
    const endpoints = [start.value, route.destination].map(id =>
      places[id] ? { id } : { point: customPoints[id].point, name: customPoints[id].name });
    localStorage.setItem(storageKey, JSON.stringify({ endpoints, scenario: scenario.value }));
    updateSavedControls();
    saveStatus.textContent = "Route saved on this browser.";
  } catch {
    saveStatus.textContent = "This browser could not save the route.";
  }
});
openButton.addEventListener("click", () => {
  const saved = getSaved();
  if (!saved) return;
  const fields = [start, end];
  const valid = saved.endpoints.every((endpoint, index) =>
    endpoint && (Array.from(fields[index].options).some(option => option.value === endpoint.id && places[endpoint.id])
      || (Array.isArray(endpoint.point) && endpoint.point.length === 2 && nearestPoint(endpoint.point))));
  if (!valid || !Array.from(scenario.options).some(option => option.value === saved.scenario)) {
    saveStatus.textContent = "The saved route no longer fits this map.";
    return;
  }
  requestedLocation++;
  stopPicking();
  stopSimulation();
  scenario.value = saved.scenario;
  for (const [index, field] of fields.entries()) {
    const endpoint = saved.endpoints[index];
    if (places[endpoint.id]) field.value = endpoint.id;
    else setCustomPoint(field, endpoint.point, index === 0 ? "Pinned start" : "Pinned destination");
  }
  updateRoute();
  saveStatus.textContent = "Saved locations restored and route recalculated.";
});
clearButton.addEventListener("click", () => {
  try {
    localStorage.removeItem(storageKey);
    updateSavedControls();
    saveStatus.textContent = "Saved route deleted.";
  } catch {
    saveStatus.textContent = "This browser could not delete the saved route.";
  }
});
basemap.addEventListener("click", () => {
  showGsi = !showGsi;
  basemap.setAttribute("aria-pressed", String(showGsi));
  document.querySelector("#gsi-credit").hidden = !showGsi;
  draw();
});
showHazard.addEventListener("click", () => {
  fitBounds(west, north, east, south);
  draw();
  map.focus();
});
document.querySelector("#zoom-in").addEventListener("click", () => zoom(1.25));
document.querySelector("#zoom-out").addEventListener("click", () => zoom(.8));
document.querySelector("#reset").addEventListener("click", () => { Object.assign(view, { zoom: 1, x: 0, y: 0 }); draw(); });
document.querySelector("#guide").addEventListener("click", () => document.querySelector("#preparedness").showModal());
new ResizeObserver(() => {
  view.width = map.clientWidth;
  view.height = map.clientHeight;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.round(view.width * ratio);
  canvas.height = Math.round(view.height * ratio);
  draw();
}).observe(map);
updateRoute();
updateSavedControls();
