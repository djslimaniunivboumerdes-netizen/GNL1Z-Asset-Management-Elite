import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_GEO_BEARING,
  DEFAULT_GEO_PITCH,
  DEFAULT_GEO_ZOOM,
  GNL1Z_REFERENCE_POINT,
  MAX_GEO_PITCH,
  MAX_GEO_ZOOM,
  MIN_GEO_PITCH,
  MIN_GEO_ZOOM,
  formatCoordinatePair,
  geoLibreUrl,
  geoViewQuery,
  isValidCoordinate,
  mapViewFromParams,
  openStreetMapUrl,
  parseCoordinateInput,
  selectedPointFromParams,
} from "@/lib/geoNavigation";

describe("geographic navigation coordinates", () => {
  it("uses only the location supplied in the GeoLibre reference URL", () => {
    expect(GNL1Z_REFERENCE_POINT).toEqual({ lat: 35.807734, lon: -0.266063 });
  });

  it.each([
    ["35.807734, -0.266063", { lat: 35.807734, lon: -0.266063 }],
    ["35.807734 -0.266063", { lat: 35.807734, lon: -0.266063 }],
    ["35.807734; -0.266063", { lat: 35.807734, lon: -0.266063 }],
    ["90, 180", { lat: 90, lon: 180 }],
    ["-90, -180", { lat: -90, lon: -180 }],
  ])("parses decimal coordinate input %s", (input, expected) => {
    expect(parseCoordinateInput(input)).toEqual(expected);
  });

  it.each(["", "35.8", "91, 0", "0, -181", "lat, lon", "35.8, -0.2, 1"]) (
    "rejects incomplete, malformed, or out-of-range coordinate input %s",
    (input) => expect(parseCoordinateInput(input)).toBeNull(),
  );

  it("validates latitude and longitude independently", () => {
    expect(isValidCoordinate({ lat: 35.8, lon: -0.26 })).toBe(true);
    expect(isValidCoordinate({ lat: 90.01, lon: -0.26 })).toBe(false);
    expect(isValidCoordinate({ lat: 35.8, lon: -180.01 })).toBe(false);
    expect(isValidCoordinate({ lat: Number.NaN, lon: 0 })).toBe(false);
  });

  it("opens on the supplied point and default zoom when the URL has no map view", () => {
    expect(mapViewFromParams(new URLSearchParams())).toEqual({
      ...GNL1Z_REFERENCE_POINT,
      zoom: DEFAULT_GEO_ZOOM,
      pitch: DEFAULT_GEO_PITCH,
      bearing: DEFAULT_GEO_BEARING,
    });
  });

  it("reads a shared view and clamps unsafe zoom values", () => {
    const view = mapViewFromParams(new URLSearchParams("lat=35.8&lon=-0.2&zoom=99&pitch=88&bearing=361&terrain=1"));
    expect(view).toEqual({ lat: 35.8, lon: -0.2, zoom: MAX_GEO_ZOOM, pitch: MAX_GEO_PITCH, bearing: 1 });
    expect(mapViewFromParams(new URLSearchParams("lat=91&lon=0&zoom=1")).zoom).toBe(MIN_GEO_ZOOM);
    expect(mapViewFromParams(new URLSearchParams("lat=91&lon=0")).lat).toBe(GNL1Z_REFERENCE_POINT.lat);
    expect(mapViewFromParams(new URLSearchParams("pitch=-4&bearing=-181")).pitch).toBe(MIN_GEO_PITCH);
    expect(mapViewFromParams(new URLSearchParams("pitch=-4&bearing=-181")).bearing).toBe(179);
    expect(mapViewFromParams(new URLSearchParams("zoom=")).zoom).toBe(DEFAULT_GEO_ZOOM);
  });

  it("does not accept a half-specified temporary pin", () => {
    expect(selectedPointFromParams(new URLSearchParams("pinLat=35.8"))).toBeNull();
    expect(selectedPointFromParams(new URLSearchParams("pinLat=35.8&pinLon=-0.2"))).toEqual({ lat: 35.8, lon: -0.2 });
  });

  it("keeps map sharing explicit and formats readable coordinates", () => {
    expect(formatCoordinatePair(GNL1Z_REFERENCE_POINT)).toBe("35.807734, -0.266063");
    expect(geoViewQuery({ lat: 35.807734, lon: -0.266063, zoom: 15.21, pitch: 54, bearing: -16 }, { lat: 35.8, lon: -0.2 }, "810-I-901", "X01-E-501"))
      .toBe("lat=35.807734&lon=-0.266063&zoom=15.21&pitch=54.0&bearing=-16.0&pinLat=35.800000&pinLon=-0.200000&asset=810-I-901&tag=X01-E-501");
  });

  it("builds external reference links from validated coordinates", () => {
    const geolibre = new URL(geoLibreUrl(GNL1Z_REFERENCE_POINT, 15.21));
    expect(geolibre.origin).toBe("https://web.geolibre.app");
    expect(geolibre.searchParams.get("lat")).toBe("35.807734");
    expect(geolibre.searchParams.get("lon")).toBe("-0.266063");
    expect(geolibre.searchParams.get("zoom")).toBe("15.21");
    expect(openStreetMapUrl(GNL1Z_REFERENCE_POINT, 15.21)).toContain("https://www.openstreetmap.org/?mlat=35.807734&mlon=-0.266063#map=15.21/35.807734/-0.266063");
  });

  it("allows only the optional satellite and street raster hosts, with no other tile providers", () => {
    const headers = readFileSync("public/_headers", "utf8");
    const policy = /^ {2}Content-Security-Policy: (.+)$/m.exec(headers)?.[1] ?? "";
    const page = readFileSync("src/components/geo/Gnl1zMap.tsx", "utf8");
    expect(policy).toContain("connect-src 'self'");
    expect(policy).toContain("https://tile.openstreetmap.org");
    expect(policy).toContain("https://server.arcgisonline.com");
    expect(policy).not.toContain("s3.amazonaws.com");
    expect(policy).not.toContain("cartocdn.com");
    expect(policy).not.toContain("opentopomap.org");
    expect(page).not.toContain("cartocdn.com");
    expect(page).not.toContain("opentopomap.org");
    expect(page).not.toContain("s3.amazonaws.com");
    expect(page).toContain("https://tile.openstreetmap.org/{z}/{x}/{y}.png");
    expect(page).toContain("World_Imagery/MapServer/tile/{z}/{y}/{x}");
    expect(page.match(/maxzoom: 19/g)).toHaveLength(2);
    expect(page).toContain('import "maplibre-gl/dist/maplibre-gl.css"');
    expect(policy).toContain("img-src 'self'");
  });
});
