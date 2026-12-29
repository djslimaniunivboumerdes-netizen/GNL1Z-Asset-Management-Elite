import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource, Map as MapLibreMap, MapMouseEvent, Marker } from "maplibre-gl";
import type { Feature, FeatureCollection, Geometry, Point } from "geojson";
import "maplibre-gl/dist/maplibre-gl.css";
import { copyToClipboard } from "@/lib/clipboard";
import {
  GNL1Z_FACILITY_GEOJSON,
  type FacilityAssetCollection,
  type FacilityAssetFeature,
  type FacilityAssetProperties,
} from "@/lib/facilityGeoJson";
import "./Gnl1zMap.css";

type Priority = "Low" | "Medium" | "High";
type Position = [number, number];
type AssetProperties = FacilityAssetProperties;
type AssetFeature = Feature<Geometry, AssetProperties>;
type AssetCollection = FacilityAssetCollection;
type WalkdownPin = {
  id: string;
  name: string;
  notes: string;
  priority: Priority;
  nearest_tag: string;
  coordinates: Position;
  created_at: string;
};
type BasemapMode = "cad" | "satellite" | "osm";
type LayerState = { equipment: boolean; racks: boolean; points: boolean; labels: boolean; boundary: boolean };
type Props = { data?: AssetCollection; className?: string; initialCenter?: Position };

type BoundaryPolygon = Extract<Geometry, { type: "Polygon" }>;

const DEFAULT_CENTER: Position = [-0.2735, 35.8125];
const DEFAULT_ZOOM = 15.85;
const STORAGE_KEY = "gnl1z.walkdown.pins.v1";
const ASSET_SOURCE = "gnl1z-assets";
const LABEL_SOURCE = "gnl1z-labels";
const MEASURE_SOURCE = "gnl1z-measure";
const NONE = "__NO_SELECTED_ASSET__";
const INITIAL_LAYERS: LayerState = { equipment: true, racks: true, points: true, labels: true, boundary: true };

function cadGrid(): FeatureCollection {
  const features: Feature[] = [];
  for (let lon = -0.2815; lon <= -0.2680 + 1e-9; lon += 0.0005) {
    features.push({
      type: "Feature",
      properties: { major: Math.round(lon * 10000) % 10 === 0 },
      geometry: { type: "LineString", coordinates: [[+lon.toFixed(5), 35.8065], [+lon.toFixed(5), 35.8215]] },
    });
  }
  for (let lat = 35.8065; lat <= 35.8215 + 1e-9; lat += 0.0005) {
    features.push({
      type: "Feature",
      properties: { major: Math.round(lat * 10000) % 10 === 0 },
      geometry: { type: "LineString", coordinates: [[-0.2815, +lat.toFixed(5)], [-0.2680, +lat.toFixed(5)]] },
    });
  }
  return { type: "FeatureCollection", features };
}

function baseStyle(mode: BasemapMode): maplibregl.StyleSpecification {
  if (mode === "satellite") {
    return {
      version: 8,
      sources: {
        imagery: {
          type: "raster",
          tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"],
          tileSize: 256,
          maxzoom: 19,
          attribution: "Tiles © Esri, Maxar, Earthstar Geographics, and the GIS User Community",
        },
      },
      layers: [{ id: "imagery", type: "raster", source: "imagery", paint: { "raster-brightness-max": 0.92 } }],
    };
  }
  if (mode === "osm") {
    return {
      version: 8,
      sources: {
        osm: {
          type: "raster",
          tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
          tileSize: 256,
          maxzoom: 19,
          attribution: "© OpenStreetMap contributors",
        },
      },
      layers: [{ id: "osm", type: "raster", source: "osm", paint: { "raster-saturation": -0.25 } }],
    };
  }
  return {
    version: 8,
    sources: { cad: { type: "geojson", data: cadGrid() } },
    layers: [
      { id: "cad-background", type: "background", paint: { "background-color": "#0b1220" } },
      {
        id: "cad-minor",
        type: "line",
        source: "cad",
        filter: ["==", ["get", "major"], false],
        paint: { "line-color": "#16233b", "line-width": 0.8 },
      },
      {
        id: "cad-major",
        type: "line",
        source: "cad",
        filter: ["==", ["get", "major"], true],
        paint: { "line-color": "#1e3254", "line-width": 1.35 },
      },
    ],
  };
}

function isAssetFeature(feature: FacilityAssetFeature): feature is AssetFeature {
  return feature.geometry !== null && feature.properties.render_type !== "boundary";
}

function boundaryGeometry(data: AssetCollection): BoundaryPolygon | null {
  const boundary = data.features.find((feature) => feature.properties.asset_id === "GL1Z-BOUNDARY");
  return boundary?.geometry?.type === "Polygon" ? boundary.geometry : null;
}

