#!/usr/bin/env node
/*
 * Builds public/map-style.json, the rider map's single MapLibre style.
 *
 *   node scripts/build-map-style.js
 *
 * It starts from OpenFreeMap's "Liberty" road style (the same vector tiles the
 * app already uses for labels) and adds GoRide's satellite and terrain layers.
 * Every layer is tagged with metadata["goride:group"] = streets | satellite |
 * terrain, and the map type switcher only toggles visibility by group.
 * Road-map labels are English-first instead of Liberty's two-script labels.
 */
const fs = require("fs");
const path = require("path");

const LIBERTY_URL = "https://tiles.openfreemap.org/styles/liberty";
const OUT = path.join(__dirname, "..", "public", "map-style.json");

// Prefer the Latin name; otherwise strip the trailing non-Latin part from "name".
const labelText = ["coalesce", ["get", "name:latin"],
  ["case", ["has", "name:nonlatin"],
    ["let", "latin", ["slice", ["get", "name"], 0, ["-", ["length", ["get", "name"]], ["+", ["length", ["get", "name:nonlatin"]], 1]]],
      ["case", [">", ["length", ["var", "latin"]], 0], ["var", "latin"], ["get", "name"]]],
    ["get", "name"]]];

const tag = (layer, group, visible) => ({
  ...layer,
  metadata: { ...(layer.metadata || {}), "goride:group": group },
  layout: { ...(layer.layout || {}), visibility: visible ? "visible" : "none" }
});

const esriRaster = (service, attribution) => ({
  type: "raster",
  tiles: [`https://server.arcgisonline.com/ArcGIS/rest/services/${service}/MapServer/tile/{z}/{y}/{x}`],
  tileSize: 256,
  maxzoom: 19,
  ...(attribution ? { attribution } : {})
});

function satelliteLabel(id, sourceLayer, extra) {
  return {
    id, type: "symbol", source: "openmaptiles", "source-layer": sourceLayer, ...extra,
    paint: { "text-color": "#ffffff", "text-halo-color": "rgba(0,0,0,0.8)", "text-halo-width": 1.5, "text-halo-blur": 0.2 }
  };
}

async function main() {
  const response = await fetch(LIBERTY_URL);
  if (!response.ok) throw new Error(`Could not fetch ${LIBERTY_URL}: ${response.status}`);
  const liberty = await response.json();

  const streets = liberty.layers.map(layer => {
    const textField = layer.layout && layer.layout["text-field"];
    const usesName = textField && JSON.stringify(textField).includes("name:latin");
    const next = usesName ? { ...layer, layout: { ...layer.layout, "text-field": labelText } } : layer;
    return tag(next, "streets", true);
  });

  const satellite = [
    { id: "imagery", type: "raster", source: "imagery", paint: { "raster-fade-duration": 0, "raster-saturation": -0.05, "raster-contrast": 0.04 } },
    { id: "roads", type: "raster", source: "roads", paint: { "raster-opacity": 0.95, "raster-fade-duration": 0 } },
    satelliteLabel("osm-road-labels", "transportation_name", {
      minzoom: 12,
      filter: ["all", ["match", ["geometry-type"], ["LineString", "MultiLineString"], true, false],
        ["match", ["get", "class"], ["motorway", "trunk", "primary", "secondary", "tertiary", "street", "street_limited", "minor"], true, false]],
      layout: { "symbol-placement": "line", "text-field": labelText, "text-font": ["Noto Sans Regular"], "text-rotation-alignment": "map",
        "text-size": ["interpolate", ["linear"], ["zoom"], 12, 10.5, 17, 13], "symbol-spacing": 420, "text-padding": 2, "text-max-angle": 30, "text-keep-upright": true }
    }),
    satelliteLabel("osm-place-labels", "place", {
      minzoom: 10,
      filter: ["match", ["get", "class"], ["city", "town", "village", "suburb", "neighbourhood", "hamlet"], true, false],
      layout: { "text-field": labelText, "text-font": ["Noto Sans Bold"], "text-size": ["interpolate", ["linear"], ["zoom"], 10, 11, 15, 14], "text-max-width": 8, "text-padding": 2 }
    })
  ].map(layer => tag(layer, "satellite", false));

  const terrain = [
    tag({ id: "terrain-layer", type: "raster", source: "topo", paint: { "raster-fade-duration": 0 } }, "terrain", false)
  ];

  const style = {
    version: 8,
    name: "GoRide",
    metadata: {
      "goride:generated-by": "scripts/build-map-style.js",
      "goride:base": `${LIBERTY_URL} (OpenFreeMap Liberty, OpenMapTiles schema)`,
      "goride:default-group": "streets"
    },
    glyphs: liberty.glyphs,
    sprite: liberty.sprite,
    sources: {
      ...liberty.sources,
      imagery: esriRaster("World_Imagery", "Imagery © Esri, Maxar, Earthstar Geographics"),
      roads: esriRaster("Reference/World_Transportation"),
      topo: esriRaster("World_Topo_Map", "Tiles © Esri")
    },
    layers: [...streets, ...satellite, ...terrain]
  };

  fs.writeFileSync(OUT, JSON.stringify(style) + "\n");
  console.log(`Wrote ${path.relative(process.cwd(), OUT)}: ${style.layers.length} layers (${streets.length} road map, ${satellite.length} satellite, ${terrain.length} terrain).`);
}

main().catch(error => {
  console.error(error.message);
  process.exit(1);
});
