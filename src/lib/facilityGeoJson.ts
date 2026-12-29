import type { Feature, FeatureCollection, Geometry } from "geojson";
import facilityGeoJsonText from "@/data/gnl1z_facility.geojson?raw";
import { parseSurveyGeoJson } from "@/lib/surveyGeoJson";

export const FACILITY_RENDER_TYPES = ["extrusion", "point", "piperack", "boundary"] as const;
export type FacilityRenderType = (typeof FACILITY_RENDER_TYPES)[number];
export type FacilityCategory = string;
export type FacilityHeightSource = "placeholder" | "drawing_verified";
export type FacilityIntegrityStatus = "unknown" | "acceptable" | "monitor" | "repair_required" | "critical";

export interface FacilityProcessBlock {
  tag: string;
  name: string;
  x_offset_m: number;
  width_m: number;
  depth_m: number;
  height_m: number;
}

/** Required properties used by the uploaded GL1Z extrusion package. */
export interface FacilityAssetProperties {
  asset_id: string;
  name: string;
  category: FacilityCategory;
  train_or_area: string;
  height_m: number;
  min_height_m: number;
  sheet_ref: string;
  color: string;
  render_type: FacilityRenderType;
  coordinate_quality?: string;
  location_basis?: string;
  tag_status?: string;

  /** Optional audit fields retained for compatibility with the legacy asset drawer. */
  height_source?: FacilityHeightSource;
  notes?: string;
  location_source?: string;
  location_status?: string;
  identity_status?: string;
  register_verification?: string;
  geometry_source?: string | null;
  model_radius_m?: number;
  bund_radius_m?: number;
  footprint_width_m?: number;
  footprint_depth_m?: number;
  process_blocks?: FacilityProcessBlock[];
  geometry_control_rms_m?: number | null;
  geometry_control_max_error_m?: number | null;
  geometry_control_count?: number | null;
  capacity_value?: number | null;
  capacity_unit?: string | null;
  elevation_m?: number | null;
  service_description?: string | null;
  dimensions?: Record<string, unknown>;
  integrity_status?: FacilityIntegrityStatus;
  integrity_notes?: string;
  user_metadata?: Record<string, unknown>;
}

export type FacilityAssetFeature = Feature<Geometry | null, FacilityAssetProperties>;
export type FacilityAssetCollection = FeatureCollection<Geometry | null, FacilityAssetProperties> & {
  name?: string;
  metadata?: {
    schema_version?: string;
    data_status?: string;
    geometry_notice?: string;
    register_notice?: string;
    [key: string]: unknown;
  };
};

const REQUIRED_STRING_PROPERTIES = [
  "asset_id",
  "name",
  "category",
  "train_or_area",
  "sheet_ref",
  "color",
  "render_type",
] as const;
const OPTIONAL_STRING_PROPERTIES = ["coordinate_quality", "location_basis", "tag_status"] as const;
const GL1Z_BOUNDARY_ID = "GL1Z-BOUNDARY";
const GL2Z_MENTION = /GL\s*[-_]?\s*2Z/i;
const COORDINATE_EPSILON = 1e-12;

type Position = [number, number];
type PolygonGeometry = Extract<Geometry, { type: "Polygon" }>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function samePosition(left: unknown, right: unknown): boolean {
  return Array.isArray(left)
    && Array.isArray(right)
    && left.length === right.length
    && left.every((ordinate, index) => ordinate === right[index]);
}

