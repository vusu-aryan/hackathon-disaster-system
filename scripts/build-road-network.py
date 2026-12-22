"""Keep road tags and coordinates needed by the browser's multimodal router."""
import json
import sys
from pathlib import Path
import xml.etree.ElementTree as ET

TAGS = {"highway", "foot", "motor_vehicle", "motorcar", "vehicle", "access", "sidewalk",
        "indoor", "area", "construction", "oneway", "junction", "maxspeed", "name"}
nodes, ways = {}, {}
for source in sys.argv[1:-1]:
    root = ET.parse(source).getroot()
    for n in root.findall("node"):
        nodes[int(n.attrib["id"])] = [float(n.attrib["lon"]), float(n.attrib["lat"])]
    for w in root.findall("way"):
        tags = {t.attrib["k"]: t.attrib["v"] for t in w.findall("tag") if t.attrib["k"] in TAGS}
        if "highway" in tags:
            ways[int(w.attrib["id"])] = ([int(n.attrib["ref"]) for n in w.findall("nd")], tags)

refs = {n for path, _ in ways.values() for n in path if n in nodes}
payload = {
    "nodes": [[i, *nodes[i]] for i in sorted(refs)],
    "ways": [[i, *ways[i]] for i in sorted(ways)],
    "bounds": [140.084, 36.074, 140.1385, 36.0913],
    "source": "OpenStreetMap contributors (ODbL 1.0)",
}
Path(sys.argv[-1]).write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
print(f"{len(refs)} road nodes and {len(ways)} ways")
