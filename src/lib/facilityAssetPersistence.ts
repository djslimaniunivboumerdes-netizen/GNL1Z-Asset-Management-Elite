import type { Geometry } from "geojson";
import { isSupabaseConfigured, supabase } from "@/integrations/supabase/client";
import type { Json, Tables } from "@/integrations/supabase/types";
import {
  type FacilityAssetCollection,
  type FacilityAssetFeature,
  type FacilityAssetProperties,
  type FacilityIntegrityStatus,
} from "@/lib/facilityGeoJson";
import { parseSurveyGeoJson } from "@/lib/surveyGeoJson";

export type FacilityAssetRecord = Tables<"facility_assets">["Row"];
export type FacilityInspectionNote = Tables<"facility_inspection_notes">["Row"];

export interface FacilityAuditUpdate {
  integrity_status: FacilityIntegrityStatus;
  integrity_notes: string;
  user_metadata: Record<string, unknown>;
}

function jsonObject(value: Json | null): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function validGeometry(feature: FacilityAssetFeature, geometry: Json | null): Geometry | null {
  if (geometry === null || typeof geometry !== "object" || Array.isArray(geometry)) return null;
  try {
    const parsed = parseSurveyGeoJson(JSON.stringify({
      type: "FeatureCollection",
      features: [{ ...feature, geometry }],
    }));
    if (!parsed.ok) return null;
    return parsed.data.features[0]?.geometry ?? null;
  } catch {
    return null;
  }
}

/** Merge remote rows by stable asset ID without discarding the bundled/offline source. */
export function mergeFacilityAssetRecords(
  base: FacilityAssetCollection,
  records: FacilityAssetRecord[],
): FacilityAssetCollection {
  const byId = new Map(records.map((record) => [record.asset_id, record]));
  const features = base.features.map((feature) => {
    const properties = feature.properties as FacilityAssetProperties;
    const record = byId.get(properties.asset_id);
    if (!record) return feature;

    const remoteGeometry = validGeometry(feature, record.geometry);
    const dimensions = jsonObject(record.dimensions);
    const userMetadata = jsonObject(record.user_metadata);
    const remoteHeight = record.height_m;
    const remoteHeightSource = record.height_source;
    const nextProperties: FacilityAssetProperties = {
      ...properties,
      name: record.name || properties.name,
      category: record.category as FacilityAssetProperties["category"],
      sheet_ref: record.sheet_ref || properties.sheet_ref,
      height_m: typeof remoteHeight === "number" ? remoteHeight : properties.height_m,
      height_source: remoteHeightSource === "drawing_verified" ? "drawing_verified" : "placeholder",
      capacity_value: record.capacity_value,
      capacity_unit: record.capacity_unit,
      service_description: record.service_description,
      dimensions,
      geometry_source: remoteGeometry ? record.geometry_source : properties.geometry_source ?? null,
      integrity_status: record.integrity_status as FacilityIntegrityStatus,
      integrity_notes: record.integrity_notes,
      user_metadata: userMetadata,
    };
    return {
      ...feature,
      geometry: remoteGeometry ?? feature.geometry,
      properties: nextProperties,
    };
  });
  return { ...base, features };
}

export async function fetchFacilityAssetRecords(): Promise<FacilityAssetRecord[]> {
  if (!isSupabaseConfigured) throw new Error("Supabase is not configured; local facility data remains available.");
  const { data, error } = await supabase
    .from("facility_assets")
    .select("*")
    .order("asset_id", { ascending: true });
  if (error) throw error;
  return data ?? [];
}

export async function updateFacilityAssetAudit(
  assetId: string,
  update: FacilityAuditUpdate,
): Promise<FacilityAssetRecord> {
  if (!isSupabaseConfigured) throw new Error("Supabase is not configured; this edit can only remain in the local session.");
  const { data, error } = await supabase
    .from("facility_assets")
    .update({
      integrity_status: update.integrity_status,
      integrity_notes: update.integrity_notes,
      user_metadata: update.user_metadata as Json,
    })
    .eq("asset_id", assetId)
    .select("*")
    .single();
  if (error) throw error;
  return data;
}

export async function fetchFacilityInspectionNotes(assetId: string): Promise<FacilityInspectionNote[]> {
  if (!isSupabaseConfigured) return [];
  const { data, error } = await supabase
    .from("facility_inspection_notes")
    .select("*")
    .eq("asset_id", assetId)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw error;
  return data ?? [];
}

export async function addFacilityInspectionNote(
  assetId: string,
  note: string,
  status: FacilityIntegrityStatus,
): Promise<FacilityInspectionNote> {
  if (!isSupabaseConfigured) throw new Error("Supabase is not configured; this note can only remain in the local session.");
  const { data, error } = await supabase
    .from("facility_inspection_notes")
    .insert({ asset_id: assetId, note: note.trim(), integrity_status: status })
    .select("*")
    .single();
  if (error) throw error;
  return data;
}