function validateGeometryStructure(geometry: Geometry, label: string): void {
  switch (geometry.type) {
    case "Point":
      return;
    case "MultiPoint":
      if (!geometry.coordinates.length) throw new Error(`${label}: MultiPoint must contain at least one position.`);
      return;
    case "LineString":
      if (geometry.coordinates.length < 2) throw new Error(`${label}: LineString must contain at least two positions.`);
      return;
    case "MultiLineString":
      if (!geometry.coordinates.length || geometry.coordinates.some((line) => line.length < 2)) {
        throw new Error(`${label}: every MultiLineString part must contain at least two positions.`);
      }
      return;
    case "Polygon":
      validatePolygonRings(geometry.coordinates as unknown as unknown[][], label);
      return;
    case "MultiPolygon":
      if (!geometry.coordinates.length) throw new Error(`${label}: MultiPolygon must contain at least one polygon.`);
      geometry.coordinates.forEach((polygon, index) => validatePolygonRings(polygon as unknown as unknown[][], `${label}.coordinates[${index}]`));
      return;
    case "GeometryCollection":
      if (!geometry.geometries.length) throw new Error(`${label}: GeometryCollection must not be empty.`);
      geometry.geometries.forEach((child, index) => validateGeometryStructure(child, `${label}.geometries[${index}]`));
  }
}

function validatePolygonRings(rings: unknown[][], label: string): void {
  if (!Array.isArray(rings) || rings.length === 0) throw new Error(`${label}: Polygon must contain an exterior ring.`);
  rings.forEach((ring, ringIndex) => {
    if (!Array.isArray(ring) || ring.length < 4) {
      throw new Error(`${label}.coordinates[${ringIndex}]: polygon rings must contain at least four positions.`);
    }
    if (!samePosition(ring[0], ring[ring.length - 1])) {
      throw new Error(`${label}.coordinates[${ringIndex}]: polygon ring must be closed.`);
    }
  });
}