function coordinateOnSegment(point: Position, start: Position, end: Position, epsilon = 1e-12): boolean {
  const cross = (end[0] - start[0]) * (point[1] - start[1]) - (end[1] - start[1]) * (point[0] - start[0]);
  return Math.abs(cross) <= epsilon
    && point[0] >= Math.min(start[0], end[0]) - epsilon
    && point[0] <= Math.max(start[0], end[0]) + epsilon
    && point[1] >= Math.min(start[1], end[1]) - epsilon
    && point[1] <= Math.max(start[1], end[1]) + epsilon;
}

function pointInRing(point: Position, ring: Position[]): boolean {
  let inside = false;
  for (let index = 0; index < ring.length - 1; index += 1) {
    const start = ring[index];
    const end = ring[index + 1];
    if (coordinateOnSegment(point, start, end)) return true;
    if ((start[1] > point[1]) !== (end[1] > point[1])) {
      const crossingLongitude = start[0] + ((point[1] - start[1]) * (end[0] - start[0])) / (end[1] - start[1]);
      if (point[0] < crossingLongitude) inside = !inside;
    }
  }
  return inside;
}

function isInsideGl1z(point: Position, data: AssetCollection): boolean {
  const boundary = boundaryGeometry(data);
  if (!boundary || !boundary.coordinates.length) return false;
  const rings = boundary.coordinates as Position[][];
  return pointInRing(point, rings[0]) && !rings.slice(1).some((ring) => pointInRing(point, ring));
}

function cross2(a: Position, b: Position): number {
  return a[0] * b[1] - a[1] * b[0];
}

function segmentIntersectionParameters(start: Position, end: Position, edgeStart: Position, edgeEnd: Position): number[] {
  const direction: Position = [end[0] - start[0], end[1] - start[1]];
  const edge: Position = [edgeEnd[0] - edgeStart[0], edgeEnd[1] - edgeStart[1]];
  const offset: Position = [edgeStart[0] - start[0], edgeStart[1] - start[1]];
  const denominator = cross2(direction, edge);
  const epsilon = 1e-12;
  const clamp = (value: number) => Math.max(0, Math.min(1, value));
  if (Math.abs(denominator) > epsilon) {
    const t = cross2(offset, edge) / denominator;
    const u = cross2(offset, direction) / denominator;
    return t >= -epsilon && t <= 1 + epsilon && u >= -epsilon && u <= 1 + epsilon ? [clamp(t)] : [];
  }
  if (Math.abs(cross2(offset, direction)) > epsilon) return [];
  const lengthSquared = direction[0] ** 2 + direction[1] ** 2;
  if (lengthSquared <= epsilon) return [];
  const first = ((edgeStart[0] - start[0]) * direction[0] + (edgeStart[1] - start[1]) * direction[1]) / lengthSquared;
  const second = ((edgeEnd[0] - start[0]) * direction[0] + (edgeEnd[1] - start[1]) * direction[1]) / lengthSquared;
  const low = Math.max(0, Math.min(first, second));
  const high = Math.min(1, Math.max(first, second));
  return low <= high + epsilon ? [clamp(low), clamp(high)] : [];
}

function segmentInsideGl1z(start: Position, end: Position, data: AssetCollection): boolean {
  if (!isInsideGl1z(start, data) || !isInsideGl1z(end, data)) return false;
  const boundary = boundaryGeometry(data);
  if (!boundary) return false;
  const parameters = [0, 1];
  for (const ring of boundary.coordinates as Position[][]) {
    for (let index = 0; index < ring.length - 1; index += 1) {
      parameters.push(...segmentIntersectionParameters(start, end, ring[index], ring[index + 1]));
    }
  }
  parameters.sort((left, right) => left - right);
  const unique = parameters.filter((value, index) => index === 0 || Math.abs(value - parameters[index - 1]) > 1e-10);
  for (let index = 0; index < unique.length - 1; index += 1) {
    const t = (unique[index] + unique[index + 1]) / 2;
    const midpoint: Position = [start[0] + (end[0] - start[0]) * t, start[1] + (end[1] - start[1]) * t];
    if (!isInsideGl1z(midpoint, data)) return false;
  }
  return true;
}

function geometryPositions(geometry: Geometry): Position[] {
  switch (geometry.type) {
    case "Point":
      return [geometry.coordinates as Position];
    case "MultiPoint":
    case "LineString":
      return geometry.coordinates as Position[];
    case "MultiLineString":
    case "Polygon":
      return (geometry.coordinates as Position[][]).flat();
    case "MultiPolygon":
      return (geometry.coordinates as Position[][][]).flat(2);
    case "GeometryCollection":
      return geometry.geometries.flatMap(geometryPositions);
  }
}

function geometryLines(geometry: Geometry): Position[][] {
  switch (geometry.type) {
    case "LineString":
      return [geometry.coordinates as Position[]];
    case "MultiLineString":
    case "Polygon":
      return geometry.coordinates as Position[][];
    case "MultiPolygon":
      return (geometry.coordinates as Position[][][]).flat();
    case "GeometryCollection":
      return geometry.geometries.flatMap(geometryLines);
    default:
      return [];
  }
}

