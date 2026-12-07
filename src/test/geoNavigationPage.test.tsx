import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/contexts/I18nContext";
import { MAX_SURVEY_GEOJSON_BYTES } from "@/lib/surveyGeoJson";

interface MapStub {
  handlers: Record<string, (event?: unknown) => void>;
  center: [number, number];
  zoom: number;
  terrain: unknown;
  controls: unknown[];
  layers: Set<string>;
  sources: Map<string, unknown>;
  removed: boolean;
}

const mapStubs = vi.hoisted(() => ({ instances: [] as MapStub[] }));

vi.mock("maplibre-gl", () => {
  class FakeMap {
    handlers: Record<string, (event?: unknown) => void> = {};
    center: [number, number] = [-0.266063, 35.807734];
    zoom = 15.21;
    terrain: unknown = null;
    controls: unknown[] = [];
    layers = new Set<string>();
    sources = new Map<string, unknown>();
    removed = false;
    constructor() {
      mapStubs.instances.push(this as unknown as MapStub);
    }
    on(name: string, handler: (event?: unknown) => void) {
      this.handlers[name] = handler;
      if (name === "load") handler();
      return this;
    }
    addControl(control: unknown) { this.controls.push(control); return this; }
    setTerrain(terrain: unknown) { this.terrain = terrain; return this; }
    getLayer(id: string) { return this.layers.has(id) ? { id } : undefined; }
    removeLayer(id: string) { this.layers.delete(id); return this; }
    getSource(id: string) { return this.sources.get(id); }
    removeSource(id: string) { this.sources.delete(id); return this; }
    addSource(id: string, source: unknown) { this.sources.set(id, source); return this; }
    addLayer(layer: { id: string }) { this.layers.add(layer.id); return this; }
    queryRenderedFeatures() { return [{ properties: { tag: "X01-E-501" } }]; }
    fitBounds() { return this; }
    getCenter() { return { lng: this.center[0], lat: this.center[1] }; }
    getZoom() { return this.zoom; }
    flyTo(options: { center: [number, number]; zoom?: number }) {
      this.center = options.center;
      if (options.zoom !== undefined) this.zoom = options.zoom;
      this.handlers.moveend?.();
    }
    easeTo() { return this; }
    zoomTo(zoom: number) { this.zoom = zoom; this.handlers.moveend?.(); return this; }
    remove() { this.removed = true; }
  }
  class FakeMarker {
    element: HTMLElement;
    removed = false;
    constructor(options: { element: HTMLElement }) { this.element = options.element; }
    setLngLat() { return this; }
    addTo() { return this; }
    getElement() { return this.element; }
    remove() { this.removed = true; }
  }
  class FakeAttributionControl {}
  return { Map: FakeMap, Marker: FakeMarker, AttributionControl: FakeAttributionControl };
});

import GeoNavigation from "@/pages/GeoNavigation";

function renderPage(path = "/geo") {
  return render(<MemoryRouter initialEntries={[path]}><I18nProvider><GeoNavigation /></I18nProvider></MemoryRouter>);
}

beforeEach(() => { mapStubs.instances.length = 0; });

describe("Geo Navigation page", () => {
  it("shows the supplied reference point and clearly denies survey-grade status", () => {
    renderPage();
    expect(screen.getByRole("heading", { name: /GNL1Z · Arzew/i })).toBeInTheDocument();
    expect(screen.getAllByText("35.807734, -0.266063").length).toBeGreaterThan(0);
    expect(screen.getByText(/not a surveyed boundary, entrance, building or equipment location/i)).toBeInTheDocument();
    expect(screen.getByText(/Six decimal places describe coordinate resolution, not positional accuracy/i)).toBeInTheDocument();
  });

  it("rejects invalid coordinate searches", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByRole("textbox", { name: /Search latitude and longitude/i }), "91, 0");
    await user.click(screen.getByRole("button", { name: "Go" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/Enter decimal degrees/i);
  });

  it("pins a valid searched coordinate without describing it as an asset", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByRole("textbox", { name: /Search latitude and longitude/i }), "35.800001, -0.250002");
    await user.click(screen.getByRole("button", { name: "Go" }));
    expect(screen.getByText("35.800001, -0.250002")).toBeInTheDocument();
    expect(screen.getByText(/not matched to an asset register/i)).toBeInTheDocument();
  });

  it("supports a map-click pin and the regional terrain toggle", () => {
    renderPage();
    const map = mapStubs.instances[0];
    act(() => map.handlers.click({ lngLat: { lat: 35.81, lng: -0.25 } }));
    expect(screen.getByText("35.810000, -0.250000")).toBeInTheDocument();

    const terrainButton = screen.getByRole("button", { name: /Turn 3D terrain on/i });
    fireEvent.click(terrainButton);
    expect(screen.getByRole("button", { name: /Turn 3D terrain off/i })).toHaveAttribute("aria-pressed", "true");
    expect(map.terrain).toEqual({ source: "terrain", exaggeration: 1.15 });
  });

  it("honours deep-linked view and temporary pin coordinates", () => {
    renderPage("/geo?lat=35.8&lon=-0.2&zoom=16&pinLat=35.81&pinLon=-0.21&terrain=1");
    expect(screen.getByText("35.810000, -0.210000")).toBeInTheDocument();
    expect(mapStubs.instances[0].terrain).toEqual({ source: "terrain", exaggeration: 1.15 });
  });

  it("rejects a local GIS file above the size limit without reading it", async () => {
    const user = userEvent.setup();
    renderPage();
    const file = new File(["{}"], "large.geojson", { type: "application/geo+json" });
    Object.defineProperty(file, "size", { value: MAX_SURVEY_GEOJSON_BYTES + 1 });
    await user.upload(screen.getByLabelText(/Load RFC 7946 GeoJSON/i), file);
    expect(screen.getByRole("alert")).toHaveTextContent(/larger than the 10 MB local limit/i);
  });

  it("renders a local GeoJSON layer in-browser and shows its feature properties", async () => {
    const user = userEvent.setup();
    renderPage();
    const data = JSON.stringify({
      type: "FeatureCollection",
      features: [{ type: "Feature", properties: { tag: "X01-E-501" }, geometry: { type: "Point", coordinates: [-0.25, 35.81] } }],
    });
    const file = new File([data], "survey.geojson", { type: "application/geo+json" });
    Object.defineProperty(file, "text", { value: vi.fn().mockResolvedValue(data) });
    await user.upload(screen.getByLabelText(/Load RFC 7946 GeoJSON/i), file);
    await waitFor(() => expect(screen.getByText(/features · local only/i)).toBeInTheDocument());

    const map = mapStubs.instances[0];
    expect(map.sources.has("local-survey")).toBe(true);
    act(() => map.handlers.click({ point: { x: 1, y: 1 }, lngLat: { lat: 35.81, lng: -0.25 } }));
    expect(screen.getByText("X01-E-501")).toBeInTheDocument();
    expect(screen.getByText(/not matched to the asset register/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Remove" }));
    expect(map.sources.has("local-survey")).toBe(false);
    expect(map.layers.size).toBe(0);
  });
});
