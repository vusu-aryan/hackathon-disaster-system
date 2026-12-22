// Official MLIT/GSI susceptibility rasters. Transparent pixels and missing tiles
// never establish accessibility. Colored mapped pixels are estimated exposure.
export const STATIC_RASTERS = {
  flood: {
    url: "https://disaportaldata.gsi.go.jp/raster/01_flood_l2_shinsuishin_data/{z}/{x}/{y}.png",
    source: "MLIT/GSI maximum-scale flood susceptibility",
  },
  tsunami: {
    url: "https://disaportaldata.gsi.go.jp/raster/04_tsunami_newlegend_data/{z}/{x}/{y}.png",
    source: "GSI published tsunami inundation susceptibility",
  },
};
export const rasterSource =
  "https://disaportaldata.gsi.go.jp/hazardmap/copyright/opendata.html";
export const ZOOM = 15;
const size = 256;
const tileCache = new Map();

export function projectedPixel([lon, lat], zoom = ZOOM) {
  const n = size * 2 ** zoom;
  const angle = (lat * Math.PI) / 180;
  return [
    ((lon + 180) / 360) * n,
    ((1 - Math.asinh(Math.tan(angle)) / Math.PI) / 2) * n,
  ];
}
export function sampleSegment(a, b, visit) {
  const x = b[0] - a[0],
    y = b[1] - a[1],
    steps = Math.max(1, Math.ceil(Math.max(Math.abs(x), Math.abs(y)) * 2));
  let last = "";
  for (let i = 0; i <= steps; i++) {
    const px = Math.floor(a[0] + (x * i) / steps),
      py = Math.floor(a[1] + (y * i) / steps);
    const key = `${px},${py}`;
    if (key === last) continue;
    last = key;
    if (visit(px, py)) return true;
  }
  return false;
}
function keyFor(x, y) {
  return `${Math.floor(x / size)}/${Math.floor(y / size)}`;
}
export function mappedPixel(rgba, index) {
  const r = rgba[index],
    g = rgba[index + 1],
    b = rgba[index + 2];
  return rgba[index + 3] > 0 && Math.max(r, g, b) - Math.min(r, g, b) > 10;
}
export function pixelRisk(rgba, index, type) {
  if (!mappedPixel(rgba, index)) return "unknown";
  const color = `${rgba[index]},${rgba[index + 1]},${rgba[index + 2]}`;
  return type === "flood" && ["247,245,169", "255,255,179"].includes(color)
    ? "moderate"
    : "high";
}
async function tile(type, key) {
  const cacheKey = `${type}:${key}`;
  const cached = tileCache.get(cacheKey);
  if (cached && Date.now() < cached.expires) return cached.task;
  const [x, y] = key.split("/");
  const url = STATIC_RASTERS[type].url
    .replace("{z}", ZOOM)
    .replace("{x}", x)
    .replace("{y}", y);
  const task = (async () => {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(6500) });
      if (!response.ok) return null;
      const image = await createImageBitmap(await response.blob());
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = size;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(image, 0, 0);
      image.close();
      return ctx.getImageData(0, 0, size, size).data;
    } catch {
      return null;
    }
  })();
  const entry = { task, expires: Date.now() + 30 * 60 * 1000 };
  tileCache.set(cacheKey, entry);
  const result = await task;
  if (!result) entry.expires = Date.now() + 120000;
  if (tileCache.size > 180) tileCache.delete(tileCache.keys().next().value);
  return result;
}
export async function rasterAssessor(graph, types) {
  const selected = types.filter((type) => STATIC_RASTERS[type]);
  if (!selected.length)
    return { riskAt: () => ({ risk: "unknown", sources: [] }), stats: [] };
  const pixels = graph.nodes.map((p) => projectedPixel(p)),
    keys = new Set();
  for (const edge of graph.edges)
    sampleSegment(pixels[edge.a], pixels[edge.b], (x, y) => {
      keys.add(keyFor(x, y));
      return false;
    });
  // Avoid unbounded tile loads. This leaves larger/incomplete extracts unknown.
  if (keys.size > 80)
    return {
      riskAt: () => ({ risk: "unknown", sources: [] }),
      stats: selected.map((type) => ({
        type,
        loaded: 0,
        total: keys.size,
        skipped: true,
      })),
    };
  const found = new Map(),
    stats = [];
  for (const type of selected) {
    const tiles = new Map(),
      queue = [...keys];
    await Promise.all(
      Array.from({ length: Math.min(6, queue.length) }, async () => {
        while (queue.length) {
          const key = queue.pop(),
            data = await tile(type, key);
          if (data) tiles.set(key, data);
        }
      }),
    );
    stats.push({ type, loaded: tiles.size, total: keys.size });
    for (const edge of graph.edges) {
      let severity = "unknown";
      sampleSegment(pixels[edge.a], pixels[edge.b], (x, y) => {
        const data = tiles.get(keyFor(x, y));
        if (!data) return false;
        const index = ((y % size) * size + (x % size)) * 4;
        const risk = pixelRisk(data, index, type);
        if (risk === "high" || (risk === "moderate" && severity === "unknown"))
          severity = risk;
        return severity === "high";
      });
      if (severity !== "unknown") {
        const sources = found.get(edge.index) || [];
        sources.push({
          disasterType: type,
          evidenceType: "static",
          severity,
          source: STATIC_RASTERS[type].source,
          sourceUrl: rasterSource,
          description:
            "Colored susceptibility raster pixel crossed by modeled road segment.",
        });
        found.set(edge.index, sources);
      }
    }
  }
  return {
    riskAt: (index) => {
      const sources = found.get(index) || [];
      return {
        risk: sources.some((p) => p.severity === "high")
          ? "high"
          : sources.length
            ? "moderate"
            : "unknown",
        sources,
      };
    },
    stats,
  };
}
