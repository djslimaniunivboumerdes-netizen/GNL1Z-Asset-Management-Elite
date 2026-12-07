import { describe, expect, it } from "vitest";
import {
  facilityGeometryAnchor,
  getFacilityLandmarkDescriptors,
} from "@/components/geo/FacilityLandmarksLayer";
import type { FacilityAssetFeature, FacilityAssetProperties } from "@/lib/facilityGeoJson";

function feature(
  assetId: string,
  geometry: FacilityAssetFeature["geometry"],
  heightSource: "placeholder" | "drawing_verified" = "placeholder",
): FacilityAssetFeature {
  const properties: FacilityAssetProperties = {
    asset_id: assetId,
    name: assetId,
    category: "storage",
    sheet_ref: "30-1 Rev 7",
    height_m: heightSource === "drawing_verified" ? 15 : 24,
    height_source: heightSource,
    notes: "test fixture",
    location_source: "test",
    location_status: "not_georeferenced",
    identity_status: "preliminary_candidate",
    register_verification: "pending",
  };
  return { type: "Feature", id: assetId, geometry, properties };
}

describe("procedural facility landmark anchors", () => {
  it("does not use the map-view reference for null geometry", () => {
    expect(facilityGeometryAnchor(feature("810-I-901", null))).toBeNull();
    expect(getFacilityLandmarkDescriptors([feature("810-I-901", null)])).toEqual([]);
  });

  it("derives a tank anchor from an explicit polygon footprint", () => {
    const tank = feature("810-I-901", {
      type: "Polygon",
      coordinates: [[[-0.2501, 35.8100], [-0.2499, 35.8100], [-0.2499, 35.8102], [-0.2501, 35.8102], [-0.2501, 35.8100]]],
    });
    expect(facilityGeometryAnchor(tank)?.[0]).toBeCloseTo(-0.25, 5);
    expect(facilityGeometryAnchor(tank)?.[1]).toBeCloseTo(35.8101, 5);
    expect(getFacilityLandmarkDescriptors([tank])).toEqual([
      expect.objectContaining({ assetId: "810-I-901", model: "lng_tank", heightSource: "placeholder" }),
    ]);
  });

  it("creates only the requested model types from geometry-backed features", () => {
    const point = (assetId: string, heightSource: "placeholder" | "drawing_verified" = "placeholder") =>
      feature(assetId, { type: "Point", coordinates: [-0.25, 35.81] }, heightSource);
    const candidates = [
      point("810-I-901"), point("810-I-902"), point("810-I-903"),
      point("070-D-204"),
      point("LIGHT-TOWER-01", "drawing_verified"),
      point("LIGHT-TOWER-02", "drawing_verified"),
      point("LIGHT-TOWER-03", "drawing_verified"),
      point("LIGHT-TOWER-04", "drawing_verified"),
      point("TRAIN-100"),
    ];
    const models = getFacilityLandmarkDescriptors(candidates);
    expect(models).toHaveLength(8);
    expect(models.filter((model) => model.model === "lng_tank")).toHaveLength(3);
    expect(models.filter((model) => model.model === "flare")).toHaveLength(1);
    expect(models.filter((model) => model.model === "lattice_tower")).toHaveLength(4);
    expect(models.filter((model) => model.model === "lattice_tower").every((model) => model.heightMeters === 15 && model.heightSource === "drawing_verified")).toBe(true);
  });
});
