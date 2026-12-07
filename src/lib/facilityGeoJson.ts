import type { Feature, FeatureCollection, Geometry } from "geojson";
import facilityGeoJsonText from "@/data/gnl1z_facility.geojson?raw";
import { parseSurveyGeoJson } from "@/lib/surveyGeoJson";

export const FACILITY_CATEGORIES = [
  "liquefaction",
  "storage",
  "utilities",
  "piping",
  "marine_jetty",
  "admin_safety",
] as const;

export type FacilityCategory = (typeof FACILITY_CATEGORIES)[number];
export type FacilityHeightSource = "placeholder" | "drawing_verified";
export type FacilityIntegrityStatus = "unknown" | "acceptable" | "monitor" | "repair_required" | "critical";

export interface FacilityAssetProperties {
  asset_id: string;
  name: string;
  category: FacilityCategory;
  sheet_ref: string;
  height_m: number;
  height_source: FacilityHeightSource;
  notes: string;
  location_source: string;
  location_status: string;
  identity_status: string;
  register_verification: string;
  geometry_source?: string | null;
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
  "sheet_ref",
  "notes",
  "location_source",
  "location_status",
  "identity_status",
  "register_verification",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Validate both RFC 7946 geometry and the digital-twin audit fields. */
export function parseFacilityGeoJson(text: string): FacilityAssetCollection {
  const root = JSON.parse(text) as unknown;
  if (!isRecord(root) || root.type !== "FeatureCollection" || !Array.isArray(root.features)) {
    throw new Error("Facility data must be a GeoJSON FeatureCollection.");
  }
  if (root.features.length === 0) throw new Error("Facility data must contain at least one feature.");

  // `null` geometry is intentional in the starter and remains valid while
  // digitization is pending. Any non-null geometry is fully checked as RFC 7946.
  const validated = parseSurveyGeoJson(text);
  if (validated.ok === false && validated.reason !== "no-coordinates") {
    throw new Error(`Facility GeoJSON geometry validation failed: ${validated.reason}`);
  }

  const seenAssetIds = new Set<string>();
  for (const [index, feature] of root.features.entries()) {
    if (!isRecord(feature) || !isRecord(feature.properties)) {
      throw new Error(`Facility feature ${index + 1} has no properties object.`);
    }
    const properties = feature.properties;
    for (const key of REQUIRED_STRING_PROPERTIES) {
      if (typeof properties[key] !== "string" || properties[key].trim() === "") {
        throw new Error(`Facility feature ${index + 1} is missing ${key}.`);
      }
    }
    const assetId = properties.asset_id as string;
    if (seenAssetIds.has(assetId)) throw new Error(`Facility data contains duplicate asset_id ${assetId}.`);
    seenAssetIds.add(assetId);
    if (!FACILITY_CATEGORIES.includes(properties.category as FacilityCategory)) {
      throw new Error(`Facility feature ${index + 1} has an unsupported category.`);
    }
    if (typeof properties.height_m !== "number" || !Number.isFinite(properties.height_m) || properties.height_m < 0) {
      throw new Error(`Facility feature ${index + 1} must have a non-negative numeric height_m.`);
    }
    if (properties.height_source !== "placeholder" && properties.height_source !== "drawing_verified") {
      throw new Error(`Facility feature ${index + 1} has an unsupported height_source.`);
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
    [properties.asset_id, properties.name, properties.category, properties.sheet_ref, properties.notes]
      .some((value) => value.toLocaleLowerCase().includes(normalized)),
  ).slice(0, 8);
}
