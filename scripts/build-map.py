"""Convert the Tsukuba OSM map extract into a compact offline browser dataset."""
import json
import math
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

CENTER = (36.08265, 140.11141)
BOUNDS = (140.084, 36.074, 140.1385, 36.0913)
PLACES = {
    "station": ("Tsukuba Station", "つくば駅", (36.08265, 140.11141)),
    "bus": ("Tsukuba Center", "つくばセンター", (36.08238, 140.11227)),
    "expo": ("Tsukuba Expo Center", "つくばエキスポセンター", (36.08619, 140.11094)),
    "central": ("Central Park", "中央公園", (36.08504, 140.11118)),
    "oshimizu": ("Oshimizu Park", "大清水公園", (36.08098, 140.11457)),
    "katsuragi": ("Katsuragi Park", "かつらぎ公園", (36.087008, 140.097071)),
    "forest": ("Katsuragi Fureai Forest", "葛城ふれあいの森", (36.084703, 140.089671)),
    "kokonoe": ("Kokonoe Children’s Center", "九重児童館", (36.084325, 140.129368)),
    "takezono": ("Takezono Park", "竹園公園", (36.07784, 140.11712)),
}
PRIMARY = {"trunk", "primary", "secondary", "tertiary", "primary_link", "secondary_link"}
FOOTWAYS = {"footway", "path", "pedestrian", "steps", "living_street", "cycleway"}
INACCESSIBLE = {"no", "private", "customers", "permit"}


def project(lat, lon):
    return (
        round((lon - CENTER[1]) * 111320 * math.cos(math.radians(CENTER[0]))),
        round((CENTER[0] - lat) * 111320),
    )


def walkable(tags):
    highway = tags["highway"]
    foot = tags.get("foot")
    if foot in INACCESSIBLE or tags.get("indoor") == "yes":
        return False
    if highway in {"construction", "proposed", "motorway", "motorway_link"}:
        return False
    if tags.get("access") in INACCESSIBLE and foot not in {"yes", "designated", "permissive"}:
        return False
    if highway in PRIMARY:
        return foot in {"yes", "designated", "permissive"} or tags.get("sidewalk") in {
            "yes", "both", "left", "right",
        }
    return highway in FOOTWAYS | {"residential", "service", "unclassified", "track", "tertiary_link"}


def build(sources):
    points = {}
    ways = {}
    for source in sources:
        root = ET.parse(source).getroot()
        ways.update((way.attrib["id"], way) for way in root.findall("way"))
        points.update({
            node.attrib["id"]: project(float(node.attrib["lat"]), float(node.attrib["lon"]))
            for node in root.findall("node")
        })
    groups = {name: [] for name in ("green", "water", "buildings", "plazas", "roads", "major", "paths")}
    node_indices = {}
    nodes = []
    edges = []

    def node_index(node):
        if node not in node_indices:
            node_indices[node] = len(nodes)
            nodes.append(points[node])
        return node_indices[node]

    for way in ways.values():
        tags = {tag.attrib["k"]: tag.attrib["v"] for tag in way.findall("tag")}
        refs = [node.attrib["ref"] for node in way.findall("nd")]
        if len(refs) < 2 or not all(ref in points for ref in refs):
            continue
        coords = [points[ref] for ref in refs]
        closed = refs[0] == refs[-1]
        highway = tags.get("highway")
        layer = None
        if closed and "building" in tags:
            layer = "buildings"
        elif closed and (tags.get("natural") == "water" or "water" in tags):
            layer = "water"
        elif closed and (tags.get("leisure") in {"park", "garden", "pitch", "recreation_ground"}
                         or tags.get("landuse") in {"grass", "forest", "meadow", "recreation_ground"}
                         or tags.get("natural") in {"wood", "scrub", "grassland"}):
            layer = "green"
        elif closed and tags.get("area") == "yes" and highway == "pedestrian":
            layer = "plazas"
        elif highway:
            layer = "paths" if highway in FOOTWAYS else "major" if highway in PRIMARY else "roads"
        if layer:
            groups[layer].append([coordinate for point in coords for coordinate in point])
        if highway and tags.get("area") != "yes" and walkable(tags):
            for a, b in zip(refs, refs[1:]):
                if points[a] != points[b]:
                    edges.append([node_index(a), node_index(b), int(way.attrib["id"])])

    places = {}
    for key, (name, japanese, coords) in PLACES.items():
        point = project(*coords)
        snapped = min(range(len(nodes)), key=lambda i: math.dist(point, nodes[i]))
        places[key] = {"name": name, "ja": japanese, "point": point, "node": snapped}

    return {"geometry": groups, "nodes": nodes, "edges": edges, "places": places, "geoBounds": BOUNDS}


if __name__ == "__main__":
    *sources, output = sys.argv[1:]
    compact = json.dumps(build(sources), ensure_ascii=False, separators=(",", ":"))
    Path(output).write_text(
        "// © OpenStreetMap contributors. Database licensed under ODbL 1.0.\n"
        f"const TSUKUBA_MAP = {compact};\n", encoding="utf-8",
    )
