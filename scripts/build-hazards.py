"""Build clipped hazard/reference layers and their blocked OSM edge indices."""
import json
import math
import sys
from pathlib import Path
from zipfile import ZipFile

from shapely import box, intersects, linestrings, make_valid, union_all
from shapely.geometry import LineString, shape
from shapely.ops import transform

LAT, LON = 36.08265, 140.11141
X_SCALE = 111320 * math.cos(math.radians(LAT))


def project(x, y):
    return (x - LON) * X_SCALE, (LAT - y) * 111320


def polygons(geometry):
    if geometry.geom_type == "Polygon":
        if not geometry.is_empty:
            yield geometry
    elif geometry.geom_type in {"MultiPolygon", "GeometryCollection"}:
        for part in geometry.geoms:
            yield from polygons(part)


def areas(archives, area, flood=False):
    selected = []
    for archive in archives:
        with ZipFile(archive) as source:
            for filename in source.namelist():
                if not filename.lower().endswith(".geojson") or (flood and not filename.startswith("20_")):
                    continue
                features = json.loads(source.read(filename).decode("utf-8-sig"))["features"]
                for feature in features:
                    if flood and feature["properties"].get("A31a_205") in (0, "0"):
                        continue
                    if not feature["geometry"]:
                        continue
                    geometry = shape(feature["geometry"])
                    if area.intersects(geometry.envelope):
                        selected.extend(polygons(make_valid(geometry).intersection(area)))
    return transform(project, union_all(selected))


def boundaries(source, area):
    topology = json.loads(Path(source).read_text(encoding="utf-8"))
    # The CODH 2020 release stores absolute, unquantized coordinates.
    if "transform" in topology:
        raise ValueError("Expected absolute coordinates in CODH 2020 TopoJSON")
    arcs = topology["arcs"]
    references = set()

    def collect(ids):
        for value in ids:
            if isinstance(value, int):
                references.add(value if value >= 0 else ~value)
            else:
                collect(value)

    for geometry in topology["objects"]["town"]["geometries"]:
        collect(geometry["arcs"])

    paths = []
    for index in sorted(references):
        if len(arcs[index]) < 2:
            continue
        clipped = LineString(arcs[index]).intersection(area)
        parts = clipped.geoms if hasattr(clipped, "geoms") else (clipped,)
        for part in parts:
            if part.geom_type == "LineString" and not part.is_empty:
                paths.append(flatten(transform(project, part).coords))
    return paths


def flatten(points):
    return [round(value, 2) for point in points for value in point]


def main():
    map_source, flood_main, flood_other, landslide, census, output = sys.argv[1:]
    graph = json.loads(Path(map_source).read_text(encoding="utf-8").split("const TSUKUBA_MAP = ", 1)[1].strip().rstrip(";"))
    bounds = graph["geoBounds"]
    area = box(*bounds)
    nodes = graph["nodes"]
    segments = linestrings([[nodes[a], nodes[b]] for a, b, _ in graph["edges"]])
    data = {"bounds": [*project(bounds[0], bounds[3]), *project(bounds[2], bounds[1])]}
    for name, geometry in {
        "flood": areas([flood_main, flood_other], area, flood=True),
        "landslide": areas([landslide], area),
    }.items():
        data[name] = {
            "polygons": [[flatten(ring.coords) for ring in (polygon.exterior, *polygon.interiors)] for polygon in polygons(geometry)],
            "blocked": [i for i, is_blocked in enumerate(intersects(geometry, segments)) if is_blocked],
        }
        print(name, len(data[name]["polygons"]), "polygons;", len(data[name]["blocked"]), "blocked edges")
    data["boundaries"] = boundaries(census, area)
    print(len(data["boundaries"]), "neighborhood boundary lines")
    document = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    Path(output).write_text(
        "// MLIT A31a (2025), MLIT A33 (2025), and CODH 2020 census boundaries, clipped and projected. CC BY 4.0.\n"
        f"const TSUKUBA_LAYERS = {document};\n", encoding="utf-8",
    )


if __name__ == "__main__":
    main()
