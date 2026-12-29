import { describe, expect, it } from "vitest";
import { GNL1Z_FACILITY_GEOJSON } from "@/lib/facilityGeoJson";
import { mergeFacilityAssetRecords, type FacilityAssetRecord } from "@/lib/facilityAssetPersistence";
import type { Json } from "@/integrations/supabase/types";

function record(overrides: Partial<FacilityAssetRecord> = {}): FacilityAssetRecord {
  const feature = GNL1Z_FACILITY_GEOJSON.features.find((item) => item.properties.asset_id === "810-I-901");
  if (!feature) throw new Error("Test asset is missing from the local starter");
  return {
    asset_id: "810-I-901",
    name: feature.properties.name,
    category: feature.properties.category,
    sheet_ref: feature.properties.sheet_ref,
    height_m: feature.properties.height_m,
    height_source: feature.properties.height_source ?? "placeholder",
    capacity_value: null,
    capacity_unit: null,
    service_description: null,
    dimensions: { height_m: 24, height_source: "placeholder" },
    geometry: { type: "Point", coordinates: [-0.275, 35.816] },
    geometry_source: "cad_affine_derived",
    source_properties: feature.properties as unknown as Json,
    integrity_status: "monitor",
    integrity_notes: "Monitor shell coating at next inspection.",
    user_metadata: { work_order: "WO-123" },
    created_at: "2026-10-29T00:00:00Z",
    updated_at: "2026-10-29T01:00:00Z",
    updated_by: null,
    ...overrides,
  };
}

describe("facility asset persistence merge", () => {
  it("overlays matching Supabase metadata while preserving unmatched offline features", () => {
    const merged = mergeFacilityAssetRecords(GNL1Z_FACILITY_GEOJSON, [record()]);
    const tank = merged.features.find((feature) => feature.properties.asset_id === "810-I-901");
    const flare = merged.features.find((feature) => feature.properties.asset_id === "070-D-204");
    const bundledFlare = GNL1Z_FACILITY_GEOJSON.features.find((feature) => feature.properties.asset_id === "070-D-204");
    expect(tank?.geometry?.type).toBe("Point");
    expect(tank?.properties.integrity_status).toBe("monitor");
    expect(tank?.properties.integrity_notes).toContain("coating");
    expect(tank?.properties.user_metadata).toEqual({ work_order: "WO-123" });
    expect(tank?.properties.geometry_source).toBe("cad_affine_derived");
    expect(tank?.properties.height_source).toBe("placeholder");
    expect(flare).toEqual(bundledFlare);
  });

  it("ignores invalid server geometry and preserves the local CAD estimate", () => {
    const bundledTank = GNL1Z_FACILITY_GEOJSON.features.find((feature) => feature.properties.asset_id === "810-I-901");
    const merged = mergeFacilityAssetRecords(GNL1Z_FACILITY_GEOJSON, [
      record({ geometry: { type: "Point", coordinates: [999, 35.8] } as unknown as Json }),
    ]);
    const tank = merged.features.find((feature) => feature.properties.asset_id === "810-I-901");
    expect(tank?.geometry).toEqual(bundledTank?.geometry);
    expect(tank?.properties.geometry_source).toBeNull();

    const emptyGeometry = mergeFacilityAssetRecords(GNL1Z_FACILITY_GEOJSON, [
      record({ geometry: { type: "GeometryCollection", geometries: [] } as unknown as Json }),
    ]);
    expect(emptyGeometry.features.find((feature) => feature.properties.asset_id === "810-I-901")?.geometry)
      .toEqual(bundledTank?.geometry);
  });

  it("preserves local geometry when the remote row has no geometry", () => {
    const withLocalPoint = {
      ...GNL1Z_FACILITY_GEOJSON,
      features: GNL1Z_FACILITY_GEOJSON.features.map((feature) => feature.properties.asset_id === "810-I-901"
        ? { ...feature, geometry: { type: "Point" as const, coordinates: [-0.275, 35.816] as [number, number] } }
        : feature),
    };
    const merged = mergeFacilityAssetRecords(withLocalPoint, [record({ geometry: null })]);
    const tank = merged.features.find((feature) => feature.properties.asset_id === "810-I-901");
    expect(tank?.geometry).toEqual({ type: "Point", coordinates: [-0.275, 35.816] });
  });
});