function geometryInsideGl1z(geometry: Geometry, data: AssetCollection): boolean {
  if (geometryPositions(geometry).some((position) => !isInsideGl1z(position, data))) return false;
  for (const line of geometryLines(geometry)) {
    for (let index = 0; index < line.length - 1; index += 1) {
      if (!segmentInsideGl1z(line[index], line[index + 1], data)) return false;
    }
  }
  return true;
}

function centerOf(feature: AssetFeature): Position {
  const geometry = feature.geometry;
  if (geometry.type === "Point") return geometry.coordinates as Position;
  const positions = geometryPositions(geometry);
  const openPositions = positions.length > 1 && positions[0][0] === positions[positions.length - 1][0]
    && positions[0][1] === positions[positions.length - 1][1]
    ? positions.slice(0, -1)
    : positions;
  if (!openPositions.length) return DEFAULT_CENTER;
  const sum = openPositions.reduce((total, position) => [total[0] + position[0], total[1] + position[1]] as Position, [0, 0]);
  return [sum[0] / openPositions.length, sum[1] / openPositions.length];
}

function mapBounds(data: AssetCollection): [[number, number], [number, number]] {
  const boundary = boundaryGeometry(data);
  const positions = boundary ? (boundary.coordinates as Position[][]).flat() : [];
  if (!positions.length) return [[-0.281, 35.807], [-0.272, 35.820]];
  const west = Math.min(...positions.map((position) => position[0]));
  const south = Math.min(...positions.map((position) => position[1]));
  const east = Math.max(...positions.map((position) => position[0]));
  const north = Math.max(...positions.map((position) => position[1]));
  const padLon = Math.max((east - west) * 0.06, 0.0002);
  const padLat = Math.max((north - south) * 0.06, 0.0002);
  return [[west - padLon, south - padLat], [east + padLon, north + padLat]];
}

function haversineMeters(a: Position, b: Position): number {
  const radians = (value: number) => value * Math.PI / 180;
  const [lon1, lat1] = a;
  const [lon2, lat2] = b;
  const dLat = radians(lat2 - lat1);
  const dLon = radians(lon2 - lon1);
  const q = Math.sin(dLat / 2) ** 2 + Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6_371_008.8 * 2 * Math.atan2(Math.sqrt(q), Math.sqrt(1 - q));
}

function lineLength(points: Position[]): number {
  return points.slice(1).reduce((sum, point, index) => sum + haversineMeters(points[index], point), 0);
}

function isWalkdownPin(value: unknown): value is WalkdownPin {
  if (!value || typeof value !== "object") return false;
  const pin = value as Partial<WalkdownPin>;
  return typeof pin.id === "string"
    && typeof pin.name === "string"
    && typeof pin.notes === "string"
    && (pin.priority === "Low" || pin.priority === "Medium" || pin.priority === "High")
    && typeof pin.nearest_tag === "string"
    && Array.isArray(pin.coordinates)
    && pin.coordinates.length >= 2
    && Number.isFinite(pin.coordinates[0])
    && Number.isFinite(pin.coordinates[1])
    && typeof pin.created_at === "string";
}

function readPins(): WalkdownPin[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter(isWalkdownPin) : [];
  } catch {
    return [];
  }
}

function nearestAsset(point: Position, assets: AssetFeature[]): string {
  let best = "";
  let bestDistance = Infinity;
  for (const asset of assets) {
    const distance = haversineMeters(point, centerOf(asset));
    if (distance < bestDistance) {
      bestDistance = distance;
      best = asset.properties.asset_id;
    }
  }
  return best;
}

function downloadFile(name: string, content: string, type: string): void {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function csvEscape(value: unknown): string {
  const text = String(value ?? "");
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function pinsToGeoJSON(pins: WalkdownPin[]): FeatureCollection {
  return {
    type: "FeatureCollection",
    features: pins.map((pin) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: pin.coordinates },
      properties: {
        id: pin.id,
        name: pin.name,
        notes: pin.notes,
        priority: pin.priority,
        nearest_tag: pin.nearest_tag,
        created_at: pin.created_at,
      },
    })),
  };
}

