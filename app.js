"use strict";

const map = document.querySelector("#map");
const canvas = document.querySelector("#canvas");
const ctx = canvas.getContext("2d");
const start = document.querySelector("#start");
const end = document.querySelector("#end");
const closure = document.querySelector("#closure");
const result = document.querySelector("#result");

const nodes = {
  a:[100,155], b:[227,137], c:[365,156], d:[507,156], e:[628,182],
  f:[113,280], g:[240,273], h:[366,290], i:[493,287], j:[644,307],
  k:[128,410], l:[253,398], m:[373,413], n:[515,412], o:[661,425],
  p:[152,545], q:[267,533], r:[397,553], s:[531,539], t:[669,552],
  u:[830,304], v:[942,287], w:[861,553], x:[955,532],
};
const streets = [
  ["a","b","Pine Avenue"],["b","c","Pine Avenue"],["c","d","Pine Avenue"],["d","e","Pine Avenue"],
  ["f","g","Market Street"],["g","h","Market Street", "market"],["h","i","Market Street"],["i","j","Market Street"],
  ["k","l","Cedar Avenue"],["l","m","Cedar Avenue"],["m","n","Cedar Avenue"],["n","o","Cedar Avenue"],
  ["p","q","South Avenue"],["q","r","South Avenue"],["r","s","South Avenue"],["s","t","South Avenue"],
  ["a","f","Park Lane"],["f","k","Park Lane"],["k","p","Park Lane"],
  ["b","g","Library Road"],["g","l","Library Road"],["l","q","Library Road"],
  ["c","h","Birch Road"],["h","m","Birch Road"],["m","r","Birch Road"],
  ["d","i","Oak Road"],["i","n","Oak Road"],["n","s","Oak Road"],
  ["e","j","River Road"],["j","o","River Road","riverside"],["o","t","River Road"],
  ["j","u","Market Bridge","bridge"],["u","v","East Market Street"],
  ["t","w","South Bridge"],["w","x","East South Avenue"],["u","w","Harbor Road"],["v","x","East Ridge Road"],
].map(([from,to,name,id]) => ({
  from, to, name, id, length: Math.hypot(nodes[to][0]-nodes[from][0], nodes[to][1]-nodes[from][1]),
}));

const origins = { g:"Alder Library", k:"West Park", r:"South Station" };
const shelters = { i:"Alder High School", v:"East Ridge Center", s:"South Community Hall" };
start.replaceChildren(...Object.entries(origins).map(([id,name]) => new Option(name,id)));
end.replaceChildren(new Option("Nearest reachable shelter", ""), ...Object.entries(shelters).map(([id,name]) => new Option(name,id)));

let marketClosed = false;
let route;
let view = {width:0, height:0, zoom:1, x:0, y:0};
let drag;
const pixelsPerKm = 255;

function findRoute(origin, destination, closed) {
  const distance = new Map([[origin, 0]]);
  const previous = new Map();
  const remaining = new Set(Object.keys(nodes));
  const targets = destination ? [destination] : Object.keys(shelters);

  while (remaining.size) {
    const current = [...remaining].reduce((best, id) =>
      (distance.get(id) ?? Infinity) < (distance.get(best) ?? Infinity) ? id : best);
    if (!distance.has(current)) return null;
    if (targets.includes(current)) {
      const edges = [];
      const points = [current];
      let node = current;
      while (previous.has(node)) {
        const step = previous.get(node);
        edges.unshift(step.street);
        points.unshift(step.from);
        node = step.from;
      }
      return { points, edges, destination: current, distance: distance.get(current) };
    }

    remaining.delete(current);
    for (const street of streets) {
      if (closed.has(street.id)) continue;
      const next = street.from === current ? street.to : street.to === current ? street.from : null;
      if (!remaining.has(next)) continue;
      const length = distance.get(current) + street.length;
      if (length < (distance.get(next) ?? Infinity)) {
        distance.set(next, length);
        previous.set(next, { from:current, street });
      }
    }
  }

  return null;
}

function closedRoads() {
  return new Set(marketClosed ? ["riverside", "bridge", "market"] : ["riverside", "bridge"]);
}

