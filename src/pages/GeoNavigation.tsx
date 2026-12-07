import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import * as maplibregl from "maplibre-gl";
import type { StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import "./GeoNavigation.css";
import {
  AlertTriangle,
  ArrowUpRight,
  Building2,
  Camera,
  Check,
  Copy,
  Crosshair,
  ExternalLink,
  FileDown,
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
  FACILITY_CATEGORIES,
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
type CameraPreset = "overview" | "trains" | "tanks" | "loadingDock" | "utilities";

const CAMERA_PRESETS: Array<{ id: CameraPreset; en: string; fr: string }> = [
  { id: "overview", en: "Overview", fr: "Vue d'ensemble" },
  { id: "trains", en: "Trains 100–600", fr: "Trains 100–600" },
  { id: "tanks", en: "LNG Tanks", fr: "Réservoirs GNL" },
  { id: "loadingDock", en: "Loading Dock", fr: "Quai de chargement" },
  { id: "utilities", en: "Utilities", fr: "Utilités" },
];

function featuresForCameraPreset(features: FacilityAssetFeature[], preset: CameraPreset): FacilityAssetFeature[] {
  switch (preset) {
    case "trains":
      return features.filter((feature) => /^TRAIN-(100|200|300|400|500|600)$/.test(feature.properties.asset_id));
    case "tanks":
      return features.filter((feature) => /^810-I-90[1-3]$/.test(feature.properties.asset_id));
    case "loadingDock":
      return features.filter((feature) =>
        feature.properties.asset_id === "LNG-LOADING-DOCK"
        || /^LIGHT-TOWER-0[1-4]$/.test(feature.properties.asset_id)
        || feature.properties.sheet_ref.includes("30-810-2"),
      );
    case "utilities":
      return features.filter((feature) => feature.properties.category === "utilities");
    case "overview":
      return [];
  }
}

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
  const [facilityQuery, setFacilityQuery] = useState("");
  const [facilityError, setFacilityError] = useState("");
  const [selectedAsset, setSelectedAsset] = useState<FacilityAssetFeature | null>(null);
  const [facility3dEnabled, setFacility3dEnabled] = useState(true);
  const [heightSourceFilter, setHeightSourceFilter] = useState<HeightSourceFilter>("all");
  const [cameraPresetMessage, setCameraPresetMessage] = useState("");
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
    () => facilityQuery.trim() ? searchFacilityFeatures(facilityQuery, visibleFacilityFeatures) : [],
    [visibleFacilityFeatures, facilityQuery],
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
        pitch: initialView.terrain3d ? 52 : 40,
        bearing: initialView.terrain3d ? -16 : -8,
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
        pitch: facility3dRef.current ? 40 : 0,
        bearing: facility3dRef.current ? -8 : 0,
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

  const focusCameraPreset = (preset: CameraPreset) => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    setSelectedAsset(null);
    setSelectedPoint(null);
    if (preset === "overview") {
      setCameraPresetMessage("");
      resetToReference();
      return;
    }
    const matches = featuresForCameraPreset(facilityData.features as FacilityAssetFeature[], preset);
    const bounds = facilityFeaturesBounds(matches);
    if (!bounds) {
      setCameraPresetMessage(L("This preset is waiting for georeferenced facility features; no positions were invented.", "Ce préréglage attend des entités d'usine géoréférencées ; aucune position n'a été inventée."));
      return;
    }
    setCameraPresetMessage("");
    if (bounds.west === bounds.east && bounds.south === bounds.north) {
      map.flyTo({ center: [bounds.west, bounds.south], zoom: 18, pitch: facility3dRef.current ? 52 : 0, bearing: -16, duration: 850 });
    } else {
      map.fitBounds([[bounds.west, bounds.south], [bounds.east, bounds.north]], { padding: 64, maxZoom: 17, duration: 850 });
    }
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
    setFacilityQuery("");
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
              <button type="button" className="geo-control-button border-t border-border" onClick={toggleFacility3d} disabled={!mapReady} aria-label={facility3dEnabled ? L("Turn facility 3D extrusions off", "Désactiver les extrusions 3D des actifs") : L("Turn facility 3D extrusions on", "Activer les extrusions 3D des actifs")} aria-pressed={facility3dEnabled} title={L("Only local georeferenced asset polygons are extruded; the current starter has no footprints.", "Seuls les polygones d'actifs géoréférencés localement sont extrudés ; le jeu de départ actuel ne contient aucun contour.")}>
                <Building2 className={`h-4 w-4 ${facility3dEnabled ? "text-primary" : ""}`} />
              </button>
              <button type="button" className="geo-control-button border-t border-border" onClick={toggleTerrain} disabled={!mapReady} aria-label={view.terrain3d ? L("Turn 3D terrain off", "Désactiver le relief 3D") : L("Turn 3D terrain on", "Activer le relief 3D")} aria-pressed={view.terrain3d} title={L("Regional terrain only — not a 3D plant model", "Relief régional uniquement — pas un modèle 3D de l'usine")}>
                <Mountain className={`h-4 w-4 ${view.terrain3d ? "text-primary" : ""}`} />
              </button>
            </div>
            <div className="pointer-events-none absolute bottom-3 left-3 z-[2] flex flex-wrap gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background/95 px-2.5 py-1.5 font-mono text-[10px] text-foreground shadow backdrop-blur">
                <span className="h-2 w-2 rounded-full bg-orange-500 ring-2 ring-orange-500/20" />{L("Provided reference", "Référence fournie")}
              </span>
              {selectedPoint && <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background/95 px-2.5 py-1.5 font-mono text-[10px] text-foreground shadow backdrop-blur"><span className="h-2 w-2 rotate-45 rounded-[1px] bg-cyan-500" />{L("Selected point", "Point sélectionné")}</span>}
              <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background/95 px-2.5 py-1.5 font-mono text-[10px] text-foreground shadow backdrop-blur">
                <Building2 className="h-3 w-3 text-primary" />
                {facilityGeometryCount === 0 ? L("No georeferenced asset footprints", "Aucun contour d'actif géoréférencé") : `${facilityGeometryCount} ${L("local asset geometries", "géométries d'actifs locales")}`}
              </span>
              {facilityData.features.some((feature) => feature.properties.height_source === "placeholder") && (
                <span className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/30 bg-background/95 px-2.5 py-1.5 font-mono text-[10px] text-amber-800 shadow backdrop-blur dark:text-amber-200">
                  <span className="h-2 w-2 rounded-sm border border-amber-600 bg-amber-400/40" />{L("Translucent heights are visual placeholders", "Les hauteurs translucides sont des placeholders visuels")}
                </span>
              )}
              {view.terrain3d && <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background/95 px-2.5 py-1.5 font-mono text-[10px] text-foreground shadow backdrop-blur"><Layers3 className="h-3 w-3 text-primary" />{L("Regional terrain", "Relief régional")}</span>}
            </div>
          </div>
          <div className="flex flex-col gap-1.5 border-t border-border bg-muted/30 px-3 py-2.5 text-[10px] text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
            <p className="font-mono tabular-nums">{L("Map center", "Centre de la carte")}: {formatCoordinatePair(view)} · z {view.zoom.toFixed(2)}</p>
            <p>{L("Basemap © OpenStreetMap contributors", "Fond cartographique © OpenStreetMap contributors")}</p>
          </div>
        </section>

        <aside className="space-y-4" aria-label={L("Location details and data quality", "Détails du lieu et qualité des données")}>
          <section className="rounded-xl border border-primary/20 bg-card p-4 shadow-card" aria-label={L("Facility digital twin", "Jumeau numérique de l'usine")}>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2">
                <Building2 className="h-4 w-4 text-primary" />
                <h2 className="text-sm font-semibold">{L("Facility digital twin", "Jumeau numérique de l'usine")}</h2>
              </div>
              <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-200">
                {L("Draft", "Brouillon")}
              </span>
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
              {facilityData.features.length.toLocaleString()} {L("candidate assets", "actifs candidats")} · {facilityGeometryCount} {L("geometries", "géométries")} · {persistenceState === "connected" && !facilityLayerName ? L("Supabase + local fallback", "Supabase + solution locale") : facilityLayerName ? L("local file session", "session de fichier locale") : persistenceState === "loading" ? L("checking Supabase", "vérification de Supabase") : L("offline local data", "données locales hors ligne")}
            </p>
            <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
              <p className="flex items-center gap-2 text-[11px] font-semibold text-amber-800 dark:text-amber-200">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />{L("No invented asset positions", "Aucune position d'actif inventée")}
              </p>
              <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">
                {facilityGeometryCount === 0
                  ? L("The starter intentionally has null geometries. The supplied map center is a view reference only. Load a locally digitized QGIS export to show assets on the map.", "Le jeu de départ a volontairement des géométries nulles. Le centre cartographique fourni est uniquement un point de vue. Chargez un export QGIS numérisé localement pour afficher les actifs.")
                  : L("Loaded coordinates are from a local GeoJSON file and are not independently survey-verified.", "Les coordonnées chargées proviennent d'un GeoJSON local et ne sont pas vérifiées par un levé indépendant.")}
              </p>
              <p className="mt-2 text-[10px] leading-relaxed text-amber-800 dark:text-amber-200">
                DS-00-000-001 Rev 3 not supplied · {L("applicable equipment-register verification pending", "vérification applicable du registre des équipements en attente")}.
              </p>
            </div>

            <div className="mt-3 grid gap-2">
              <label className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <input
                  type="search"
                  value={facilityQuery}
                  onChange={(event) => setFacilityQuery(event.target.value)}
                  placeholder={L("Search tag, name, or drawing…", "Rechercher tag, nom ou plan…")}
                  aria-label={L("Search facility assets by tag, name, or drawing", "Rechercher les actifs par tag, nom ou plan")}
                  className="h-9 w-full rounded-md border border-input bg-background pl-9 pr-3 text-xs outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
                />
              </label>
              {facilityQuery.trim() && (
                <div className="max-h-56 space-y-1 overflow-y-auto rounded-md border border-border p-1" aria-label={L("Facility asset search results", "Résultats de recherche des actifs")}>
                  {facilitySearchResults.length ? facilitySearchResults.map((feature) => (
                    <button
                      key={feature.properties.asset_id}
                      type="button"
                      onClick={() => selectFacilityAsset(feature)}
                      className="flex w-full flex-col gap-1 rounded px-2 py-2 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="flex w-full items-start gap-2 text-xs font-medium">
                        <span className="mt-1 h-2 w-2 shrink-0 rounded-sm" style={{ backgroundColor: FACILITY_CATEGORY_SWATCHES[feature.properties.category] }} />
                        <span className="min-w-0 flex-1 break-words">{feature.properties.name}</span>
                        <span className="shrink-0 rounded border border-border px-1.5 py-0.5 font-mono text-[9px] text-muted-foreground">
                          {feature.properties.height_source === "placeholder" ? L("visual height", "hauteur visuelle") : L("drawing height", "hauteur plan")}
                        </span>
                      </span>
                      <span className="pl-4 font-mono text-[9px] text-muted-foreground">{feature.properties.asset_id} · {feature.properties.sheet_ref}</span>
                    </button>
                  )) : <p className="px-2 py-3 text-center text-[10px] text-muted-foreground">{L("No matching assets.", "Aucun actif correspondant.")}</p>}
                </div>
              )}
              {!facilityQuery.trim() && <p className="text-[10px] text-muted-foreground">{L("Search a candidate tag to inspect its full audit properties.", "Recherchez un tag candidat pour consulter ses propriétés d'audit complètes.")}</p>}
            </div>

            <label className="mt-3 grid gap-1 text-[10px] font-medium text-muted-foreground">
              {L("Height confidence filter", "Filtre de fiabilité des hauteurs")}
              <select
                aria-label={L("Filter assets by verified or placeholder height", "Filtrer les actifs par hauteur vérifiée ou provisoire")}
                value={heightSourceFilter}
                onChange={(event) => setHeightSourceFilter(event.target.value as HeightSourceFilter)}
                className="h-9 rounded-md border border-input bg-background px-2 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <option value="all">{L("All assets", "Tous les actifs")}</option>
                <option value="drawing_verified">{L("Drawing-verified heights", "Hauteurs vérifiées sur plan")}</option>
                <option value="placeholder">{L("Placeholder heights", "Hauteurs provisoires")}</option>
              </select>
            </label>

            <div className="mt-3 rounded-lg border border-border bg-muted/15 p-3" aria-label={L("Facility camera presets", "Préréglages de caméra de l'usine")}>
              <p className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground"><Camera className="h-3.5 w-3.5" />{L("Camera presets", "Préréglages de caméra")}</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {CAMERA_PRESETS.map((preset) => {
                  const canFocus = preset.id === "overview" || facilityFeaturesBounds(featuresForCameraPreset(facilityData.features as FacilityAssetFeature[], preset.id)) !== null;
                  return (
                    <Button
                      key={preset.id}
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 px-2 text-[10px]"
                      disabled={!mapReady || !canFocus}
                      title={!canFocus ? L("Waiting for georeferenced facility features.", "En attente d'entités d'usine géoréférencées.") : undefined}
                      onClick={() => focusCameraPreset(preset.id)}
                    >
                      {L(preset.en, preset.fr)}
                    </Button>
                  );
                })}
              </div>
              {cameraPresetMessage && <p className="mt-2 text-[10px] leading-relaxed text-amber-700 dark:text-amber-300" role="status">{cameraPresetMessage}</p>}
              <p className="mt-2 text-[10px] leading-relaxed text-muted-foreground">{L("Asset presets remain disabled until the imported or server-sourced GeoJSON contains asset geometries.", "Les préréglages d'actifs restent désactivés tant que le GeoJSON importé ou fourni par le serveur ne contient pas de géométries d'actifs.")}</p>
            </div>

            <div className="mt-3 flex flex-wrap gap-1.5" aria-label={L("Facility asset categories", "Catégories d'actifs de l'usine")}>
              {FACILITY_CATEGORIES.map((category) => (
                <span key={category} className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/20 px-2 py-1 text-[9px] text-muted-foreground">
                  <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: FACILITY_CATEGORY_SWATCHES[category] }} />
                  {category.replace(/_/g, " ")}
                </span>
              ))}
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              <input
                id="facility-geojson-file"
                type="file"
                accept=".geojson,.json,application/geo+json,application/json"
                className="sr-only"
                onChange={loadFacilityGeoJson}
                disabled={!mapReady}
                aria-label={L("Load local facility GeoJSON", "Charger un GeoJSON local de l'usine")}
              />
              <label htmlFor="facility-geojson-file" className={`geo-external-link min-h-9 flex-1 ${mapReady ? "cursor-pointer" : "cursor-not-allowed opacity-50"}`}>
                <Upload className="h-3.5 w-3.5" />{L("Load facility GeoJSON", "Charger le GeoJSON des actifs")}
              </label>
              <Button type="button" size="sm" variant="outline" className="h-9" onClick={downloadFacilityStarter}>
                <FileDown className="h-3.5 w-3.5" />{L("Download starter", "Télécharger le modèle")}
              </Button>
            </div>
            <p className="mt-2 text-[10px] leading-relaxed text-muted-foreground">
              {facilityLayerName
                ? `${facilityLayerName} · ${L("loaded locally; not uploaded or saved", "chargé localement ; non téléversé ni enregistré")}`
                : persistenceState === "connected"
                  ? L("Supabase records are overlaid by asset ID; local GeoJSON upload remains available as a fallback.", "Les enregistrements Supabase sont fusionnés par tag d'actif ; le chargement GeoJSON local reste disponible en solution de repli.")
                  : L("The bundled GeoJSON remains available offline. See the QGIS workflow for the five drawing-to-imagery control matches.", "Le GeoJSON intégré reste disponible hors ligne. Consultez le workflow QGIS pour les cinq correspondances dessin-imagerie.")}
            </p>
            {facilityLayerName && <Button type="button" size="sm" variant="ghost" className="mt-2 h-7 px-2 text-[10px]" onClick={resetFacilityData}>{L("Restore attribute-only starter", "Restaurer le modèle sans géométrie")}</Button>}
            {facilityError && <p className="mt-2 text-[10px] leading-relaxed text-destructive" role="alert">{facilityError}</p>}
          </section>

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
    </div>
  );
}
