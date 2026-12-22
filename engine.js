// WGS84 road graph and deterministic hazard assessment.
export const tsukubaCenter = [140.11141, 36.08265];
const lonScale = 111320 * Math.cos((tsukubaCenter[1] * Math.PI) / 180);
export const unproject = ([x, y]) => [
  tsukubaCenter[0] + x / lonScale,
  tsukubaCenter[1] - y / 111320,
];
export function distance(a, b) {
  const x = (b[0] - a[0]) * Math.cos(((a[1] + b[1]) * Math.PI) / 360);
  return Math.hypot(x, b[1] - a[1]) * 111320;
}
export const inBounds = ([x, y], [w, s, e, n]) =>
  x >= w && x <= e && y >= s && y <= n;
const same = (a, b) => a[0] === b[0] && a[1] === b[1];
const extent = (points) =>
  points.reduce(
    ([w, s, e, n], [x, y]) => [
      Math.min(w, x),
      Math.min(s, y),
      Math.max(e, x),
      Math.max(n, y),
    ],
    [Infinity, Infinity, -Infinity, -Infinity],
  );
const overlaps = (a, b) =>
  a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
const cross = (a, b, c) =>
  (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
function onSegment(a, b, c) {
  return Math.abs(cross(a, b, c)) < 1e-12 && inBounds(c, extent([a, b]));
}
function intersects(a, b, c, d) {
  if (!overlaps(extent([a, b]), extent([c, d]))) return false;
  const ab1 = cross(a, b, c),
    ab2 = cross(a, b, d),
    cd1 = cross(c, d, a),
    cd2 = cross(c, d, b);
  return (
    (ab1 * ab2 < 0 && cd1 * cd2 < 0) ||
    onSegment(a, b, c) ||
    onSegment(a, b, d) ||
    onSegment(c, d, a) ||
    onSegment(c, d, b)
  );
}
function inRing(point, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i],
      b = ring[j];
    if (onSegment(a, b, point)) return true;
    if (
      a[1] > point[1] !== b[1] > point[1] &&
      point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0]
    )
      inside = !inside;
  }
  return inside;
}
function inPolygon(point, rings) {
  return (
    rings.length > 0 &&
    inRing(point, rings[0]) &&
    !rings.slice(1).some((ring) => inRing(point, ring))
  );
}
function crossesLine(a, b, line, closed = false) {
  for (let i = 1; i < line.length; i++)
    if (intersects(a, b, line[i - 1], line[i])) return true;
  return closed && line.length > 2 && intersects(a, b, line.at(-1), line[0]);
}
export function touches(a, b, geometry) {
  if (!geometry) return false;
  const { type, coordinates: c } = geometry;
  switch (type) {
    case "Polygon":
      return (
        inPolygon(a, c) ||
        inPolygon(b, c) ||
        c.some((r) => crossesLine(a, b, r, true))
      );
    case "MultiPolygon":
      return c.some((p) => touches(a, b, { type: "Polygon", coordinates: p }));
    case "LineString":
      return crossesLine(a, b, c);
    case "MultiLineString":
      return c.some((l) => crossesLine(a, b, l));
    case "Point":
      return onSegment(a, b, c);
    case "MultiPoint":
      return c.some((p) => onSegment(a, b, p));
    case "GeometryCollection":
      return geometry.geometries.some((g) => touches(a, b, g));
    default:
      return false;
  }
}
function geometryPoints(g) {
  if (!g) return [];
  if (g.type === "GeometryCollection")
    return (g.geometries || []).flatMap(geometryPoints);
  const collect = (c) =>
    !Array.isArray(c)
      ? []
      : typeof c[0] === "number"
        ? [c]
        : c.flatMap(collect);
  return collect(g.coordinates);
}
function validGeometry(g) {
  const point = (p) =>
    Array.isArray(p) &&
    Number.isFinite(p[0]) &&
    Number.isFinite(p[1]) &&
    Math.abs(p[0]) <= 180 &&
    Math.abs(p[1]) <= 90;
  const line = (c) => Array.isArray(c) && c.length >= 2 && c.every(point);
  const polygon = (c) =>
    Array.isArray(c) &&
    c.length > 0 &&
    c.every((r) => Array.isArray(r) && r.length >= 3 && r.every(point));
  if (!g) return false;
  const c = g.coordinates;
  switch (g.type) {
    case "Point":
      return point(c);
    case "MultiPoint":
      return Array.isArray(c) && c.length > 0 && c.every(point);
    case "LineString":
      return line(c);
    case "MultiLineString":
      return Array.isArray(c) && c.length > 0 && c.every(line);
    case "Polygon":
      return polygon(c);
    case "MultiPolygon":
      return Array.isArray(c) && c.length > 0 && c.every(polygon);
    case "GeometryCollection":
      return (
        Array.isArray(g.geometries) &&
        g.geometries.length > 0 &&
        g.geometries.every(validGeometry)
      );
    default:
      return false;
  }
}