function updateRoute() {
  route = findRoute(start.value, end.value, closedRoads());
  document.querySelector("#alert-text").textContent = marketClosed
    ? "River Road, Market Bridge, and part of Market Street are closed in this drill."
    : "River Road and Market Bridge are closed in this drill.";
  closure.setAttribute("aria-checked", String(marketClosed));

  const headline = document.createElement("strong");
  result.classList.toggle("unavailable", !route);
  if (route) {
    const km = route.distance / pixelsPerKm;
    const minutes = Math.max(1, Math.round(km / 4.5 * 60));
    const roads = route.edges.map(street => street.name).filter((name, index, names) => index === 0 || name !== names[index-1]);
    headline.textContent = shelters[route.destination];
    result.replaceChildren(headline, document.createTextNode(
      `${km.toFixed(1)} km · ~${minutes} min walk · Via ${roads.join(" → ")}`));
  } else {
    headline.textContent = "No route available";
    result.replaceChildren(headline, document.createTextNode("Try another starting point or shelter."));
  }

  for (const [id, pin] of shelterPins) {
    pin.setAttribute("aria-pressed", String(id === (end.value || route?.destination)));
  }
  draw();
}

function line(points, color, width, dash = []) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash(dash);
  ctx.stroke();
  ctx.setLineDash([]);
}

function shape(points, fill) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function label(value, x, y, { color="#59665c", size=13, rotate=0, weight=650 }={}) {
  ctx.save();
  ctx.translate(x,y);
  ctx.rotate(rotate);
  ctx.font = `${weight} ${size}px system-ui`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.lineWidth = 3;
  ctx.strokeStyle = "#edf0e6d9";
  ctx.strokeText(value,0,0);
  ctx.fillStyle = color;
  ctx.fillText(value,0,0);
  ctx.restore();
}

const blocks = [
  ["a","b","g","f"],["b","c","h","g"],["c","d","i","h"],["d","e","j","i"],
  ["f","g","l","k"],["g","h","m","l"],["h","i","n","m"],["i","j","o","n"],
  ["k","l","q","p"],["l","m","r","q"],["m","n","s","r"],["n","o","t","s"],["u","v","x","w"],
];
const parks = [
  [[-400,-250],[190,-250],[152,94],[83,122],[31,268],[-400,295]],
  [[-400,380],[83,390],[104,503],[130,565],[78,790],[-400,950]],
  [[880,-300],[1350,-260],[1350,295],[981,271],[938,232],[826,223],[805,103]],
  [[173,587],[400,610],[526,583],[674,610],[676,980],[105,980]],
];
const sideStreets = [
  [[-180,326],[39,310],nodes.f], [[-100,182],[39,179],nodes.a],
  [nodes.a,[82,20],[91,-230]], [nodes.b,[212,50],[221,-230]],
  [nodes.c,[378,67],[350,-220]], [nodes.d,[502,64],[510,-220]],
  [nodes.e,[597,75],[612,-220]], [[150,45],[273,51],[378,67],[502,64],[597,75]],
  [nodes.p,[186,656],[182,960]], [nodes.s,[543,665],[518,980]],
  [[95,667],[186,656],[337,684],[543,665],[650,674]],
  [nodes.v,[978,203],[1010,-230]], [nodes.x,[990,668],[1030,975]],
  [nodes.v,[1088,267],[1350,234]], [nodes.x,[1102,511],[1350,485]],
];

function drawBase() {
  for (const park of parks) shape(park, "#d4e3c9");
  for (const [index, block] of blocks.entries()) {
    const points = block.map(id => nodes[id]);
    const [cx, cy] = points.reduce(([x,y],[px,py]) => [x + px/4,y + py/4], [0,0]);
    shape(points.map(([x,y]) => [x*.85+cx*.15,y*.85+cy*.15]), index % 4 === 0 ? "#dbe6d1" : "#e2e6d9");
    for (let column=0; column<3; column++) {
      for (let row=0; row<2; row++) {
        if ((column+row+index)%5 === 0) continue;
        const x = cx - 40 + column*29 + row*3;
        const y = cy - 34 + row*31 + column*2;
        ctx.fillStyle = index % 4 === 0 ? "#cdddc4" : "#d6ddd0";
        ctx.fillRect(x,y,16+(index+row)%5,12+(index+column)%7);
      }
    }
  }

  ctx.beginPath();
  ctx.moveTo(748,-400);
  ctx.bezierCurveTo(670,-110,677,67,712,192);
  ctx.bezierCurveTo(743,306,731,376,759,452);
  ctx.bezierCurveTo(789,544,798,635,723,815);
  ctx.lineTo(649,1050);
  ctx.strokeStyle = "#a5cad1";
  ctx.lineWidth = 100;
  ctx.stroke();
  ctx.strokeStyle = "#b9dbe1";
  ctx.lineWidth = 92;
  ctx.stroke();

  for (const road of sideStreets) line(road,"#f8f9f2",8);
  for (const street of streets) line([nodes[street.from], nodes[street.to]],"#cdd7c9",14);
  for (const street of streets) line([nodes[street.from], nodes[street.to]],"#fafbf6",11);

  label("NORTH ALDER",344,102,{size:15,color:"#687a69"});
  label("ALDER COMMONS",329,630,{size:15,color:"#687a69"});
  label("EAST RIDGE",951,230,{size:14,color:"#687a69"});
  label("WEST PARK",81,473,{size:11,color:"#617858",rotate:-.22});
  label("Alder River",768,396,{size:15,color:"#476e7a",rotate:1.27});
  label("Pine Ave",420,155,{size:10});
  label("Market St",300,261,{size:10});
  label("Cedar Ave",430,413,{size:10});
  label("South Ave",457,549,{size:10});
}

