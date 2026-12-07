import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import * as maplibregl from "maplibre-gl";
import type { StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import "./GeoNavigation.css";
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  Copy,
  Crosshair,
  ExternalLink,
  Globe2,
  Layers3,
  MapPin,
  Navigation,
  RotateCcw,
  Search,
  Share2,
  Mountain,
  Unplug,
  Upload,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/contexts/I18nContext";
import { copyToClipboard } from "@/lib/clipboard";
import {
  DEFAULT_GEO_ZOOM,
  GNL1Z_REFERENCE_POINT,
  MAX_GEO_ZOOM,
  MIN_GEO_ZOOM,
  formatCoordinatePair,
  geoLibreUrl,
  geoViewQuery,
  isValidCoordinate,
  mapViewFromParams,
  openStreetMapUrl,
  parseCoordinateInput,
  selectedPointFromParams,
  type GeoCoordinate,
  type GeoMapView,
} from "@/lib/geoNavigation";
import {
  MAX_SURVEY_GEOJSON_BYTES,
  geoBoundsCenter,
  parseSurveyGeoJson,
  type SurveyGeoJsonError,
} from "@/lib/surveyGeoJson";

const MAP_STYLE: StyleSpecification = {
  version: 8,
  sources: {
    osm: {
      type: "raster",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
      minzoom: 0,
      maxzoom: 19,
      attribution: "© OpenStreetMap contributors",
    },
    terrain: {
      type: "raster-dem",
      tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"],
      tileSize: 256,
      maxzoom: 15,
      encoding: "terrarium",
      attribution: "Elevation: AWS Open Data Terrain Tiles",
    },
  },
  layers: [{ id: "osm-raster", type: "raster", source: "osm" }],
};

interface LocalSurveyLayer {
  name: string;
  featureCount: number;
}

interface LocalFeatureSelection {
  sourceName: string;
  properties: Record<string, unknown>;
}

const LOCAL_LAYER_IDS = ["local-survey-fill", "local-survey-line", "local-survey-point"] as const;

function clearSurveyLayer(map: maplibregl.Map) {
  for (const id of LOCAL_LAYER_IDS) if (map.getLayer(id)) map.removeLayer(id);
  if (map.getSource("local-survey")) map.removeSource("local-survey");
}

function propertyLabel(value: unknown): string {
  if (typeof value === "string") return value.slice(0, 160);
  try { return JSON.stringify(value).slice(0, 160); }
  catch { return String(value).slice(0, 160); }
}

function markerElement(className: string, label: string): HTMLDivElement {
  const element = document.createElement("div");
  element.className = className;
  element.setAttribute("role", "img");
  element.setAttribute("aria-label", label);
  element.title = label;
  return element;
}

export default function GeoNavigation() {
  const { lang } = useI18n();
  const L = useCallback((en: string, fr: string) => lang === "fr" ? fr : en, [lang]);
  const langRef = useRef(lang);
  langRef.current = lang;
  const [searchParams] = useSearchParams();
  const [initialView] = useState<GeoMapView>(() => mapViewFromParams(searchParams));
  const [view, setView] = useState<GeoMapView>(initialView);
  const [selectedPoint, setSelectedPoint] = useState<GeoCoordinate | null>(() => selectedPointFromParams(searchParams));
  const [searchValue, setSearchValue] = useState("");
  const [searchError, setSearchError] = useState("");
  const [mapReady, setMapReady] = useState(false);
  const [mapUnavailable, setMapUnavailable] = useState(false);
  const [copyMessage, setCopyMessage] = useState("");
  const [surveyLayer, setSurveyLayer] = useState<LocalSurveyLayer | null>(null);
  const [surveyError, setSurveyError] = useState("");
  const [selectedFeature, setSelectedFeature] = useState<LocalFeatureSelection | null>(null);
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const siteMarkerRef = useRef<maplibregl.Marker | null>(null);
  const selectedMarkerRef = useRef<maplibregl.Marker | null>(null);
  const terrainEnabledRef = useRef(initialView.terrain3d);
  const surveyLayerRef = useRef<LocalSurveyLayer | null>(null);
  const mapErrorReportedRef = useRef(false);

  useEffect(() => {
    if (!mapContainerRef.current) return;

    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: mapContainerRef.current,
        style: MAP_STYLE,
        center: [initialView.lon, initialView.lat],
        zoom: initialView.zoom,
        minZoom: MIN_GEO_ZOOM,
        maxZoom: MAX_GEO_ZOOM,
        pitch: initialView.terrain3d ? 52 : 0,
        bearing: initialView.terrain3d ? -16 : 0,
        attributionControl: false,
        cooperativeGestures: true,
      });
    } catch {
      setMapUnavailable(true);
      return;
    }
    mapRef.current = map;
    map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right");

    const siteMarker = new maplibregl.Marker({
      element: markerElement("geo-marker geo-marker-site", langRef.current === "fr" ? "Point de référence issu du lien cartographique fourni" : "Reference point from supplied map link"),
      anchor: "center",
    }).setLngLat([GNL1Z_REFERENCE_POINT.lon, GNL1Z_REFERENCE_POINT.lat]);
    siteMarkerRef.current = siteMarker;

    map.on("load", () => {
      setMapReady(true);
      siteMarker.addTo(map);
      if (initialView.terrain3d) map.setTerrain({ source: "terrain", exaggeration: 1.15 });
    });
    map.on("moveend", () => {
      const center = map.getCenter();
      setView({
        lat: center.lat,
        lon: center.lng,
        zoom: map.getZoom(),
        terrain3d: terrainEnabledRef.current,
      });
    });
    map.on("click", (event) => {
      const point = { lat: event.lngLat.lat, lon: event.lngLat.lng };
      if (isValidCoordinate(point)) setSelectedPoint(point);
      const layers = LOCAL_LAYER_IDS.filter((id) => map.getLayer(id));
      const hit = layers.length ? map.queryRenderedFeatures(event.point, { layers })[0] : undefined;
      if (hit && surveyLayerRef.current) {
        setSelectedFeature({
          sourceName: surveyLayerRef.current.name,
          properties: hit.properties ? { ...hit.properties } : {},
        });
      } else {
        setSelectedFeature(null);
      }
    });
    map.on("error", () => {
      if (mapErrorReportedRef.current) return;
      mapErrorReportedRef.current = true;
      setMapUnavailable(true);
    });

    return () => {
      selectedMarkerRef.current?.remove();
      selectedMarkerRef.current = null;
      siteMarker.remove();
      siteMarkerRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, [initialView]);

  useEffect(() => {
    if (!mapReady) return;
    const element = siteMarkerRef.current?.getElement();
    if (!element) return;
    const label = L("Reference point from supplied map link", "Point de référence issu du lien cartographique fourni");
    element.setAttribute("aria-label", label);
    element.title = label;
  }, [mapReady, L]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    selectedMarkerRef.current?.remove();
    selectedMarkerRef.current = null;
    if (!selectedPoint) return;
    selectedMarkerRef.current = new maplibregl.Marker({
      element: markerElement("geo-marker geo-marker-selected", L("Selected coordinate — not a verified asset", "Coordonnée sélectionnée — pas un actif vérifié")),
      anchor: "center",
    }).setLngLat([selectedPoint.lon, selectedPoint.lat]).addTo(map);
  }, [selectedPoint, mapReady, L]);

  const resetToReference = () => {
    setSelectedPoint(null);
    const map = mapRef.current;
    if (map) {
      terrainEnabledRef.current = false;
      map.setTerrain(null);
      map.flyTo({
        center: [GNL1Z_REFERENCE_POINT.lon, GNL1Z_REFERENCE_POINT.lat],
        zoom: DEFAULT_GEO_ZOOM,
        pitch: 0,
        bearing: 0,
        duration: 800,
      });
    }
  };

  const submitCoordinate = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const point = parseCoordinateInput(searchValue);
    if (!point) {
      setSearchError(L("Enter decimal degrees as latitude, longitude (for example 35.807734, -0.266063).", "Saisissez des degrés décimaux sous la forme latitude, longitude (ex. 35.807734, -0.266063)."));
      return;
    }
    setSearchError("");
    setSelectedPoint(point);
    mapRef.current?.flyTo({
      center: [point.lon, point.lat],
      zoom: Math.max(view.zoom, 17),
      duration: 900,
    });
  };

  const loadSurveyGeoJson = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    setSurveyError("");

    if (file.size > MAX_SURVEY_GEOJSON_BYTES) {
      setSurveyError(L("File is larger than the 10 MB local limit.", "Le fichier dépasse la limite locale de 10 Mo."));
      return;
    }

    let text: string;
    try {
      text = await file.text();
    } catch {
      setSurveyError(L("The selected file could not be read.", "Impossible de lire le fichier sélectionné."));
      return;
    }

    const result = parseSurveyGeoJson(text);
    if (result.ok === false) {
      const messages: Record<SurveyGeoJsonError, [string, string]> = {
        "invalid-json": ["This file is not valid JSON.", "Ce fichier n'est pas un JSON valide."],
        "not-feature-collection": ["Use a GeoJSON FeatureCollection.", "Utilisez une FeatureCollection GeoJSON."],
        "unsupported-crs": ["Remove legacy CRS metadata; only RFC 7946 WGS 84 longitude/latitude is accepted.", "Supprimez les métadonnées CRS héritées ; seul le WGS 84 longitude/latitude RFC 7946 est accepté."],
        "too-many-features": ["The layer exceeds the 50,000-feature local limit.", "La couche dépasse la limite locale de 50 000 entités."],
        "invalid-geometry": ["The layer has invalid geometry or coordinates outside WGS 84 bounds.", "La couche contient une géométrie invalide ou des coordonnées hors des limites WGS 84."],
        "no-coordinates": ["The layer has no usable geometry coordinates.", "La couche ne contient aucune coordonnée géométrique exploitable."],
      };
      const [en, fr] = messages[result.reason];
      setSurveyError(L(en, fr));
      return;
    }

    const map = mapRef.current;
    if (!map || !mapReady) {
      setSurveyError(L("The map is not ready yet; try again in a moment.", "La carte n'est pas encore prête ; réessayez dans un instant."));
      return;
    }

    try {
      clearSurveyLayer(map);
      map.addSource("local-survey", { type: "geojson", data: result.data });
      map.addLayer({
        id: "local-survey-fill",
        type: "fill",
        source: "local-survey",
        paint: { "fill-color": "#06b6d4", "fill-opacity": 0.15, "fill-outline-color": "#0891b2" },
      });
      map.addLayer({
        id: "local-survey-line",
        type: "line",
        source: "local-survey",
        paint: { "line-color": "#f97316", "line-width": 2.5, "line-opacity": 0.95 },
      });
      map.addLayer({
        id: "local-survey-point",
        type: "circle",
        source: "local-survey",
        paint: { "circle-radius": 6, "circle-color": "#06b6d4", "circle-stroke-width": 2, "circle-stroke-color": "#ffffff" },
      });
      const loaded = { name: file.name, featureCount: result.featureCount };
      surveyLayerRef.current = loaded;
      setSurveyLayer(loaded);
      setSelectedFeature(null);
      const { west, south, east, north } = result.bounds;
      if (west === east && south === north) {
        const center = geoBoundsCenter(result.bounds);
        map.flyTo({ center: [center.lon, center.lat], zoom: 18, duration: 800 });
      } else {
        map.fitBounds([[west, south], [east, north]], { padding: 56, maxZoom: 17, duration: 800 });
      }
    } catch {
      clearSurveyLayer(map);
      surveyLayerRef.current = null;
      setSurveyLayer(null);
      setSurveyError(L("The GeoJSON layer could not be rendered. Check the geometry and try again.", "Impossible d'afficher la couche GeoJSON. Vérifiez la géométrie et réessayez."));
    }
  };

  const removeSurveyGeoJson = () => {
    const map = mapRef.current;
    if (map) clearSurveyLayer(map);
    surveyLayerRef.current = null;
    setSurveyLayer(null);
    setSelectedFeature(null);
    setSurveyError("");
  };

  const toggleTerrain = () => {
    const map = mapRef.current;
    if (!map) return;
    const enabled = !terrainEnabledRef.current;
    terrainEnabledRef.current = enabled;
    map.setTerrain(enabled ? { source: "terrain", exaggeration: 1.15 } : null);
    map.easeTo({ pitch: enabled ? 52 : 0, bearing: enabled ? -16 : 0, duration: 650 });
    setView((current) => ({ ...current, terrain3d: enabled }));
  };

  const zoomBy = (amount: number) => {
    const map = mapRef.current;
    if (!map) return;
    map.zoomTo(Math.min(MAX_GEO_ZOOM, Math.max(MIN_GEO_ZOOM, map.getZoom() + amount)), { duration: 180 });
  };

  const copyCoordinates = async (point: GeoCoordinate) => {
    const success = await copyToClipboard(formatCoordinatePair(point));
    setCopyMessage(success ? L("Coordinates copied", "Coordonnées copiées") : L("Could not copy coordinates", "Impossible de copier les coordonnées"));
    window.setTimeout(() => setCopyMessage(""), 2500);
  };

  const copyViewLink = async () => {
    const query = geoViewQuery(view, selectedPoint);
    const url = new URL(window.location.href);
    url.search = query;
    const success = await copyToClipboard(url.toString());
    setCopyMessage(success ? L("View link copied", "Lien de la vue copié") : L("Could not copy view link", "Impossible de copier le lien de la vue"));
    window.setTimeout(() => setCopyMessage(""), 2500);
  };

  const externalPoint = selectedPoint ?? { lat: view.lat, lon: view.lon };

  return (
    <div className="min-h-screen space-y-5 bg-background p-4 pb-8 md:p-6">
      <header className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="mb-1 flex items-center gap-2 font-mono text-[10px] font-semibold uppercase tracking-[0.22em] text-primary">
            <Globe2 className="h-3.5 w-3.5" />
            {L("Geographic navigation", "Navigation géographique")}
          </p>
          <h1 className="text-2xl font-bold tracking-tight md:text-3xl">{L("GNL1Z · Arzew", "GNL1Z · Arzew")}</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
            {L("Explore the supplied site reference on a live basemap. No surveyed plant boundary or asset coordinates are available in this workspace.", "Explorez le point de référence fourni sur un fond cartographique. Aucun contour d'usine ni coordonnée d'actif levé n'est disponible dans cet espace de travail.")}
          </p>
        </div>
        <div className="inline-flex w-fit items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 font-mono text-[10px] font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-300">
          <AlertTriangle className="h-3.5 w-3.5" />
          {L("Reference point · not survey verified", "Point de référence · non vérifié par levé")}
        </div>
      </header>

      <div className="grid min-w-0 gap-4 2xl:grid-cols-[minmax(0,1fr)_340px]">
        <section className="min-w-0 overflow-hidden rounded-xl border border-border bg-card shadow-card" aria-label={L("Interactive geographic map", "Carte géographique interactive")}>
          <div className="flex flex-col gap-3 border-b border-border p-3 sm:flex-row sm:items-center">
            <form onSubmit={submitCoordinate} className="flex min-w-0 flex-1 gap-2" role="search">
              <label className="relative min-w-0 flex-1">
                <span className="sr-only">{L("Search latitude and longitude", "Rechercher latitude et longitude")}</span>
                <Crosshair className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <input
                  value={searchValue}
                  onChange={(event) => { setSearchValue(event.target.value); setSearchError(""); }}
                  placeholder={L("Latitude, longitude", "Latitude, longitude")}
                  aria-label={L("Search latitude and longitude", "Rechercher latitude et longitude")}
                  aria-invalid={Boolean(searchError)}
                  className="h-10 w-full rounded-md border border-input bg-background pl-9 pr-3 font-mono text-xs outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
                />
              </label>
              <Button type="submit" size="sm" className="h-10 shrink-0"><Search className="h-4 w-4" />{L("Go", "Aller")}</Button>
            </form>
            <div className="flex shrink-0 gap-2">
              <Button type="button" size="sm" variant="outline" className="h-10" onClick={resetToReference} disabled={!mapReady}>
                <RotateCcw className="h-3.5 w-3.5" />{L("Site point", "Point site")}
              </Button>
              <Button type="button" size="sm" variant="outline" className="h-10" onClick={copyViewLink}>
                <Share2 className="h-3.5 w-3.5" /><span className="hidden sm:inline">{L("Share view", "Partager la vue")}</span>
              </Button>
            </div>
          </div>
          {searchError && <p className="border-b border-destructive/20 bg-destructive/5 px-4 py-2 text-xs text-destructive" role="alert">{searchError}</p>}

          <div className="geo-map relative h-[65vh] min-h-[440px] max-h-[760px] bg-slate-200 dark:bg-slate-900">
            <div ref={mapContainerRef} className="absolute inset-0" data-testid="geo-map-canvas" />
            {!mapReady && !mapUnavailable && (
              <div className="pointer-events-none absolute inset-0 z-[2] grid place-items-center bg-background/25 text-xs font-medium text-foreground backdrop-blur-[1px]" aria-live="polite">
                {L("Connecting to map tiles…", "Connexion aux tuiles cartographiques…")}
              </div>
            )}
            {mapUnavailable && (
              <div className="absolute left-3 top-3 z-[3] flex max-w-sm items-start gap-2 rounded-lg border border-amber-500/35 bg-background/95 p-3 text-xs shadow-lg" role="status">
                <Unplug className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <span>{L("The external basemap or elevation tiles could not be reached. Coordinates and the supplied reference remain available.", "Le fond cartographique ou les tuiles d'altitude externes sont inaccessibles. Les coordonnées et le point fourni restent disponibles.")}</span>
              </div>
            )}
            <div className="absolute right-3 top-3 z-[4] flex flex-col overflow-hidden rounded-lg border border-border bg-background/95 shadow-lg backdrop-blur">
              <button type="button" className="geo-control-button" onClick={() => zoomBy(1)} disabled={!mapReady} aria-label={L("Zoom in", "Zoomer")}><ZoomIn className="h-4 w-4" /></button>
              <button type="button" className="geo-control-button border-t border-border" onClick={() => zoomBy(-1)} disabled={!mapReady} aria-label={L("Zoom out", "Dézoomer")}><ZoomOut className="h-4 w-4" /></button>
              <button type="button" className="geo-control-button border-t border-border" onClick={toggleTerrain} disabled={!mapReady} aria-label={view.terrain3d ? L("Turn 3D terrain off", "Désactiver le relief 3D") : L("Turn 3D terrain on", "Activer le relief 3D")} aria-pressed={view.terrain3d} title={L("Regional terrain only — not a 3D plant model", "Relief régional uniquement — pas un modèle 3D de l'usine")}>
                <Mountain className={`h-4 w-4 ${view.terrain3d ? "text-primary" : ""}`} />
              </button>
            </div>
            <div className="pointer-events-none absolute bottom-3 left-3 z-[2] flex flex-wrap gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background/95 px-2.5 py-1.5 font-mono text-[10px] text-foreground shadow backdrop-blur">
                <span className="h-2 w-2 rounded-full bg-orange-500 ring-2 ring-orange-500/20" />{L("Provided reference", "Référence fournie")}
              </span>
              {selectedPoint && <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background/95 px-2.5 py-1.5 font-mono text-[10px] text-foreground shadow backdrop-blur"><span className="h-2 w-2 rotate-45 rounded-[1px] bg-cyan-500" />{L("Selected point", "Point sélectionné")}</span>}
              {view.terrain3d && <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background/95 px-2.5 py-1.5 font-mono text-[10px] text-foreground shadow backdrop-blur"><Layers3 className="h-3 w-3 text-primary" />{L("Regional terrain", "Relief régional")}</span>}
            </div>
          </div>
          <div className="flex flex-col gap-1.5 border-t border-border bg-muted/30 px-3 py-2.5 text-[10px] text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
            <p className="font-mono tabular-nums">{L("Map center", "Centre de la carte")}: {formatCoordinatePair(view)} · z {view.zoom.toFixed(2)}</p>
            <p>{L("Basemap © OpenStreetMap contributors", "Fond cartographique © OpenStreetMap contributors")}</p>
          </div>
        </section>

        <aside className="space-y-4" aria-label={L("Location details and data quality", "Détails du lieu et qualité des données")}>
          <section className="rounded-xl border border-border bg-card p-4 shadow-card">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="flex items-center gap-2 font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground"><MapPin className="h-3.5 w-3.5 text-primary" />{L("Site reference", "Référence du site")}</p>
                <h2 className="mt-2 text-lg font-semibold">GNL1Z · {L("reference point", "point de référence")}</h2>
              </div>
              <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0" onClick={() => copyCoordinates(GNL1Z_REFERENCE_POINT)} aria-label={L("Copy reference coordinates", "Copier les coordonnées de référence")}><Copy className="h-4 w-4" /></Button>
            </div>
            <p className="mt-3 rounded-lg border border-border bg-muted/40 px-3 py-2 font-mono text-sm tabular-nums">{formatCoordinatePair(GNL1Z_REFERENCE_POINT)}</p>
            <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">{L("Coordinates copied from the GeoLibre link you supplied. They identify a map reference point, not a surveyed boundary, entrance, building or equipment location.", "Coordonnées reprises du lien GeoLibre fourni. Elles identifient un point de référence cartographique, pas une limite levée, une entrée, un bâtiment ou un équipement.")}</p>
          </section>

          <section className="rounded-xl border border-border bg-card p-4 shadow-card">
            <div className="flex items-center gap-2">
              <Navigation className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
              <h2 className="text-sm font-semibold">{L("Picked coordinate", "Coordonnée sélectionnée")}</h2>
            </div>
            {selectedPoint ? (
              <>
                <p className="mt-3 rounded-lg border border-cyan-500/25 bg-cyan-500/5 px-3 py-2 font-mono text-sm tabular-nums">{formatCoordinatePair(selectedPoint)}</p>
                <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">{L("A map click or typed coordinate only. It is not matched to an asset register.", "Un clic sur la carte ou une coordonnée saisie uniquement. Aucun rapprochement avec le registre des actifs.")}</p>
                <div className="mt-3 flex gap-2">
                  <Button type="button" size="sm" variant="outline" className="h-9" onClick={() => copyCoordinates(selectedPoint)}><Copy className="h-3.5 w-3.5" />{L("Copy", "Copier")}</Button>
                  <Button type="button" size="sm" variant="ghost" className="h-9" onClick={() => setSelectedPoint(null)}>{L("Clear pin", "Effacer le repère")}</Button>
                </div>
              </>
            ) : (
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{L("Click the map or enter decimal coordinates above to place a temporary pin.", "Cliquez sur la carte ou saisissez des coordonnées décimales ci-dessus pour poser un repère temporaire.")}</p>
            )}
          </section>

          {selectedFeature && (
            <section className="rounded-xl border border-cyan-500/25 bg-cyan-500/5 p-4" aria-label={L("Selected local GIS feature", "Entité SIG locale sélectionnée")}>
              <p className="text-[10px] font-mono font-semibold uppercase tracking-wider text-cyan-700 dark:text-cyan-300">{L("Local GIS feature · not verified", "Entité SIG locale · non vérifiée")}</p>
              <p className="mt-1 truncate text-xs text-muted-foreground" title={selectedFeature.sourceName}>{selectedFeature.sourceName}</p>
              {Object.entries(selectedFeature.properties).length > 0 ? (
                <dl className="mt-3 space-y-1.5">
                  {Object.entries(selectedFeature.properties).slice(0, 12).map(([key, value]) => (
                    <div key={key} className="grid grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] gap-2 border-t border-border/60 pt-1.5 text-[10px]">
                      <dt className="break-words font-mono text-muted-foreground">{key}</dt>
                      <dd className="break-words text-foreground">{propertyLabel(value)}</dd>
                    </div>
                  ))}
                </dl>
              ) : <p className="mt-2 text-xs text-muted-foreground">{L("No properties in this feature.", "Aucune propriété dans cette entité.")}</p>}
              <p className="mt-3 text-[10px] text-muted-foreground">{L("Properties are displayed from the local file only; they are not matched to the asset register.", "Les propriétés sont affichées depuis le fichier local uniquement ; elles ne sont pas rapprochées du registre des actifs.")}</p>
            </section>
          )}

          <section className="rounded-xl border border-amber-500/25 bg-amber-500/5 p-4">
            <p className="flex items-center gap-2 text-sm font-semibold text-amber-800 dark:text-amber-200"><AlertTriangle className="h-4 w-4" />{L("Precision boundary", "Limite de précision")}</p>
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              {L("Six decimal places describe coordinate resolution, not positional accuracy. No survey control points, plant footprint, building model or equipment GPS layer were found in the project data; a user-imported file is not independently verified. Do not use this view for field navigation, work permits, isolation or emergency response.", "Six décimales décrivent la résolution numérique, pas la précision réelle. Aucun point de contrôle géodésique, contour d'usine, modèle de bâtiment ou couche GPS d'équipements n'a été trouvé dans les données du projet. N'utilisez pas cette vue pour la navigation terrain, les permis de travail, les consignations ou les urgences.")}
            </p>
          </section>

          <section className="rounded-xl border border-border bg-card p-4 shadow-card">
            <div className="mb-3 flex items-center gap-2"><Layers3 className="h-4 w-4 text-primary" /><h2 className="text-sm font-semibold">{L("Map sources", "Sources cartographiques")}</h2></div>
            <ul className="space-y-2 text-xs text-muted-foreground">
              <li className="flex items-start gap-2"><Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" /><span>{L("OpenStreetMap raster tiles for orientation; attribution is shown on-map.", "Tuiles raster OpenStreetMap pour l'orientation ; attribution affichée sur la carte.")}</span></li>
              <li className="flex items-start gap-2"><Mountain className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-600" /><span>{L("Optional regional elevation relief. It is not a surveyed 3D model of the facility.", "Relief altimétrique régional facultatif. Ce n'est pas un modèle 3D levé de l'usine.")}</span></li>
              <li className="flex items-start gap-2"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" /><span>{L("Tile providers receive requests for the visible map area. No geocoder or live plant-data service is used.", "Les fournisseurs de tuiles reçoivent les requêtes pour la zone cartographique affichée. Aucun géocodeur ni service de données d'usine en direct n'est utilisé.")}</span></li>
            </ul>
            <div className="mt-4 rounded-lg border border-border bg-muted/25 p-3">
              <p className="mb-2 text-[10px] font-mono font-semibold uppercase tracking-wider text-foreground">{L("Local survey layer", "Couche de levé locale")}</p>
              <input
                id="survey-geojson-file"
                type="file"
                accept=".geojson,.json,application/geo+json,application/json"
                className="sr-only"
                onChange={loadSurveyGeoJson}
                disabled={!mapReady}
                aria-describedby="survey-geojson-help"
              />
              <label htmlFor="survey-geojson-file" className={`geo-external-link ${mapReady ? "cursor-pointer" : "cursor-not-allowed opacity-50"}`}>
                <Upload className="h-4 w-4" />{L("Load RFC 7946 GeoJSON", "Charger un GeoJSON RFC 7946")}
              </label>
              <p id="survey-geojson-help" className="mt-2 text-[10px] leading-relaxed text-muted-foreground">
                {L("Optional WGS 84 FeatureCollection · max 10 MB / 50,000 features · stays in this browser session; never uploaded or saved.", "Collection WGS 84 facultative · max. 10 Mo / 50 000 entités · reste dans cette session du navigateur ; jamais téléversée ni enregistrée.")}
              </p>
              {surveyLayer && (
                <div className="mt-3 flex items-start justify-between gap-3 rounded-md border border-cyan-500/20 bg-cyan-500/5 p-2">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium" title={surveyLayer.name}>{surveyLayer.name}</p>
                    <p className="mt-0.5 font-mono text-[10px] text-muted-foreground">{surveyLayer.featureCount.toLocaleString()} {L("features · local only", "entités · local uniquement")}</p>
                  </div>
                  <Button type="button" size="sm" variant="ghost" className="h-7 shrink-0 px-2 text-[10px]" onClick={removeSurveyGeoJson}>{L("Remove", "Retirer")}</Button>
                </div>
              )}
              {surveyError && <p className="mt-2 text-[10px] leading-relaxed text-destructive" role="alert">{surveyError}</p>}
            </div>
            <div className="mt-4 grid gap-2">
              <a className="geo-external-link" href={geoLibreUrl(externalPoint, view.zoom)} target="_blank" rel="noopener noreferrer">
                <Globe2 className="h-4 w-4" />{L("Open this point in GeoLibre", "Ouvrir ce point dans GeoLibre")}<ExternalLink className="ml-auto h-3.5 w-3.5" />
              </a>
              <a className="geo-external-link" href={openStreetMapUrl(externalPoint, view.zoom)} target="_blank" rel="noopener noreferrer">
                <ArrowUpRight className="h-4 w-4" />{L("Open in OpenStreetMap", "Ouvrir dans OpenStreetMap")}<ExternalLink className="ml-auto h-3.5 w-3.5" />
              </a>
            </div>
          </section>
        </aside>
      </div>
      <p className="sr-only" aria-live="polite">{copyMessage}</p>
    </div>
  );
}