export function graphFromBundled(map) {
  const nodes = map.nodes.map(unproject),
    edges = [];
  for (const [index, [a, b, way]] of map.edges.entries()) {
    if (
      !inBounds(nodes[a], map.geoBounds) ||
      !inBounds(nodes[b], map.geoBounds)
    )
      continue;
    edges.push({
      a,
      b,
      way,
      index,
      meters: distance(nodes[a], nodes[b]),
      walk: true,
      drive: false,
    });
  }
  return buildGraph(
    nodes,
    edges,
    map.geoBounds,
    "Bundled OpenStreetMap walking network",
  );
}
export function buildGraph(nodes, edges, bounds, source) {
  const adjacency = nodes.map(() => []);
  for (const edge of edges) {
    adjacency[edge.a].push({ ...edge, to: edge.b, reverse: false });
    adjacency[edge.b].push({ ...edge, to: edge.a, reverse: true });
  }
  return { nodes, edges, adjacency, bounds, source };
}
const forbidden = new Set([
  "no",
  "private",
  "customers",
  "permit",
  "destination",
]);
const walkRoads = new Set([
  "footway",
  "path",
  "pedestrian",
  "steps",
  "living_street",
  "cycleway",
  "residential",
  "service",
  "unclassified",
  "track",
  "tertiary_link",
]);
const driveRoads = new Set([
  "motorway",
  "motorway_link",
  "trunk",
  "trunk_link",
  "primary",
  "primary_link",
  "secondary",
  "secondary_link",
  "tertiary",
  "tertiary_link",
  "residential",
  "service",
  "unclassified",
  "living_street",
]);
export function graphFromOSM(elements, bounds) {
  const coords = new Map(
    elements
      .filter((e) => e.type === "node")
      .map((n) => [n.id, [n.lon, n.lat]]),
  );
  const nodes = [],
    edges = [],
    ids = new Map();
  function node(id) {
    if (!ids.has(id)) {
      ids.set(id, nodes.length);
      nodes.push(coords.get(id));
    }
    return ids.get(id);
  }
  for (const way of elements.filter((e) => e.type === "way")) {
    const t = way.tags || {},
      h = t.highway;
    if (t.area === "yes" || t.indoor === "yes" || t.construction) continue;
    const foot = t.foot,
      motor = t.motor_vehicle || t.motorcar || t.vehicle;
    const walk =
      !forbidden.has(foot) &&
      (!forbidden.has(t.access) ||
        ["yes", "designated", "permissive"].includes(foot)) &&
      (walkRoads.has(h) ||
        ["yes", "designated", "permissive"].includes(foot) ||
        ["yes", "both", "left", "right"].includes(t.sidewalk)) &&
      !["motorway", "motorway_link"].includes(h);
    const drive =
      driveRoads.has(h) &&
      !forbidden.has(motor) &&
      (!forbidden.has(t.access) ||
        ["yes", "designated", "permissive"].includes(motor));
    if (!walk && !drive) continue;
    const direction =
      t.oneway === "-1"
        ? -1
        : ["yes", "1", "true"].includes(t.oneway) ||
            ((t.junction === "roundabout" || h === "motorway") &&
              t.oneway !== "no")
          ? 1
          : 0;
    const speed =
      Number(t.maxspeed) ||
      (["motorway", "trunk"].includes(h)
        ? 60
        : ["primary", "secondary"].includes(h)
          ? 40
          : 25);
    for (let i = 1; i < way.nodes.length; i++) {
      const a = way.nodes[i - 1],
        b = way.nodes[i];
      if (
        !coords.has(a) ||
        !coords.has(b) ||
        same(coords.get(a), coords.get(b))
      )
        continue;
      if (!inBounds(coords.get(a), bounds) || !inBounds(coords.get(b), bounds))
        continue;
      edges.push({
        a: node(a),
        b: node(b),
        way: way.id,
        index: edges.length,
        meters: distance(coords.get(a), coords.get(b)),
        walk,
        drive,
        direction,
        speed,
        name: t.name || "",
      });
    }
  }
  return buildGraph(nodes, edges, bounds, "OpenStreetMap local network");
}
export function permits(edge, mode) {
  return mode === "walk"
    ? edge.walk
    : edge.drive &&
        !(edge.direction === 1 && edge.reverse) &&
        !(edge.direction === -1 && !edge.reverse);
}
export function snap(graph, coord, mode, max = 150) {
  let best = null,
    nearest = max;
  for (let i = 0; i < graph.nodes.length; i++) {
    if (!graph.adjacency[i].some((e) => (mode === "walk" ? e.walk : e.drive)))
      continue;
    const d = distance(coord, graph.nodes[i]);
    if (d < nearest) {
      nearest = d;
      best = i;
    }
  }
  return best === null ? null : { node: best, distance: nearest };
}
function snapCandidates(graph, coord, mode) {
  const closest = snap(graph, coord, mode);
  if (!closest) return [];
  const candidates = [];
  // Nearby disconnected footways are common at stations. Consider closely spaced
  // alternatives while keeping the route endpoints within the disclosed snap limit.
  const limit = Math.min(150, closest.distance + 30);
  for (let node = 0; node < graph.nodes.length; node++) {
    if (
      !graph.adjacency[node].some((e) => (mode === "walk" ? e.walk : e.drive))
    )
      continue;
    const gap = distance(coord, graph.nodes[node]);
    if (gap <= limit) candidates.push({ node, distance: gap });
  }
  return candidates.sort((a, b) => a.distance - b.distance);
}
function components(graph, mode) {
  graph.componentCache ??= {};
  if (graph.componentCache[mode]) return graph.componentCache[mode];
  const ids = new Int32Array(graph.nodes.length).fill(-1);
  let component = 0;
  for (let node = 0; node < ids.length; node++) {
    if (ids[node] !== -1) continue;
    const pending = [node];
    ids[node] = component;
    while (pending.length) {
      const current = pending.pop();
      for (const edge of graph.adjacency[current]) {
        if ((mode === "walk" ? edge.walk : edge.drive) && ids[edge.to] === -1) {
          ids[edge.to] = component;
          pending.push(edge.to);
        }
      }
    }
    component++;
  }
  return (graph.componentCache[mode] = ids);
}
function selectSnaps(graph, origin, targets, mode) {
  const ids = components(graph, mode),
    origins = snapCandidates(graph, origin, mode);
  const destinations = targets.map((target) => ({
    target,
    candidates: snapCandidates(graph, target.coord, mode),
  }));
  let best = null;
  for (const first of origins) {
    const ends = new Map();
    let minimum = Infinity;
    for (const { target, candidates } of destinations) {
      const nearest = candidates.find(
        (candidate) => ids[candidate.node] === ids[first.node],
      );
      if (nearest) {
        if (!ends.has(nearest.node))
          ends.set(nearest.node, { ...target, snap: nearest });
        minimum = Math.min(minimum, nearest.distance);
      }
    }
    if (ends.size && first.distance + minimum < (best?.score ?? Infinity))
      best = { first, ends, score: first.distance + minimum };
  }
  return best;
}
export function normalizeFeatures(collection, defaults = {}) {
  const features = Array.isArray(collection)
    ? collection
    : Array.isArray(collection?.features)
      ? collection.features
      : collection?.type === "Feature"
        ? [collection]
        : [];
  return features
    .filter((f) => validGeometry(f?.geometry))
    .map((f) => ({
      ...f,
      type: "Feature",
      properties: {
        ...defaults,
        ...Object.fromEntries(
          Object.entries(f.properties || {}).filter(
            ([, v]) => v !== null && v !== undefined,
          ),
        ),
      },
    }));
}
const ranks = { unknown: 0, moderate: 1, high: 2, observed: 3, closed: 4 };
export function combineAssessors(first, second) {
  return (index, eta) => {
    const a = first(index, eta),
      b = second(index, eta);
    return {
      risk: ranks[a.risk] >= ranks[b.risk] ? a.risk : b.risk,
      sources: [...a.sources, ...b.sources],
    };
  };
}
export function riskClass(properties, geometryType, at = Date.now()) {
  const p = properties || {},
    evidence = p.evidenceType,
    severity = p.severity;
  const stale =
    ["observed", "confirmed"].includes(evidence) &&
    !p.validUntil &&
    p.observedAt &&
    at - Date.parse(p.observedAt) > 24 * 60 * 60 * 1000;
  if (
    (evidence === "confirmed" || evidence === "simulated") &&
    (p.roadClosed === true ||
      p.accessibility === "closed" ||
      p.classification === "confirmed-closed")
  )
    return stale || (evidence === "confirmed" && (!p.source || !p.sourceUrl))
      ? "high"
      : "closed";
  if (
    evidence === "observed" &&
    !stale &&
    (p.roadExposure === true ||
      ["Polygon", "MultiPolygon", "LineString", "MultiLineString"].includes(
        geometryType,
      ))
  )
    return "observed";
  if (
    evidence === "static" &&
    p.disasterType === "flood" &&
    Number.isFinite(p.depthMeters) &&
    p.depthMeters >= 0
  )
    return p.depthMeters >= 0.5 ? "high" : "moderate";
  if (
    ["static", "forecast", "observed", "confirmed", "simulated"].includes(
      evidence,
    )
  ) {
    if (["high", "extreme"].includes(severity)) return "high";
    if (severity === "moderate") return "moderate";
  }
  return "unknown";
}
export function assess(graph, features, at = Date.now()) {
  const active = features.map((f) => ({
    feature: f,
    rank: riskClass(f.properties, f.geometry.type, at),
    bounds: extent(geometryPoints(f.geometry)),
  }));
  const matches = new Map();
  for (const edge of graph.edges) {
    const a = graph.nodes[edge.a],
      b = graph.nodes[edge.b],
      bounds = extent([a, b]);
    const hits = active.filter(
      (h) =>
        h.rank !== "unknown" &&
        overlaps(bounds, h.bounds) &&
        touches(a, b, h.feature.geometry),
    );
    if (hits.length) matches.set(edge.index, hits);
  }
  return (index, etaSeconds = 0) => {
    let risk = "unknown",
      sources = [];
    for (const hit of matches.get(index) || []) {
      const p = hit.feature.properties,
        time = at + etaSeconds * 1000;
      if (
        (p.validFrom && Date.parse(p.validFrom) > time) ||
        (p.validUntil && Date.parse(p.validUntil) < time)
      )
        continue;
      if (ranks[hit.rank] > ranks[risk]) risk = hit.rank;
      sources.push(p);
    }
    return { risk, sources };
  };
}

