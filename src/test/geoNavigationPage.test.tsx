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
  pitch: number;
  bearing: number;
  terrain: unknown;
  controls: unknown[];
  layers: Set<string>;
  layoutVisibility: Record<string, string>;
  sources: Map<string, unknown>;
  removed: boolean;
}

const mapStubs = vi.hoisted(() => ({ instances: [] as MapStub[] }));

vi.mock("maplibre-gl", () => {
  class FakeMap {
    handlers: Record<string, (event?: unknown) => void> = {};
    center: [number, number] = [-0.266063, 35.807734];
    zoom = 15.21;
    pitch = 54;
    bearing = -16;
    terrain: unknown = null;
    controls: unknown[] = [];
    layers = new Set<string>();
    layoutVisibility: Record<string, string> = {};
    sources = new Map<string, unknown>();
    removed = false;
    constructor(options?: { center?: [number, number]; zoom?: number; pitch?: number; bearing?: number }) {
      if (options?.center) this.center = options.center;
      if (options?.zoom !== undefined) this.zoom = options.zoom;
      if (options?.pitch !== undefined) this.pitch = options.pitch;
      if (options?.bearing !== undefined) this.bearing = options.bearing;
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
    addSource(id: string, source: unknown) {
      const mutableSource = id === "gnl1z-facility"
        ? { ...(source as Record<string, unknown>), setData: vi.fn() }
        : source;
      this.sources.set(id, mutableSource);
      return this;
    }
    addLayer(layer: { id: string }) { this.layers.add(layer.id); return this; }
    setLayoutProperty(id: string, property: string, value: string) {
      if (property === "visibility") this.layoutVisibility[id] = value;
      return this;
    }
    setFeatureState() { return this; }
    queryRenderedFeatures() { return [{ properties: { tag: "X01-E-501" } }]; }
    fitBounds(_bounds?: unknown, options?: { pitch?: number; bearing?: number }) {
      if (options?.pitch !== undefined) this.pitch = options.pitch;
      if (options?.bearing !== undefined) this.bearing = options.bearing;
      this.handlers.moveend?.();
      return this;
    }
    getCenter() { return { lng: this.center[0], lat: this.center[1] }; }
    getZoom() { return this.zoom; }
    getPitch() { return this.pitch; }
    getBearing() { return this.bearing; }
    flyTo(options: { center: [number, number]; zoom?: number; pitch?: number; bearing?: number }) {
      this.center = options.center;
      if (options.zoom !== undefined) this.zoom = options.zoom;
      if (options.pitch !== undefined) this.pitch = options.pitch;
      if (options.bearing !== undefined) this.bearing = options.bearing;
      this.handlers.moveend?.();
    }
    easeTo(options?: { pitch?: number; bearing?: number }) {
      if (options?.pitch !== undefined) this.pitch = options.pitch;
      if (options?.bearing !== undefined) this.bearing = options.bearing;
      this.handlers.moveend?.();
      return this;
    }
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
  return { Map: FakeMap, Marker: FakeMarker, AttributionControl: FakeAttributionControl, setWorkerUrl: vi.fn() };
});

import GeoNavigation from "@/pages/GeoNavigation";

function renderPage(path = "/geo") {
  return render(<MemoryRouter initialEntries={[path]}><I18nProvider><GeoNavigation /></I18nProvider></MemoryRouter>);
}

beforeEach(() => { mapStubs.instances.length = 0; });

describe("Geo Navigation page", () => {
  it("fills the viewport and keeps reference accuracy accessible inside the data panel", async () => {
    const user = userEvent.setup();
    renderPage();
    expect(screen.getByRole("heading", { name: /GNL1Z · Arzew/i })).toBeInTheDocument();
    expect(document.querySelector(".geo-page")).toHaveAttribute("data-map-layout", "dark");
    expect(screen.getByText(/Positions pending/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Map layouts and layers/i })).toHaveAttribute("aria-expanded", "false");

    await user.click(screen.getByRole("button", { name: /Map layouts and layers/i }));
    expect(screen.getAllByText(/35.807734, -0.266063/).length).toBeGreaterThan(0);
    await user.click(screen.getByText("Data tools & provenance"));
    await user.click(screen.getByText("Reference and accuracy"));
    expect(screen.getByText(/not a surveyed control point/i)).toBeInTheDocument();
    expect(screen.getByText(/coordinate resolution, not positional accuracy/i)).toBeInTheDocument();
  });

  it("rejects invalid coordinate searches", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByRole("searchbox", { name: /Search equipment, tags, services, areas or coordinates/i }), "91, 0");
    await user.click(screen.getByRole("button", { name: "Search map" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/Enter valid coordinates/i);
  });

  it("pins a valid searched coordinate without matching it to an asset", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByRole("searchbox", { name: /Search equipment, tags, services, areas or coordinates/i }), "35.800001, -0.250002");
    await user.click(screen.getByRole("button", { name: "Search map" }));
    expect(screen.getAllByText("35.800001, -0.250002").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /Remove pin/i })).toBeInTheDocument();
  });

  it("offers the satellite, dark-engineering, and blueprint layouts", async () => {
    const user = userEvent.setup();
    renderPage();
    const map = mapStubs.instances[0];
    await user.click(screen.getByRole("button", { name: /Map layouts and layers/i }));

    for (const style of ["Satellite imagery", "Dark engineering", "Blueprint / light"]) {
      expect(screen.getByRole("button", { name: style })).toBeInTheDocument();
    }
    expect(screen.getByRole("button", { name: "Dark engineering" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "Satellite imagery" }));
    expect(screen.getByRole("button", { name: "Satellite imagery" })).toHaveAttribute("aria-pressed", "true");
    expect(map.layoutVisibility["basemap-satellite"]).toBe("visible");
    expect(map.layoutVisibility["basemap-dark"]).toBe("none");
  });

  it("supports a map-click pin and the regional terrain toggle", () => {
    renderPage();
    const map = mapStubs.instances[0];
    act(() => map.handlers.click({ lngLat: { lat: 35.81, lng: -0.25 } }));
    expect(screen.getAllByText("35.810000, -0.250000").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    fireEvent.click(screen.getByRole("button", { name: /Map layouts and layers/i }));
    const terrainButton = screen.getByRole("button", { name: /Regional terrain relief/i });
    fireEvent.click(terrainButton);
    expect(terrainButton).toHaveAttribute("aria-pressed", "true");
    expect(map.terrain).toEqual({ source: "terrain", exaggeration: 1.15 });
  });

  it("honours deep-linked view and temporary pin coordinates", () => {
    renderPage("/geo?lat=35.8&lon=-0.2&zoom=16&pinLat=35.81&pinLon=-0.21&terrain=1");
    expect(screen.getAllByText("35.810000, -0.210000").length).toBeGreaterThan(0);
    expect(mapStubs.instances[0].terrain).toEqual({ source: "terrain", exaggeration: 1.15 });
  });

  it("rejects a local GIS file above the size limit without reading it", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name: /Map layouts and layers/i }));
    await user.click(screen.getByText("Data tools & provenance"));
    const file = new File(["{}"], "large.geojson", { type: "application/geo+json" });
    Object.defineProperty(file, "size", { value: MAX_SURVEY_GEOJSON_BYTES + 1 });
    await user.upload(screen.getByLabelText(/Load RFC 7946 GeoJSON/i), file);
    expect(screen.getByRole("alert")).toHaveTextContent(/larger than the 10 MB local limit/i);
  });

  it("renders a local GeoJSON layer in-browser and shows its feature properties", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name: /Map layouts and layers/i }));
    await user.click(screen.getByText("Data tools & provenance"));
    const data = JSON.stringify({
      type: "FeatureCollection",
      features: [{ type: "Feature", properties: { tag: "X01-E-501" }, geometry: { type: "Point", coordinates: [-0.25, 35.81] } }],
    });
    const file = new File([data], "survey.geojson", { type: "application/geo+json" });
    Object.defineProperty(file, "text", { value: vi.fn().mockResolvedValue(data) });
    await user.upload(screen.getByLabelText(/Load RFC 7946 GeoJSON/i), file);
    await waitFor(() => expect(screen.getByText(/survey\.geojson · 1 features/i)).toBeInTheDocument());

    const map = mapStubs.instances[0];
    expect(map.sources.has("local-survey")).toBe(true);
    act(() => map.handlers.click({ point: { x: 1, y: 1 }, lngLat: { lat: 35.81, lng: -0.25 } }));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.getByText(/tag: X01-E-501/i)).toBeInTheDocument();
    expect(screen.getByText(/not matched to the register/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Remove overlay" }));
    expect(map.sources.has("local-survey")).toBe(false);
    expect(map.layers.has("local-survey-fill")).toBe(false);
    expect(map.layoutVisibility["basemap-dark"]).toBe("visible");
  });

  it("keeps unresolved place results searchable without moving the map", async () => {
    const user = userEvent.setup();
    renderPage();
    const map = mapStubs.instances[0];
    expect(map.layers.has("gnl1z-structures-3d")).toBe(true);
    expect(map.layers.has("gnl1z-pipeways")).toBe(true);
    expect(map.layers.has("gnl1z-equipment-points")).toBe(true);
    expect(map.layers.has("gnl1z-cad-labels")).toBe(true);
    expect(map.sources.has("gnl1z-facility")).toBe(true);
    const source = map.sources.get("gnl1z-facility") as { data: { features: Array<{ geometry: unknown }> }; setData: ReturnType<typeof vi.fn> };
    expect(source.data.features.length).toBe(108);
    expect(source.data.features.every((feature) => feature.geometry === null)).toBe(true);
    expect(screen.getByText(/108 searchable places · positions not mapped/i)).toBeInTheDocument();

    const originalCenter = [...map.center];
    await user.type(screen.getByRole("searchbox", { name: /Search equipment, tags, services, areas or coordinates/i }), "810-I-901");
    await user.click(screen.getByRole("button", { name: /LNG Storage Tank 810-I-901/i }));
    expect(map.center).toEqual(originalCenter);
    expect(screen.getByRole("dialog", { name: /LNG Storage Tank 810-I-901/i })).toBeInTheDocument();
    expect(screen.getByText(/Location not digitized/i)).toBeInTheDocument();
    expect(screen.getByText(/This record has no verified map geometry/i)).toBeInTheDocument();
    await user.click(screen.getByText("Engineering provenance & audit"));
    expect(screen.getByText(/No asset geometry · digitization pending/i)).toBeInTheDocument();
    expect(screen.getByText(/Visual-only height placeholder — not an engineering value/i)).toBeInTheDocument();
    expect(screen.getByText(/DS-00-000-001 Rev 3 verification is pending/i)).toBeInTheDocument();
    expect(screen.getAllByText(/30-1 Rev 7/).length).toBeGreaterThan(0);
  });

  it("filters visible height records without filtering the place search", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole("button", { name: /Map layouts and layers/i }));
    await user.click(screen.getByText("Data tools & provenance"));
    const heightFilter = screen.getByRole("combobox", { name: /Filter assets by verified or placeholder height/i });
    fireEvent.change(heightFilter, { target: { value: "drawing_verified" } });
    await user.click(screen.getByRole("button", { name: /Map layouts and layers/i }));
    await user.type(screen.getByRole("searchbox", { name: /Search equipment, tags, services, areas or coordinates/i }), "LIGHT-TOWER");
    expect(screen.getAllByRole("button", { name: /15 m Lattice Light Tower/i })).toHaveLength(4);
    expect(screen.getByText(/unlocated records stay searchable/i)).toBeInTheDocument();
  });

  it("keeps audit edits and inspection notes in the local session when offline", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByRole("searchbox", { name: /Search equipment, tags, services, areas or coordinates/i }), "810-I-901");
    await user.click(screen.getByRole("button", { name: /LNG Storage Tank 810-I-901/i }));
    await user.click(screen.getByText("Engineering provenance & audit"));

    const status = screen.getByRole("combobox", { name: "Integrity status" });
    await user.selectOptions(status, "monitor");
    await user.clear(screen.getByRole("textbox", { name: /Integrity summary \/ notes/i }));
    await user.type(screen.getByRole("textbox", { name: /Integrity summary \/ notes/i }), "Inspect coating at next outage.");
    await user.click(screen.getByRole("button", { name: /Keep changes in this session|Save audit changes/i }));
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Integrity status" })).toHaveValue("monitor"));
    expect(screen.getAllByText(/Inspect coating at next outage/i).length).toBeGreaterThan(0);

    await user.type(screen.getByRole("textbox", { name: "Add inspection note" }), "Local inspection note for the tank.");
    await user.click(screen.getByRole("button", { name: /Add append-only note/i }));
    expect(await screen.findByText("Local inspection note for the tank.")).toBeInTheDocument();
    expect(screen.getByText(/Offline mode · audit edits stay in this browser session/i)).toBeInTheDocument();
  });
});