function draw() {
  if (!view.width || !view.height) return;
  const ratio = window.devicePixelRatio || 1;
  const scale = Math.min(view.width/1030,view.height/700) * view.zoom;
  const offsetX = view.width/2 - 515*scale + view.x;
  const offsetY = view.height/2 - 350*scale + view.y;

  ctx.setTransform(ratio,0,0,ratio,0,0);
  ctx.fillStyle = "#e9ecdf";
  ctx.fillRect(0,0,view.width,view.height);
  ctx.translate(offsetX,offsetY);
  ctx.scale(scale,scale);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  drawBase();

  const closed = closedRoads();
  for (const street of streets.filter(street => closed.has(street.id))) {
    const points = [nodes[street.from],nodes[street.to]];
    line(points,"#ffe2d9",18);
    line(points,"#bf5143",7,[10,8]);
  }

  if (route) {
    const points = route.points.map(id => nodes[id]);
    line(points,"#fbfff8",16);
    line(points,"#247b5d",10);
  }

  for (const [id, pin] of [...shelterPins, [start.value, startPin]]) {
    pin.style.left = `${nodes[id][0]*scale + offsetX}px`;
    pin.style.top = `${nodes[id][1]*scale + offsetY}px`;
  }
}

const pins = document.querySelector("#pins");
const shelterPins = new Map(Object.entries(shelters).map(([id,name]) => {
  const pin = document.createElement("button");
  pin.className = "pin";
  pin.type = "button";
  pin.title = name;
  pin.setAttribute("aria-label", `Route to ${name}`);
  pin.textContent = "+";
  pin.addEventListener("click", () => { end.value = id; updateRoute(); });
  pins.append(pin);
  return [id,pin];
}));
const startPin = document.createElement("span");
startPin.className = "pin start";
startPin.setAttribute("aria-hidden","true");
pins.append(startPin);

function pan(dx, dy) {
  view.x = Math.max(-view.width, Math.min(view.width, view.x + dx));
  view.y = Math.max(-view.height, Math.min(view.height, view.y + dy));
  draw();
}

function zoom(amount) {
  view.zoom = Math.max(.8, Math.min(2.5, view.zoom + amount));
  draw();
}

map.addEventListener("pointerdown", event => {
  if (event.target.closest("button") || event.button !== 0) return;
  drag = { x:event.clientX, y:event.clientY, id:event.pointerId };
  map.setPointerCapture(event.pointerId);
  map.classList.add("dragging");
});
map.addEventListener("pointermove", event => {
  if (event.pointerId !== drag?.id) return;
  pan(event.clientX-drag.x,event.clientY-drag.y);
  drag.x = event.clientX;
  drag.y = event.clientY;
});
map.addEventListener("lostpointercapture", () => { drag = undefined; map.classList.remove("dragging"); });
map.addEventListener("keydown", event => {
  if (event.target !== map) return;
  const shifts = { ArrowUp:[0,35], ArrowDown:[0,-35], ArrowLeft:[35,0], ArrowRight:[-35,0] };
  if (!Object.hasOwn(shifts, event.key)) return;
  event.preventDefault();
  pan(...shifts[event.key]);
});

start.addEventListener("change",updateRoute);
end.addEventListener("change",updateRoute);
closure.addEventListener("click", () => { marketClosed = !marketClosed; updateRoute(); });
document.querySelector("#zoom-in").addEventListener("click", () => zoom(.25));
document.querySelector("#zoom-out").addEventListener("click", () => zoom(-.25));
document.querySelector("#reset").addEventListener("click", () => { Object.assign(view,{zoom:1,x:0,y:0}); draw(); });
document.querySelector("#guide").addEventListener("click", () => document.querySelector("#preparedness").showModal());
document.querySelector("#map-tab").addEventListener("click", () => map.focus());
new ResizeObserver(() => {
  view.width = map.clientWidth;
  view.height = map.clientHeight;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.round(view.width * ratio);
  canvas.height = Math.round(view.height * ratio);
  draw();
}).observe(map);
updateRoute();