// Binary heap adapted from the original station route planner.
class MinQueue {
  items = [];
  push(item) {
    let index = this.items.length;
    this.items.push(item);
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (this.items[parent].cost <= item.cost) break;
      this.items[index] = this.items[parent];
      index = parent;
    }
    this.items[index] = item;
  }
  pop() {
    const head = this.items[0],
      tail = this.items.pop();
    if (!this.items.length) return head;
    let index = 0;
    while (index * 2 + 1 < this.items.length) {
      let child = index * 2 + 1;
      if (this.items[child + 1]?.cost < this.items[child].cost) child++;
      if (this.items[child].cost >= tail.cost) break;
      this.items[index] = this.items[child];
      index = child;
    }
    this.items[index] = tail;
    return head;
  }
}
export function route(
  graph,
  origin,
  targets,
  mode,
  riskAt,
  aware = true,
  rules = {},
) {
  const snaps = selectSnaps(graph, origin, targets, mode);
  if (!snaps) return null;
  const { first, ends } = snaps;
  const queue = new MinQueue(),
    costs = new Map([[first.node, 0]]),
    previous = new Map(),
    elapsed = new Map([[first.node, 0]]);
  queue.push({ node: first.node, cost: 0 });
  while (queue.items.length) {
    const current = queue.pop();
    if (costs.get(current.node) !== current.cost) continue;
    if (ends.has(current.node)) {
      const path = [graph.nodes[current.node]],
        segments = [];
      let node = current.node;
      while (previous.has(node)) {
        const p = previous.get(node);
        segments.push(p);
        node = p.from;
        path.push(graph.nodes[node]);
      }
      return {
        path: path.reverse(),
        segments: segments.reverse(),
        meters: segments.reduce((sum, e) => sum + e.meters, 0),
        seconds: elapsed.get(current.node),
        target: ends.get(current.node),
        startSnap: first,
      };
    }
    for (const edge of graph.adjacency[current.node]) {
      if (!permits(edge, mode)) continue;
      const info = riskAt(edge.index, elapsed.get(current.node));
      if (aware && ["closed", "high", "observed"].includes(info.risk)) continue;
      const seconds =
        edge.meters /
        (mode === "walk" ? 1.25 : Math.max(5, edge.speed || 25) / 3.6);
      const penalty =
        aware && info.risk === "moderate"
          ? Math.max(1, Number(rules.moderateMultiplier) || 3)
          : 1;
      const cost = current.cost + seconds * penalty;
      if (cost >= (costs.get(edge.to) ?? Infinity)) continue;
      costs.set(edge.to, cost);
      elapsed.set(edge.to, elapsed.get(current.node) + seconds);
      previous.set(edge.to, {
        from: current.node,
        to: edge.to,
        meters: edge.meters,
        index: edge.index,
        ...info,
      });
      queue.push({ node: edge.to, cost });
    }
  }
  return null;
}
