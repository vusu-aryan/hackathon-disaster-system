import {
  unproject,
  normalizeFeatures,
  graphFromOSM,
  graphFromBundled,
  inBounds,
  distance,
} from "./engine.js";

export const SOURCES = {
  gsi: "https://www.gsi.go.jp/bousaichiri/hinanbasho.html",
  mlit: "https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-A31a-2025.html",
  usgs: "https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php",
  weather: "https://open-meteo.com/en/docs",
  jma: "https://www.jma.go.jp/bosai/",
  tsunami: "https://www.jma.go.jp/bosai/map.html?contents=tsunami",
  typhoon: "https://www.jma.go.jp/bosai/map.html?contents=typhoon",
};
export async function json(url, timeout = 12000, cache = "default") {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(timeout),
    cache,
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}
async function optional(filename) {
  for (const url of [`./data/${filename}`, `./${filename}`]) {
    try {
      return await json(url, 8000, "no-store");
    } catch {
      /* Data handoff may not be published yet. */
    }
  }
  return null;
}
function ring(flat) {
  const points = [];
  for (let i = 0; i < flat.length; i += 2)
    points.push(unproject([flat[i], flat[i + 1]]));
  if (points.length && points[0].join() !== points.at(-1).join())
    points.push(points[0]);
  return points;
}
export function localHazards(layers) {
  return ["flood", "landslide"].flatMap((type) =>
    layers[type].polygons.map((rings, i) => ({
      type: "Feature",
      id: `bundled-${type}-${i}`,
      geometry: { type: "Polygon", coordinates: rings.map(ring) },
      properties: {
        disasterType: type,
        evidenceType: "static",
        severity: "high",
        source: type === "flood" ? "MLIT A31a (2025)" : "MLIT A33 (2025)",
        sourceUrl:
          type === "flood"
            ? SOURCES.mlit
            : "https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-A33-2025.html",
        description:
          "Published susceptibility area; actual road accessibility unknown.",
      },
    })),
  );
}
export function illustrativeReplay(map) {
  const lines = map.edges
    .filter(([, , way]) => way === 884293147)
    .map(([a, b]) => [unproject(map.nodes[a]), unproject(map.nodes[b])]);
  return {
    title: "Station path closure drill",
    simulated: true,
    frames: [
      { label: "Before closure", features: [] },
      {
        label: "Illustrative footpath closure",
        features: [
          {
            type: "Feature",
            geometry: { type: "MultiLineString", coordinates: lines },
            properties: {
              disasterType: "flood",
              evidenceType: "simulated",
              severity: "extreme",
              roadClosed: true,
              source: "Wayfinder illustrative drill",
              description:
                "Synthetic road restriction for testing; no real incident is implied.",
            },
          },
        ],
      },
    ],
  };
}
export function normalizeReplay(raw, bundled) {
  if (!raw) return null;
  const steps = Array.isArray(raw.frames)
    ? raw.frames
    : Array.isArray(raw.timeline)
      ? raw.timeline
      : [];
  if (!steps.length) return null;
  const simulated =
    raw.simulated !== false && raw.historicalObservations !== true;
  const frames = steps.map((step, index) => {
    const referenced =
      Array.isArray(step.activeZones) &&
      step.activeZones.includes("existing-MLIT-A31a-static-polygons")
        ? bundled.filter((f) => f.properties.disasterType === "flood")
        : [];
    const features = [
      ...normalizeFeatures(step.features || step.hazards || step.geojson),
      ...referenced,
    ];
    return {
      label:
        step.label ||
        (step.phase
          ? `${step.relativeMinutes ?? index} min · ${step.phase}`
          : `Frame ${index + 1}`),
      description: step.description || "",
      features,
    };
  });
  return { ...raw, simulated, frames };
}
export async function loadHandoffs() {
  const names = [
    "flood-hazard.geojson",
    "tsunami-hazard.geojson",
    "earthquake-hazard.geojson",
    "typhoon-hazard.geojson",
    "evacuation-sites.geojson",
    "historical-replay.json",
    "risk-rules.json",
    "sources.json",
  ];
  const files = Object.fromEntries(
    await Promise.all(names.map(async (name) => [name, await optional(name)])),
  );
  const hazards = names
    .slice(0, 4)
    .flatMap((name) =>
      normalizeFeatures(files[name], {
        disasterType: name.split("-")[0],
        evidenceType: "unknown",
        severity: "unknown",
      }),
    );
  const sites = normalizeFeatures(files["evacuation-sites.geojson"]);
  return {
    hazards,
    sites,
    replay: files["historical-replay.json"],
    rules: files["risk-rules.json"] || {},
    sources: files["sources.json"],
    available: names.filter((n) => files[n]),
  };
}
export async function loadOfficialSites() {
  const rows = await json("./gsi-sites.json", 25000);
  return rows.map(([id, name, lon, lat, types]) => ({
    type: "Feature",
    geometry: { type: "Point", coordinates: [lon, lat] },
    properties: {
      id,
      name,
      disasterTypes: types,
      source: "GSI designated emergency evacuation locations",
      sourceUrl: SOURCES.gsi,
      evidenceType: "static",
      designation: "emergency",
      operationalStatus: "unknown",
    },
  }));
}
export function siteTypes(feature) {
  const p = feature.properties || {};
  const types =
    [
      p.disasterTypes,
      p.applicableDisasterTypes,
      p.applicableDisasters,
      p.supportedDisasters,
      p.suitability,
    ].find(Array.isArray) ||
    (typeof p.disasterType === "string" ? [p.disasterType] : []);
  const result = new Set(
    types
      .map((t) => String(t).toLowerCase())
      .map(
        (t) =>
          ({ stormsurge: "storm-surge", inlandflood: "urban-flood" })[t] || t,
      ),
  );
  if (p.disaster1 == 1) result.add("flood");
  if (p.disaster2 == 1) result.add("landslide");
  if (p.disaster3 == 1) result.add("storm-surge");
  if (p.disaster4 == 1) result.add("earthquake");
  if (p.disaster5 == 1) result.add("tsunami");
  if (p.disaster7 == 1) result.add("urban-flood");
  return [...result];
}
export function siteSuitable(feature, types) {
  const supported = siteTypes(feature);
  // Typhoons have multiple hazards; neither flood nor storm-surge designation alone implies suitability.
  if (types.includes("typhoon")) return false;
  return types.length > 0 && types.every((type) => supported.includes(type));
}
export async function earthquakes() {
  const data = await json(
    "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson",
  );
  if (
    !data.metadata?.generated ||
    Date.now() - data.metadata.generated > 15 * 60 * 1000
  )
    throw new Error("Earthquake feed stale");
  return normalizeFeatures(data)
    .filter(
      (f) =>
        f.geometry.type === "Point" &&
        inBounds(f.geometry.coordinates, [122, 23, 154, 47]),
    )
    .map((f) => ({
      ...f,
      properties: {
        ...f.properties,
        disasterType: "earthquake",
        evidenceType: "observed",
        severity: "unknown",
        source: "USGS earthquake feed",
        sourceUrl: f.properties.url || SOURCES.usgs,
        observedAt: new Date(f.properties.time).toISOString(),
        description: f.properties.title || "Recorded earthquake epicenter",
      },
    }));
}
export async function tsunamiBulletin() {
  const data = await json("https://www.jma.go.jp/bosai/tsunami/data/list.json");
  if (!Array.isArray(data))
    throw new Error("Unexpected tsunami bulletin format");
  const latest = data
    .filter((item) => Number.isFinite(Date.parse(item.rdt)))
    .sort((a, b) => Date.parse(b.rdt) - Date.parse(a.rdt))[0];
  if (!latest) return { latest: null, feature: null };
  const reported = Date.parse(latest.rdt),
    recent = Date.now() - reported < 24 * 60 * 60 * 1000;
  const coordinates = String(latest.cod || "").match(
    /^([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)/,
  );
  const feature =
    recent && coordinates
      ? {
          type: "Feature",
          geometry: {
            type: "Point",
            coordinates: [Number(coordinates[2]), Number(coordinates[1])],
          },
          properties: {
            disasterType: "tsunami",
            evidenceType: "observed",
            severity: "unknown",
            source: "JMA tsunami bulletin",
            sourceUrl: SOURCES.tsunami,
            observedAt: latest.rdt,
            description: `${latest.en_ttl || "Tsunami bulletin"} — reported earthquake source, not inundation extent`,
          },
        }
      : null;
  return {
    latest: {
      title: latest.en_ttl || latest.ttl,
      area: latest.en_anm || latest.anm,
      reported: latest.rdt,
      recent,
    },
    feature,
  };
}
export async function weather(coord) {
  const [longitude, latitude] = coord;
  const data = await json(
    `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&hourly=precipitation,wind_speed_10m,wind_gusts_10m&forecast_hours=6&timezone=Asia%2FTokyo`,
  );
  const rows = data.hourly.time
    .map((time, i) => ({
      time,
      precipitation: data.hourly.precipitation[i],
      wind: data.hourly.wind_speed_10m[i],
      gust: data.hourly.wind_gusts_10m[i],
    }))
    .filter(
      (row) => Date.parse(row.time + "+09:00") >= Date.now() - 60 * 60 * 1000,
    );
  if (!rows.length) throw new Error("Forecast stale");
  return {
    source: "Open-Meteo forecast",
    sourceUrl: SOURCES.weather,
    coord,
    rows,
    fetchedAt: new Date().toISOString(),
  };
}
let areaCatalog;
export async function jmaWarning(coord) {
  const [lon, lat] = coord;
  if (!areaCatalog)
    areaCatalog = json(
      "https://www.jma.go.jp/bosai/common/const/area.json",
    ).catch((error) => {
      areaCatalog = null;
      throw error;
    });
  const [reverse, areas] = await Promise.all([
    json(
      `https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress?lat=${lat}&lon=${lon}`,
    ),
    areaCatalog,
  ]);
  const municipality = reverse.results?.muniCd;
  if (!municipality) throw new Error("Warning area unavailable");
  const municipalityKey = Object.keys(areas.class20s).find((key) =>
    key.startsWith(municipality),
  );
  if (!municipalityKey) throw new Error("Warning area unavailable");
  const area = areas.class20s[municipalityKey];
  let parent = area.parent;
  for (const category of ["class15s", "class10s"])
    parent = areas[category]?.[parent]?.parent || parent;
  if (!areas.offices?.[parent]) throw new Error("Warning office unavailable");
  const data = await json(
    `https://www.jma.go.jp/bosai/warning/data/warning/${parent}.json`,
  );
  const reported = Date.parse(data.reportDatetime);
  return {
    office: areas.offices[parent].enName || data.publishingOffice,
    headline: data.headlineText,
    reported: data.reportDatetime,
    stale:
      !Number.isFinite(reported) || Date.now() - reported > 24 * 60 * 60 * 1000,
    sourceUrl: `https://www.jma.go.jp/bosai/warning/#area_type=offices&area_code=${parent}&lang=ja`,
  };
}
export async function geocode(query) {
  const aliases = {
    tokyo: "東京",
    osaka: "大阪",
    kyoto: "京都",
    sapporo: "札幌",
    sendai: "仙台",
    yokohama: "横浜",
    mito: "水戸",
    tsukuba: "つくば",
    nagoya: "名古屋",
    fukuoka: "福岡",
    hiroshima: "広島",
    naha: "那覇",
    kobe: "神戸",
    chiba: "千葉",
    niigata: "新潟",
    kanazawa: "金沢",
    nagasaki: "長崎",
    kumamoto: "熊本",
  };
  const coordinate = query.match(
    /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/,
  );
  if (coordinate) {
    const coord = [Number(coordinate[2]), Number(coordinate[1])];
    return inBounds(coord, [122, 20, 155, 47])
      ? [{ name: `${coord[1].toFixed(5)}, ${coord[0].toFixed(5)}`, coord }]
      : [];
  }
  const name = aliases[query.toLowerCase()] || query;
  const data = await json(
    `https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(name)}`,
  );
  return normalizeFeatures(data)
    .filter((f) => f.geometry.type === "Point")
    .slice(0, 8)
    .map((f) => ({ name: f.properties.title, coord: f.geometry.coordinates }));
}
let partnerModule;
async function getPartnerModule() {
  if (partnerModule) return partnerModule;
  for (const url of ["./data/live-api-adapters.js", "./live-api-adapters.js"]) {
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(5000),
        cache: "no-store",
      });
      if (!response.ok) continue;
      partnerModule = await import(url);
      return partnerModule;
    } catch {
      /* A failed source is reported as missing by the caller. */
    }
  }
  return null;
}
function timeout(task, ms = 12000) {
  let timer;
  return Promise.race([
    task,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("Adapter timeout")), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}
export async function partnerLive() {
  const mod = await getPartnerModule();
  if (!mod) return [];
  const functions = Array.isArray(mod.adapters)
    ? mod.adapters.map((a) => (typeof a === "function" ? a : a.load))
    : typeof mod.fetchHazards === "function"
      ? [mod.fetchHazards]
      : [];
  if (typeof mod.earthquakes === "function")
    functions.push(() => mod.earthquakes({ days: 1, minMagnitude: 2.5 }));
  const results = await Promise.allSettled(
    functions
      .filter((f) => typeof f === "function")
      .map((f) => timeout(Promise.resolve().then(() => f()))),
  );
  return results
    .filter((r) => r.status === "fulfilled")
    .flatMap((r) => normalizeFeatures(r.value))
    .filter(
      (f) =>
        !(
          f.properties.disasterType === "earthquake" &&
          f.properties.observedAt &&
          Date.now() - Date.parse(f.properties.observedAt) > 86400000
        ),
    );
}
export async function typhoonTargets() {
  const mod = await getPartnerModule();
  const list =
    typeof mod?.jmaTyphoonTargetsRaw === "function"
      ? await timeout(mod.jmaTyphoonTargetsRaw())
      : await json("https://www.jma.go.jp/bosai/typhoon/data/targetTc.json");
  if (!Array.isArray(list))
    throw new Error("Unexpected JMA typhoon target list");
  const ids = list
    .map((item) =>
      typeof item === "string" ? item : item?.tcCode || item?.code || item?.id,
    )
    .filter((id) => typeof id === "string" && /^[A-Za-z0-9_-]+$/.test(id));
  // The official list can be empty, and storm-product geometry may use an unfamiliar schema.
  // Only explicit GeoJSON is eligible for drawing; never synthesize forecast tracks.
  const results = await Promise.allSettled(
    ids
      .slice(0, 5)
      .map(async (id) =>
        typeof mod?.jmaTyphoonForecastRaw === "function"
          ? timeout(mod.jmaTyphoonForecastRaw(id))
          : json(
              `https://www.jma.go.jp/bosai/typhoon/data/${id}/forecast.json`,
            ),
      ),
  );
  const features = results
    .filter((r) => r.status === "fulfilled")
    .flatMap((r) =>
      normalizeFeatures(r.value, {
        disasterType: "typhoon",
        evidenceType: "forecast",
        severity: "unknown",
        source: "JMA typhoon forecast",
        sourceUrl: SOURCES.typhoon,
      }),
    );
  return { count: list.length, features, checked: new Date().toISOString() };
}
let cachedDriving;
export async function localGraph(map, mode) {
  if (mode === "walk") return graphFromBundled(map);
  if (!cachedDriving)
    cachedDriving = json("./local-road-network.json")
      .then((data) =>
        graphFromOSM(
          [
            ...data.nodes.map(([id, lon, lat]) => ({
              type: "node",
              id,
              lon,
              lat,
            })),
            ...data.ways.map(([id, nodes, tags]) => ({
              type: "way",
              id,
              nodes,
              tags,
            })),
          ],
          data.bounds,
        ),
      )
      .catch((error) => {
        cachedDriving = null;
        throw error;
      });
  return cachedDriving;
}
let cachedNetwork;
export async function roadNetwork(map, mode, points) {
  if (points.every((p) => inBounds(p, map.geoBounds)))
    return localGraph(map, mode);
  if (cachedNetwork && points.every((p) => inBounds(p, cachedNetwork.bounds)))
    return cachedNetwork;
  const origin = points[0],
    furthest = Math.max(...points.map((p) => distance(origin, p)));
  if (furthest > 5000)
    throw new Error(
      "Local route planning supports endpoints within 5 km. Choose a closer destination.",
    );
  const xs = points.map((p) => p[0]),
    ys = points.map((p) => p[1]),
    pad = 0.004;
  const bounds = [
    Math.min(...xs) - pad,
    Math.min(...ys) - pad,
    Math.max(...xs) + pad,
    Math.max(...ys) + pad,
  ];
  const [w, s, e, n] = bounds;
  const query = `[out:json][timeout:20];way[highway](${s},${w},${n},${e});out body;>;out skel qt;`;
  if ((e - w) * (n - s) <= 0.0025) {
    try {
      const response = await fetch(
        `https://api.openstreetmap.org/api/0.6/map?bbox=${bounds.join(",")}`,
        { signal: AbortSignal.timeout(25000) },
      );
      if (!response.ok) throw new Error("Road network service unavailable.");
      const document = new DOMParser().parseFromString(
        await response.text(),
        "text/xml",
      );
      const elements = [...document.querySelectorAll("node")].map((node) => ({
        type: "node",
        id: Number(node.getAttribute("id")),
        lon: Number(node.getAttribute("lon")),
        lat: Number(node.getAttribute("lat")),
      }));
      for (const way of document.querySelectorAll("way"))
        elements.push({
          type: "way",
          id: Number(way.getAttribute("id")),
          nodes: [...way.querySelectorAll("nd")].map((n) =>
            Number(n.getAttribute("ref")),
          ),
          tags: Object.fromEntries(
            [...way.querySelectorAll("tag")].map((t) => [
              t.getAttribute("k"),
              t.getAttribute("v"),
            ]),
          ),
        });
      const graph = graphFromOSM(elements, bounds);
      if (!graph.edges.length) throw new Error("No mapped road network.");
      cachedNetwork = graph;
      return graph;
    } catch {
      /* Use Overpass if the small official OSM extract is unavailable. */
    }
  }
  try {
    const data = await json(
      `https://overpass.kumi.systems/api/interpreter?data=${encodeURIComponent(query)}`,
      30000,
    );
    if (data.remark || !data.elements?.length) throw new Error("No road data");
    const graph = graphFromOSM(data.elements, bounds);
    if (!graph.edges.length) throw new Error("No walkable or drivable network");
    cachedNetwork = graph;
    return graph;
  } catch {
    throw new Error(
      "Local road network service unavailable or area too large. Try a closer route.",
    );
  }
}
