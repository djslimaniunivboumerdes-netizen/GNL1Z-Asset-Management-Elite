import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import * as maplibregl from "maplibre-gl";
import type { StyleSpecification } from "maplibre-gl";
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import "maplibre-gl/dist/maplibre-gl.css";
import "./GeoNavigation.css";
import {
  Building2,
  Copy,
  FileDown,
  Globe2,
  Layers3,
  Map as MapIcon,
  Moon,
  Mountain,
  Navigation,
  RotateCcw,
  Satellite,
  Search,
  Share2,
  Sun,
  Unplug,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { FacilityAssetDrawer, type FacilityPersistenceState } from "@/components/geo/FacilityAssetDrawer";
import { createFacilityLandmarksLayer, type FacilityLandmarksMapLayer } from "@/components/geo/FacilityLandmarksLayer";
import { useI18n } from "@/contexts/I18nContext";
import { copyToClipboard } from "@/lib/clipboard";
import { isSupabaseConfigured } from "@/integrations/supabase/client";
import {
  addFacilityInspectionNote,
  fetchFacilityAssetRecords,
  fetchFacilityInspectionNotes,
  mergeFacilityAssetRecords,
  updateFacilityAssetAudit,
  type FacilityAuditUpdate,
  type FacilityInspectionNote,
} from "@/lib/facilityAssetPersistence";
import {
  GNL1Z_FACILITY_GEOJSON,
  facilityFeatureBounds,
  facilityFeaturesBounds,
  parseFacilityGeoJson,
  searchFacilityFeatures,
  type FacilityAssetCollection,
  type FacilityAssetFeature,
  type FacilityHeightSource,
  type FacilityIntegrityStatus,
} from "@/lib/facilityGeoJson";
import {
  DEFAULT_GEO_ZOOM,
  GNL1Z_REFERENCE_POINT,
  MAX_GEO_ZOOM,
  MIN_GEO_ZOOM,
  formatCoordinatePair,
  geoViewQuery,
  isValidCoordinate,
  mapViewFromParams,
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

maplibregl.setWorkerUrl(maplibreWorkerUrl);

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
    cartoLight: {
      type: "raster",
      tiles: ["https://basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png"],
      tileSize: 256,
      maxzoom: 20,
      attribution: "© OpenStreetMap contributors © CARTO",
    },
    cartoDark: {
      type: "raster",
      tiles: ["https://basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png"],
      tileSize: 256,
      maxzoom: 20,
      attribution: "© OpenStreetMap contributors © CARTO",
    },
    cartoVoyager: {
      type: "raster",
      tiles: ["https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png"],
      tileSize: 256,
      maxzoom: 20,
      attribution: "© OpenStreetMap contributors © CARTO",
    },
    satellite: {
      type: "raster",
      tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"],
      tileSize: 256,
      maxzoom: 19,
      attribution: "Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community",
    },
    topographic: {
      type: "raster",
      tiles: [
        "https://a.tile.opentopomap.org/{z}/{x}/{y}.png",
        "https://b.tile.opentopomap.org/{z}/{x}/{y}.png",
        "https://c.tile.opentopomap.org/{z}/{x}/{y}.png",
      ],
      tileSize: 256,
      maxzoom: 17,
      attribution: "© OpenStreetMap contributors, SRTM | Map style © OpenTopoMap",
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
  layers: [
    { id: "basemap-street", type: "raster", source: "osm" },
    { id: "basemap-light", type: "raster", source: "cartoLight", layout: { visibility: "none" } },
    { id: "basemap-dark", type: "raster", source: "cartoDark", layout: { visibility: "none" } },
    { id: "basemap-voyager", type: "raster", source: "cartoVoyager", layout: { visibility: "none" } },
    { id: "basemap-satellite", type: "raster", source: "satellite", layout: { visibility: "none" } },
    { id: "basemap-topographic", type: "raster", source: "topographic", layout: { visibility: "none" } },
  ],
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
const FACILITY_SOURCE_ID = "gnl1z-facility";
const FACILITY_LAYER_IDS = ["gnl1z-extrusion", "gnl1z-line", "gnl1z-point"] as const;
const FACILITY_CATEGORY_SWATCHES = {
  liquefaction: "#0f766e",
  storage: "#0284c7",
  utilities: "#d97706",
  piping: "#7c3aed",
  marine_jetty: "#e11d48",
  admin_safety: "#475569",
} as const;
const FACILITY_CATEGORY_COLORS = [
  "liquefaction", FACILITY_CATEGORY_SWATCHES.liquefaction,
  "storage", FACILITY_CATEGORY_SWATCHES.storage,
  "utilities", FACILITY_CATEGORY_SWATCHES.utilities,
  "piping", FACILITY_CATEGORY_SWATCHES.piping,
  "marine_jetty", FACILITY_CATEGORY_SWATCHES.marine_jetty,
  "admin_safety", FACILITY_CATEGORY_SWATCHES.admin_safety,
  "#64748b",
] as const;

type HeightSourceFilter = "all" | FacilityHeightSource;
type BasemapLayout = "street" | "light" | "dark" | "voyager" | "satellite" | "topographic";

const BASEMAP_LAYOUTS: Array<{ id: BasemapLayout; en: string; fr: string; layerId: string; credit: string }> = [
  { id: "street", en: "Street", fr: "Rues", layerId: "basemap-street", credit: "© OpenStreetMap contributors" },
  { id: "light", en: "Light", fr: "Clair", layerId: "basemap-light", credit: "© OpenStreetMap contributors © CARTO" },
  { id: "dark", en: "Dark", fr: "Sombre", layerId: "basemap-dark", credit: "© OpenStreetMap contributors © CARTO" },
  { id: "voyager", en: "Voyager", fr: "Voyager", layerId: "basemap-voyager", credit: "© OpenStreetMap contributors © CARTO" },
  { id: "satellite", en: "Satellite", fr: "Satellite", layerId: "basemap-satellite", credit: "Tiles © Esri and its imagery sources" },
  { id: "topographic", en: "Topographic", fr: "Topographique", layerId: "basemap-topographic", credit: "© OpenStreetMap contributors · © OpenTopoMap" },
];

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
  const [facilityData, setFacilityData] = useState<FacilityAssetCollection>(GNL1Z_FACILITY_GEOJSON);
  const [facilityLayerName, setFacilityLayerName] = useState<string | null>(null);
  const [facilityError, setFacilityError] = useState("");
  const [selectedAsset, setSelectedAsset] = useState<FacilityAssetFeature | null>(null);
  const [facility3dEnabled, setFacility3dEnabled] = useState(true);
  const [heightSourceFilter, setHeightSourceFilter] = useState<HeightSourceFilter>("all");
  const [basemapLayout, setBasemapLayout] = useState<BasemapLayout>("street");
  const [layersPanelOpen, setLayersPanelOpen] = useState(false);
  const [persistenceState, setPersistenceState] = useState<FacilityPersistenceState>(isSupabaseConfigured ? "loading" : "offline");
  const [remoteAssetIds, setRemoteAssetIds] = useState<Set<string>>(new Set());
  const [inspectionNotes, setInspectionNotes] = useState<FacilityInspectionNote[]>([]);
  const [inspectionNotesError, setInspectionNotesError] = useState("");
  const [isSavingAudit, setIsSavingAudit] = useState(false);
  const [isAddingInspectionNote, setIsAddingInspectionNote] = useState(false);
  const [localInspectionNotesByAsset, setLocalInspectionNotesByAsset] = useState<Map<string, FacilityInspectionNote[]>>(new Map());
  const facilityGeometryCount = useMemo(() => facilityData.features.filter((feature) => feature.geometry !== null).length, [facilityData]);
  const visibleFacilityFeatures = useMemo(
    () => (facilityData.features as FacilityAssetFeature[]).filter((feature) => heightSourceFilter === "all" || feature.properties.height_source === heightSourceFilter),
    [facilityData, heightSourceFilter],
  );
  const visibleFacilityData = useMemo(() => ({ ...facilityData, features: visibleFacilityFeatures }), [facilityData, visibleFacilityFeatures]);
  const facilitySearchResults = useMemo(
    () => searchValue.trim() && !parseCoordinateInput(searchValue)
      ? searchFacilityFeatures(searchValue, facilityData.features as FacilityAssetFeature[])
      : [],
    [facilityData, searchValue],
  );
  const selectedAssetForDrawer = selectedAsset
    ? (facilityData.features as FacilityAssetFeature[]).find((feature) => feature.properties.asset_id === selectedAsset.properties.asset_id) ?? selectedAsset
    : null;
  const selectedAssetId = selectedAssetForDrawer?.properties.asset_id ?? null;
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const facilityLandmarksLayerRef = useRef<FacilityLandmarksMapLayer | null>(null);
  const siteMarkerRef = useRef<maplibregl.Marker | null>(null);
  const selectedMarkerRef = useRef<maplibregl.Marker | null>(null);
  const terrainEnabledRef = useRef(initialView.terrain3d);
  const surveyLayerRef = useRef<LocalSurveyLayer | null>(null);
  const facilityDataRef = useRef(facilityData);
  facilityDataRef.current = facilityData;
  const facility3dRef = useRef(facility3dEnabled);
  facility3dRef.current = facility3dEnabled;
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
        cooperativeGestures: false,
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
      map.addSource(FACILITY_SOURCE_ID, { type: "geojson", data: facilityDataRef.current });
      map.addLayer({
        id: FACILITY_LAYER_IDS[0],
        type: "fill-extrusion",
        source: FACILITY_SOURCE_ID,
        filter: ["==", "$type", "Polygon"],
        paint: {
          "fill-extrusion-color": ["match", ["get", "category"], ...FACILITY_CATEGORY_COLORS],
          "fill-extrusion-height": ["to-number", ["get", "height_m"], 0],
          "fill-extrusion-base": 0,
          "fill-extrusion-opacity": ["case", ["==", ["get", "height_source"], "placeholder"], 0.42, 0.92],
          "fill-extrusion-vertical-gradient": true,
        },
      });
      map.addLayer({
        id: FACILITY_LAYER_IDS[1],
        type: "line",
        source: FACILITY_SOURCE_ID,
        filter: ["in", "$type", "LineString", "MultiLineString"],
        paint: {
          "line-color": ["match", ["get", "category"], ...FACILITY_CATEGORY_COLORS],
          "line-width": 3,
          "line-opacity": ["case", ["==", ["get", "height_source"], "placeholder"], 0.58, 0.95],
        },
      });
      map.addLayer({
        id: FACILITY_LAYER_IDS[2],
        type: "circle",
        source: FACILITY_SOURCE_ID,
        filter: ["==", "$type", "Point"],
        paint: {
          "circle-radius": 5,
          "circle-color": ["match", ["get", "category"], ...FACILITY_CATEGORY_COLORS],
          "circle-opacity": ["case", ["==", ["get", "height_source"], "placeholder"], 0.62, 0.96],
          "circle-stroke-width": 1.5,
          "circle-stroke-color": "#ffffff",
        },
      });
      const landmarksLayer = createFacilityLandmarksLayer();
      landmarksLayer.setFeatures(facilityDataRef.current.features as FacilityAssetFeature[]);
      landmarksLayer.setVisible(facility3dRef.current);
      map.addLayer(landmarksLayer);
      facilityLandmarksLayerRef.current = landmarksLayer;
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
      const facilityLayers = FACILITY_LAYER_IDS.filter((id) => map.getLayer(id));
      const facilityHit = facilityLayers.length
        ? map.queryRenderedFeatures(event.point, { layers: facilityLayers })
          .find((feature) => typeof feature.properties?.asset_id === "string")
        : undefined;
      const assetId = facilityHit?.properties?.asset_id;
      const asset = typeof assetId === "string"
        ? facilityDataRef.current.features.find((feature) => feature.properties.asset_id === assetId)
        : undefined;
      if (asset) {
        setSelectedAsset(asset);
        setSelectedFeature(null);
        setSelectedPoint(null);
        return;
      }

      const point = { lat: event.lngLat.lat, lon: event.lngLat.lng };
      if (isValidCoordinate(point)) setSelectedPoint(point);
      setSelectedAsset(null);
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
      facilityLandmarksLayerRef.current = null;
    };
  }, [initialView]);

  useEffect(() => {
    if (!mapReady) return;
    const map = mapRef.current;
    if (!map) return;
    BASEMAP_LAYOUTS.forEach((layout) => {
      map.setLayoutProperty(layout.layerId, "visibility", layout.id === basemapLayout ? "visible" : "none");
    });
  }, [basemapLayout, mapReady]);

  useEffect(() => {
    if (!mapReady) return;
    const source = mapRef.current?.getSource(FACILITY_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
    if (source && typeof source.setData === "function") void source.setData(visibleFacilityData);
    facilityLandmarksLayerRef.current?.setFeatures(visibleFacilityFeatures);
  }, [visibleFacilityData, visibleFacilityFeatures, mapReady]);

  useEffect(() => {
    if (!mapReady) return;
    const map = mapRef.current;
    if (!map) return;
    if (map.getLayer(FACILITY_LAYER_IDS[0])) {
      map.setLayoutProperty(FACILITY_LAYER_IDS[0], "visibility", facility3dEnabled ? "visible" : "none");
    }
    facilityLandmarksLayerRef.current?.setVisible(facility3dEnabled);
  }, [facility3dEnabled, mapReady]);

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

  useEffect(() => {
    if (facilityLayerName) {
      setRemoteAssetIds(new Set());
      setPersistenceState("offline");
      return;
    }
    if (!isSupabaseConfigured) {
      setPersistenceState("offline");
      return;
    }
    let active = true;
    setPersistenceState("loading");
    void fetchFacilityAssetRecords().then((records) => {
      if (!active) return;
      setRemoteAssetIds(new Set(records.map((record) => record.asset_id)));
      setFacilityData((current) => mergeFacilityAssetRecords(current, records));
      setPersistenceState("connected");
    }).catch(() => {
      if (active) setPersistenceState("error");
    });
    return () => { active = false; };
  }, [facilityLayerName]);

  useEffect(() => {
    if (!selectedAssetId) {
      setInspectionNotes([]);
      setInspectionNotesError("");
      return;
    }
    let active = true;
    const localNotes = localInspectionNotesByAsset.get(selectedAssetId) ?? [];
    setInspectionNotes(localNotes);
    setInspectionNotesError("");
    if (persistenceState !== "connected" || !remoteAssetIds.has(selectedAssetId)) return;
    void fetchFacilityInspectionNotes(selectedAssetId).then((remoteNotes) => {
      if (!active) return;
      const byId = new Map<string, FacilityInspectionNote>();
      [...remoteNotes, ...localNotes].forEach((note) => byId.set(note.id, note));
      setInspectionNotes([...byId.values()].sort((a, b) => b.created_at.localeCompare(a.created_at)));
    }).catch(() => {
      if (active) setInspectionNotesError(L("Could not read Supabase inspection notes; local session notes remain visible.", "Impossible de lire les notes d'inspection Supabase ; les notes locales de la session restent visibles."));
    });
    return () => { active = false; };
  }, [selectedAssetId, persistenceState, remoteAssetIds, localInspectionNotesByAsset, L]);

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

  const submitMapSearch = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const query = searchValue.trim();
    if (!query) return;
    const point = parseCoordinateInput(query);
    if (point) {
      setSearchError("");
      setSelectedPoint(point);
      setSelectedAsset(null);
      mapRef.current?.flyTo({
        center: [point.lon, point.lat],
        zoom: Math.max(view.zoom, 17),
        duration: 900,
      });
      setSearchValue("");
      return;
    }
    if (facilitySearchResults.length === 1) {
      setSearchError("");
      selectFacilityAsset(facilitySearchResults[0]);
      setSearchValue("");
      return;
    }
    const coordinateLike = /^\s*[+-]?\d+(?:\.\d+)?\s*[,;]\s*[+-]?\d+(?:\.\d+)?\s*$/.test(query);
    setSearchError(coordinateLike
      ? L("Enter valid coordinates as latitude, longitude.", "Saisissez des coordonnées valides sous la forme latitude, longitude.")
      : "");
  };

  const focusFacilityAsset = (asset: FacilityAssetFeature) => {
    const bounds = facilityFeatureBounds(asset);
    const map = mapRef.current;
    if (!bounds || !map || !mapReady) return;
    const { west, south, east, north } = bounds;
    if (west === east && south === north) {
      map.flyTo({ center: [(west + east) / 2, (south + north) / 2], zoom: 18, pitch: facility3dRef.current ? 52 : 0, bearing: -16, duration: 850 });
    } else {
      map.fitBounds([[west, south], [east, north]], { padding: 56, maxZoom: 18, duration: 850 });
    }
  };

  const selectFacilityAsset = (asset: FacilityAssetFeature) => {
    setSelectedAsset(asset);
    setSelectedFeature(null);
    setSelectedPoint(null);
    focusFacilityAsset(asset);
  };

  const updateLocalAuditFields = (assetId: string, update: FacilityAuditUpdate) => {
    const updatedProperties = {
      integrity_status: update.integrity_status,
      integrity_notes: update.integrity_notes,
      user_metadata: update.user_metadata,
    };
    setFacilityData((current) => ({
      ...current,
      features: current.features.map((feature) => feature.properties.asset_id === assetId
        ? { ...feature, properties: { ...feature.properties, ...updatedProperties } }
        : feature),
    }));
    setSelectedAsset((current) => current?.properties.asset_id === assetId
      ? { ...current, properties: { ...current.properties, ...updatedProperties } }
      : current);
  };

  const saveFacilityAudit = async (update: FacilityAuditUpdate) => {
    if (!selectedAssetId) return;
    const assetId = selectedAssetId;
    setIsSavingAudit(true);
    updateLocalAuditFields(assetId, update);
    try {
      if (persistenceState === "connected" && remoteAssetIds.has(assetId)) {
        const record = await updateFacilityAssetAudit(assetId, update);
        setFacilityData((current) => mergeFacilityAssetRecords(current, [record]));
        setPersistenceState("connected");
      }
    } catch {
      setPersistenceState("error");
      throw new Error(L("Supabase update failed; the audit change remains local to this browser session.", "Échec de la mise à jour Supabase ; la modification d'audit reste locale à cette session du navigateur."));
    } finally {
      setIsSavingAudit(false);
    }
  };

  const storeInspectionNote = (assetId: string, note: FacilityInspectionNote) => {
    setLocalInspectionNotesByAsset((current) => {
      const next = new Map(current);
      const existing = next.get(assetId) ?? [];
      next.set(assetId, [note, ...existing.filter((saved) => saved.id !== note.id)]);
      return next;
    });
    if (selectedAssetId === assetId) {
      setInspectionNotes((current) => [note, ...current.filter((saved) => saved.id !== note.id)]);
    }
  };

  const addInspectionNote = async (noteText: string, status: FacilityIntegrityStatus) => {
    if (!selectedAssetId) return;
    const assetId = selectedAssetId;
    setIsAddingInspectionNote(true);
    try {
      if (persistenceState === "connected" && remoteAssetIds.has(assetId)) {
        try {
          const record = await addFacilityInspectionNote(assetId, noteText, status);
          storeInspectionNote(assetId, record);
          setInspectionNotesError("");
          return;
        } catch {
          setPersistenceState("error");
          setInspectionNotesError(L("Supabase note insert failed; this note was kept locally in the current session only.", "Échec de l'ajout de la note Supabase ; cette note est conservée uniquement dans la session actuelle."));
        }
      }
      const localNote: FacilityInspectionNote = {
        id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        asset_id: assetId,
        note: noteText.trim(),
        inspection_date: null,
        integrity_status: status,
        created_by: "local-session",
        created_at: new Date().toISOString(),
      };
      storeInspectionNote(assetId, localNote);
    } finally {
      setIsAddingInspectionNote(false);
    }
  };

  const loadFacilityGeoJson = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    setFacilityError("");
    if (file.size > MAX_SURVEY_GEOJSON_BYTES) {
      setFacilityError(L("Facility GeoJSON is larger than the 10 MB local limit.", "Le GeoJSON des actifs dépasse la limite locale de 10 Mo."));
      return;
    }

    let text: string;
    try {
      text = await file.text();
    } catch {
      setFacilityError(L("The selected facility file could not be read.", "Impossible de lire le fichier d'actifs sélectionné."));
      return;
    }

    let parsed: FacilityAssetCollection;
    try {
      parsed = parseFacilityGeoJson(text);
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Invalid facility GeoJSON.";
      setFacilityError(L(`Facility file was not loaded: ${detail}`, `Le fichier d'actifs n'a pas été chargé : ${detail}`));
      return;
    }

    setFacilityData(parsed);
    setFacilityLayerName(file.name);
    setFacilityError("");
    setSelectedAsset(null);
    setSelectedFeature(null);
    const bounds = facilityFeaturesBounds(parsed.features as FacilityAssetFeature[]);
    const map = mapRef.current;
    if (bounds && map && mapReady) {
      const { west, south, east, north } = bounds;
      if (west === east && south === north) {
        map.flyTo({ center: [west, south], zoom: 18, pitch: facility3dRef.current ? 52 : 0, bearing: -16, duration: 850 });
      } else {
        map.fitBounds([[west, south], [east, north]], { padding: 56, maxZoom: 18, duration: 850 });
      }
    }
  };

  const resetFacilityData = () => {
    setFacilityData(GNL1Z_FACILITY_GEOJSON);
    setFacilityLayerName(null);
    setFacilityError("");
    setSelectedAsset(null);
  };

  const downloadFacilityStarter = () => {
    const file = new Blob([JSON.stringify(GNL1Z_FACILITY_GEOJSON, null, 2)], { type: "application/geo+json" });
    const url = window.URL.createObjectURL(file);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "gnl1z_facility.geojson";
    anchor.click();
    window.URL.revokeObjectURL(url);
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

  const toggleFacility3d = () => {
    const map = mapRef.current;
    if (!map) return;
    const enabled = !facility3dRef.current;
    facility3dRef.current = enabled;
    setFacility3dEnabled(enabled);
    if (map.getLayer(FACILITY_LAYER_IDS[0])) {
      map.setLayoutProperty(FACILITY_LAYER_IDS[0], "visibility", enabled ? "visible" : "none");
    }
    facilityLandmarksLayerRef.current?.setVisible(enabled);
    map.easeTo({
      pitch: terrainEnabledRef.current ? 52 : enabled ? 40 : 0,
      bearing: terrainEnabledRef.current ? -16 : enabled ? -8 : 0,
      duration: 650,
    });
  };

  const toggleTerrain = () => {
    const map = mapRef.current;
    if (!map) return;
    const enabled = !terrainEnabledRef.current;
    terrainEnabledRef.current = enabled;
    map.setTerrain(enabled ? { source: "terrain", exaggeration: 1.15 } : null);
    map.easeTo({
      pitch: enabled ? 52 : facility3dRef.current ? 40 : 0,
      bearing: enabled ? -16 : facility3dRef.current ? -8 : 0,
      duration: 650,
    });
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

  const activeBasemap = BASEMAP_LAYOUTS.find((layout) => layout.id === basemapLayout) ?? BASEMAP_LAYOUTS[0];

  const returnToReference = () => {
    resetToReference();
    setLayersPanelOpen(false);
    setSearchValue("");
    setSearchError("");
    setSelectedFeature(null);
    setSelectedAsset(null);
  };

  return (
    <div className="bg-background p-2 md:p-3">
      <h1 className="sr-only">GNL1Z · Arzew</h1>
      <section
        className="geo-map relative isolate h-[calc(100dvh-10rem)] min-h-[360px] overflow-hidden rounded-xl border border-border bg-slate-200 shadow-card dark:bg-slate-950 md:h-[calc(100dvh-7rem)] md:min-h-[480px]"
        aria-label={L("GNL1Z interactive map", "Carte interactive de GNL1Z")}
      >
        <div ref={mapContainerRef} className="absolute inset-0" data-testid="geo-map-canvas" />

        {!mapReady && !mapUnavailable && (
          <div className="pointer-events-none absolute inset-0 z-[2] grid place-items-center bg-background/20 text-xs font-medium text-foreground backdrop-blur-[1px]" aria-live="polite">
            {L("Loading map…", "Chargement de la carte…")}
          </div>
        )}
        {mapUnavailable && (
          <div className="absolute bottom-16 left-3 z-[8] flex max-w-sm items-center gap-2 rounded-lg border border-amber-500/30 bg-background/95 px-3 py-2 text-[11px] shadow-lg" role="status">
            <Unplug className="h-4 w-4 shrink-0 text-amber-600" />
            <span>{L("Map tiles are unavailable. Try another map layout.", "Tuiles cartographiques indisponibles. Essayez un autre fond.")}</span>
          </div>
        )}

        <div className="absolute left-3 right-16 top-3 z-[10] sm:right-auto sm:w-[min(34rem,calc(100vw-7rem))]">
          <div className="mb-2 inline-flex max-w-full items-center gap-2 rounded-md border border-border/80 bg-background/95 px-2.5 py-1.5 text-[11px] font-semibold shadow backdrop-blur">
            <Globe2 className="h-3.5 w-3.5 shrink-0 text-primary" />
            <span>GNL1Z · Arzew</span>
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-orange-500" aria-hidden="true" />
            <span className="truncate font-normal text-muted-foreground" title={L("This supplied map reference is not a surveyed boundary, entrance, building or equipment location.", "Ce point cartographique fourni n'est pas une limite levée, une entrée, un bâtiment ou un équipement.")}>{L("Map reference · not surveyed", "Référence cartographique · non levée")}</span>
          </div>

          <form onSubmit={submitMapSearch} className="flex gap-2 rounded-xl border border-border/80 bg-background/95 p-1.5 shadow-xl backdrop-blur" role="search">
            <label className="relative min-w-0 flex-1">
              <span className="sr-only">{L("Search places inside GNL1Z", "Rechercher des lieux dans GNL1Z")}</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input
                type="search"
                value={searchValue}
                onChange={(event) => { setSearchValue(event.target.value); setSearchError(""); setLayersPanelOpen(false); }}
                placeholder={L("Search places, asset tags, or coordinates…", "Rechercher lieux, tags ou coordonnées…")}
                aria-label={L("Search places inside GNL1Z", "Rechercher des lieux dans GNL1Z")}
                aria-invalid={Boolean(searchError)}
                aria-autocomplete="list"
                aria-expanded={Boolean(searchValue.trim() && !parseCoordinateInput(searchValue))}
                aria-controls={searchValue.trim() && !parseCoordinateInput(searchValue) ? "geo-place-search-results" : undefined}
                className="h-10 w-full rounded-lg border-0 bg-transparent pl-9 pr-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
              />
            </label>
            <Button type="submit" size="sm" className="h-10 shrink-0 px-3" aria-label={L("Search map", "Rechercher sur la carte")}>
              <Search className="h-4 w-4" /><span className="hidden sm:inline">{L("Go", "Aller")}</span>
            </Button>
          </form>

          {searchError && <p className="mt-1 rounded-md border border-destructive/20 bg-background/95 px-3 py-2 text-xs text-destructive shadow" role="alert">{searchError}</p>}
          {searchValue.trim() && !parseCoordinateInput(searchValue) && (
            <div id="geo-place-search-results" className="mt-1 max-h-[min(55vh,26rem)] overflow-y-auto rounded-xl border border-border bg-background/95 p-1.5 shadow-xl backdrop-blur" aria-label={L("GNL1Z place search results", "Résultats de recherche de lieux GNL1Z")}>
              {facilitySearchResults.length ? facilitySearchResults.map((feature) => (
                <button
                  key={feature.properties.asset_id}
                  type="button"
                  onClick={() => { selectFacilityAsset(feature); setSearchValue(""); }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: FACILITY_CATEGORY_SWATCHES[feature.properties.category] }} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-medium">{feature.properties.name} · {feature.properties.asset_id}</span>
                    <span className="mt-0.5 block truncate font-mono text-[10px] text-muted-foreground">{feature.properties.sheet_ref}</span>
                  </span>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-[9px] ${feature.geometry ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "bg-muted text-muted-foreground"}`}>
                    {feature.geometry ? L("Mapped", "Localisé") : L("Not mapped", "Non localisé")}
                  </span>
                </button>
              )) : (
                <p className="px-2.5 py-3 text-xs text-muted-foreground">{L("No matching GNL1Z place. Try a name or equipment tag.", "Aucun lieu GNL1Z correspondant. Essayez un nom ou un tag d'équipement.")}</p>
              )}
              {facilitySearchResults.length > 0 && <p className="border-t border-border px-2.5 pt-2 text-[10px] text-muted-foreground">{L("Unmapped records are searchable, but cannot be positioned on the map until reviewed geometry is available.", "Les éléments non localisés sont consultables, mais ne peuvent pas être placés sur la carte avant validation de leur géométrie.")}</p>}
            </div>
          )}
        </div>

        <div className="absolute right-3 top-3 z-[12] flex flex-col overflow-hidden rounded-lg border border-border bg-background/95 shadow-lg backdrop-blur">
          <button type="button" className="geo-control-button" onClick={() => zoomBy(1)} disabled={!mapReady} aria-label={L("Zoom in", "Zoomer")}><ZoomIn className="h-4 w-4" /></button>
          <button type="button" className="geo-control-button border-t border-border" onClick={() => zoomBy(-1)} disabled={!mapReady} aria-label={L("Zoom out", "Dézoomer")}><ZoomOut className="h-4 w-4" /></button>
          <button type="button" className="geo-control-button border-t border-border" onClick={returnToReference} disabled={!mapReady} aria-label={L("Return to GNL1Z map reference", "Revenir à la référence cartographique GNL1Z")} title={L("Return to the supplied map reference", "Revenir au point cartographique fourni")}>
            <RotateCcw className="h-4 w-4" />
          </button>
          <button
            type="button"
            className={`geo-control-button border-t border-border ${layersPanelOpen ? "bg-primary/10 text-primary" : ""}`}
            onClick={() => { setLayersPanelOpen((open) => !open); setSearchValue(""); setSearchError(""); }}
            aria-label={L("Map layouts and layers", "Fonds et couches cartographiques")}
            aria-expanded={layersPanelOpen}
            aria-controls="geo-map-layers-panel"
            title={L("Map layouts and layers", "Fonds et couches cartographiques")}
          >
            <Layers3 className="h-4 w-4" />
          </button>
          <button type="button" className="geo-control-button border-t border-border" onClick={copyViewLink} aria-label={L("Copy map link", "Copier le lien de la carte")} title={L("Copy map link", "Copier le lien de la carte")}>
            <Share2 className="h-4 w-4" />
          </button>
        </div>

        <section id="geo-map-layers-panel" hidden={!layersPanelOpen} className="absolute left-3 right-3 top-[6.5rem] z-[11] max-h-[calc(100%-8rem)] overflow-y-auto rounded-xl border border-border bg-background/95 p-3 shadow-2xl backdrop-blur sm:left-auto sm:right-14 sm:top-3 sm:w-[min(22rem,calc(100vw-4.75rem))] sm:max-h-[calc(100%-5rem)]" aria-label={L("Map layouts and layers", "Fonds cartographiques et couches de données")}>
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold">{L("Map layouts", "Fonds cartographiques")}</h2>
                <p className="mt-0.5 text-[10px] text-muted-foreground">{L("Choose a map style", "Choisissez un style de carte")}</p>
              </div>
              <button type="button" className="geo-control-button h-8 w-8 rounded-md" onClick={() => setLayersPanelOpen(false)} aria-label={L("Close map layers", "Fermer les couches cartographiques")}><X className="h-4 w-4" /></button>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2">
              {BASEMAP_LAYOUTS.map((layout) => {
                const LayoutIcon = layout.id === "satellite" ? Satellite : layout.id === "dark" ? Moon : layout.id === "light" ? Sun : layout.id === "topographic" ? Mountain : MapIcon;
                const active = basemapLayout === layout.id;
                return (
                  <button
                    key={layout.id}
                    type="button"
                    onClick={() => setBasemapLayout(layout.id)}
                    aria-pressed={active}
                    className={`flex min-h-12 items-center gap-2 rounded-lg border px-2.5 py-2 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${active ? "border-primary bg-primary/10 text-primary" : "border-border bg-card hover:bg-muted"}`}
                  >
                    <LayoutIcon className="h-4 w-4 shrink-0" />
                    <span>{L(layout.en, layout.fr)}</span>
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-[9px] leading-relaxed text-muted-foreground">{activeBasemap.credit}</p>

            <div className="mt-3 space-y-2 border-t border-border pt-3">
              <button type="button" className="flex w-full items-center justify-between gap-3 rounded-lg border border-border px-3 py-2 text-left text-xs hover:bg-muted" onClick={toggleTerrain} aria-pressed={view.terrain3d}>
                <span className="flex items-center gap-2"><Mountain className="h-4 w-4 text-primary" />{L("Regional terrain relief", "Relief topographique régional")}</span>
                <span className="text-[10px] text-muted-foreground">{view.terrain3d ? L("On", "Activé") : L("Off", "Désactivé")}</span>
              </button>
              <button type="button" className="flex w-full items-center justify-between gap-3 rounded-lg border border-border px-3 py-2 text-left text-xs hover:bg-muted" onClick={toggleFacility3d} aria-pressed={facility3dEnabled}>
                <span className="flex items-center gap-2"><Building2 className="h-4 w-4 text-primary" />{L("3D asset models", "Modèles d'actifs 3D")}</span>
                <span className="text-[10px] text-muted-foreground">{facility3dEnabled ? L("On", "Activé") : L("Off", "Désactivé")}</span>
              </button>
            </div>

            <label className="mt-3 grid gap-1 border-t border-border pt-3 text-[10px] font-medium text-muted-foreground">
              {L("Height display filter", "Filtre d'affichage des hauteurs")}
              <select
                aria-label={L("Filter assets by verified or placeholder height", "Filtrer les actifs par hauteur vérifiée ou provisoire")}
                value={heightSourceFilter}
                onChange={(event) => setHeightSourceFilter(event.target.value as HeightSourceFilter)}
                className="h-9 rounded-md border border-input bg-card px-2 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <option value="all">{L("All places", "Tous les lieux")}</option>
                <option value="drawing_verified">{L("Drawing-verified heights", "Hauteurs vérifiées sur plan")}</option>
                <option value="placeholder">{L("Placeholder heights", "Hauteurs provisoires")}</option>
              </select>
            </label>

            <div className="mt-3 border-t border-border pt-3">
              <p className="mb-2 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground"><Layers3 className="h-3.5 w-3.5" />{L("Data layers", "Couches de données")}</p>
              <div className="flex flex-wrap gap-2">
                <input id="facility-geojson-file" type="file" accept=".geojson,.json,application/geo+json,application/json" className="sr-only" onChange={loadFacilityGeoJson} disabled={!mapReady} aria-label={L("Load local facility GeoJSON", "Charger un GeoJSON local de l'usine")} />
                <label htmlFor="facility-geojson-file" className={`geo-external-link min-h-8 flex-1 py-1.5 ${mapReady ? "cursor-pointer" : "cursor-not-allowed opacity-50"}`}><Upload className="h-3.5 w-3.5" />{L("Facility GeoJSON", "GeoJSON de l'usine")}</label>
                <input id="survey-geojson-file" type="file" accept=".geojson,.json,application/geo+json,application/json" className="sr-only" onChange={loadSurveyGeoJson} disabled={!mapReady} aria-label={L("Load RFC 7946 GeoJSON", "Charger un GeoJSON RFC 7946")} />
                <label htmlFor="survey-geojson-file" className={`geo-external-link min-h-8 flex-1 py-1.5 ${mapReady ? "cursor-pointer" : "cursor-not-allowed opacity-50"}`}><Upload className="h-3.5 w-3.5" />{L("Local GeoJSON overlay", "Couche GeoJSON locale")}</label>
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" className="h-8 text-[10px]" onClick={downloadFacilityStarter}><FileDown className="h-3.5 w-3.5" />{L("Download place list", "Télécharger la liste")}</Button>
                {facilityLayerName && <Button type="button" size="sm" variant="ghost" className="h-8 text-[10px]" onClick={resetFacilityData}>{L("Restore starter", "Restaurer le modèle")}</Button>}
                {surveyLayer && <Button type="button" size="sm" variant="ghost" className="h-8 text-[10px]" onClick={removeSurveyGeoJson}>{L("Remove overlay", "Retirer la couche")}</Button>}
              </div>
              <p className="mt-2 text-[10px] leading-relaxed text-muted-foreground">
                {facilityLayerName
                  ? `${facilityLayerName} · ${L("local session only", "session locale uniquement")}`
                  : facilityGeometryCount === 0
                    ? L("The bundled place list is searchable; map positions appear when reviewed geometry is loaded.", "La liste de lieux intégrée est consultable ; les positions apparaîtront avec une géométrie vérifiée et chargée.")
                    : L("Facility geometries are shown from the current local/server data source.", "Les géométries de l'usine proviennent des données locales/serveur actuelles.")}
              </p>
              {surveyLayer && <p className="mt-1 text-[10px] text-muted-foreground">{surveyLayer.name} · {surveyLayer.featureCount.toLocaleString()} {L("features", "entités")}</p>}
              {facilityError && <p className="mt-2 text-[10px] text-destructive" role="alert">{facilityError}</p>}
              {surveyError && <p className="mt-2 text-[10px] text-destructive" role="alert">{surveyError}</p>}
            </div>

            <details className="mt-3 border-t border-border pt-3">
              <summary className="cursor-pointer select-none text-[10px] font-semibold text-muted-foreground">{L("Reference and accuracy", "Référence et précision")}</summary>
              <p className="mt-2 font-mono text-[11px] tabular-nums">{formatCoordinatePair(GNL1Z_REFERENCE_POINT)}</p>
              <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">{L("This supplied map reference is not a surveyed boundary, entrance, building or equipment location. Six decimal places describe coordinate resolution, not positional accuracy. Do not use this view for field navigation, work permits, isolation or emergency response.", "Ce point cartographique fourni n'est pas une limite levée, une entrée, un bâtiment ou un équipement. Six décimales décrivent la résolution, pas la précision. N'utilisez pas cette vue pour la navigation terrain, les permis de travail, les consignations ou les urgences.")}</p>
            </details>
          </section>

        {selectedFeature && (
          <div className="absolute bottom-16 left-3 z-[8] max-w-[min(24rem,calc(100%-1.5rem))] rounded-lg border border-border bg-background/95 px-3 py-2 shadow-lg backdrop-blur" role="status">
            <p className="truncate text-xs font-medium">{selectedFeature.sourceName}</p>
            {Object.entries(selectedFeature.properties).slice(0, 2).map(([key, value]) => (
              <p key={key} className="mt-1 truncate font-mono text-[10px] text-muted-foreground">{key}: {propertyLabel(value)}</p>
            ))}
            <p className="mt-1 text-[9px] text-muted-foreground">{L("Local feature · not matched to the asset register", "Entité locale · non rapprochée du registre des actifs")}</p>
          </div>
        )}

        <div className="pointer-events-none absolute bottom-3 left-3 z-[7] flex max-w-[calc(100%-5rem)] flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background/95 px-2.5 py-1.5 font-mono text-[10px] text-foreground shadow backdrop-blur">
            <Building2 className="h-3 w-3 text-primary" />
            {facilityGeometryCount === 0
              ? `${facilityData.features.length.toLocaleString()} ${L("searchable places · positions not mapped", "lieux consultables · positions non localisées")}`
              : `${facilityData.features.length.toLocaleString()} ${L("places ·", "lieux ·")} ${facilityGeometryCount} ${L("mapped", "localisés")}`}
          </span>
          <span className="rounded-md border border-border bg-background/95 px-2.5 py-1.5 font-mono text-[10px] text-muted-foreground shadow backdrop-blur">{formatCoordinatePair(view)} · z {view.zoom.toFixed(1)}</span>
        </div>

        {selectedPoint && (
          <div className="absolute bottom-14 left-3 z-[8] flex items-center gap-1 rounded-lg border border-cyan-500/30 bg-background/95 p-1 shadow-lg backdrop-blur">
            <Navigation className="ml-1 h-3.5 w-3.5 text-cyan-600" />
            <span className="px-1 font-mono text-[10px] text-foreground">{formatCoordinatePair(selectedPoint)}</span>
            <Button type="button" variant="ghost" size="icon" className="h-7 w-7" onClick={() => copyCoordinates(selectedPoint)} aria-label={L("Copy selected coordinates", "Copier les coordonnées sélectionnées")}><Copy className="h-3.5 w-3.5" /></Button>
            <Button type="button" variant="ghost" size="icon" className="h-7 w-7" onClick={() => setSelectedPoint(null)} aria-label={L("Clear selected pin", "Effacer le point sélectionné")}><X className="h-3.5 w-3.5" /></Button>
          </div>
        )}

        <p className="sr-only" aria-live="polite">{copyMessage}</p>
        <FacilityAssetDrawer
          asset={selectedAssetForDrawer}
          persistenceState={persistenceState === "connected" && selectedAssetId && !remoteAssetIds.has(selectedAssetId) ? "offline" : persistenceState}
          inspectionNotes={inspectionNotes}
          inspectionNotesError={inspectionNotesError}
          isSaving={isSavingAudit}
          isAddingNote={isAddingInspectionNote}
          onSaveAudit={saveFacilityAudit}
          onAddInspectionNote={addInspectionNote}
          onClose={() => setSelectedAsset(null)}
        />
      </section>
    </div>
  );
}
