import {
  tsukubaCenter,
  unproject,
  distance,
  inBounds,
  assess,
  route,
  normalizeFeatures,
  combineAssessors,
} from "./engine.js";
import {
  SOURCES,
  localHazards,
  illustrativeReplay,
  normalizeReplay,
  loadHandoffs,
  loadOfficialSites,
  siteTypes,
  siteSuitable,
  earthquakes,
  tsunamiBulletin,
  typhoonTargets,
  weather,
  jmaWarning,
  geocode,
  partnerLive,
  roadNetwork,
} from "./data.js";
import { STATIC_RASTERS, rasterSource, rasterAssessor } from "./raster.js";

const $ = (id) => document.getElementById(id);
const icon = (name) => `<svg aria-hidden="true"><use href="#${name}"/></svg>`;
const latLng = (coord) => [coord[1], coord[0]];
const map = L.map("map", {
  zoomControl: false,
  scrollWheelZoom: true,
  minZoom: 4,
  maxZoom: 19,
  preferCanvas: true,
}).setView(latLng(tsukubaCenter), 15);
const baseLayers = [
  L.tileLayer("https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png", {
    maxNativeZoom: 18,
    maxZoom: 19,
    attribution:
      '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener">GSI Japan</a>',
  }),
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxNativeZoom: 19,
    maxZoom: 19,
    attribution:
      '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>',
  }),
];
const tileUrls = [baseLayers[0]._url, baseLayers[1]._url];
baseLayers.forEach((layer, index) =>
  layer.on("tileerror", (event) => {
    if (event.tile.dataset.fallback) return;
    event.tile.dataset.fallback = "1";
    const z = Math.min(event.coords.z, index === 0 ? 19 : 18);
    if (z === event.coords.z)
      event.tile.src = L.Util.template(tileUrls[1 - index], {
        z,
        x: event.coords.x,
        y: event.coords.y,
      });
  }),
);
map.attributionControl.addAttribution(
  '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
);
let base = 0;
baseLayers[0].addTo(map);
const networkBounds = TSUKUBA_MAP.geoBounds;
const layers = {
  hazards: L.layerGroup().addTo(map),
  roads: L.layerGroup().addTo(map),
  routes: L.layerGroup().addTo(map),
  sites: L.layerGroup().addTo(map),
  stops: L.layerGroup().addTo(map),
  weather: L.layerGroup().addTo(map),
};
const nationalRasters = Object.fromEntries(
  Object.entries(STATIC_RASTERS).map(([type, source]) => [
    type,
    L.tileLayer(source.url, {
      opacity: 0.42,
      maxNativeZoom: 17,
      maxZoom: 19,
      minZoom: 4,
      attribution:
        '<a href="https://disaportaldata.gsi.go.jp/hazardmap/copyright/opendata.html" target="_blank" rel="noopener">MLIT/GSI susceptibility raster</a>',
    }),
  ]),
);
const bounds = L.latLngBounds(
  latLng([networkBounds[0], networkBounds[1]]),
  latLng([networkBounds[2], networkBounds[3]]),
);
const coverage = L.rectangle(bounds, {
  color: "#5076a6",
  weight: 1.5,
  dashArray: "5 6",
  fill: false,
  interactive: false,
}).addTo(map);
coverage.bindTooltip("Bundled Tsukuba road-level data");
// The existing vector extract also keeps Tsukuba recognizable while online tiles load.
map.createPane("localOffline");
map.getPane("localOffline").style.zIndex = "190";
const offline = L.layerGroup().addTo(map);
const offlineRenderer = L.canvas({ pane: "localOffline" });
const offlineStyle = {
  green: ["#dfe9d6", true],
  water: ["#b9d8eb", true],
  buildings: ["#e7e5e1", true],
  plazas: ["#f3f0e8", true],
  roads: ["#fff", false],
  major: ["#e2c89d", false],
  paths: ["#c8c9c4", false],
};
for (const [kind, [color, polygon]] of Object.entries(offlineStyle)) {
  for (const line of TSUKUBA_MAP.geometry[kind]) {
    const points = [];
    for (let i = 0; i < line.length; i += 2)
      points.push(latLng(unproject([line[i], line[i + 1]])));
    const options = {
      renderer: offlineRenderer,
      pane: "localOffline",
      color,
      fillColor: color,
      fillOpacity: 1,
      weight: kind === "major" ? 3 : polygon ? 0.3 : 1.4,
      interactive: false,
    };
    (polygon ? L.polygon(points, options) : L.polyline(points, options)).addTo(
      offline,
    );
  }
}
const places = Object.values(TSUKUBA_MAP.places).map((p) => ({
  name: p.name,
  ja: p.ja,
  coord: unproject(p.point),
}));
const modeNames = {
  static: "Static susceptibility",
  current: "Current observations",
  forecast: "Forecast risk",
  replay: "Replay — illustrative simulation",
};
const types = new Set(["flood"]);
const state = {
  origin: places[0],
  destination: places[3],
  mode: "static",
  transport: "walk",
  auto: false,
  sites: [],
  partnerSites: [],
  partner: [],
  live: [],
  liveStatus: "Awaiting refresh",
  sourceStatus: "Loading national data…",
  graph: null,
  route: null,
  baseline: null,
  replay: illustrativeReplay(TSUKUBA_MAP),
  frame: 0,
  rules: {},
  handoffs: [],
  weather: null,
  jma: null,
  watch: null,
  rasterStats: [],
};
state.destination = places.find((p) => p.name === "Central Park");
const bundled = localHazards(TSUKUBA_LAYERS);
const stationReplay = state.replay;
state.replays = [stationReplay];
const colors = {
  flood: "#3388e5",
  earthquake: "#8153cf",
  tsunami: "#168f9c",
  typhoon: "#487c99",
  landslide: "#a77a4e",
};
const riskStyles = {
  closed: { color: "#d62c35", weight: 4 },
  observed: { color: "#b6496a", weight: 4 },
  high: { color: "#dc7b17", weight: 3, dashArray: "5 5" },
  moderate: { color: "#c9a10d", weight: 3, dashArray: "4 5" },
  unknown: { color: "#8798a7", weight: 1.4, dashArray: "3 5" },
};
let routeRequest = 0,
  picking = null,
  replayTimer = null,
  toastTimer,
  siteReady,
  weatherRequest = 0,
  jmaRequest = 0,
  lastRouteIdentity = "";
