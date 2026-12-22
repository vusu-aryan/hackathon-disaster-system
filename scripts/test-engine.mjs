import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import {
  assess,
  buildGraph,
  distance,
  graphFromBundled,
  graphFromOSM,
  normalizeFeatures,
  riskClass,
  route,
  touches,
  unproject,
} from "../engine.js";
import {
  illustrativeReplay,
  localHazards,
  normalizeReplay,
  siteSuitable,
} from "../data.js";
import {
  projectedPixel,
  sampleSegment,
  mappedPixel,
  pixelRisk,
} from "../raster.js";

const a = [140, 36],
  b = [140.001, 36],
  c = [140.002, 36],
  d = [140.001, 36.001];
const nodes = [a, b, c, d];
const edges = [
  [0, 1],
  [1, 2],
  [0, 3],
  [3, 2],
].map(([from, to], index) => ({
  a: from,
  b: to,
  index,
  meters: distance(nodes[from], nodes[to]),
  walk: true,
  drive: true,
  speed: 30,
}));
const graph = buildGraph(nodes, edges, [139, 35, 141, 37], "Test fixture");
const target = [{ name: "Destination", coord: c }];
const feature = (geometry, properties) => ({
  type: "Feature",
  geometry,
  properties,
});
const box = {
  type: "Polygon",
  coordinates: [
    [
      [140.0003, 35.9999],
      [140.0007, 35.9999],
      [140.0007, 36.0001],
      [140.0003, 36.0001],
      [140.0003, 35.9999],
    ],
  ],
};

