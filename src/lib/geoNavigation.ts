export interface GeoCoordinate {
  lat: number;
  lon: number;
}

export interface GeoMapView extends GeoCoordinate {
  zoom: number;
  terrain3d: boolean;
}

/** User-supplied reference from the GeoLibre URL; not a surveyed site datum. */
export const GNL1Z_REFERENCE_POINT: Readonly<GeoCoordinate> = Object.freeze({
  lat: 35.807734,
  lon: -0.266063,
});

export const DEFAULT_GEO_ZOOM = 15.21;
export const MIN_GEO_ZOOM = 2;
export const MAX_GEO_ZOOM = 19;

export function isValidCoordinate(point: GeoCoordinate): boolean {
  return Number.isFinite(point.lat)
    && Number.isFinite(point.lon)
    && point.lat >= -90
    && point.lat <= 90
    && point.lon >= -180
    && point.lon <= 180;
}

/** Parses decimal degrees as `latitude, longitude` (comma, semicolon or space separated). */
export function parseCoordinateInput(value: string): GeoCoordinate | null {
  const parts = value.trim().split(/[;,\s]+/).filter(Boolean);
  if (parts.length !== 2) return null;
  const [lat, lon] = parts.map(Number);
  const point = { lat, lon };
  return isValidCoordinate(point) ? point : null;
}

function clampZoom(value: number): number {
  return Math.min(MAX_GEO_ZOOM, Math.max(MIN_GEO_ZOOM, value));
}

function parseOptionalCoordinate(params: URLSearchParams, latKey: string, lonKey: string): GeoCoordinate | null {
  const lat = params.get(latKey);
  const lon = params.get(lonKey);
  if (lat === null || lon === null) return null;
  return parseCoordinateInput(`${lat},${lon}`);
}

export function mapViewFromParams(params: URLSearchParams): GeoMapView {
  const center = parseOptionalCoordinate(params, "lat", "lon") ?? GNL1Z_REFERENCE_POINT;
  const rawZoom = params.get("zoom");
  const zoomValue = rawZoom?.trim() ? Number(rawZoom) : Number.NaN;
  const zoom = Number.isFinite(zoomValue) ? clampZoom(zoomValue) : DEFAULT_GEO_ZOOM;
  return { ...center, zoom, terrain3d: params.get("terrain") === "1" };
}

export function selectedPointFromParams(params: URLSearchParams): GeoCoordinate | null {
  return parseOptionalCoordinate(params, "pinLat", "pinLon");
}

/** Preserve useful coordinate precision without implying survey accuracy. */
export function formatCoordinate(value: number): string {
  return value.toFixed(6);
}

export function formatCoordinatePair(point: GeoCoordinate): string {
  return `${formatCoordinate(point.lat)}, ${formatCoordinate(point.lon)}`;
}

export function geoViewQuery(view: GeoMapView, pin?: GeoCoordinate | null): string {
  const params = new URLSearchParams();
  params.set("lat", formatCoordinate(view.lat));
  params.set("lon", formatCoordinate(view.lon));
  params.set("zoom", view.zoom.toFixed(2));
  if (view.terrain3d) params.set("terrain", "1");
  if (pin && isValidCoordinate(pin)) {
    params.set("pinLat", formatCoordinate(pin.lat));
    params.set("pinLon", formatCoordinate(pin.lon));
  }
  return params.toString();
}

export function geoLibreUrl(point: GeoCoordinate, zoom = DEFAULT_GEO_ZOOM): string {
  const url = new URL("https://web.geolibre.app/");
  url.searchParams.set("lat", formatCoordinate(point.lat));
  url.searchParams.set("lon", formatCoordinate(point.lon));
  url.searchParams.set("zoom", clampZoom(zoom).toFixed(2));
  return url.toString();
}

export function openStreetMapUrl(point: GeoCoordinate, zoom = DEFAULT_GEO_ZOOM): string {
  const safeZoom = clampZoom(zoom);
  return `https://www.openstreetmap.org/?mlat=${formatCoordinate(point.lat)}&mlon=${formatCoordinate(point.lon)}#map=${safeZoom.toFixed(2)}/${formatCoordinate(point.lat)}/${formatCoordinate(point.lon)}`;
}
