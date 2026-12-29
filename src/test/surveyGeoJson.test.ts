import { describe, expect, it } from "vitest";
import {
  MAX_SURVEY_GEOJSON_FEATURES,
  geoBoundsCenter,
  parseSurveyGeoJson,
} from "@/lib/surveyGeoJson";

const featureCollection = (features: unknown[], extra: Record<string, unknown> = {}) => JSON.stringify({ type: "FeatureCollection", features, ...extra });

const pointFeature = (coordinates: unknown, properties: Record<string, unknown> = {}) => ({
  type: "Feature",
  properties,
  geometry: { type: "Point", coordinates },
});

describe("local survey GeoJSON validation", () => {
  it("accepts RFC 7946 WGS 84 point, line, and polygon features and computes their bounds", () => {
    const result = parseSurveyGeoJson(featureCollection([
      pointFeature([-0.27, 35.80], { tag: "X01-E-501" }),
      { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: [[-0.26, 35.82], [-0.25, 35.81]] } },
      { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [[[-0.28, 35.79], [-0.27, 35.79], [-0.27, 35.80], [-0.28, 35.79]]] } },
    ]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.featureCount).toBe(3);
    expect(result.bounds).toEqual({ west: -0.28, south: 35.79, east: -0.25, north: 35.82 });
    expect(geoBoundsCenter(result.bounds)).toEqual({ lon: -0.265, lat: 35.805 });
  });

  it("allows null geometries alongside real geometry without using their properties as coordinates", () => {
    const result = parseSurveyGeoJson(featureCollection([
      { type: "Feature", properties: { note: "lat 91 lon 300" }, geometry: null },
      pointFeature([0, 0]),
    ]));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.bounds).toEqual({ west: 0, south: 0, east: 0, north: 0 });
  });

  it.each([
    ["not json", "invalid-json"],
    ["{\"type\":\"Feature\"}", "not-feature-collection"],
    [featureCollection([pointFeature([-0.2, 35.8])], { crs: { type: "name", properties: { name: "EPSG:3857" } } }), "unsupported-crs"],
    [featureCollection([pointFeature([181, 35.8])]), "invalid-geometry"],
    [featureCollection([pointFeature([-0.2, 91])]), "invalid-geometry"],
    [featureCollection([{ type: "Feature", properties: {}, geometry: { type: "UnknownGeometry", coordinates: [0, 0] } }]), "invalid-geometry"],
    [featureCollection([{ type: "Feature", properties: {}, geometry: null }]), "no-coordinates"],
  ] as const)("rejects unsafe or unsupported GeoJSON (%s)", (input, reason) => {
    expect(parseSurveyGeoJson(input)).toEqual({ ok: false, reason });
  });

  it("rejects a feature collection above the documented feature cap", () => {
    const tooMany = Array.from({ length: MAX_SURVEY_GEOJSON_FEATURES + 1 }, () => pointFeature([0, 0]));
    expect(parseSurveyGeoJson(featureCollection(tooMany))).toEqual({ ok: false, reason: "too-many-features" });
  });
});