function addFacilityLayers(
  map: MapLibreMap,
  data: AssetCollection,
  selectedId: string | null,
  layers: LayerState,
): void {
  if (!map.getSource(ASSET_SOURCE)) map.addSource(ASSET_SOURCE, { type: "geojson", data });
  const assets = data.features.filter(isAssetFeature);
  const labels: FeatureCollection<Point, AssetProperties> = {
    type: "FeatureCollection",
    features: assets.map((feature) => ({
      type: "Feature",
      properties: feature.properties,
      geometry: { type: "Point", coordinates: centerOf(feature) },
    })),
  };
  if (!map.getSource(LABEL_SOURCE)) map.addSource(LABEL_SOURCE, { type: "geojson", data: labels });
  const add = (layer: maplibregl.AddLayerObject) => {
    if (!map.getLayer(layer.id)) map.addLayer(layer);
  };
  add({
    id: "gl1z-boundary-fill",
    type: "fill",
    source: ASSET_SOURCE,
    filter: ["==", ["get", "render_type"], "boundary"],
    paint: { "fill-color": "#f97316", "fill-opacity": 0.08 },
  });
  add({
    id: "gl1z-boundary-line",
    type: "line",
    source: ASSET_SOURCE,
    filter: ["==", ["get", "render_type"], "boundary"],
    paint: { "line-color": "#f97316", "line-width": 2.6, "line-dasharray": [3, 1.5] },
  });
  add({
    id: "gnl1z-equipment-3d",
    type: "fill-extrusion",
    source: ASSET_SOURCE,
    filter: ["==", ["get", "render_type"], "extrusion"],
    paint: {
      "fill-extrusion-color": ["get", "color"],
      "fill-extrusion-height": ["get", "height_m"],
      "fill-extrusion-base": ["get", "min_height_m"],
      "fill-extrusion-opacity": ["case", ["==", ["get", "asset_id"], selectedId ?? NONE], 0.96, selectedId ? 0.16 : 0.88],
    },
  });
  add({
    id: "gnl1z-piperacks-3d",
    type: "fill-extrusion",
    source: ASSET_SOURCE,
    filter: ["==", ["get", "render_type"], "piperack"],
    paint: {
      "fill-extrusion-color": ["get", "color"],
      "fill-extrusion-height": ["get", "height_m"],
      "fill-extrusion-base": ["get", "min_height_m"],
      "fill-extrusion-opacity": selectedId ? 0.2 : 0.94,
    },
  });
  add({
    id: "gnl1z-outlines",
    type: "line",
    source: ASSET_SOURCE,
    filter: ["in", ["get", "render_type"], ["literal", ["extrusion", "piperack"]]],
    paint: { "line-color": "#f8fafc", "line-width": 1, "line-opacity": selectedId ? 0.18 : 0.52 },
  });
  add({
    id: "gnl1z-highlight-extrusion",
    type: "fill-extrusion",
    source: ASSET_SOURCE,
    filter: ["==", ["get", "asset_id"], selectedId ?? NONE],
    paint: {
      "fill-extrusion-color": "#ffffff",
      "fill-extrusion-height": ["+", ["get", "height_m"], 0.8],
      "fill-extrusion-base": ["get", "min_height_m"],
      "fill-extrusion-opacity": 0.4,
    },
  });
  add({
    id: "gnl1z-subunits",
    type: "circle",
    source: ASSET_SOURCE,
    filter: ["==", ["get", "render_type"], "point"],
    paint: {
      "circle-radius": 6.5,
      "circle-color": ["get", "color"],
      "circle-stroke-width": 2,
      "circle-stroke-color": "#0f172a",
      "circle-opacity": 1,
    },
  });
  add({
    id: "gnl1z-tag-labels",
    type: "symbol",
    source: LABEL_SOURCE,
    minzoom: 15.2,
    layout: { "text-field": ["get", "asset_id"], "text-size": 11, "text-allow-overlap": false, "text-padding": 4 },
    paint: { "text-color": "#f8fafc", "text-halo-color": "#090d16", "text-halo-width": 1.6 },
  });
  map.setLayoutProperty("gnl1z-equipment-3d", "visibility", layers.equipment ? "visible" : "none");
  map.setLayoutProperty("gnl1z-piperacks-3d", "visibility", layers.racks ? "visible" : "none");
  map.setLayoutProperty("gnl1z-subunits", "visibility", layers.points ? "visible" : "none");
  map.setLayoutProperty("gnl1z-tag-labels", "visibility", layers.labels ? "visible" : "none");
  map.setLayoutProperty("gl1z-boundary-fill", "visibility", layers.boundary ? "visible" : "none");
  map.setLayoutProperty("gl1z-boundary-line", "visibility", layers.boundary ? "visible" : "none");
}

function upsertGeoJSON(map: MapLibreMap, id: string, data: FeatureCollection): void {
  const source = map.getSource(id) as GeoJSONSource | undefined;
  if (source) source.setData(data);
  else map.addSource(id, { type: "geojson", data });
}

