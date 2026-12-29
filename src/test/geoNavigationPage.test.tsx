import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import GeoNavigation from "@/pages/GeoNavigation";

interface MapStub {
  handlers: Record<string, (event?: unknown) => void>;
  options: Record<string, unknown>;
  controls: unknown[];
  layers: Map<string, Record<string, unknown>>;
  sources: Map<string, Record<string, unknown>>;
  removed: boolean;
  setLight: ReturnType<typeof vi.fn>;
  flyTo: ReturnType<typeof vi.fn>;
}

const mapStubs = vi.hoisted(() => ({ instances: [] as MapStub[] }));

vi.mock("maplibre-gl", () => {
  class FakeMap {
    handlers: Record<string, (event?: unknown) => void> = {};
    options: Record<string, unknown>;
    controls: unknown[] = [];
    layers = new Map<string, Record<string, unknown>>();
    sources = new Map<string, Record<string, unknown>>();
    removed = false;
    setLight = vi.fn();
    flyTo = vi.fn();
    constructor(options: Record<string, unknown>) {
      this.options = options;
      mapStubs.instances.push(this as unknown as MapStub);
    }
    on(name: string, handler: (event?: unknown) => void) {
      this.handlers[name] = handler;
      if (name === "style.load") handler();
      return this;
    }
    off(name: string, handler?: (event?: unknown) => void) {
      if (!handler || this.handlers[name] === handler) delete this.handlers[name];
      return this;
    }
    addControl(control: unknown) { this.controls.push(control); return this; }
    addSource(id: string, source: Record<string, unknown>) {
      this.sources.set(id, {
        ...source,
        setData: vi.fn((data: unknown) => { this.sources.get(id)!.data = data; }),
      });
      return this;
    }
    getSource(id: string) { return this.sources.get(id); }
    addLayer(layer: Record<string, unknown>) { this.layers.set(String(layer.id), layer); return this; }
    getLayer(id: string) { return this.layers.get(id); }
    setLayoutProperty(id: string, property: string, value: string) {
      const layer = this.layers.get(id);
      if (layer) layer[property] = value;
      return this;
    }
    isStyleLoaded() { return true; }
    setStyle(style: unknown) {
      this.options.style = style;
      this.handlers["style.load"]?.();
      return this;
    }
    queryRenderedFeatures() { return []; }
    remove() { this.removed = true; }
  }
  class FakeMarker {
    constructor(_options?: Record<string, unknown>) {}
    setLngLat() { return this; }
    setPopup() { return this; }
    addTo() { return this; }
    remove() { return this; }
  }
  class FakePopup {
    setText() { return this; }
  }
  class FakeNavigationControl {}
  class FakeScaleControl {}
  const module = {
    Map: FakeMap,
    Marker: FakeMarker,
    Popup: FakePopup,
    NavigationControl: FakeNavigationControl,
    ScaleControl: FakeScaleControl,
  };
  return { ...module, default: module };
});

function renderPage() {
  return render(<MemoryRouter initialEntries={["/geo"]}><GeoNavigation /></MemoryRouter>);
}

beforeEach(() => {
  mapStubs.instances.length = 0;
  localStorage.clear();
});

describe("full-screen western GL1Z map", () => {
  it("mounts the supplied MapLibre map in a clean full-height route with offline CAD as default", () => {
    renderPage();
    expect(document.querySelector(".geo-navigation-page")).toBeInTheDocument();
    expect(document.querySelector(".gnl1z-map-root")).toBeInTheDocument();
    expect(screen.getByTestId("gnl1z-map-canvas")).toBeInTheDocument();
    expect(screen.getByText(/approximate coordinates, not survey-grade/i)).toBeInTheDocument();
    expect(screen.queryByText(/Positions pending|positions not mapped/i)).not.toBeInTheDocument();

    const map = mapStubs.instances[0];
    expect(map.options.style).toMatchObject({
      version: 8,
      sources: { cad: { type: "geojson" } },
    });
    expect(map.options.maxBounds).toBeDefined();
    expect(map.controls).toHaveLength(2);
    expect(map.layers.has("gnl1z-equipment-3d")).toBe(true);
    expect(map.layers.has("gnl1z-piperacks-3d")).toBe(true);
    expect(map.layers.has("gl1z-boundary-line")).toBe(true);
    expect(map.layers.get("gnl1z-equipment-3d")).toMatchObject({ type: "fill-extrusion" });
    const assetSource = map.sources.get("gnl1z-assets") as { data: { features: unknown[] } };
    expect(assetSource.data.features).toHaveLength(55);
  });

  it("supports tag search, measure distances, and scope enforcement", async () => {
    const user = userEvent.setup();
    renderPage();
    const map = mapStubs.instances[0];
    const search = screen.getByRole("textbox", { name: /Search GL1Z assets/i });
    await user.type(search, "810-I-901");
    await user.click(screen.getAllByRole("button", { name: /810-I-901/ })[0]);
    expect(screen.getByText(/LNG Storage Tank 901/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Measure/ }));
    act(() => map.handlers.click({ lngLat: { lng: -0.275, lat: 35.816 } }));
    expect(screen.getByText(/1 point\(s\)/)).toBeInTheDocument();
    act(() => map.handlers.click({ lngLat: { lng: -0.2745, lat: 35.8165 } }));
    expect(screen.getByText(/Total geodesic distance:/)).toBeInTheDocument();
    act(() => map.handlers.click({ lngLat: { lng: -0.274, lat: 35.808 } }));
    expect(screen.getByRole("status")).toHaveTextContent(/inside the western GL1Z boundary/i);
  });

  it("saves walkdown pins locally and provides CSV and GeoJSON exports", async () => {
    const user = userEvent.setup();
    renderPage();
    const map = mapStubs.instances[0];
    await user.click(screen.getByRole("button", { name: /Drop Pin/ }));
    act(() => map.handlers.click({ lngLat: { lng: -0.275, lat: 35.816 } }));
    expect(screen.getByRole("textbox", { name: "Pin name" })).toBeInTheDocument();
    await user.clear(screen.getByRole("textbox", { name: "Pin name" }));
    await user.type(screen.getByRole("textbox", { name: "Pin name" }), "Valve walkdown");
    await user.type(screen.getByRole("textbox", { name: "Field notes" }), "Check local support");
    await user.click(screen.getByRole("button", { name: "Save Pin" }));

    expect(JSON.parse(localStorage.getItem("gnl1z.walkdown.pins.v1") ?? "[]")).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: /Punch List \(1\)/ }));
    expect(screen.getByText("Valve walkdown")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export CSV" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export GeoJSON" })).toBeInTheDocument();
  });
});
