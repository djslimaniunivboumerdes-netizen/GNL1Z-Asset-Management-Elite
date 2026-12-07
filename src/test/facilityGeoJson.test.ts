import { describe, expect, it } from "vitest";
import facilityText from "@/data/gnl1z_facility.geojson?raw";
import {
  GNL1Z_FACILITY_FEATURES,
  GNL1Z_FACILITY_GEOJSON,
  parseFacilityGeoJson,
} from "@/lib/facilityGeoJson";

describe("GNL1Z facility GeoJSON", () => {
  it("ships candidate audit attributes without inventing asset geometry", () => {
    expect(GNL1Z_FACILITY_FEATURES).toHaveLength(108);
    expect(GNL1Z_FACILITY_FEATURES.every((feature) => feature.geometry === null)).toBe(true);
    expect(GNL1Z_FACILITY_GEOJSON.metadata.data_status).toMatch(/no facility geometry/i);
    for (const { properties } of GNL1Z_FACILITY_FEATURES) {
      expect(properties.asset_id).toBeTruthy();
      expect(properties.name).toBeTruthy();
      expect(properties.category).toBeTruthy();
      expect(properties.sheet_ref).toBeTruthy();
      expect(typeof properties.height_m).toBe("number");
      expect(["placeholder", "drawing_verified"]).toContain(properties.height_source);
      expect(properties.notes).toBeTruthy();
      expect(properties.identity_status).toMatch(/preliminary_candidate/i);
      expect(properties.register_verification).toMatch(/pending/i);
    }
  });

  it("accepts null geometry in a pre-digitization starter", () => {
    const parsed = parseFacilityGeoJson(facilityText);
    expect(parsed.features.every((feature) => feature.geometry === null)).toBe(true);
  });

  it("rejects duplicate asset IDs in uploaded facility layers", () => {
    const first = structuredClone(GNL1Z_FACILITY_FEATURES[0]);
    const duplicate = structuredClone(GNL1Z_FACILITY_FEATURES[1]);
    duplicate.properties.asset_id = first.properties.asset_id;
    expect(() => parseFacilityGeoJson(JSON.stringify({ type: "FeatureCollection", features: [first, duplicate] })))
      .toThrow(/duplicate asset_id/i);
  });

  it("accepts valid WGS 84 geometry and rejects invalid coordinates or missing audit fields", () => {
    const feature = structuredClone(GNL1Z_FACILITY_FEATURES[0]);
    feature.geometry = { type: "Point", coordinates: [-0.266063, 35.807734] };
    const valid = { type: "FeatureCollection", features: [feature] };
    expect(parseFacilityGeoJson(JSON.stringify(valid)).features[0].geometry?.type).toBe("Point");

    feature.geometry = { type: "Point", coordinates: [181, 35.8] };
    expect(() => parseFacilityGeoJson(JSON.stringify({ ...valid, features: [feature] }))).toThrow(/geometry validation failed/i);

    const missingProperty = structuredClone(GNL1Z_FACILITY_FEATURES[0]);
    delete (missingProperty.properties as Partial<typeof missingProperty.properties>).sheet_ref;
    expect(() => parseFacilityGeoJson(JSON.stringify({ type: "FeatureCollection", features: [missingProperty] }))).toThrow(/sheet_ref/i);
  });
});