function ensureMeasureLayers(map: MapLibreMap): void {
  if (!map.getSource(MEASURE_SOURCE)) {
    map.addSource(MEASURE_SOURCE, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  }
  if (!map.getLayer("measure-line")) {
    map.addLayer({
      id: "measure-line",
      type: "line",
      source: MEASURE_SOURCE,
      filter: ["==", ["geometry-type"], "LineString"],
      paint: { "line-color": "#facc15", "line-width": 3, "line-dasharray": [2, 2] },
    });
  }
  if (!map.getLayer("measure-points")) {
    map.addLayer({
      id: "measure-points",
      type: "circle",
      source: MEASURE_SOURCE,
      filter: ["==", ["geometry-type"], "Point"],
      paint: { "circle-radius": 5, "circle-color": "#facc15", "circle-stroke-color": "#111827", "circle-stroke-width": 2 },
    });
  }
}

function measureCollection(points: Position[]): FeatureCollection {
  const features: Feature[] = points.map((coordinates, index) => ({
    type: "Feature",
    properties: { index: index + 1 },
    geometry: { type: "Point", coordinates },
  }));
  if (points.length > 1) {
    features.push({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: points } });
  }
  return { type: "FeatureCollection", features };
}

const overlayStyles: React.CSSProperties = {
  color: "#e2e8f0",
  background: "rgba(15,23,42,.94)",
  border: "1px solid rgba(71,85,105,.85)",
  borderRadius: 10,
  padding: "8px 10px",
  boxShadow: "0 8px 24px rgba(0,0,0,.35)",
  font: "12px system-ui",
};

