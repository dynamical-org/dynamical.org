// Regenerate _includes/model-world-land.njk from a local land-110m.json.
// Use d3-geo 2.0.2, topojson-client 3.1.0 and @turf/simplify 7.5.1
// (available through the site's dependencies). Run from the repository root:
// curl -fsSLo /tmp/land-110m.json https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/land-110m.json
// node scripts/generate-model-world-land.cjs /tmp/land-110m.json > _includes/model-world-land.njk
// If those versions are no longer installed, install the pinned packages in a
// temporary directory and run a copy of this script from that directory.
const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { geoEquirectangular, geoStream } = require("d3-geo");
const { feature } = require("topojson-client");
const { simplify } = require("@turf/simplify");

const input = process.argv[2];
if (!input) throw new Error("Usage: node scripts/generate-model-world-land.cjs <land-110m.json>");

const source = readFileSync(input);
const checksum = "ead5f68119c49a9250902e7da303bcb209341bbb8fefe7369a439b48b704658a";
if (createHash("sha256").update(source).digest("hex") !== checksum) {
  throw new Error("Expected world-atlas@2.0.2 land-110m.json");
}

const topology = JSON.parse(source);
const land = feature(topology, topology.objects.land);
const projection = geoEquirectangular().scale(90 / Math.PI).translate([90, 45]).precision(0);
const paths = [];
let ring;

// Clip on the sphere before any planar simplification or rounding. A ring
// can include long edges along the frame at the poles after clipping.
geoStream(land, projection.stream({
  polygonStart() {},
  polygonEnd() {},
  lineStart() { ring = []; },
  point(x, y) { ring.push([x, y]); },
  lineEnd() {
    if (ring.length < 3) return;
    const geometry = { type: "Polygon", coordinates: [[...ring, ring[0]]] };
    const simplified = simplify(geometry, { tolerance: 0.35, highQuality: true });
    const points = simplified.coordinates[0].slice(0, -1)
      .map((point) => point.map((coordinate) => Math.round(coordinate * 4) / 4));
    // Omit islands below about one pixel at the displayed map size.
    const doubleArea = points.reduce((sum, [x, y], i) => {
      const [nextX, nextY] = points[(i + 1) % points.length];
      return sum + x * nextY - nextX * y;
    }, 0);
    if (Math.abs(doubleArea) >= 1.2) paths.push("M" + points.map((point) => point.join(" ")).join("L") + "Z");
  },
}));

process.stdout.write(
  "{# Natural Earth 1:110m land (public domain), via world-atlas 2.0.2.\n"
  + "   Regenerate with scripts/generate-model-world-land.cjs. #}\n"
  + '<path fill-rule="evenodd" d="\n' + paths.join("\n") + '\n"/>\n',
);