function toast(message) {
  clearTimeout(toastTimer);
  $("toast").textContent = message;
  $("toast").hidden = false;
  toastTimer = setTimeout(() => ($("toast").hidden = true), 5000);
}
const escaped = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const textNode = (value) => {
  const span = document.createElement("span");
  span.textContent = value;
  return span;
};
const formatTime = (value) =>
  new Date(value).toLocaleString("en-GB", {
    timeZone: "Asia/Tokyo",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }) + " JST";
const km = (meters) =>
  meters < 1000
    ? `${Math.round(meters)} m`
    : `${(meters / 1000).toFixed(2)} km`;
const minutes = (seconds) => `${Math.max(1, Math.ceil(seconds / 60))} min`;
const sourceLink = (label, url) => {
  try {
    const u = new URL(url);
    if (["http:", "https:"].includes(u.protocol))
      return `<a href="${escaped(u.href)}" target="_blank" rel="noopener">${escaped(label)}</a>`;
  } catch {}
  return escaped(label);
};
const sourceAt = (feature) => {
  const p = feature.properties || {};
  return p.observedAt
    ? formatTime(p.observedAt)
    : p.validFrom
      ? formatTime(p.validFrom)
      : "Time unavailable";
};
function pointFeaturePopup(feature) {
  const p = feature.properties || {};
  const stale =
    ["confirmed", "observed"].includes(p.evidenceType) &&
    !p.validUntil &&
    p.observedAt &&
    Date.now() - Date.parse(p.observedAt) > 86400000;
  return `<strong>${escaped(p.description || p.title || p.disasterType || "Hazard feature")}</strong><br>${escaped(p.evidenceType || "Unknown")}${stale ? " · older observation" : ""} · ${escaped(p.severity || "Unknown")} risk<br>${sourceLink(p.source || "Source unavailable", p.sourceUrl)}<br>${escaped(sourceAt(feature))}`;
}
function activeFeatures() {
  if (state.mode === "replay") {
    const frame = state.replay.frames?.[state.frame];
    return normalizeFeatures(
      frame?.features || frame?.hazards || frame?.geojson,
      { evidenceType: "simulated" },
    ).map((f) =>
      state.replay.simulated !== false
        ? { ...f, properties: { ...f.properties, evidenceType: "simulated" } }
        : f,
    );
  }
  const evidence =
    state.mode === "static"
      ? ["static", "unknown"]
      : state.mode === "current"
        ? ["observed", "confirmed"]
        : ["forecast"];
  const now = Date.now();
  return [...bundled, ...state.partner, ...state.live].filter(
    (f) =>
      types.has(f.properties.disasterType) &&
      evidence.includes(f.properties.evidenceType) &&
      !(f.properties.validUntil && Date.parse(f.properties.validUntil) < now),
  );
}
function renderHazards() {
  layers.hazards.clearLayers();
  for (const [type, layer] of Object.entries(nationalRasters)) {
    if (state.mode === "static" && types.has(type)) {
      if (!map.hasLayer(layer)) layer.addTo(map);
    } else if (map.hasLayer(layer)) map.removeLayer(layer);
  }
  for (const f of activeFeatures()) {
    const p = f.properties,
      c =
        p.evidenceType === "unknown"
          ? "#8392a0"
          : colors[p.disasterType] || "#b97726",
      sim = p.evidenceType === "simulated";
    if (f.geometry.type === "Point") {
      const size = p.mag ? Math.max(6, Math.min(16, p.mag * 2)) : 8;
      L.circleMarker(latLng(f.geometry.coordinates), {
        radius: size,
        color: c,
        fillColor: c,
        fillOpacity: 0.65,
        weight: 2,
      })
        .bindPopup(pointFeaturePopup(f))
        .addTo(layers.hazards);
    } else
      L.geoJSON(f, {
        style: {
          color: sim ? "#d9821e" : c,
          weight: sim ? 5 : 1.4,
          fillOpacity: sim ? 0.12 : 0.21,
          opacity: 0.8,
          dashArray: sim
            ? "6 5"
            : ["forecast", "unknown"].includes(p.evidenceType)
              ? "5 5"
              : null,
        },
        onEachFeature: (feature, layer) =>
          layer.bindPopup(pointFeaturePopup(feature)),
      }).addTo(layers.hazards);
  }
  layers.roads.eachLayer((layer) => layer.bringToFront?.());
  layers.routes.eachLayer((layer) => layer.bringToFront?.());
}
function renderMode() {
  const data = activeFeatures();
  let description;
  if (state.mode === "static")
    description =
      types.has("flood") || types.has("tsunami")
        ? "Official inundation maps and available vector zones. Colored raster cells are estimated exposure; transparent or missing cells remain unknown."
        : "Published susceptibility where vector datasets are available.";
  else if (state.mode === "current")
    description = `${data.length} matching observed/confirmed features. ${state.liveStatus}. Live road closures remain unverified.`;
  else if (state.mode === "forecast")
    description =
      "Model weather and published forecast features. No road-level hazard prediction without supporting evidence.";
  else
    description =
      state.replay.simulated === false
        ? "Historical event replay. Separate from current observations."
        : "Synthetic scenario — no real incident implied. Routes change as the timeline advances.";
  $("mode-note").className =
    "mode-note" + (state.mode === "replay" ? " warning" : "");
  $("mode-note").innerHTML =
    `${icon("info")}<div><strong>${escaped(state.mode === "replay" && state.replay.simulated === false ? "Historical replay" : modeNames[state.mode])}</strong><p>${escaped(description)}</p></div>`;
  renderTsunami();
  renderTyphoon();
  $("replay-controls").hidden = state.mode !== "replay";
  if (state.mode === "replay") {
    $("replay-title").textContent =
      state.replay.simulated === false
        ? "Historical replay"
        : "Illustrative replay";
    $("replay-badge").textContent =
      state.replay.simulated === false ? "Historical" : "Simulation";
    const select = $("replay-select");
    if (
      select.options.length !== state.replays.length ||
      [...select.options].some((o, i) => o.text !== state.replays[i].title)
    )
      select.replaceChildren(
        ...state.replays.map(
          (replay, index) =>
            new Option(replay.title || `Replay ${index + 1}`, String(index)),
        ),
      );
    select.value = String(Math.max(0, state.replays.indexOf(state.replay)));
    $("replay-slider").max = Math.max(0, state.replay.frames.length - 1);
    $("replay-slider").value = state.frame;
    $("replay-label").textContent =
      state.replay.frames[state.frame]?.label || `Frame ${state.frame + 1}`;
    $("replay-detail").textContent =
      state.replay.frames[state.frame]?.description ||
      (state.replay.simulated === false
        ? "Historical dataset; current hazard observations are displayed in Current mode."
        : "Synthetic example for demonstration. Separate from live information.");
  }
}
function renderSource() {
  const features = activeFeatures();
  const featureSources = [
    ...new Set(features.map((f) => f.properties.source).filter(Boolean)),
  ];
  const rasterSummary =
    state.mode === "static" && state.rasterStats.length
      ? `<br>${state.rasterStats.map((stat) => `${escaped(stat.type)}: ${stat.loaded}/${stat.total} official raster tiles received`).join("; ")}. ${sourceLink("Official legends and coverage", rasterSource)}. Missing or transparent cells remain unknown.`
      : "";
  const catalog = Array.isArray(state.sourceCatalog)
    ? state.sourceCatalog
    : Array.isArray(state.sourceCatalog?.sources)
      ? state.sourceCatalog.sources
      : Object.values(state.sourceCatalog || {}).filter(
          (s) => typeof s === "object" && s !== null,
        );
  const catalogSummary = catalog
    .slice(0, 8)
    .map((s) =>
      sourceLink(
        s.name || s.title || s.source || "Additional data source",
        s.url || s.sourceUrl,
      ),
    )
    .join(" · ");
  $("source-summary").innerHTML =
    `<dl><div><dt>Basemap</dt><dd>${sourceLink("Geospatial Information Authority of Japan", "https://maps.gsi.go.jp/development/")}</dd></div><div><dt>Road network</dt><dd>${escaped(state.graph?.source || "Bundled Tsukuba + local on-demand data")} · ${sourceLink("OpenStreetMap (ODbL)", "https://www.openstreetmap.org/copyright")}</dd></div><div><dt>Hazards</dt><dd>${featureSources.length ? featureSources.map(escaped).join(", ") : "No matching verified vector hazard geometry"}.${rasterSummary}</dd></div><div><dt>Evacuation locations</dt><dd>${escaped(state.sourceStatus)} · ${sourceLink("GSI official designations", SOURCES.gsi)}. Operational status unknown.</dd></div><div><dt>Live access</dt><dd>${escaped(state.liveStatus)} · ${sourceLink("USGS", SOURCES.usgs)} · ${sourceLink("Open-Meteo", SOURCES.weather)} · ${sourceLink("JMA guidance", SOURCES.jma)} · ${sourceLink("JMA typhoon information", SOURCES.typhoon)}</dd></div><div><dt>Data handoff</dt><dd>${state.handoffs.length ? state.handoffs.map(escaped).join(", ") : "Additional datasets pending"}${catalogSummary ? `<br>${catalogSummary}` : ""}</dd></div></dl>`;
}
function makeSitePopup(feature) {
  const p = feature.properties || {},
    wrapper = document.createElement("div");
  const title = document.createElement("strong");
  title.textContent = p.name || p.title || "Designated evacuation site";
  wrapper.append(title);
  const body = document.createElement("p");
  body.textContent = `Applicable hazards: ${siteTypes(feature).join(", ") || "Unverified"}. ${state.origin ? km(distance(state.origin.coord, feature.geometry.coordinates)) + " away in a straight line. " : ""}Opening status unknown.`;
  wrapper.append(body);
  const link = document.createElement("p");
  link.innerHTML = sourceLink(
    p.source || "Official site information",
    p.sourceUrl || SOURCES.gsi,
  );
  wrapper.append(link);
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "Route to this location";
  button.onclick = () => {
    setPoint("destination", {
      name: title.textContent,
      coord: feature.geometry.coordinates,
      site: feature,
    });
    map.closePopup();
  };
  wrapper.append(button);
  return wrapper;
}
function renderSites() {
  layers.sites.clearLayers();
  if (map.getZoom() < 12) return;
  const b = map.getBounds(),
    center = [map.getCenter().lng, map.getCenter().lat],
    area = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
  const visible = state.sites
    .filter(
      (f) =>
        f.geometry.type === "Point" &&
        inBounds(f.geometry.coordinates, area) &&
        siteTypes(f).some((t) => types.has(t)),
    )
    .sort(
      (a, b) =>
        distance(a.geometry.coordinates, center) -
        distance(b.geometry.coordinates, center),
    )
    .slice(0, 110);
  for (const f of visible) {
    const suitable = siteSuitable(f, [...types]);
    const marker = L.marker(latLng(f.geometry.coordinates), {
      icon: L.divIcon({
        className: "site-map-icon",
        html: `<span class="site-marker${suitable ? "" : " unsuitable"}">${icon("shelter")}</span>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      }),
      title: f.properties.name || f.properties.title || "Evacuation location",
      zIndexOffset: 20,
    }).bindPopup(() => makeSitePopup(f));
    marker.addTo(layers.sites);
  }
}
function renderStops() {
  layers.stops.clearLayers();
  if (state.origin)
    L.marker(latLng(state.origin.coord), {
      icon: L.divIcon({
        className: "stop-map-icon",
        html: '<span class="origin-map-marker"></span>',
        iconSize: [21, 21],
        iconAnchor: [10, 10],
      }),
      title: `From: ${state.origin.name}`,
      zIndexOffset: 500,
    })
      .bindTooltip(textNode(state.origin.name), {
        direction: "top",
        offset: [0, -9],
      })
      .addTo(layers.stops);
  if (state.destination)
    L.marker(latLng(state.destination.coord), {
      icon: L.divIcon({
        className: "stop-map-icon",
        html: `<span class="destination-map-marker">${icon(state.destination.site ? "shelter" : "pin")}</span>`,
        iconSize: [30, 30],
        iconAnchor: [15, 27],
      }),
      title: `To: ${state.destination.name}`,
      zIndexOffset: 500,
    })
      .bindTooltip(textNode(state.destination.name), {
        direction: "top",
        offset: [0, -25],
      })
      .addTo(layers.stops);
}
function routeIdentity(result) {
  return result?.path.map((p) => p.join(",")).join(";") || "";
}
function drawRoute(result, color, width, dashArray) {
  if (!result || result.path.length < 2) return;
  L.polyline(result.path.map(latLng), {
    color: "#fff",
    opacity: 0.95,
    weight: width + 3,
    lineJoin: "round",
    interactive: false,
    dashArray,
  }).addTo(layers.routes);
  L.polyline(result.path.map(latLng), {
    color,
    opacity: 1,
    weight: width,
    lineJoin: "round",
    interactive: false,
    dashArray,
  }).addTo(layers.routes);
}
function drawRisk(graph, riskAt) {
  layers.roads.clearLayers();
  const lines = {
    unknown: [],
    closed: [],
    observed: [],
    high: [],
    moderate: [],
  };
  for (const edge of graph.edges) {
    const info = riskAt(edge.index);
    if (lines[info.risk])
      lines[info.risk].push([
        latLng(graph.nodes[edge.a]),
        latLng(graph.nodes[edge.b]),
      ]);
  }
  for (const [key, segments] of Object.entries(lines))
    if (segments.length) {
      let style = riskStyles[key];
      if (
        state.mode === "replay" &&
        key === "closed" &&
        state.replay.simulated !== false
      )
        style = { color: "#d9821e", weight: 4, dashArray: "5 4" };
      L.polyline(segments, {
        ...style,
        opacity: key === "unknown" ? 0.32 : 0.8,
        interactive: false,
      }).addTo(layers.roads);
    }
}
function renderRoute(result, baseline, graph, riskAt) {
  layers.routes.clearLayers();
  if (graph && riskAt) drawRisk(graph, riskAt);
  else layers.roads.clearLayers();
  if (baseline && routeIdentity(baseline) !== routeIdentity(result))
    drawRoute(baseline, "#758392", 5, "7 8");
  if (result) drawRoute(result, "#2766e8", 6);
  $("quick-summary").textContent = result
    ? `${minutes(result.seconds)} · ${km(result.meters)}`
    : "No viable route";
  if (!result) {
    $("route-result").innerHTML =
      `<div class="route-error"><strong>No viable route</strong>All mapped paths may be restricted, a point may be outside the accessible road network, or data may be incomplete. Follow official instructions.</div>${baseline ? `<div class="route-alt"><div><strong>Shortest route (comparison only)</strong>Potential hazard exposure</div><span>${minutes(baseline.seconds)} · ${km(baseline.meters)}</span></div>` : ""}`;
    renderGuidance();
    return;
  }
  const count =
    baseline?.segments.filter((s) =>
      ["high", "observed", "closed", "moderate"].includes(s.risk),
    ).length || 0;
  const remaining = result.segments.filter((s) => s.risk === "moderate").length;
  const baselineDifferent =
    baseline && routeIdentity(baseline) !== routeIdentity(result);
  const unknown = result.segments.filter((s) => s.risk === "unknown").length;
  const reason = baselineDifferent
    ? state.mode === "replay"
      ? "Replay route changes to avoid the illustrated restriction."
      : `Route avoids ${count} mapped risk segment${count !== 1 ? "s" : ""} on the shortest path.`
    : count
      ? "Shortest available route still has mapped moderate exposure."
      : "Matches the shortest mapped route. No mapped high-risk segment intersects it in the selected layer.";
  const safety = unknown
    ? `${unknown} road segments have unverified accessibility.`
    : "Road accessibility remains unverified.";
  const suitability = result.target.site
    ? siteSuitable(result.target.site, [...types])
      ? "Designated for all selected hazard types. Opening status unknown."
      : "Designation for all selected hazard types is unverified."
    : "Custom destination · official evacuation designation unverified.";
  const snapGap = Math.max(
    result.startSnap.distance,
    result.target.snap.distance,
  );
  $("route-result").innerHTML =
    `<div class="section-title"><h2>Route recommendation</h2><span class="evidence-tag ${state.mode === "replay" ? "simulated" : ""}">${state.mode === "replay" ? "Replay" : "Risk-aware"}</span></div><div class="route-card"><div class="route-card-title"><span class="dot"></span>${baselineDifferent ? "Recommended detour" : "Recommended route"}</div><div class="route-main"><strong>${minutes(result.seconds)}</strong><span>${km(result.meters)}</span></div><p class="route-meta">${escaped(result.target.name)} · ${state.transport === "walk" ? "Walking" : "Driving"}</p><p class="route-reason">${escaped(reason)} ${remaining ? `${remaining} moderate-risk segments remain. ` : ""}${escaped(safety)}<br>${escaped(suitability)}${snapGap > 20 ? `<br>Route snaps to mapped road within ${Math.round(snapGap)} m.` : ""}</p></div>${baselineDifferent ? `<div class="route-alt"><div><strong>Shortest route</strong>Comparison only · ${count} risk segment${count === 1 ? "" : "s"}</div><span>${minutes(baseline.seconds)} · ${km(baseline.meters)}</span></div>` : ""}`;
  renderGuidance();
}
function fitRoute() {
  const points = [
    state.origin?.coord,
    state.destination?.coord,
    ...(state.route?.path || []),
    ...(state.baseline?.path || []),
  ].filter(Boolean);
  if (!points.length) return;
  const mobile = matchMedia("(max-width:850px)").matches,
    sheet = $("planner"),
    collapsed = sheet.classList.contains("collapsed");
  map.fitBounds(L.latLngBounds(points.map(latLng)), {
    maxZoom: 16,
    paddingTopLeft: mobile
      ? [38, 172]
      : [collapsed ? 110 : sheet.offsetWidth + 50, 130],
    paddingBottomRight: mobile
      ? [48, Math.min(window.innerHeight * 0.54, sheet.offsetHeight + 30)]
      : [70, 90],
    animate: false,
  });
}
function chooseTargets() {
  if (!state.auto) return state.destination ? [state.destination] : [];
  const nearby = state.sites
    .filter(
      (f) =>
        f.geometry.type === "Point" &&
        siteSuitable(f, [...types]) &&
        distance(state.origin.coord, f.geometry.coordinates) < 3000,
    )
    .sort(
      (a, b) =>
        distance(state.origin.coord, a.geometry.coordinates) -
        distance(state.origin.coord, b.geometry.coordinates),
    );
  const inside = inBounds(state.origin.coord, networkBounds);
  const candidates = inside
    ? nearby.filter((f) => inBounds(f.geometry.coordinates, networkBounds))
    : nearby;
  return candidates
    .slice(0, 12)
    .map((f) => ({
      name:
        f.properties.name ||
        f.properties.title ||
        "Designated evacuation location",
      coord: f.geometry.coordinates,
      site: f,
    }));
}
async function plan({ fit = false, notify = false } = {}) {
  const request = ++routeRequest;
  state.route = null;
  state.baseline = null;
  state.rasterStats = [];
  layers.routes.clearLayers();
  layers.roads.clearLayers();
  renderStops();
  $("quick-summary").textContent = "";
  renderGuidance();
  if (!state.origin) {
    $("route-result").innerHTML =
      '<div class="route-loading">Select a starting point to calculate a route.</div>';
    return;
  }
  if (state.auto && siteReady) {
    $("route-result").innerHTML =
      '<div class="route-loading">Loading designated evacuation locations…</div>';
    await siteReady;
    if (request !== routeRequest) return;
  }
  const targets = chooseTargets();
  if (!targets.length) {
    $("route-result").innerHTML =
      `<div class="route-error"><strong>${state.auto ? "No matching evacuation location" : "Select a destination"}</strong>${state.auto ? "Choose a disaster with a verified designation and a location inside local routing coverage. Typhoon suitability requires verified flood, storm surge and wind guidance." : "Search a place or pin a destination on the map."}</div>`;
    return;
  }
  $("route-result").innerHTML =
    '<div class="route-loading">Checking road network and hazard exposure…</div>';
  try {
    const graph = await roadNetwork(TSUKUBA_MAP, state.transport, [
      state.origin.coord,
      ...targets.map((t) => t.coord),
    ]);
    if (request !== routeRequest) return;
    state.graph = graph;
    const active = activeFeatures(),
      vectorRisk = assess(graph, active);
    const local =
      state.origin &&
      inBounds(state.origin.coord, networkBounds) &&
      targets.every((t) => inBounds(t.coord, networkBounds));
    const rasterTypes =
      state.mode === "static"
        ? [...types].filter(
            (type) => type === "tsunami" || (type === "flood" && !local),
          )
        : [];
    if (rasterTypes.length)
      $("route-result").innerHTML =
        '<div class="route-loading">Checking available official hazard raster coverage…</div>';
    const raster = await rasterAssessor(graph, rasterTypes);
    if (request !== routeRequest) return;
    state.rasterStats = raster.stats;
    const riskAt = combineAssessors(vectorRisk, raster.riskAt);
    const result = route(
      graph,
      state.origin.coord,
      targets,
      state.transport,
      riskAt,
      true,
      state.rules,
    );
    const comparisonTargets = result
      ? [{ ...result.target, coord: graph.nodes[result.target.snap.node] }]
      : targets;
    const comparisonOrigin = result
      ? graph.nodes[result.startSnap.node]
      : state.origin.coord;
    const baseline = route(
      graph,
      comparisonOrigin,
      comparisonTargets,
      state.transport,
      riskAt,
      false,
      state.rules,
    );
    state.route = result;
    state.baseline = baseline;
    if (state.auto && result) {
      state.destination = result.target;
      $("destination-input").value = state.destination.name;
    }
    renderStops();
    renderRoute(result, baseline, graph, riskAt);
    renderSource();
    const covered =
      state.mode === "static" &&
      active.some(
        (f) =>
          f.properties.disasterType === "flood" ||
          f.properties.disasterType === "landslide",
      ) &&
      inBounds(state.origin.coord, networkBounds) &&
      targets.every((t) => inBounds(t.coord, networkBounds));
    $("coverage-status").textContent = covered
      ? "Tsukuba vector hazard coverage"
      : state.mode === "replay"
        ? "Replay · simulated or historical"
        : raster.stats.some((s) => s.loaded > 0)
          ? "Local roads · estimated raster exposure"
          : "Local roads · hazard coverage varies";
    const identity = routeIdentity(result);
    if (notify && lastRouteIdentity !== identity)
      toast(
        result
          ? "Route updated for selected conditions."
          : "No viable route under selected conditions.",
      );
    lastRouteIdentity = identity;
    if (fit) fitRoute();
  } catch (error) {
    if (request !== routeRequest) return;
    $("route-result").innerHTML =
      `<div class="route-error"><strong>Routing unavailable</strong>${escaped(error.message || "Road data could not be loaded.")} Try a nearby location or the Tsukuba demonstration.</div>`;
    $("coverage-status").textContent = "Road data unavailable";
  }
}
function setPoint(kind, point, { fit = true } = {}) {
  state[kind] = point;
  $(kind + "-input").value = point?.name || "";
  if (kind === "destination") state.auto = false;
  renderStops();
  plan({ fit });
  if (kind === "origin" && state.mode === "forecast") refreshWeather();
  if (kind === "origin" && ["current", "forecast"].includes(state.mode))
    refreshJma();
}
function startPick(kind) {
  picking = kind;
  $("pick-banner").hidden = false;
  $("pick-message").textContent =
    `Select ${kind === "origin" ? "your starting point" : "a destination"} on the map (Enter selects map center)`;
  map.getContainer().style.cursor = "crosshair";
  map.getContainer().focus();
  if (matchMedia("(max-width:850px)").matches) setCollapsed(true);
}
function stopPick() {
  picking = null;
  $("pick-banner").hidden = true;
  map.getContainer().style.cursor = "";
}
function pickPoint(latlng) {
  if (!picking) return;
  const kind = picking,
    coord = [latlng.lng, latlng.lat];
  stopPick();
  if (matchMedia("(max-width:850px)").matches) setCollapsed(false);
  setPoint(kind, {
    name: `Pinned ${kind === "origin" ? "start" : "destination"} · ${coord[1].toFixed(4)}, ${coord[0].toFixed(4)}`,
    coord,
  });
}
map.on("click", (e) => pickPoint(e.latlng));
map.getContainer().addEventListener("keydown", (e) => {
  if (picking && e.key === "Enter") {
    e.preventDefault();
    pickPoint(map.getCenter());
  } else if (picking && e.key === "Escape") stopPick();
});
map.on("moveend", renderSites);
function setupSearch(kind) {
  const input = $(kind + "-input"),
    results = $(kind + "-results");
  let id = 0;
  function show(items) {
    results.replaceChildren();
    results.hidden = false;
    if (!items.length) {
      const p = document.createElement("p");
      p.textContent =
        "No matching places. Try a Japanese address or pin on the map.";
      results.append(p);
      return;
    }
    for (const item of items) {
      const button = document.createElement("button");
      button.type = "button";
      button.innerHTML = icon("pin");
      const text = document.createElement("span");
      text.textContent = item.name;
      button.append(text);
      button.onclick = () => {
        results.hidden = true;
        setPoint(kind, item);
      };
      results.append(button);
    }
  }
  async function search() {
    const request = ++id,
      q = input.value.trim(),
      local = places.filter((p) =>
        `${p.name} ${p.ja}`.toLowerCase().includes(q.toLowerCase()),
      );
    if (!q) {
      show(places);
      return;
    }
    show(local.length ? local : []);
    try {
      const remote = await geocode(q);
      if (request === id && document.activeElement === input)
        show([...local, ...remote].slice(0, 9));
    } catch {
      if (!local.length && request === id) show([]);
    }
  }
  let timer;
  input.addEventListener("input", () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (state[kind] && q !== state[kind].name) {
      state[kind] = null;
      state.auto = false;
      plan();
    }
    show(
      places.filter((p) =>
        `${p.name} ${p.ja}`.toLowerCase().includes(q.toLowerCase()),
      ),
    );
    timer = setTimeout(search, 450);
  });
  input.addEventListener("focus", () => show(places));
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      search();
    } else if (e.key === "Escape") results.hidden = true;
  });
  document.addEventListener("pointerdown", (e) => {
    if (!results.contains(e.target) && e.target !== input)
      results.hidden = true;
  });
}
setupSearch("origin");
setupSearch("destination");
function setMode(mode) {
  state.mode = mode;
  document
    .querySelectorAll("[data-mode]")
    .forEach((button) =>
      button.setAttribute("aria-pressed", String(button.dataset.mode === mode)),
    );
  stopReplay();
  if (mode === "replay") state.frame = 0;
  renderMode();
  renderHazards();
  renderSites();
  renderSource();
  plan({ notify: true });
  if (["current", "forecast"].includes(mode)) refreshLive();
  if (mode === "forecast") refreshWeather();
  else renderWeather();
  if (["current", "forecast"].includes(mode)) refreshJma();
  else $("jma-summary").hidden = true;
}
for (const button of document.querySelectorAll("[data-type]"))
  button.addEventListener("click", () => {
    const type = button.dataset.type;
    if (types.has(type)) types.delete(type);
    else types.add(type);
    button.setAttribute("aria-pressed", String(types.has(type)));
    renderMode();
    renderHazards();
    renderSites();
    plan({ notify: true });
  });
for (const button of document.querySelectorAll("[data-mode]"))
  button.addEventListener("click", () => setMode(button.dataset.mode));
for (const button of document.querySelectorAll("[data-transport]"))
  button.addEventListener("click", () => {
    state.transport = button.dataset.transport;
    document
      .querySelectorAll("[data-transport]")
      .forEach((b) => b.setAttribute("aria-pressed", String(b === button)));
    plan({ notify: true });
  });
$("pin-origin").onclick = () => startPick("origin");
$("pin-destination").onclick = () => startPick("destination");
$("cancel-pick").onclick = stopPick;
$("swap").onclick = () => {
  if (!state.origin || !state.destination) return;
  [state.origin, state.destination] = [state.destination, state.origin];
  state.auto = false;
  $("origin-input").value = state.origin.name;
  $("destination-input").value = state.destination.name;
  plan({ fit: true });
};
$("evacuate").onclick = () => {
  if (!types.size || types.has("typhoon")) {
    toast(
      "Select supported evacuation hazards (flood, earthquake, tsunami or landslide) to find designated locations.",
    );
    return;
  }
  state.auto = true;
  state.destination = null;
  $("destination-input").value = "";
  plan({ fit: true });
};
$("quick-evacuate").onclick = () => {
  setCollapsed(false);
  $("evacuate").click();
};
$("legend-toggle").onclick = () => {
  const open = $("legend-toggle").parentElement.classList.toggle("open");
  $("legend-toggle").setAttribute("aria-expanded", String(open));
};
$("fit-route").onclick = fitRoute;
$("zoom-in").onclick = () => map.zoomIn();
$("zoom-out").onclick = () => map.zoomOut();
$("national").onclick = () =>
  map.fitBounds(
    [
      [24, 123],
      [46, 149],
    ],
    { padding: [20, 20] },
  );
$("center").onclick = () => map.setView(latLng(tsukubaCenter), 15);
$("map-layer").onclick = () => {
  map.removeLayer(baseLayers[base]);
  base = (base + 1) % baseLayers.length;
  baseLayers[base].addTo(map);
};
$("about").onclick = () => $("guide").showModal();
$("close-guide").onclick = () => $("guide").close();
function setCollapsed(collapsed) {
  $("planner").classList.toggle("collapsed", collapsed);
  $("sheet-toggle").setAttribute("aria-expanded", String(!collapsed));
  $("sheet-toggle").setAttribute(
    "aria-label",
    collapsed ? "Expand route panel" : "Collapse route panel",
  );
  $("panel-collapse").setAttribute(
    "aria-label",
    collapsed ? "Expand route panel" : "Collapse route panel",
  );
}
$("sheet-toggle").onclick = () =>
  setCollapsed(!$("planner").classList.contains("collapsed"));
$("panel-collapse").onclick = $("sheet-toggle").onclick;
let touchStart;
$("sheet-toggle").addEventListener(
  "touchstart",
  (e) => {
    touchStart = e.touches[0].clientY;
  },
  { passive: true },
);
$("sheet-toggle").addEventListener(
  "touchend",
  (e) => {
    const delta = e.changedTouches[0].clientY - touchStart;
    if (Math.abs(delta) > 20) setCollapsed(delta > 0);
  },
  { passive: true },
);
function locationError(error) {
  toast(
    error?.message
      ? `Location unavailable: ${error.message}`
      : "Location unavailable. Select a point manually.",
  );
}
function locationPoint(position) {
  return {
    name: "Current location",
    coord: [position.coords.longitude, position.coords.latitude],
    accuracy: position.coords.accuracy,
  };
}
$("locate").onclick = () => {
  if (!navigator.geolocation) {
    locationError();
    return;
  }
  $("locate").disabled = true;
  navigator.geolocation.getCurrentPosition(
    (position) => {
      $("locate").disabled = false;
      const point = locationPoint(position);
      setPoint("origin", point);
      map.setView(latLng(point.coord), 16);
    },
    (error) => {
      $("locate").disabled = false;
      locationError(error);
    },
    { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 },
  );
};
function resetGps() {
  if (state.watch !== null) navigator.geolocation.clearWatch(state.watch);
  state.watch = null;
  $("navigate").classList.remove("active");
  $("navigate").innerHTML = icon("nav") + "Start GPS";
  renderGuidance();
}
function renderGuidance() {
  const section = $("gps-guidance");
  section.hidden = state.watch === null;
  if (section.hidden) return;
  const result = state.route;
  if (!result) {
    section.innerHTML =
      '<div class="notice-card"><strong>GPS route guidance</strong>Waiting for a usable location and route.</div>';
    return;
  }
  if (result.path.length < 2) {
    section.innerHTML =
      '<div class="notice-card"><strong>Near the destination</strong>Verify the entrance and official instructions.</div>';
    return;
  }
  const bearing = (a, b) =>
    (Math.atan2((b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180), b[1] - a[1]) *
      180) /
    Math.PI;
  const directions = [];
  let heading = bearing(result.path[0], result.path[1]),
    length = 0,
    action = "Continue on the mapped route";
  for (let i = 1; i < result.path.length; i++) {
    const a = result.path[i - 1],
      b = result.path[i],
      next = bearing(a, b),
      delta = ((next - heading + 540) % 360) - 180;
    if (Math.abs(delta) > 45 && length >= 10) {
      directions.push(`${action} for ${km(length)}`);
      action = delta > 0 ? "Bear right" : "Bear left";
      heading = next;
      length = 0;
    }
    length += distance(a, b);
  }
  directions.push(`${action} for ${km(length)}, then verify the destination.`);
  section.innerHTML = `<div class="notice-card"><strong>GPS route guidance</strong><p>Approximate path instructions · ${state.origin.accuracy ? `GPS accuracy ±${Math.round(state.origin.accuracy)} m` : "awaiting GPS fix"}</p><ol>${directions
    .slice(0, 4)
    .map((text) => `<li>${escaped(text)}</li>`)
    .join(
      "",
    )}</ol><p class="minor">Follow road signs and official emergency instructions.</p></div>`;
}
$("navigate").onclick = () => {
  const button = $("navigate");
  if (state.watch !== null) {
    resetGps();
    toast("GPS navigation stopped.");
    return;
  }
  if (!navigator.geolocation) {
    locationError();
    return;
  }
  button.classList.add("active");
  button.innerHTML = icon("nav") + "Stop GPS";
  toast("GPS tracking enabled. Routes recalculate as your location changes.");
  state.watch = navigator.geolocation.watchPosition(
    (position) => {
      const point = locationPoint(position);
      if (point.accuracy > 150) {
        toast("GPS accuracy is low. Waiting for a more accurate location.");
        return;
      }
      if (
        !state.origin ||
        distance(state.origin.coord, point.coord) > 35 ||
        state.origin.name !== "Current location"
      ) {
        setPoint("origin", point, { fit: false });
        map.panTo(latLng(point.coord));
      }
    },
    (error) => {
      locationError(error);
      if (error.code === 1) resetGps();
    },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
  );
  renderGuidance();
};
function stopReplay() {
  clearInterval(replayTimer);
  replayTimer = null;
  $("replay-play").innerHTML = icon("play");
  $("replay-play").setAttribute("aria-label", "Play replay");
}
function replayStep(value) {
  state.frame = Number(value);
  renderMode();
  renderHazards();
  plan({ notify: true });
}
$("replay-select").onchange = (e) => {
  stopReplay();
  state.replay = state.replays[Number(e.target.value)] || stationReplay;
  state.frame = 0;
  const floodDrill =
    state.replay.baseHazardSource &&
    state.replay.timeline?.some((step) =>
      step.activeZones?.includes("existing-MLIT-A31a-static-polygons"),
    );
  if (state.replay === stationReplay || floodDrill) {
    state.origin = places.find(
      (p) => p.name === (floodDrill ? "Katsuragi Park" : "Tsukuba Station"),
    );
    state.destination = places.find(
      (p) =>
        p.name === (floodDrill ? "Katsuragi Fureai Forest" : "Central Park"),
    );
    state.auto = false;
    state.transport = "walk";
    $("origin-input").value = state.origin.name;
    $("destination-input").value = state.destination.name;
    document
      .querySelectorAll("[data-transport]")
      .forEach((button) =>
        button.setAttribute(
          "aria-pressed",
          String(button.dataset.transport === "walk"),
        ),
      );
  }
  renderMode();
  renderHazards();
  plan({ fit: true });
};
$("replay-slider").oninput = (e) => {
  stopReplay();
  replayStep(e.target.value);
};
$("replay-play").onclick = () => {
  if (replayTimer) {
    stopReplay();
    return;
  }
  if (state.frame === state.replay.frames.length - 1) replayStep(0);
  $("replay-play").innerHTML = icon("pause");
  $("replay-play").setAttribute("aria-label", "Pause replay");
  replayTimer = setInterval(() => {
    if (state.frame >= state.replay.frames.length - 1) {
      stopReplay();
      return;
    }
    replayStep(state.frame + 1);
  }, 2500);
};
async function refreshWeather(force = false) {
  if (!state.origin) return;
  if (
    !force &&
    state.weather &&
    distance(state.weather.coord, state.origin.coord) < 1500 &&
    Date.now() - Date.parse(state.weather.fetchedAt) < 180000
  ) {
    renderWeather();
    return;
  }
  const id = ++weatherRequest;
  $("weather-summary").hidden = false;
  $("weather-summary").textContent = "Loading forecast…";
  try {
    const result = await weather(state.origin.coord);
    if (id !== weatherRequest) return;
    state.weather = result;
    renderWeather();
  } catch {
    if (id !== weatherRequest) return;
    state.weather = null;
    renderWeather();
  }
}
function renderWeather() {
  layers.weather.clearLayers();
  $("weather-summary").hidden = state.mode !== "forecast";
  if (state.mode !== "forecast") return;
  const forecast = state.weather;
  if (!forecast) {
    $("weather-summary").textContent =
      "Forecast unavailable. Check JMA for official warnings.";
    return;
  }
  const next = forecast.rows[0],
    peak = forecast.rows.reduce((a, b) => (a.gust > b.gust ? a : b)),
    maxRain = Math.max(
      ...forecast.rows.map((row) => Number(row.precipitation) || 0),
    );
  const elevated = peak.gust >= 90 || maxRain >= 30;
  $("weather-summary").innerHTML =
    `<div class="section-title"><h2>6-hour weather forecast</h2>${sourceLink("Open-Meteo", SOURCES.weather)}</div><div class="weather-row"><div class="weather-value">Next hour rain<b>${next.precipitation ?? "—"} mm</b><small>Model forecast</small></div><div class="weather-value">Peak wind gust<b>${peak.gust ?? "—"} km/h</b><small>${escaped(peak.time?.slice(11))} JST</small></div></div>${elevated ? '<div class="notice-card warning"><strong>Elevated modeled weather exposure</strong>Illustrative threshold: forecast gust ≥90 km/h or rain ≥30 mm/hour. Verify official warnings.</div>' : ""}<p class="small muted">Retrieved ${formatTime(forecast.fetchedAt)}. Point forecast only; no road closures inferred.</p>`;
  if (types.has("typhoon") || types.has("flood"))
    L.circleMarker(latLng(forecast.coord), {
      radius: 12,
      color: "#487c99",
      weight: 2,
      dashArray: "4 3",
      fillOpacity: 0.4,
    })
      .bindPopup(
        `Model forecast: ${escaped(next.precipitation)} mm rain, ${escaped(peak.gust)} km/h peak gust. ${sourceLink("Open-Meteo", SOURCES.weather)}`,
      )
      .addTo(layers.weather);
}
async function refreshJma(force = false) {
  if (!state.origin) return;
  const section = $("jma-summary");
  section.hidden = false;
  if (
    !force &&
    state.jma &&
    distance(state.jma.coord, state.origin.coord) < 2000 &&
    Date.now() - state.jma.checked < 180000
  )
    return;
  const coord = state.origin.coord,
    id = ++jmaRequest;
  section.innerHTML =
    '<div class="notice-card"><strong>JMA regional warning</strong>Checking official information…</div>';
  try {
    const result = await jmaWarning(coord);
    if (id !== jmaRequest || !["current", "forecast"].includes(state.mode))
      return;
    state.jma = { ...result, coord, checked: Date.now() };
    section.innerHTML = `<div class="notice-card ${result.stale ? "warning" : ""}"><strong>JMA · ${escaped(result.office || "Regional warnings")}</strong><p>${result.stale ? "Latest returned report is stale. Verify current official guidance." : escaped(result.headline || "No headline in the regional report.")}</p><p class="minor">Reported ${escaped(formatTime(result.reported))} · ${sourceLink("Official regional warnings", result.sourceUrl)}</p></div>`;
  } catch {
    if (id !== jmaRequest || !["current", "forecast"].includes(state.mode))
      return;
    section.innerHTML = `<div class="notice-card warning"><strong>JMA regional warning</strong>Regional data unavailable. ${sourceLink("Check official JMA guidance", SOURCES.jma)}.</div>`;
  }
}
async function refreshLive() {
  const [quake, tsunami, typhoon, partner] = await Promise.allSettled([
    earthquakes(),
    tsunamiBulletin(),
    typhoonTargets(),
    partnerLive(),
  ]);
  state.tsunami = tsunami.status === "fulfilled" ? tsunami.value.latest : null;
  state.typhoon = typhoon.status === "fulfilled" ? typhoon.value : null;
  const seen = new Set();
  state.live = [
    ...(quake.status === "fulfilled" ? quake.value : []),
    ...(tsunami.status === "fulfilled" && tsunami.value.feature
      ? [tsunami.value.feature]
      : []),
    ...(typhoon.status === "fulfilled" ? typhoon.value.features : []),
    ...(partner.status === "fulfilled" ? partner.value : []),
  ].filter((f) => {
    const id = f.id || f.properties?.id;
    if (!id) return true;
    const key = `${f.properties?.disasterType}:${id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  state.liveStatus =
    quake.status === "fulfilled"
      ? `USGS checked ${formatTime(Date.now())}`
      : state.live.some((f) => f.properties?.disasterType === "earthquake")
        ? "USGS partner query returned recent events"
        : "USGS unavailable or stale";
  if (state.mode === "current" || state.mode === "forecast") {
    renderMode();
    renderHazards();
    plan({ notify: true });
  }
  renderSource();
}
function renderTsunami() {
  const section = $("tsunami-summary");
  section.hidden = !types.has("tsunami") || state.mode !== "current";
  if (section.hidden) return;
  const latest = state.tsunami;
  section.innerHTML = `<div class="notice-card ${latest?.recent ? "warning" : ""}"><strong>JMA tsunami bulletins</strong>${latest ? `<p>Latest returned bulletin: ${escaped(latest.title)} · ${escaped(latest.area || "")}</p><p class="minor">Issued ${escaped(formatTime(latest.reported))}. ${latest.recent ? "Check immediate official warnings." : "Historical bulletin; active status must be checked separately."}</p>` : "<p>Bulletin data unavailable or still loading.</p>"}<p>${sourceLink("Official tsunami warnings and advisories", SOURCES.tsunami)}</p></div>`;
}
function renderTyphoon() {
  const section = $("typhoon-summary");
  section.hidden =
    !types.has("typhoon") || !["current", "forecast"].includes(state.mode);
  if (section.hidden) return;
  const targets = state.typhoon;
  section.innerHTML = `<div class="notice-card"><strong>JMA typhoon information</strong><p>${targets ? `${targets.count} published storm target${targets.count === 1 ? "" : "s"} returned by JMA. Retrieved ${escaped(formatTime(targets.checked))}.` : "Storm target list unavailable or still loading."}</p><p>${sourceLink("Official typhoon tracks and warnings", SOURCES.typhoon)}</p></div>`;
}
function mergeSites(official, partner) {
  const ids = new Set(partner.map((s) => s.properties?.id).filter(Boolean));
  return [...partner, ...official.filter((s) => !ids.has(s.properties?.id))];
}
let officialSites = [];
async function refreshHandoff() {
  const handoff = await loadHandoffs();
  state.partner = handoff.hazards;
  state.handoffs = handoff.available;
  state.rules = handoff.rules;
  state.sourceCatalog = handoff.sources;
  state.partnerSites = handoff.sites;
  state.sites = mergeSites(officialSites, state.partnerSites);
  const replay = normalizeReplay(handoff.replay, bundled);
  const selected = state.replay.title;
  state.replays = replay ? [stationReplay, replay] : [stationReplay];
  state.replay =
    state.replays.find((item) => item.title === selected) || stationReplay;
  state.frame =
    state.mode === "replay"
      ? Math.min(state.frame, state.replay.frames.length - 1)
      : 0;
  renderMode();
  renderHazards();
  renderSites();
  renderSource();
  if (handoff.available.length) plan({ notify: true });
}
$("refresh").onclick = async () => {
  $("refresh").disabled = true;
  await Promise.allSettled([
    refreshHandoff(),
    refreshLive(),
    state.mode === "forecast" ? refreshWeather(true) : Promise.resolve(),
    ["current", "forecast"].includes(state.mode)
      ? refreshJma(true)
      : Promise.resolve(),
  ]);
  $("refresh").disabled = false;
  toast("Data refresh complete. See sources for availability.");
};
siteReady = loadOfficialSites()
  .then((sites) => {
    officialSites = sites;
    state.sites = mergeSites(officialSites, state.partnerSites);
    state.sourceStatus = `${sites.length.toLocaleString()} national designated locations · downloaded 22 Dec 2026`;
    renderSites();
    renderSource();
  })
  .catch(() => {
    state.sourceStatus = "Official designation dataset unavailable";
    renderSource();
  });
renderHazards();
renderMode();
renderSource();
renderStops();
plan({ fit: true });
refreshHandoff();
setInterval(() => {
  if (state.mode === "current" || state.mode === "forecast") {
    refreshLive();
    refreshJma(true);
    if (state.mode === "forecast") refreshWeather(true);
  }
}, 180000);