function newPinId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `pin-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export default function Gnl1zMap({
  data = GNL1Z_FACILITY_GEOJSON,
  className,
  initialCenter = DEFAULT_CENTER,
}: Props) {
  const mapNode = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markersRef = useRef<Map<string, Marker>>(new Map());
  const [mode, setMode] = useState<BasemapMode>("cad");
  const [selected, setSelected] = useState<AssetFeature | null>(null);
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [pinMode, setPinMode] = useState(false);
  const [measureMode, setMeasureMode] = useState(false);
  const [measurePoints, setMeasurePoints] = useState<Position[]>([]);
  const [pins, setPins] = useState<WalkdownPin[]>(readPins);
  const [pinDrawer, setPinDrawer] = useState(false);
  const [draft, setDraft] = useState<{ name: string; notes: string; priority: Priority }>({ name: "", notes: "", priority: "Medium" });
  const [pendingPosition, setPendingPosition] = useState<Position | null>(null);
  const [layers, setLayers] = useState<LayerState>(INITIAL_LAYERS);
  const [toast, setToast] = useState("");
  const [mapError, setMapError] = useState("");
  const assets = useMemo(() => data.features.filter(isAssetFeature), [data]);
  const totalDistance = useMemo(() => lineLength(measurePoints), [measurePoints]);
  const currentMapState = useRef({ data, selected, layers, measurePoints });
  currentMapState.current = { data, selected, layers, measurePoints };

  const notify = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(""), 2400);
  }, []);

  const focusAsset = useCallback((feature: AssetFeature) => {
    setSelected(feature);
    setSearchOpen(false);
    const map = mapRef.current;
    if (map) map.flyTo({ center: centerOf(feature), zoom: 18.5, pitch: 55, bearing: -12, duration: 850 });
  }, []);

  useEffect(() => {
    if (!mapNode.current || mapRef.current) return;
    const boundaryBounds = mapBounds(data);
    const params = new URLSearchParams(window.location.search);
    const lat = Number(params.get("lat"));
    const lon = Number(params.get("lon"));
    const zoom = Number(params.get("zoom"));
    const hasDeepLinkPoint = params.has("lat") && params.has("lon") && Number.isFinite(lat) && Number.isFinite(lon);
    const deepLinkCenter: Position = [lon, lat];
    const center = hasDeepLinkPoint && isInsideGl1z(deepLinkCenter, data)
      ? deepLinkCenter
      : isInsideGl1z(initialCenter, data) ? initialCenter : DEFAULT_CENTER;

    let map: MapLibreMap;
    try {
      map = new maplibregl.Map({
        container: mapNode.current,
        style: baseStyle("cad"),
        center,
        zoom: Number.isFinite(zoom) && zoom > 0 ? Math.min(21, zoom) : DEFAULT_ZOOM,
        pitch: 54,
        bearing: -14,
        maxBounds: boundaryBounds,
        renderWorldCopies: false,
      });
    } catch {
      setMapError("MapLibre could not initialize on this device. Check WebGL support and reload.");
      return;
    }
    mapRef.current = map;
    const markers = markersRef.current;
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "bottom-right");
    map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-left");
    map.on("style.load", () => {
      const state = currentMapState.current;
      map.setLight({ anchor: "viewport", color: "#ffffff", intensity: 0.55, position: [1.35, 195, 38] });
      addFacilityLayers(map, state.data, state.selected?.properties.asset_id ?? null, state.layers);
      ensureMeasureLayers(map);
      upsertGeoJSON(map, MEASURE_SOURCE, measureCollection(state.measurePoints));
    });
    map.on("error", (event) => {
      if (event.error) setMapError("A map layer failed to load. The offline CAD layout remains available.");
    });
    return () => {
      markers.forEach((marker) => marker.remove());
      markers.clear();
      map.remove();
      mapRef.current = null;
    };
  // The map instance is constructed once; currentMapState supplies up-to-date data to style.load.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const previousMode = useRef(mode);
  useEffect(() => {
    if (previousMode.current === mode) return;
    previousMode.current = mode;
    mapRef.current?.setStyle(baseStyle(mode));
  }, [mode]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;
    addFacilityLayers(map, data, selected?.properties.asset_id ?? null, layers);
    ensureMeasureLayers(map);
    upsertGeoJSON(map, MEASURE_SOURCE, measureCollection(measurePoints));
  }, [data, layers, selected, measurePoints]);

  useEffect(() => {
    const validPins = pins.filter((pin) => isInsideGl1z(pin.coordinates, data));
    if (validPins.length !== pins.length) {
      setPins(validPins);
      return;
    }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(validPins));
    } catch {
      notify("Walkdown pins remain in this session; local storage is unavailable.");
    }
    const map = mapRef.current;
    markersRef.current.forEach((marker) => marker.remove());
    markersRef.current.clear();
    if (map) {
      validPins.forEach((pin) => {
        const color = pin.priority === "High" ? "#ef4444" : pin.priority === "Medium" ? "#f59e0b" : "#22c55e";
        const marker = new maplibregl.Marker({ color })
          .setLngLat(pin.coordinates)
          .setPopup(new maplibregl.Popup({ offset: 20 }).setText(`${pin.name} · ${pin.priority}`))
          .addTo(map);
        markersRef.current.set(pin.id, marker);
      });
    }
  }, [pins, data, notify]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const onClick = (event: MapMouseEvent) => {
      const position: Position = [event.lngLat.lng, event.lngLat.lat];
      if (measureMode) {
        const previous = measurePoints[measurePoints.length - 1];
        if (!isInsideGl1z(position, data) || (previous && !segmentInsideGl1z(previous, position, data))) {
          notify("Measurements must stay inside the western GL1Z boundary.");
          return;
        }
        setMeasurePoints((points) => [...points, position]);
        return;
      }
      if (pinMode) {
        if (!isInsideGl1z(position, data)) {
          notify("Walkdown pins must be placed inside the western GL1Z boundary.");
          return;
        }
        setPendingPosition(position);
        setDraft({ name: `Walkdown pin ${pins.length + 1}`, notes: "", priority: "Medium" });
        setPinDrawer(true);
        setPinMode(false);
        return;
      }
      const hitLayers = ["gnl1z-subunits", "gnl1z-piperacks-3d", "gnl1z-equipment-3d"].filter((id) => map.getLayer(id));
      const hits = hitLayers.length ? map.queryRenderedFeatures(event.point, { layers: hitLayers }) : [];
      if (hits.length) {
        const assetId = hits[0].properties?.asset_id;
        const hit = assets.find((asset) => asset.properties.asset_id === assetId);
        if (hit) setSelected(hit);
      }
    };
    map.on("click", onClick);
    return () => { map.off("click", onClick); };
  }, [measureMode, measurePoints, pinMode, pins.length, assets, data, notify]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const assetId = params.get("asset");
    if (!assetId) return;
    const found = assets.find((feature) => feature.properties.asset_id.toLowerCase() === assetId.toLowerCase());
    if (found) focusAsset(found);
  }, [assets, focusAsset]);

  const savePin = () => {
    if (!pendingPosition || !isInsideGl1z(pendingPosition, data)) return;
    const pin: WalkdownPin = {
      id: newPinId(),
      name: draft.name.trim() || `Walkdown pin ${pins.length + 1}`,
      notes: draft.notes.trim(),
      priority: draft.priority,
      nearest_tag: nearestAsset(pendingPosition, assets),
      coordinates: pendingPosition,
      created_at: new Date().toISOString(),
    };
    setPins((current) => [...current, pin]);
    setPendingPosition(null);
    setPinDrawer(false);
    notify("Walkdown pin saved on this device.");
  };

  const share = async (feature: AssetFeature) => {
    const [lon, lat] = centerOf(feature);
    const url = new URL(window.location.href);
    url.searchParams.set("asset", feature.properties.asset_id);
    url.searchParams.set("lat", lat.toFixed(6));
    url.searchParams.set("lon", lon.toFixed(6));
    url.searchParams.set("zoom", "19");
    const copied = await copyToClipboard(url.toString());
    if (copied) notify("Asset share link copied.");
    else {
      window.prompt("Copy this share link:", url.toString());
      notify("Copy the selected link from the prompt to share this asset.");
    }
  };

  const exportCSV = () => {
    const headers = ["id", "name", "notes", "priority", "nearest_tag", "longitude", "latitude", "created_at"];
    const rows = pins.map((pin) => [pin.id, pin.name, pin.notes, pin.priority, pin.nearest_tag, pin.coordinates[0], pin.coordinates[1], pin.created_at]);
    downloadFile("gnl1z_walkdown_punch_list.csv", [headers, ...rows].map((row) => row.map(csvEscape).join(",")).join("\r\n"), "text/csv;charset=utf-8");
  };
  const exportGeoJSON = () => downloadFile(
    "gnl1z_walkdown_punch_list.geojson",
    JSON.stringify(pinsToGeoJSON(pins), null, 2),
    "application/geo+json",
  );

  const clearFocus = () => { setSelected(null); setQuery(""); setSearchOpen(false); };
  const buttonStyle = (active = false): React.CSSProperties => ({
    ...overlayStyles,
    cursor: "pointer",
    fontWeight: 700,
    background: active ? "#f97316" : "rgba(15,23,42,.94)",
    color: active ? "#111827" : "#e2e8f0",
    borderColor: active ? "#fb923c" : "rgba(71,85,105,.85)",
  });

  const matches = useMemo(() => {
    const term = query.trim().toLowerCase();
    return (term
      ? assets.filter((feature) => [
        feature.properties.asset_id,
        feature.properties.name,
        feature.properties.category,
        feature.properties.train_or_area,
      ].some((value) => String(value ?? "").toLowerCase().includes(term)))
      : assets.slice(0, 8)).slice(0, 20);
  }, [assets, query]);

  return (
    <div className={`gnl1z-map-root ${className ?? ""}`}>
      <div ref={mapNode} className="gnl1z-map-canvas" data-testid="gnl1z-map-canvas" />
      <div className="gnl1z-map-topbar">
        <div className="gnl1z-map-search" style={overlayStyles}>
          <strong className="gnl1z-map-brand">GL1Z</strong>
          <input
            value={query}
            onFocus={() => setSearchOpen(true)}
            onChange={(event) => { setQuery(event.target.value); setSearchOpen(true); }}
            onKeyDown={(event) => { if (event.key === "Escape") setSearchOpen(false); }}
            placeholder="Search equipment tag, train or area…"
            aria-label="Search GL1Z assets by tag, name, train or area"
            style={{ flex: 1, minWidth: 0, color: "#f8fafc", background: "transparent", border: 0, outline: 0 }}
          />
          {selected && <button type="button" aria-label="Clear asset selection" onClick={clearFocus} style={{ ...buttonStyle(), padding: "2px 6px" }}>×</button>}
          {searchOpen && (
            <div className="gnl1z-map-search-results">
              {matches.map((feature) => (
                <button key={feature.properties.asset_id} type="button" onClick={() => focusAsset(feature)}>
                  <b>{feature.properties.asset_id}</b>
                  <span>{feature.properties.name}</span>
                  <small>{feature.properties.train_or_area} · {feature.properties.sheet_ref}</small>
                </button>
              ))}
              {!matches.length && <p>No matching equipment inside western GL1Z.</p>}
            </div>
          )}
        </div>
        <div className="gnl1z-map-actions">
          <button type="button" aria-pressed={pinMode} style={buttonStyle(pinMode)} onClick={() => { setPinMode((value) => !value); setMeasureMode(false); }}>
            📍 Drop Pin
          </button>
          <button type="button" aria-pressed={measureMode} style={buttonStyle(measureMode)} onClick={() => {
            setMeasureMode((value) => {
              if (value) setMeasurePoints([]);
              return !value;
            });
            setPinMode(false);
          }}>
            Measure (m)
          </button>
          <button type="button" aria-expanded={pinDrawer} style={buttonStyle(pinDrawer)} onClick={() => setPinDrawer((value) => !value)}>
            Punch List ({pins.length})
          </button>
          <button type="button" style={buttonStyle()} onClick={() => mapRef.current?.flyTo({ center: DEFAULT_CENTER, zoom: DEFAULT_ZOOM, pitch: 54, bearing: -14 })}>
            ⌖ GL1Z
          </button>
          <select aria-label="Basemap" value={mode} onChange={(event) => setMode(event.target.value as BasemapMode)} style={{ ...overlayStyles, cursor: "pointer" }}>
            <option value="cad">CAD Grid · Offline</option>
            <option value="satellite">Satellite · Online</option>
            <option value="osm">OSM · Online</option>
          </select>
          <button type="button" aria-label="Toggle 3D structures" aria-pressed={layers.equipment} style={buttonStyle(layers.equipment)} onClick={() => setLayers((current) => ({ ...current, equipment: !current.equipment }))}>3D</button>
          <button type="button" aria-label="Toggle pipe racks" aria-pressed={layers.racks} style={buttonStyle(layers.racks)} onClick={() => setLayers((current) => ({ ...current, racks: !current.racks }))}>Racks</button>
          <button type="button" aria-label="Toggle point assets" aria-pressed={layers.points} style={buttonStyle(layers.points)} onClick={() => setLayers((current) => ({ ...current, points: !current.points }))}>Points</button>
          <button type="button" aria-label="Toggle asset labels" aria-pressed={layers.labels} style={buttonStyle(layers.labels)} onClick={() => setLayers((current) => ({ ...current, labels: !current.labels }))}>Tags</button>
          <button type="button" aria-label="Toggle GL1Z boundary" aria-pressed={layers.boundary} style={buttonStyle(layers.boundary)} onClick={() => setLayers((current) => ({ ...current, boundary: !current.boundary }))}>Boundary</button>
        </div>
      </div>
      <div className="gnl1z-map-provenance" role="note">GL1Z facility model · approximate coordinates, not survey-grade</div>
      {measureMode && (
        <div className="gnl1z-map-measure" style={overlayStyles}>
          Tap within the boundary to add vertices · {measurePoints.length} point(s) · <b>{totalDistance.toFixed(1)} m</b>
          <button type="button" aria-label="Clear measurement" onClick={() => setMeasurePoints([])}>Clear</button>
        </div>
      )}
      {measureMode && measurePoints.length > 1 && (
        <div className="gnl1z-map-measure-total" style={overlayStyles}>Total geodesic distance: {totalDistance.toFixed(1)} m</div>
      )}
      {toast && <div className="gnl1z-map-toast" role="status" aria-live="polite" style={overlayStyles}>{toast}</div>}
      {mapError && <div className="gnl1z-map-error" role="alert" style={overlayStyles}>{mapError}</div>}
      {selected && (
        <div className="gnl1z-map-selection" style={overlayStyles}>
          <button type="button" aria-label="Close asset details" onClick={clearFocus}>×</button>
          <b>{selected.properties.asset_id}</b>
          <div className="gnl1z-map-selected-name">{selected.properties.name}</div>
          <small>{selected.properties.category} · {selected.properties.train_or_area}</small>
          <small>{selected.properties.min_height_m}–{selected.properties.height_m} m · {selected.properties.sheet_ref}</small>
          {selected.properties.coordinate_quality && <small>Coordinate quality: {selected.properties.coordinate_quality}</small>}
          {selected.properties.location_basis && <small>Location basis: {selected.properties.location_basis}</small>}
          {selected.properties.tag_status && <small>Tag status: {selected.properties.tag_status}</small>}
          <button type="button" onClick={() => void share(selected)}>Copy Direct Link</button>
        </div>
      )}
      {pinDrawer && (
        <div className="gnl1z-map-punchlist" style={overlayStyles}>
          <div className="gnl1z-map-punchlist-header">
            <b>Walkdown Punch List</b>
            <button type="button" aria-label="Close punch list" onClick={() => { setPinDrawer(false); setPendingPosition(null); }}>×</button>
          </div>
          {pendingPosition && (
            <div className="gnl1z-map-new-pin">
              <b>New pin · {pendingPosition[1].toFixed(6)}, {pendingPosition[0].toFixed(6)}</b>
              <input aria-label="Pin name" value={draft.name} onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))} placeholder="Pin name" />
              <textarea aria-label="Field notes" value={draft.notes} onChange={(event) => setDraft((current) => ({ ...current, notes: event.target.value }))} placeholder="Field notes" />
              <select aria-label="Pin priority" value={draft.priority} onChange={(event) => setDraft((current) => ({ ...current, priority: event.target.value as Priority }))}>
                <option>Low</option><option>Medium</option><option>High</option>
              </select>
              <div>
                <button type="button" onClick={savePin}>Save Pin</button>
                <button type="button" onClick={() => { setPendingPosition(null); setPinDrawer(false); }}>Cancel</button>
              </div>
            </div>
          )}
          <div className="gnl1z-map-export-actions">
            <button type="button" onClick={exportCSV}>Export CSV</button>
            <button type="button" onClick={exportGeoJSON}>Export GeoJSON</button>
          </div>
          {pins.map((pin) => (
            <div className="gnl1z-map-pin" key={pin.id}>
              <b>{pin.name}</b>
              <span className={`gnl1z-priority gnl1z-priority-${pin.priority.toLowerCase()}`}>· {pin.priority}</span>
              <div>{pin.notes}</div>
              <small>Nearest: {pin.nearest_tag || "Unknown"} · {pin.coordinates[1].toFixed(6)}, {pin.coordinates[0].toFixed(6)}</small>
              <div className="gnl1z-map-pin-actions">
                <button type="button" onClick={() => mapRef.current?.flyTo({ center: pin.coordinates, zoom: 18 })}>Locate</button>
                <button type="button" onClick={() => setPins((current) => current.filter((item) => item.id !== pin.id))}>Delete</button>
              </div>
            </div>
          ))}
          {!pins.length && <p className="gnl1z-map-empty-pins">No walkdown pins saved yet. Activate Drop Pin and tap inside the boundary.</p>}
        </div>
      )}
    </div>
  );
}
