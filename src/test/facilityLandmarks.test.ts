import { describe, expect, it } from "vitest";
import {
  facilityGeometryAnchor,
  getFacilityLandmarkDescriptors,
} from "@/components/geo/FacilityLandmarksLayer";
import { GNL1Z_FACILITY_FEATURES } from "@/lib/facilityGeoJson";
import type { FacilityAssetFeature, FacilityAssetProperties } from "@/lib/facilityGeoJson";

function feature(assetId: string, geometry: FacilityAssetFeature["geometry"]): FacilityAssetFeature {
  const properties: FacilityAssetProperties = {
    asset_id: assetId,
    name: assetId,
    category: "Test Equipment",
    train_or_area: "Test Area",
    height_m: 24,
    min_height_m: 0,
    sheet_ref: "30-1 Rev 7",
    color: "#0284c7",
    render_type: geometry?.type === "Point" ? "point" : "extrusion",
    height_source: "placeholder",
  };
  return { type: "Feature", id: assetId, geometry, properties };
}

describe("facility geometry anchors", () => {
  it("does not use a map-view reference for null geometry", () => {
    expect(facilityGeometryAnchor(feature("TEST-1", null))).toBeNull();
    expect(getFacilityLandmarkDescriptors([feature("TEST-1", null)])).toEqual([]);
  });

  it("derives an anchor from an explicit polygon footprint", () => {
    const asset = feature("TEST-POLYGON", {
      type: "Polygon",
      coordinates: [[[-0.276, 35.815], [-0.275, 35.815], [-0.275, 35.816], [-0.276, 35.816], [-0.276, 35.815]]],
    });
    expect(facilityGeometryAnchor(asset)?.[0]).toBeCloseTo(-0.2755, 5);
    expect(facilityGeometryAnchor(asset)?.[1]).toBeCloseTo(35.8155, 5);
  });

  it("uses the supplied feature geometry for anchors and keeps the GL1Z boundary feature", () => {
    expect(GNL1Z_FACILITY_FEATURES).toHaveLength(55);
    const tank = GNL1Z_FACILITY_FEATURES.find((item) => item.properties.asset_id === "810-I-901");
    expect(tank?.geometry?.type).toBe("Polygon");
    const anchor = tank ? facilityGeometryAnchor(tank) : null;
    expect(anchor).not.toBeNull();
    expect(anchor?.[0]).not.toBe(-0.266063);

    const boundary = GNL1Z_FACILITY_FEATURES.find((item) => item.properties.asset_id === "GL1Z-BOUNDARY");
    expect(boundary?.properties.render_type).toBe("boundary");
    expect(facilityGeometryAnchor(boundary!)).not.toBeNull();
  });
});
