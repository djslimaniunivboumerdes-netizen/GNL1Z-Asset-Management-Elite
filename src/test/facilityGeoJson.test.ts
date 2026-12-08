import { describe, expect, it } from "vitest";
import facilityText from "@/data/gnl1z_facility.geojson?raw";
import {
  GNL1Z_FACILITY_FEATURES,
  GNL1Z_FACILITY_GEOJSON,
  parseFacilityGeoJson,
} from "@/lib/facilityGeoJson";

describe("western GL1Z extrusion GeoJSON", () => {
  it("loads the 55-feature package with the required schema and geometry types", () => {
    expect(GNL1Z_FACILITY_FEATURES).toHaveLength(55);
    expect(GNL1Z_FACILITY_FEATURES.filter((feature) => feature.geometry?.type === "Polygon")).toHaveLength(44);
    expect(GNL1Z_FACILITY_FEATURES.filter((feature) => feature.geometry?.type === "Point")).toHaveLength(11);
    expect(GNL1Z_FACILITY_GEOJSON.features.some((feature) => feature.properties.asset_id === "GL1Z-BOUNDARY")).toBe(true);

    const ids = GNL1Z_FACILITY_FEATURES.map(({ properties }) => properties.asset_id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const { properties, geometry } of GNL1Z_FACILITY_FEATURES) {
      expect(properties.asset_id).toBeTruthy();
      expect(properties.name).toBeTruthy();
      expect(properties.category).toBeTruthy();
      expect(properties.train_or_area).toBeTruthy();
      expect(properties.sheet_ref).toBeTruthy();
      expect(properties.color).toMatch(/^#[\da-f]{6}$/i);
      expect(["extrusion", "point", "piperack", "boundary"]).toContain(properties.render_type);
      expect(Number.isFinite(properties.height_m)).toBe(true);
      expect(Number.isFinite(properties.min_height_m)).toBe(true);
      expect(geometry).not.toBeNull();
      if (geometry?.type === "Polygon") {
        for (const ring of geometry.coordinates) expect(ring[0]).toEqual(ring[ring.length - 1]);
      }
      expect(JSON.stringify(properties)).not.toMatch(/GL\s*[-_]?\s*2Z/i);
    }
  });

  it("parses the package and rejects duplicate IDs", () => {
    expect(parseFacilityGeoJson(facilityText).features).toHaveLength(55);
    const first = structuredClone(GNL1Z_FACILITY_FEATURES[0]);
    const duplicate = structuredClone(GNL1Z_FACILITY_FEATURES[1]);
    duplicate.properties.asset_id = first.properties.asset_id;
    expect(() => parseFacilityGeoJson(JSON.stringify({ type: "FeatureCollection", features: [first, duplicate] })))
      .toThrow(/duplicate asset_id/i);
  });

  it("rejects missing fields, invalid WGS 84 coordinates and unclosed polygon rings", () => {
    const missing = structuredClone(GNL1Z_FACILITY_FEATURES[1]);
    missing.properties.train_or_area = "";
    expect(() => parseFacilityGeoJson(JSON.stringify({ type: "FeatureCollection", features: [missing] })))
      .toThrow(/train_or_area/i);

    const invalidPoint = structuredClone(GNL1Z_FACILITY_FEATURES.find((feature) => feature.geometry?.type === "Point")!);
    invalidPoint.geometry = { type: "Point", coordinates: [181, 35.8] };
    expect(() => parseFacilityGeoJson(JSON.stringify({ type: "FeatureCollection", features: [invalidPoint] })))
      .toThrow(/WGS 84|geometry validation failed/i);

    const openPolygon = structuredClone(GNL1Z_FACILITY_FEATURES.find((feature) => feature.geometry?.type === "Polygon")!);
    if (openPolygon.geometry?.type === "Polygon") openPolygon.geometry.coordinates[0][0] = [-0.27, 35.8];
    expect(() => parseFacilityGeoJson(JSON.stringify({ type: "FeatureCollection", features: [openPolygon] })))
      .toThrow(/ring must be closed/i);
  });

  it("rejects GL2Z references and geometries outside the authoritative land boundary", () => {
    const outside = structuredClone(GNL1Z_FACILITY_GEOJSON);
    const point = outside.features.find((feature) => feature.geometry?.type === "Point");
    expect(point?.geometry?.type).toBe("Point");
    if (point?.geometry?.type === "Point") point.geometry.coordinates = [0, 0];
    expect(() => parseFacilityGeoJson(JSON.stringify(outside))).toThrow(/extends outside/i);

    const gl2z = structuredClone(GNL1Z_FACILITY_FEATURES[1]);
    gl2z.properties.name = "GL2Z asset outside western GL1Z scope";
    expect(() => parseFacilityGeoJson(JSON.stringify({ type: "FeatureCollection", features: [gl2z] })))
      .toThrow(/GL2Z.*excluded/i);
  });
});