test("line intersects a polygon even when both ends lie outside", () => {
  assert.equal(touches(a, b, box), true);
  assert.equal(touches(a, d, box), false);
  const hole = {
    type: "Polygon",
    coordinates: [
      [
        [139, 35],
        [141, 35],
        [141, 37],
        [139, 37],
        [139, 35],
      ],
      [
        [139.99, 35.99],
        [140.01, 35.99],
        [140.01, 36.01],
        [139.99, 36.01],
        [139.99, 35.99],
      ],
    ],
  };
  assert.equal(touches(a, b, hole), false);
});
test("confirmed closure excludes its segment; conventional comparison still shows shortest path", () => {
  const risks = assess(graph, [
    feature(box, {
      evidenceType: "confirmed",
      roadClosed: true,
      source: "Official test fixture",
      sourceUrl: "https://example.com/road-closure",
    }),
  ]);
  const advised = route(graph, a, target, "walk", risks, true);
  const shortest = route(graph, a, target, "walk", risks, false);
  assert.equal(risks(0).risk, "closed");
  assert.equal(
    advised.segments.some((s) => s.index === 0),
    false,
  );
  assert.ok(advised.meters > shortest.meters);
  assert.ok(shortest.segments.some((s) => s.risk === "closed"));
});
test("static hazard is estimated risk; observed epicenter is never a road closure", () => {
  assert.equal(
    riskClass({ evidenceType: "static", severity: "high", roadClosed: true }),
    "high",
  );
  assert.equal(
    riskClass({ evidenceType: "confirmed", roadClosed: true }),
    "high",
  );
  assert.equal(
    riskClass({
      evidenceType: "static",
      disasterType: "flood",
      depthMeters: 0.3,
    }),
    "moderate",
  );
  assert.equal(
    riskClass({ evidenceType: "observed", severity: "unknown" }, "Point"),
    "unknown",
  );
  assert.equal(riskClass({ evidenceType: "observed" }, "Polygon"), "observed");
  const risks = assess(
    graph,
    [
      feature(box, {
        evidenceType: "forecast",
        severity: "high",
        validFrom: "2030-01-01T00:01:00Z",
      }),
    ],
    Date.parse("2030-01-01T00:00:00Z"),
  );
  assert.equal(risks(0, 0).risk, "unknown");
  assert.equal(risks(0, 65).risk, "high");
});
test("walking and driving apply road restrictions and driving respects one-way direction", () => {
  const directed = buildGraph(
    nodes.slice(0, 2),
    [{ ...edges[0], walk: true, drive: true, direction: 1 }],
    [139, 35, 141, 37],
    "Test fixture",
  );
  const risk = assess(directed, []);
  assert.ok(route(directed, a, [{ coord: b }], "drive", risk));
  assert.equal(route(directed, b, [{ coord: a }], "drive", risk), null);
  assert.ok(route(directed, b, [{ coord: a }], "walk", risk));
});
test("a disconnected nearby stub can snap to the adjacent connected network", () => {
  const points = [
    [140, 36],
    [140.00001, 36],
    [140.0001, 36],
    [140.001, 36],
  ];
  const edges = [
    [0, 1],
    [2, 3],
  ].map(([a, b], index) => ({
    a,
    b,
    index,
    walk: true,
    meters: distance(points[a], points[b]),
  }));
  const local = buildGraph(points, edges, [139, 35, 141, 37], "Test");
  const result = route(
    local,
    points[0],
    [{ coord: points[3] }],
    "walk",
    assess(local, []),
  );
  assert.equal(result.startSnap.node, 2);
  assert.ok(result.startSnap.distance < 12);
});
test("null properties, malformed coordinates and unavailable destinations are handled", () => {
  assert.equal(
    normalizeFeatures(
      {
        features: [
          feature(box, null),
          feature({ type: "Point", coordinates: [null, 36] }, {}),
        ],
      },
      { evidenceType: "static" },
    ).length,
    1,
  );
  assert.equal(
    route(graph, a, [{ coord: [145, 40] }], "walk", assess(graph, [])),
    null,
  );
  assert.equal(
    siteSuitable({ properties: { disasterTypes: ["flood", "earthquake"] } }, [
      "flood",
      "earthquake",
    ]),
    true,
  );
  assert.equal(
    siteSuitable({ properties: { disasterTypes: ["flood", "storm-surge"] } }, [
      "typhoon",
    ]),
    false,
  );
});
test("official raster sampling detects colored inundation cells along a road", () => {
  const pixels = [];
  sampleSegment([254.3, 10.1], [258.8, 10.1], (x, y) => {
    pixels.push([x, y]);
    return false;
  });
  assert.deepEqual(pixels, [
    [254, 10],
    [255, 10],
    [256, 10],
    [257, 10],
    [258, 10],
  ]);
  assert.equal(mappedPixel(new Uint8Array([255, 216, 192, 255]), 0), true);
  assert.equal(mappedPixel(new Uint8Array([255, 216, 192, 0]), 0), false);
  assert.equal(
    pixelRisk(new Uint8Array([247, 245, 169, 255]), 0, "flood"),
    "moderate",
  );
  assert.equal(
    pixelRisk(new Uint8Array([247, 245, 169, 255]), 0, "tsunami"),
    "high",
  );
  const [x, y] = projectedPixel([140.02, 36.087]);
  assert.equal(Math.floor(x / 256), 29128);
  assert.equal(Math.floor(y / 256), 12857);
});
const map = vm.runInNewContext(
  fs.readFileSync(new URL("../tsukuba-map.js", import.meta.url), "utf8") +
    "\nTSUKUBA_MAP",
);
const published = vm.runInNewContext(
  fs.readFileSync(new URL("../hazard-data.js", import.meta.url), "utf8") +
    "\nTSUKUBA_LAYERS",
);
test("data-team replay timeline activates only the referenced modeled flood polygons", () => {
  const raw = JSON.parse(
    fs.readFileSync(
      new URL("../data/historical-replay.json", import.meta.url),
      "utf8",
    ),
  );
  const replay = normalizeReplay(raw, localHazards(published));
  assert.equal(replay.simulated, true);
  assert.equal(replay.frames.length, 3);
  assert.equal(replay.frames[0].features.length, 0);
  assert.ok(replay.frames[1].features.length > 0);
  assert.ok(
    replay.frames[1].features.every(
      (f) => f.properties.disasterType === "flood",
    ),
  );
});
test("bundled Tsukuba drill reroutes from about 350 to 595 metres", () => {
  const offline = graphFromBundled(map),
    from = unproject(map.places.station.point),
    to = [{ coord: unproject(map.places.central.point) }];
  const replay = illustrativeReplay(map);
  assert.equal(replay.simulated, true);
  assert.equal(
    replay.frames[1].features[0].properties.evidenceType,
    "simulated",
  );
  assert.ok(
    localHazards(published).every(
      (f) => f.properties.evidenceType === "static",
    ),
  );
  const base = route(
    offline,
    from,
    to,
    "walk",
    assess(offline, replay.frames[0].features),
  );
  const detour = route(
    offline,
    from,
    to,
    "walk",
    assess(offline, replay.frames[1].features),
  );
  assert.ok(base.meters > 340 && base.meters < 360);
  assert.ok(detour.meters > 570 && detour.meters < 620);
});
test("bundled driving network supports the same demo endpoints", () => {
  const data = JSON.parse(
    fs.readFileSync(
      new URL("../local-road-network.json", import.meta.url),
      "utf8",
    ),
  );
  const local = graphFromOSM(
    [
      ...data.nodes.map(([id, lon, lat]) => ({ type: "node", id, lon, lat })),
      ...data.ways.map(([id, nodes, tags]) => ({
        type: "way",
        id,
        nodes,
        tags,
      })),
    ],
    data.bounds,
  );
  const result = route(
    local,
    unproject(map.places.station.point),
    [{ coord: unproject(map.places.central.point) }],
    "drive",
    assess(local, []),
  );
  assert.ok(result?.meters > 0);
});
