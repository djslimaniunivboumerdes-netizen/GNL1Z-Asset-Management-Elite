import type { FeatureCollection } from "geojson";
import type { GeoCoordinate } from "@/lib/geoNavigation";

export const MAX_SURVEY_GEOJSON_BYTES = 10 * 1024 * 1024;
export const MAX_SURVEY_GEOJSON_FEATURES = 50_000;
const MAX_COORDINATES = 1_000_000;

export interface GeoBounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

export type SurveyGeoJsonError = "invalid-json" | "not-feature-collection" | "unsupported-crs" | "too-many-features" | "invalid-geometry" | "no-coordinates";

export type SurveyGeoJsonResult =
  | { ok: true; data: FeatureCollection; featureCount: number; bounds: GeoBounds }
  | { ok: false; reason: SurveyGeoJsonError };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function collectPositions(value: unknown, add: (lon: number, lat: number) => void): boolean {
  if (!Array.isArray(value) || value.length === 0) return false;

  if (value.length >= 2 && typeof value[0] === "number" && typeof value[1] === "number") {
    if (!value.every((coordinate) => typeof coordinate === "number" && Number.isFinite(coordinate))) return false;
    add(value[0], value[1]);
    return true;
  }

  return value.every((child) => collectPositions(child, add));
}

function validateGeometry(
  geometry: unknown,
  add: (lon: number, lat: number) => void,
): boolean {
  if (geometry === null) return true;
  if (!isRecord(geometry) || typeof geometry.type !== "string") return false;

  if (geometry.type === "GeometryCollection") {
    return Array.isArray(geometry.geometries)
      && geometry.geometries.every((child) => validateGeometry(child, add));
  }

  if (!["Point", "MultiPoint", "LineString", "MultiLineString", "Polygon", "MultiPolygon"].includes(geometry.type)) return false;
  return collectPositions(geometry.coordinates, add);
}

/**
 * Validate a small RFC 7946 GeoJSON layer for in-browser display. No file or
 * feature properties are uploaded or persisted. Legacy `crs` declarations are
 * rejected rather than guessed or silently reprojected.
 */
export function parseSurveyGeoJson(text: string): SurveyGeoJsonResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return { ok: false, reason: "invalid-json" };
  }

  if (!isRecord(parsed) || parsed.type !== "FeatureCollection" || !Array.isArray(parsed.features)) {
    return { ok: false, reason: "not-feature-collection" };
  }
  if (Object.prototype.hasOwnProperty.call(parsed, "crs")) return { ok: false, reason: "unsupported-crs" };
  if (parsed.features.length > MAX_SURVEY_GEOJSON_FEATURES) return { ok: false, reason: "too-many-features" };

  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  let coordinateCount = 0;
  const addPosition = (lon: number, lat: number) => {
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || lon < -180 || lon > 180 || lat < -90 || lat > 90) {
      throw new RangeError("Coordinates must be WGS 84 longitude, latitude.");
    }
    coordinateCount += 1;
    if (coordinateCount > MAX_COORDINATES) throw new RangeError("Too many positions.");
    west = Math.min(west, lon);
    south = Math.min(south, lat);
    east = Math.max(east, lon);
    north = Math.max(north, lat);
  };

  try {
    for (const feature of parsed.features) {
      if (!isRecord(feature) || feature.type !== "Feature" || !("geometry" in feature)) {
        return { ok: false, reason: "invalid-geometry" };
      }
      if (!validateGeometry(feature.geometry, addPosition)) return { ok: false, reason: "invalid-geometry" };
    }
  } catch {
    return { ok: false, reason: "invalid-geometry" };
  }

  if (coordinateCount === 0) return { ok: false, reason: "no-coordinates" };
  return {
    ok: true,
    data: parsed as unknown as FeatureCollection,
    featureCount: parsed.features.length,
    bounds: { west, south, east, north },
  };
}

export function geoBoundsCenter(bounds: GeoBounds): GeoCoordinate {
  return { lat: (bounds.south + bounds.north) / 2, lon: (bounds.west + bounds.east) / 2 };
}