function coordinateOnSegment(point: Position, start: Position, end: Position): boolean {
  const cross = (end[0] - start[0]) * (point[1] - start[1]) - (end[1] - start[1]) * (point[0] - start[0]);
  return Math.abs(cross) <= COORDINATE_EPSILON
    && point[0] >= Math.min(start[0], end[0]) - COORDINATE_EPSILON
    && point[0] <= Math.max(start[0], end[0]) + COORDINATE_EPSILON
    && point[1] >= Math.min(start[1], end[1]) - COORDINATE_EPSILON
    && point[1] <= Math.max(start[1], end[1]) + COORDINATE_EPSILON;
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

function pointInPolygon(point: Position, polygon: PolygonGeometry): boolean {
  const rings = polygon.coordinates as Position[][];
  return Boolean(rings.length) && pointInRing(point, rings[0]) && !rings.slice(1).some((ring) => pointInRing(point, ring));
}

function cross2(left: Position, right: Position): number {
  return left[0] * right[1] - left[1] * right[0];
}

function segmentIntersectionParameters(start: Position, end: Position, edgeStart: Position, edgeEnd: Position): number[] {
  const direction: Position = [end[0] - start[0], end[1] - start[1]];
  const edge: Position = [edgeEnd[0] - edgeStart[0], edgeEnd[1] - edgeStart[1]];
  const offset: Position = [edgeStart[0] - start[0], edgeStart[1] - start[1]];
  const denominator = cross2(direction, edge);
  const epsilon = COORDINATE_EPSILON;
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

function segmentInsidePolygon(start: Position, end: Position, polygon: PolygonGeometry): boolean {
  if (!pointInPolygon(start, polygon) || !pointInPolygon(end, polygon)) return false;
  const parameters = [0, 1];
  for (const ring of polygon.coordinates as Position[][]) {
    for (let index = 0; index < ring.length - 1; index += 1) {
      parameters.push(...segmentIntersectionParameters(start, end, ring[index], ring[index + 1]));
    }
  }
  parameters.sort((left, right) => left - right);
  const unique = parameters.filter((value, index) => index === 0 || Math.abs(value - parameters[index - 1]) > 1e-10);
  for (let index = 0; index < unique.length - 1; index += 1) {
    const fraction = (unique[index] + unique[index + 1]) / 2;
    const midpoint: Position = [
      start[0] + (end[0] - start[0]) * fraction,
      start[1] + (end[1] - start[1]) * fraction,
    ];
    if (!pointInPolygon(midpoint, polygon)) return false;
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

function geometryInsideBoundary(geometry: Geometry, boundary: PolygonGeometry): boolean {
  if (geometryPositions(geometry).some((position) => !pointInPolygon(position, boundary))) return false;
  for (const line of geometryLines(geometry)) {
    for (let index = 0; index < line.length - 1; index += 1) {
      if (!segmentInsidePolygon(line[index], line[index + 1], boundary)) return false;
    }
  }
  return true;
}

/** Validate the uploaded western-GL1Z package, its WGS 84 geometry, and boundary scope. */
export function parseFacilityGeoJson(text: string): FacilityAssetCollection {
  const root = JSON.parse(text) as unknown;
  if (!isRecord(root) || root.type !== "FeatureCollection" || !Array.isArray(root.features)) {
    throw new Error("Facility data must be a GeoJSON FeatureCollection.");
  }
  if (root.features.length === 0) throw new Error("Facility data must contain at least one feature.");
  if (root.features.some((feature) => !isRecord(feature) || feature.geometry === null || feature.geometry === undefined)) {
    throw new Error("Facility GeoJSON features must include non-null geometry.");
  }

  const validated = parseSurveyGeoJson(text);
  if (validated.ok === false) {
    throw new Error(`Facility GeoJSON geometry validation failed: ${validated.reason}`);
  }

  const seenAssetIds = new Set<string>();
  const features = root.features as Array<Record<string, unknown>>;
  const boundaryFeatures: Array<{ properties: Record<string, unknown>; geometry: PolygonGeometry }> = [];
  for (const [index, feature] of features.entries()) {
    if (feature.type !== "Feature" || !isRecord(feature.properties) || !isRecord(feature.geometry)) {
      throw new Error(`Facility feature ${index + 1} must be a GeoJSON Feature with properties and geometry.`);
    }
    const properties = feature.properties;
    const geometry = feature.geometry as unknown as Geometry;
    for (const key of REQUIRED_STRING_PROPERTIES) {
      if (typeof properties[key] !== "string" || properties[key].trim() === "") {
        throw new Error(`Facility feature ${index + 1} is missing ${key}.`);
      }
    }
    for (const key of OPTIONAL_STRING_PROPERTIES) {
      if (key in properties && (typeof properties[key] !== "string" || properties[key].trim() === "")) {
        throw new Error(`Facility feature ${index + 1} has an invalid optional ${key}.`);
      }
    }
    const assetId = properties.asset_id as string;
    if (seenAssetIds.has(assetId)) throw new Error(`Facility data contains duplicate asset_id ${assetId}.`);
    seenAssetIds.add(assetId);
    if (GL2Z_MENTION.test(JSON.stringify(properties))) {
      throw new Error(`Facility feature ${assetId} is outside western GL1Z scope; GL2Z is excluded.`);
    }
    if (!FACILITY_RENDER_TYPES.includes(properties.render_type as FacilityRenderType)) {
      throw new Error(`Facility feature ${index + 1} has an unsupported render_type.`);
    }
    if (typeof properties.height_m !== "number" || !Number.isFinite(properties.height_m) || properties.height_m < 0) {
      throw new Error(`Facility feature ${index + 1} must have a non-negative numeric height_m.`);
    }
    if (typeof properties.min_height_m !== "number" || !Number.isFinite(properties.min_height_m)
      || properties.min_height_m < 0 || properties.min_height_m > properties.height_m) {
      throw new Error(`Facility feature ${index + 1} must have a non-negative min_height_m no greater than height_m.`);
    }
    if (typeof properties.color !== "string" || !/^#[\da-f]{6}$/i.test(properties.color)) {
      throw new Error(`Facility feature ${index + 1} must have a six-digit hexadecimal color.`);
    }

    validateGeometryStructure(geometry, `Facility feature ${index + 1}.geometry`);
    const expectedGeometry = properties.render_type === "point" ? "Point" : "Polygon";
    if (geometry.type !== expectedGeometry) {
      throw new Error(`Facility feature ${index + 1} render_type ${String(properties.render_type)} requires ${expectedGeometry} geometry.`);
    }
    if (properties.asset_id === GL1Z_BOUNDARY_ID) {
      if (properties.render_type !== "boundary" || geometry.type !== "Polygon") {
        throw new Error(`${GL1Z_BOUNDARY_ID} must be a polygon with render_type boundary.`);
      }
      boundaryFeatures.push({ properties, geometry });
    } else if (properties.render_type === "boundary") {
      throw new Error(`Unexpected boundary feature ${assetId}; preserve the supplied GL1Z land boundary.`);
    }
  }

  if (boundaryFeatures.length !== 1) {
    throw new Error(`Facility data must contain exactly one ${GL1Z_BOUNDARY_ID} polygon.`);
  }
  const boundary = boundaryFeatures[0].geometry;
  for (const feature of features) {
    const properties = feature.properties as Record<string, unknown>;
    if (properties.asset_id === GL1Z_BOUNDARY_ID) continue;
    const geometry = feature.geometry as unknown as Geometry;
    if (!geometryInsideBoundary(geometry, boundary)) {
      throw new Error(`Facility feature ${String(properties.asset_id)} extends outside the supplied GL1Z land boundary.`);
    }
  }

  return root as unknown as FacilityAssetCollection;
}

export const GNL1Z_FACILITY_GEOJSON = parseFacilityGeoJson(facilityGeoJsonText);
export const GNL1Z_FACILITY_FEATURES = GNL1Z_FACILITY_GEOJSON.features as FacilityAssetFeature[];

export interface FacilityBounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

function visitCoordinates(value: unknown, visit: (longitude: number, latitude: number) => void): void {
  if (!Array.isArray(value)) return;
  if (value.length >= 2 && typeof value[0] === "number" && typeof value[1] === "number") {
    visit(value[0], value[1]);
    return;
  }
  for (const child of value) visitCoordinates(child, visit);
}

function visitGeometryCoordinates(geometry: Geometry, visit: (longitude: number, latitude: number) => void): void {
  if (geometry.type === "GeometryCollection") {
    geometry.geometries.forEach((child) => visitGeometryCoordinates(child, visit));
  } else {
    visitCoordinates(geometry.coordinates, visit);
  }
}

export function facilityFeatureBounds(feature: FacilityAssetFeature): FacilityBounds | null {
  if (!feature.geometry) return null;
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  visitGeometryCoordinates(feature.geometry, (longitude, latitude) => {
    west = Math.min(west, longitude);
    south = Math.min(south, latitude);
    east = Math.max(east, longitude);
    north = Math.max(north, latitude);
  });
  return Number.isFinite(west) ? { west, south, east, north } : null;
}

export function facilityFeaturesBounds(features: FacilityAssetFeature[]): FacilityBounds | null {
  const bounds = features.map(facilityFeatureBounds).filter((value): value is FacilityBounds => value !== null);
  if (bounds.length === 0) return null;
  return bounds.reduce((result, item) => ({
    west: Math.min(result.west, item.west),
    south: Math.min(result.south, item.south),
    east: Math.max(result.east, item.east),
    north: Math.max(result.north, item.north),
  }));
}

export function searchFacilityFeatures(
  query: string,
  features: FacilityAssetFeature[] = GNL1Z_FACILITY_FEATURES,
): FacilityAssetFeature[] {
  const normalized = query.trim().toLocaleLowerCase();
  if (!normalized) return [];
  return features.filter(({ properties }) =>
    [properties.asset_id, properties.name, properties.category, properties.train_or_area, properties.sheet_ref]
      .some((value) => value.toLocaleLowerCase().includes(normalized)),
  ).slice(0, 8);
}
