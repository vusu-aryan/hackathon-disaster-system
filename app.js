"use strict";

const map = document.querySelector("#map");
const canvas = document.querySelector("#canvas");
const ctx = canvas.getContext("2d");
const start = document.querySelector("#start");
const end = document.querySelector("#end");
const closure = document.querySelector("#closure");
const result = document.querySelector("#result");
const notice = document.querySelector("#alert-text");
const { geometry, nodes, edges, places } = TSUKUBA_MAP;

// OpenStreetMap way used for this fictional closure. Other paths stay open in the drill.
const closedWay = 884293147;
const origins = ["station", "bus", "expo"];
const destinations = ["central", "oshimizu"];
const view = { width: 0, height: 0, zoom: 1, x: 0, y: 0 };
let drag;
let route;

start.replaceChildren(...origins.map(id => new Option(places[id].name, id)));
end.replaceChildren(...destinations.map(id => new Option(places[id].name, id)), new Option("Nearest drill destination", ""));

const adjacency = nodes.map(() => []);
for (const [a, b, way] of edges) {
  const length = Math.hypot(nodes[b][0] - nodes[a][0], nodes[b][1] - nodes[a][1]);
  adjacency[a].push({ to: b, length, way });
  adjacency[b].push({ to: a, length, way });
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

function findRoute(origin, destination, blockedWay) {
  const first = places[origin].node;
  const targets = new Map((destination ? [destination] : destinations).map(id => [places[id].node, id]));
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
      if (edge.way === blockedWay) continue;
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

function updateRoute() {
  const baseline = findRoute(start.value, end.value, null);
  route = closure.checked ? findRoute(start.value, end.value, closedWay) : baseline;
  notice.textContent = closure.checked
    ? "A pedestrian path north of the station is closed in this drill."
    : "Simulate a pedestrian closure near Tsukuba Station.";
  result.classList.toggle("unavailable", !route);

  const headline = document.createElement("strong");
  const metrics = document.createElement("p");
  metrics.className = "metrics";
  const details = document.createElement("p");
  details.className = "estimate";
  if (route) {
    const minutes = Math.max(1, Math.round(route.distance / 75));
    headline.textContent = places[route.destination].name;
    metrics.textContent = `${meters(route.distance)} · ~${minutes} min`;
    const extra = roundDistance(route.distance) - roundDistance(baseline.distance);
    details.textContent = "Estimated walking distance and time";
    if (closure.checked && baseline.destination !== route.destination) {
      details.textContent = `Nearest destination changed from ${places[baseline.destination].name}`;
    } else if (closure.checked && extra > 0) {
      details.textContent = `${meters(extra)} longer than with the path open`;
    }
    result.replaceChildren(headline, metrics, details);
  } else {
    headline.textContent = "No drill route found";
    details.textContent = "Try another starting point or destination.";
    result.replaceChildren(headline, details);
  }
  for (const [id, pin] of destinationPins) {
    pin.setAttribute("aria-pressed", String(id === (end.value || route?.destination)));
  }
  draw();
}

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
const closurePath = new Path2D();
for (const [a, b, way] of edges) {
  if (way === closedWay) trace(closurePath, [...nodes[a], ...nodes[b]]);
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
  ctx.strokeStyle = "#20262d";
  ctx.lineWidth = 4 / scale;
  ctx.strokeText(value, 0, 0);
  ctx.fillStyle = "#d0d2cd";
  ctx.fillText(value, 0, 0);
  ctx.restore();
}

function draw() {
  if (!view.width || !view.height) return;
  const ratio = window.devicePixelRatio || 1;
  const widthRange = view.width < 600 ? 760 : 1100;
  const heightRange = view.width < 600 ? 660 : 890;
  const scale = Math.min(view.width / widthRange, view.height / heightRange) * view.zoom;
  const centerX = view.width / 2 + view.x;
  const centerY = view.height / 2 + view.y;

  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.fillStyle = "#20262d";
  ctx.fillRect(0, 0, view.width, view.height);
  ctx.translate(centerX, centerY);
  ctx.scale(scale, scale);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  const fills = { green: "#2e423b", water: "#314958", buildings: "#2e353e", plazas: "#333a44" };
  for (const name of filledGroups) {
    ctx.fillStyle = fills[name];
    ctx.fill(mapPaths[name]);
  }
  stroke(mapPaths.paths, "#4a5157", 2.6);
  stroke(mapPaths.roads, "#505862", 5.5);
  stroke(mapPaths.major, "#14191f", 15);
  stroke(mapPaths.major, "#68707a", 10);
  stroke(mapPaths.major, "#535b64", 7);

  if (route?.path.length > 1) {
    const path = new Path2D();
    trace(path, route.path.flat());
    stroke(path, "#171f16", 8 / scale);
    stroke(path, "#d8ef87", 4 / scale);
  }
  if (closure.checked) {
    stroke(closurePath, "#30211f", 10 / scale);
    stroke(closurePath, "#ff9878", 4 / scale, [7 / scale, 5 / scale]);
  }

  for (const label of labels) {
    if (view.width < 600 && ["Tsukuba Center", "Gakuenchuo-dori", "Gakuen-higashi-odori"].includes(label[0])) continue;
    const adjusted = [...label];
    if (view.width < 600 && label[0] === "Oshimizu Park") {
      adjusted[1] = 300;
      adjusted[3] = -1;
    }
    paintLabel(adjusted[0], adjusted[1], adjusted[2], scale, adjusted[3], adjusted[4]);
  }

  for (const [id, pin] of [...destinationPins, [start.value, startPin]]) {
    const [x, y] = nodes[places[id].node];
    pin.style.left = `${x * scale + centerX}px`;
    pin.style.top = `${y * scale + centerY}px`;
  }
  const scaleBar = document.querySelector("#scale");
  const interval = scale >= .7 ? 100 : 200;
  scaleBar.style.width = `${interval * scale}px`;
  scaleBar.textContent = `${interval} m`;
}

const pins = document.querySelector("#pins");
const destinationPins = new Map(destinations.map(id => {
  const pin = document.createElement("button");
  pin.className = "pin";
  pin.type = "button";
  pin.title = places[id].name;
  pin.setAttribute("aria-label", `Route to ${places[id].name}`);
  pin.textContent = "↗";
  pin.addEventListener("click", () => { end.value = id; updateRoute(); });
  pins.append(pin);
  return [id, pin];
}));
const startPin = document.createElement("span");
startPin.className = "pin start";
startPin.setAttribute("aria-hidden", "true");
pins.append(startPin);

function pan(dx, dy) {
  view.x = Math.max(-view.width, Math.min(view.width, view.x + dx));
  view.y = Math.max(-view.height, Math.min(view.height, view.y + dy));
  draw();
}

function zoom(multiplier) {
  view.zoom = Math.max(.65, Math.min(3, view.zoom * multiplier));
  draw();
}

map.addEventListener("pointerdown", event => {
  if (event.target.closest("button") || event.button !== 0) return;
  drag = { x: event.clientX, y: event.clientY, id: event.pointerId };
  map.setPointerCapture(event.pointerId);
  map.classList.add("dragging");
});
map.addEventListener("pointermove", event => {
  if (event.pointerId !== drag?.id) return;
  pan(event.clientX - drag.x, event.clientY - drag.y);
  drag.x = event.clientX;
  drag.y = event.clientY;
});
map.addEventListener("lostpointercapture", () => { drag = undefined; map.classList.remove("dragging"); });
map.addEventListener("keydown", event => {
  if (event.target !== map) return;
  const shifts = { ArrowUp: [0, 35], ArrowDown: [0, -35], ArrowLeft: [35, 0], ArrowRight: [-35, 0] };
  if (!Object.hasOwn(shifts, event.key)) return;
  event.preventDefault();
  pan(...shifts[event.key]);
});

start.addEventListener("change", updateRoute);
end.addEventListener("change", updateRoute);
closure.addEventListener("change", updateRoute);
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
