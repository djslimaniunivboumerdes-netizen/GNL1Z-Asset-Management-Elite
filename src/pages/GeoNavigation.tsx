import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import * as maplibregl from "maplibre-gl";
import type { StyleSpecification } from "maplibre-gl";
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import "maplibre-gl/dist/maplibre-gl.css";
import "./GeoNavigation.css";
import {
  ArrowLeft,
  Building2,
  Compass,
  Copy,
  FileDown,
  Layers3,
  Map as MapIcon,
  MapPin,
  Moon,
  Mountain,
  Navigation,
  RotateCcw,
  RotateCw,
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
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { FacilityAssetDrawer, type FacilityPersistenceState } from "@/components/geo/FacilityAssetDrawer";
import { createFacilityLandmarksLayer, type FacilityLandmarksMapLayer } from "@/components/geo/FacilityLandmarksLayer";
import { useI18n } from "@/contexts/I18nContext";
import { EQUIPMENT, getEquipmentByTag, type Equipment } from "@/data";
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
  DEFAULT_GEO_BEARING,
  DEFAULT_GEO_PITCH,
  DEFAULT_GEO_ZOOM,
  GNL1Z_REFERENCE_POINT,
  MAX_GEO_PITCH,
  MAX_GEO_ZOOM,
  MIN_GEO_PITCH,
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
  addGeoQuickNote,
  geoQuickNoteTarget,
  readGeoQuickNotes,
  writeGeoQuickNotes,
  type GeoQuickNote,
  type GeoQuickNotesByTarget,
} from "@/lib/geoQuickNotes";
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
  glyphs: "https://basemaps.cartocdn.com/gl/fonts/{fontstack}/{range}.pbf",
  layers: [
    { id: "basemap-street", type: "raster", source: "osm", layout: { visibility: "none" } },
    { id: "basemap-light", type: "raster", source: "cartoLight", layout: { visibility: "none" } },
    { id: "basemap-dark", type: "raster", source: "cartoDark", layout: { visibility: "visible" } },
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
const FACILITY_LAYER_IDS = ["gnl1z-structures-3d", "gnl1z-pipeways", "gnl1z-equipment-points", "gnl1z-cad-labels"] as const;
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
type BasemapLayout = "light" | "dark" | "satellite";

const BASEMAP_LAYOUTS: Array<{ id: BasemapLayout; en: string; fr: string; layerId: string; credit: string }> = [
  { id: "satellite", en: "Satellite imagery", fr: "Imagerie satellite", layerId: "basemap-satellite", credit: "Tiles © Esri, Maxar, Earthstar Geographics, and the GIS User Community" },
  { id: "dark", en: "Dark engineering", fr: "Ingénierie sombre", layerId: "basemap-dark", credit: "© OpenStreetMap contributors © CARTO" },
  { id: "light", en: "Blueprint / light", fr: "Plan / clair", layerId: "basemap-light", credit: "© OpenStreetMap contributors © CARTO" },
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

function searchEquipmentRegister(query: string): Equipment[] {
  const normalized = query.trim().toLocaleLowerCase();
  if (!normalized) return [];
  const compactQuery = normalized.replace(/[\s._-]+/g, "");
  return EQUIPMENT.map((equipment, order) => {
    const tag = equipment.tag.toLocaleLowerCase();
    const compactTag = tag.replace(/[\s._-]+/g, "");
    const fields = [
      equipment.tag,
      equipment.name,
      equipment.name_en ?? "",
      equipment.name_fr ?? "",
      equipment.type.name,
      equipment.unit,
      equipment.section,
      equipment.notes ?? "",
    ].map((value) => value.toLocaleLowerCase());
    const matches = fields.some((value) => value.includes(normalized) || value.replace(/[\s._-]+/g, "").includes(compactQuery));
    if (!matches) return null;
    const score = compactTag === compactQuery ? 0 : tag.startsWith(normalized) ? 1 : fields[1].startsWith(normalized) ? 2 : 3;
    return { equipment, order, score };
  }).filter((entry): entry is { equipment: Equipment; order: number; score: number } => entry !== null)
    .sort((left, right) => left.score - right.score || left.order - right.order)
    .slice(0, 6)
    .map((entry) => entry.equipment);
}

function findFacilityAssetById(features: FacilityAssetFeature[], assetId: string | null): FacilityAssetFeature | null {
  if (!assetId) return null;
  return features.find((feature) => feature.properties.asset_id.toLocaleLowerCase() === assetId.toLocaleLowerCase()) ?? null;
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
  const [selectedAsset, setSelectedAsset] = useState<FacilityAssetFeature | null>(() =>
    findFacilityAssetById(GNL1Z_FACILITY_GEOJSON.features as FacilityAssetFeature[], searchParams.get("asset") ?? searchParams.get("tag")),
  );
  const [selectedEquipment, setSelectedEquipment] = useState<Equipment | null>(() =>
    getEquipmentByTag(searchParams.get("tag") ?? searchParams.get("asset") ?? "") ?? null,
  );
  const [facility3dEnabled, setFacility3dEnabled] = useState(true);
  const [pipewaysEnabled, setPipewaysEnabled] = useState(true);
  const [equipmentPointsEnabled, setEquipmentPointsEnabled] = useState(true);
  const [cadLabelsEnabled, setCadLabelsEnabled] = useState(true);
  const [heightSourceFilter, setHeightSourceFilter] = useState<HeightSourceFilter>("all");
  const [basemapLayout, setBasemapLayout] = useState<BasemapLayout>("dark");
  const [layersPanelOpen, setLayersPanelOpen] = useState(false);
  const [quickNotesByTarget, setQuickNotesByTarget] = useState<GeoQuickNotesByTarget>(() => readGeoQuickNotes());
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
  const equipmentSearchResults = useMemo(
    () => searchValue.trim() && !parseCoordinateInput(searchValue) ? searchEquipmentRegister(searchValue) : [],
    [searchValue],
  );
  const selectedAssetForDrawer = selectedAsset
    ? (facilityData.features as FacilityAssetFeature[]).find((feature) => feature.properties.asset_id === selectedAsset.properties.asset_id) ?? selectedAsset
    : null;
  const selectedAssetId = selectedAssetForDrawer?.properties.asset_id ?? null;
  const quickNoteTarget = selectedAssetForDrawer
    ? geoQuickNoteTarget.facility(selectedAssetForDrawer.properties.asset_id)
    : selectedEquipment
      ? geoQuickNoteTarget.equipment(selectedEquipment.tag)
      : selectedPoint
        ? geoQuickNoteTarget.pin(selectedPoint)
        : null;
  const quickNotesForSelection = quickNoteTarget ? quickNotesByTarget[quickNoteTarget] ?? [] : [];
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
  const highlightedAssetIdRef = useRef<string | null>(null);
  const initialSelectionFocusedRef = useRef(false);
  const mapErrorReportedRef = useRef(false);

  useEffect(() => {
    writeGeoQuickNotes(quickNotesByTarget);
  }, [quickNotesByTarget]);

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
        pitch: initialView.pitch,
        bearing: initialView.bearing,
        attributionControl: false,
        cooperativeGestures: false,
        dragRotate: true,
        pitchWithRotate: true,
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
      map.addSource(FACILITY_SOURCE_ID, { type: "geojson", data: facilityDataRef.current, promoteId: "asset_id" });
      map.addLayer({
        id: FACILITY_LAYER_IDS[0],
        type: "fill-extrusion",
        source: FACILITY_SOURCE_ID,
        filter: ["all", ["==", "$type", "Polygon"], ["!=", "category", "piping"]],
        paint: {
          "fill-extrusion-color": ["case", ["boolean", ["feature-state", "selected"], false], "#facc15", ["match", ["get", "category"], ...FACILITY_CATEGORY_COLORS]],
          "fill-extrusion-height": ["to-number", ["get", "height_m"], 0],
          "fill-extrusion-base": 0,
          "fill-extrusion-opacity": ["case", ["boolean", ["feature-state", "selected"], false], 0.98, ["==", ["get", "height_source"], "placeholder"], 0.42, 0.9],
          "fill-extrusion-vertical-gradient": true,
        },
      });
      map.addLayer({
        id: FACILITY_LAYER_IDS[1],
        type: "line",
        source: FACILITY_SOURCE_ID,
        filter: ["all", ["in", "$type", "LineString", "MultiLineString"], ["==", "category", "piping"]],
        paint: {
          "line-color": ["case", ["boolean", ["feature-state", "selected"], false], "#facc15", "#22d3ee"],
          "line-width": ["case", ["boolean", ["feature-state", "selected"], false], 5, 2.4],
          "line-opacity": ["case", ["==", ["get", "height_source"], "placeholder"], 0.66, 0.95],
        },
      });
      map.addLayer({
        id: FACILITY_LAYER_IDS[2],
        type: "circle",
        source: FACILITY_SOURCE_ID,
        filter: ["==", "$type", "Point"],
        paint: {
          "circle-radius": ["case", ["boolean", ["feature-state", "selected"], false], 8, 5],
          "circle-color": ["case", ["boolean", ["feature-state", "selected"], false], "#facc15", ["match", ["get", "category"], ...FACILITY_CATEGORY_COLORS]],
          "circle-opacity": ["case", ["==", ["get", "height_source"], "placeholder"], 0.62, 0.96],
          "circle-stroke-width": ["case", ["boolean", ["feature-state", "selected"], false], 3, 1.5],
          "circle-stroke-color": "#f8fafc",
        },
      });
      map.addLayer({
        id: FACILITY_LAYER_IDS[3],
        type: "symbol",
        source: FACILITY_SOURCE_ID,
        minzoom: 15,
        filter: ["has", "asset_id"],
        layout: {
          "text-field": ["coalesce", ["get", "tag"], ["get", "asset_id"], ["get", "name"]],
          "text-font": ["Open Sans Regular"],
          "text-size": ["interpolate", ["linear"], ["zoom"], 15, 9, 21, 13],
          "text-offset": [0, 1.25],
          "text-anchor": "top",
          "text-allow-overlap": false,
          "text-ignore-placement": false,
        },
        paint: {
          "text-color": ["case", ["boolean", ["feature-state", "selected"], false], "#fde047", "#67e8f9"],
          "text-halo-color": "#07111c",
          "text-halo-width": 1.5,
          "text-halo-blur": 0.2,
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
        pitch: map.getPitch(),
        bearing: map.getBearing(),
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
        setSelectedEquipment(getEquipmentByTag(asset.properties.asset_id) ?? null);
        setSelectedFeature(null);
        setSelectedPoint(null);
        return;
      }

      const point = { lat: event.lngLat.lat, lon: event.lngLat.lng };
      if (isValidCoordinate(point)) setSelectedPoint(point);
      setSelectedAsset(null);
      setSelectedEquipment(null);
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
    const visibility: Array<[string, boolean]> = [
      [FACILITY_LAYER_IDS[0], facility3dEnabled],
      [FACILITY_LAYER_IDS[1], pipewaysEnabled],
      [FACILITY_LAYER_IDS[2], equipmentPointsEnabled],
      [FACILITY_LAYER_IDS[3], cadLabelsEnabled],
    ];
    visibility.forEach(([layerId, enabled]) => {
      if (map.getLayer(layerId)) map.setLayoutProperty(layerId, "visibility", enabled ? "visible" : "none");
    });
    facilityLandmarksLayerRef.current?.setVisible(facility3dEnabled);
  }, [facility3dEnabled, pipewaysEnabled, equipmentPointsEnabled, cadLabelsEnabled, mapReady]);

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
      element: markerElement("geo-marker geo-marker-selected", L("Selected user pin — not a verified asset", "Point utilisateur — pas un actif vérifié")),
      anchor: "center",
    }).setLngLat([selectedPoint.lon, selectedPoint.lat]).addTo(map);
  }, [selectedPoint, mapReady, L]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const previousId = highlightedAssetIdRef.current;
    const nextId = selectedAssetForDrawer?.geometry ? selectedAssetId : null;
    if (previousId && previousId !== nextId) {
      map.setFeatureState?.({ source: FACILITY_SOURCE_ID, id: previousId }, { selected: false });
    }
    if (nextId) map.setFeatureState?.({ source: FACILITY_SOURCE_ID, id: nextId }, { selected: true });
    highlightedAssetIdRef.current = nextId;
  }, [selectedAssetForDrawer, selectedAssetId, mapReady]);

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
        pitch: DEFAULT_GEO_PITCH,
        bearing: DEFAULT_GEO_BEARING,
        duration: 900,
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
      setSelectedEquipment(null);
      mapRef.current?.flyTo({
        center: [point.lon, point.lat],
        zoom: Math.min(MAX_GEO_ZOOM, Math.max(view.zoom, 19)),
        pitch: Math.max(view.pitch, 46),
        bearing: view.bearing,
        duration: 1100,
      });
      setSearchValue("");
      return;
    }
    const resultCount = facilitySearchResults.length + equipmentSearchResults.length;
    if (resultCount === 1 && facilitySearchResults.length === 1) {
      setSearchError("");
      selectFacilityAsset(facilitySearchResults[0]);
      setSearchValue("");
      return;
    }
    if (resultCount === 1 && equipmentSearchResults.length === 1) {
      setSearchError("");
      selectEquipment(equipmentSearchResults[0]);
      setSearchValue("");
      return;
    }
    const coordinateLike = /^\s*[+-]?\d+(?:\.\d+)?\s*[,;]\s*[+-]?\d+(?:\.\d+)?\s*$/.test(query);
    setSearchError(coordinateLike
      ? L("Enter valid coordinates as latitude, longitude.", "Saisissez des coordonnées valides sous la forme latitude, longitude.")
      : "");
  };

  const focusFacilityAsset = useCallback((asset: FacilityAssetFeature) => {
    const bounds = facilityFeatureBounds(asset);
    const map = mapRef.current;
    if (!bounds || !map || !mapReady) return;
    const { west, south, east, north } = bounds;
    const pitch = facility3dRef.current ? Math.max(map.getPitch(), 52) : map.getPitch();
    const bearing = map.getBearing();
    if (west === east && south === north) {
      map.flyTo({ center: [west, south], zoom: 20.5, pitch, bearing, duration: 1200 });
    } else {
      map.fitBounds([[west, south], [east, north]], { padding: 76, maxZoom: 20.5, pitch, bearing, duration: 1200 });
    }
  }, [mapReady]);

  const selectFacilityAsset = (asset: FacilityAssetFeature) => {
    setSelectedAsset(asset);
    setSelectedEquipment(getEquipmentByTag(asset.properties.asset_id) ?? null);
    setSelectedFeature(null);
    setSelectedPoint(null);
    focusFacilityAsset(asset);
  };

  const selectEquipment = (equipment: Equipment) => {
    const linkedFeature = findFacilityAssetById(facilityData.features as FacilityAssetFeature[], equipment.tag);
    setSelectedEquipment(equipment);
    setSelectedAsset(linkedFeature);
    setSelectedFeature(null);
    setSelectedPoint(null);
    if (linkedFeature?.geometry) focusFacilityAsset(linkedFeature);
  };

  useEffect(() => {
    if (!mapReady || initialSelectionFocusedRef.current) return;
    if (selectedAssetForDrawer?.geometry) {
      focusFacilityAsset(selectedAssetForDrawer);
      initialSelectionFocusedRef.current = true;
    } else if (selectedEquipment) {
      const linkedFeature = findFacilityAssetById(facilityData.features as FacilityAssetFeature[], selectedEquipment.tag);
      if (linkedFeature?.geometry) {
        focusFacilityAsset(linkedFeature);
        initialSelectionFocusedRef.current = true;
      }
    } else if (!selectedAssetForDrawer) {
      initialSelectionFocusedRef.current = true;
    }
  }, [mapReady, selectedAssetForDrawer, selectedEquipment, facilityData, focusFacilityAsset]);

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
    const enabled = !facility3dRef.current;
    facility3dRef.current = enabled;
    setFacility3dEnabled(enabled);
    if (!map) return;
    facilityLandmarksLayerRef.current?.setVisible(enabled);
    map.easeTo({
      pitch: enabled ? Math.max(map.getPitch(), 52) : terrainEnabledRef.current ? Math.max(map.getPitch(), 42) : 0,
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
      pitch: enabled ? Math.max(map.getPitch(), 48) : facility3dRef.current ? Math.max(map.getPitch(), 42) : 0,
      duration: 650,
    });
    setView((current) => ({ ...current, terrain3d: enabled }));
  };

  const setCameraPitch = (pitch: number) => {
    const map = mapRef.current;
    if (!map) return;
    map.easeTo({ pitch: Math.min(MAX_GEO_PITCH, Math.max(MIN_GEO_PITCH, pitch)), duration: 380 });
  };

  const rotateCamera = (delta: number) => {
    const map = mapRef.current;
    if (!map) return;
    map.easeTo({ bearing: map.getBearing() + delta, duration: 320 });
  };

  const resetCameraOrientation = () => {
    const map = mapRef.current;
    if (!map) return;
    map.easeTo({ bearing: 0, pitch: facility3dRef.current ? DEFAULT_GEO_PITCH : 0, duration: 420 });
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

  const addQuickNote = (text: string) => {
    if (!quickNoteTarget) return;
    setQuickNotesByTarget((current) => addGeoQuickNote(current, quickNoteTarget, text));
  };

  const copyViewLink = async () => {
    const map = mapRef.current;
    const center = map?.getCenter();
    const currentView: GeoMapView = map && center
      ? {
        lat: center.lat,
        lon: center.lng,
        zoom: map.getZoom(),
        pitch: map.getPitch(),
        bearing: map.getBearing(),
        terrain3d: terrainEnabledRef.current,
      }
      : view;
    const query = geoViewQuery(currentView, selectedPoint, selectedAssetId, selectedEquipment?.tag);
    const url = new URL(window.location.href);
    url.search = query;
    const success = await copyToClipboard(url.toString());
    setCopyMessage(success ? L("Direct map link copied", "Lien direct de la carte copié") : L("Could not copy view link", "Impossible de copier le lien de la vue"));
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
    setSelectedEquipment(null);
  };

  return (
    <div className="geo-page" data-map-layout={basemapLayout}>
      <h1 className="sr-only">GNL1Z · Arzew engineering map</h1>
      <section
        className="geo-map"
        aria-label={L("GNL1Z full-screen interactive engineering map", "Carte d'ingénierie interactive plein écran GNL1Z")}
      >
        <div ref={mapContainerRef} className="geo-map-canvas" data-testid="geo-map-canvas" />
        <div className="geo-grid-overlay" aria-hidden="true" />

        {!mapReady && !mapUnavailable && (
          <div className="geo-map-loading" aria-live="polite">{L("Loading map…", "Chargement de la carte…")}</div>
        )}
        {mapUnavailable && (
          <div className="geo-map-warning" role="status">
            <Unplug className="h-4 w-4 shrink-0" />
            <span>{L("Map tiles unavailable · try another layout", "Tuiles indisponibles · essayez un autre fond")}</span>
          </div>
        )}

        <div className="geo-map-topbar">
          <div className="geo-brand-row">
            <Link to="/" className="geo-back-link" aria-label={L("Back to GNL1Z dashboard", "Retour au tableau de bord GNL1Z")} title={L("Back to dashboard", "Retour au tableau de bord")}>
              <ArrowLeft className="h-4 w-4" />
            </Link>
            <div className="geo-brand-block">
              <span className="geo-brand-icon"><Building2 className="h-4 w-4" /></span>
              <span className="min-w-0">
                <span className="geo-brand-name">GNL1Z <span>·</span> ARZEW</span>
                <span className="geo-brand-caption">{L("ENGINEERING MAP", "CARTE D'INGÉNIERIE")}</span>
              </span>
            </div>
            <span
              className={`geo-position-status ${facilityGeometryCount ? "is-mapped" : "is-pending"}`}
              title={L("Drawing candidates without reviewed coordinates are not shown as map positions.", "Les candidats sans coordonnées vérifiées ne sont pas affichés comme positions cartographiques.")}
            >
              <span className="geo-status-dot" aria-hidden="true" />
              {facilityGeometryCount ? L("Mapped features", "Entités localisées") : L("Positions pending", "Positions en attente")}
            </span>
          </div>

          <form onSubmit={submitMapSearch} className="geo-searchbar" role="search">
            <label className="geo-search-field">
              <span className="sr-only">{L("Search equipment, tags, services, areas or coordinates", "Rechercher équipements, tags, services, zones ou coordonnées")}</span>
              <Search className="geo-search-icon" aria-hidden="true" />
              <input
                type="search"
                value={searchValue}
                onChange={(event) => { setSearchValue(event.target.value); setSearchError(""); setLayersPanelOpen(false); }}
                placeholder={L("Tag, service, area, train, or lat / lon…", "Tag, service, zone, train ou lat / lon…")}
                aria-label={L("Search equipment, tags, services, areas or coordinates", "Rechercher équipements, tags, services, zones ou coordonnées")}
                aria-invalid={Boolean(searchError)}
                aria-autocomplete="list"
                aria-expanded={Boolean(searchValue.trim() && !parseCoordinateInput(searchValue))}
                aria-controls={searchValue.trim() && !parseCoordinateInput(searchValue) ? "geo-place-search-results" : undefined}
                className="geo-search-input"
              />
              {searchValue && (
                <button type="button" className="geo-search-clear" onClick={() => { setSearchValue(""); setSearchError(""); }} aria-label={L("Clear search", "Effacer la recherche")}>
                  <X className="h-4 w-4" />
                </button>
              )}
            </label>
            <Button type="submit" size="sm" className="geo-search-submit" aria-label={L("Search map", "Rechercher sur la carte")}>
              <Search className="h-4 w-4" /><span>{L("Search", "Chercher")}</span>
            </Button>
          </form>

          {searchError && <p className="geo-search-error" role="alert">{searchError}</p>}
          {searchValue.trim() && !parseCoordinateInput(searchValue) && (
            <div id="geo-place-search-results" className="geo-search-results" aria-label={L("Engineering map search results", "Résultats de recherche de la carte d'ingénierie")}>
              {facilitySearchResults.length > 0 && (
                <div className="geo-result-group">
                  <p className="geo-result-heading">{L("Facility drawing candidates", "Candidats des plans d'usine")}</p>
                  {facilitySearchResults.map((feature) => (
                    <button
                      key={`facility-${feature.properties.asset_id}`}
                      type="button"
                      onClick={() => { selectFacilityAsset(feature); setSearchValue(""); }}
                      className="geo-search-result"
                    >
                      <span className="geo-result-swatch" style={{ backgroundColor: FACILITY_CATEGORY_SWATCHES[feature.properties.category] }} />
                      <span className="geo-result-copy">
                        <span className="geo-result-title">{feature.properties.name}</span>
                        <span className="geo-result-meta"><code>{feature.properties.asset_id}</code><span>{feature.properties.sheet_ref}</span></span>
                      </span>
                      <span className={`geo-result-badge ${feature.geometry ? "is-mapped" : "is-unmapped"}`}>
                        {feature.geometry ? L("Mapped", "Localisé") : L("Unlocated", "Non localisé")}
                      </span>
                    </button>
                  ))}
                </div>
              )}
              {equipmentSearchResults.length > 0 && (
                <div className="geo-result-group">
                  <p className="geo-result-heading">{L("Equipment register", "Registre des équipements")}</p>
                  {equipmentSearchResults.map((equipment) => {
                    const linkedFeature = findFacilityAssetById(facilityData.features as FacilityAssetFeature[], equipment.tag);
                    return (
                      <button
                        key={`equipment-${equipment.tag}`}
                        type="button"
                        onClick={() => { selectEquipment(equipment); setSearchValue(""); }}
                        className="geo-search-result"
                      >
                        <span className="geo-result-equipment-icon"><MapPin className="h-3.5 w-3.5" /></span>
                        <span className="geo-result-copy">
                          <span className="geo-result-title">{equipment.name_en || equipment.name}</span>
                          <span className="geo-result-meta"><code>{equipment.tag}</code><span>{equipment.unit} · {equipment.section}</span></span>
                        </span>
                        <span className={`geo-result-badge ${linkedFeature?.geometry ? "is-mapped" : "is-unmapped"}`}>
                          {linkedFeature?.geometry ? L("Mapped", "Localisé") : L("Register only", "Registre")}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
              {!facilitySearchResults.length && !equipmentSearchResults.length && (
                <p className="geo-search-empty">{L("No matching register or drawing candidate. Try a tag, service, area, or coordinates.", "Aucun tag ou candidat de plan correspondant. Essayez un tag, service, zone ou coordonnées.")}</p>
              )}
              {(facilitySearchResults.length > 0 || equipmentSearchResults.length > 0) && (
                <p className="geo-result-footnote">{L("Unlocated records stay searchable and do not move the map. Only reviewed geometry can be highlighted and flown to.", "Les éléments non localisés restent consultables sans déplacer la carte. Seule une géométrie vérifiée peut être mise en évidence et ciblée.")}</p>
              )}
            </div>
          )}
        </div>

        <div className="geo-map-controls" aria-label={L("Map controls", "Commandes cartographiques")}>
          <button type="button" className="geo-control-button" onClick={() => zoomBy(1)} disabled={!mapReady} aria-label={L("Zoom in", "Zoomer")} title={L("Zoom in", "Zoomer")}><ZoomIn className="h-4 w-4" /></button>
          <button type="button" className="geo-control-button" onClick={() => zoomBy(-1)} disabled={!mapReady} aria-label={L("Zoom out", "Dézoomer")} title={L("Zoom out", "Dézoomer")}><ZoomOut className="h-4 w-4" /></button>
          <span className="geo-control-divider" />
          <button type="button" className={`geo-control-button ${facility3dEnabled ? "is-active" : ""}`} onClick={toggleFacility3d} disabled={!mapReady} aria-label={L("Toggle 3D structures", "Activer ou désactiver les structures 3D")} aria-pressed={facility3dEnabled} title={L("3D structures", "Structures 3D")}><Building2 className="h-4 w-4" /></button>
          <button type="button" className="geo-control-button" onClick={resetCameraOrientation} disabled={!mapReady} aria-label={L("Reset camera orientation", "Réinitialiser l'orientation de la caméra")} title={`${L("Reset orientation", "Réinitialiser l'orientation")} · ${view.bearing.toFixed(0)}°`}><Compass className="h-4 w-4" style={{ transform: `rotate(${-view.bearing}deg)` }} /></button>
          <button type="button" className="geo-control-button" onClick={returnToReference} disabled={!mapReady} aria-label={L("Return to map reference", "Revenir au point cartographique de référence")} title={L("Return to map reference", "Revenir au point cartographique de référence")}><RotateCcw className="h-4 w-4" /></button>
          <span className="geo-control-divider" />
          <button
            type="button"
            className={`geo-control-button ${layersPanelOpen ? "is-active" : ""}`}
            onClick={() => { setLayersPanelOpen((open) => !open); setSearchValue(""); setSearchError(""); }}
            aria-label={L("Map layouts and layers", "Fonds et couches cartographiques")}
            aria-expanded={layersPanelOpen}
            aria-controls="geo-map-layers-panel"
            title={L("Map layouts and layers", "Fonds et couches cartographiques")}
          ><Layers3 className="h-4 w-4" /></button>
          <button type="button" className="geo-control-button" onClick={copyViewLink} aria-label={L("Copy direct map link", "Copier le lien direct de la carte")} title={L("Copy direct map link", "Copier le lien direct de la carte")}><Share2 className="h-4 w-4" /></button>
        </div>

        <section id="geo-map-layers-panel" hidden={!layersPanelOpen} className="geo-layers-panel" aria-label={L("Map layouts and engineering layers", "Fonds et couches d'ingénierie")}>
          <div className="geo-panel-header">
            <div>
              <p className="geo-panel-kicker">{L("Map workspace", "Espace cartographique")}</p>
              <h2>{L("Layers & camera", "Couches et caméra")}</h2>
            </div>
            <button type="button" className="geo-panel-close" onClick={() => setLayersPanelOpen(false)} aria-label={L("Close map layers", "Fermer les couches cartographiques")}><X className="h-4 w-4" /></button>
          </div>

          <p className="geo-panel-section-label">{L("Map layout", "Fond de carte")}</p>
          <div className="geo-layout-options">
            {BASEMAP_LAYOUTS.map((layout) => {
              const LayoutIcon = layout.id === "satellite" ? Satellite : layout.id === "dark" ? Moon : Sun;
              const active = basemapLayout === layout.id;
              return (
                <button key={layout.id} type="button" onClick={() => setBasemapLayout(layout.id)} aria-pressed={active} className={`geo-layout-option ${active ? "is-active" : ""}`}>
                  <LayoutIcon className="h-4 w-4 shrink-0" /><span>{L(layout.en, layout.fr)}</span>
                </button>
              );
            })}
          </div>
          <p className="geo-layout-credit">{activeBasemap.credit}</p>

          <div className="geo-layer-group">
            <p className="geo-panel-section-label">{L("Engineering layers", "Couches d'ingénierie")}</p>
            <button type="button" className="geo-layer-toggle" onClick={toggleFacility3d} aria-pressed={facility3dEnabled}>
              <span className="geo-layer-symbol geo-layer-structure"><Building2 className="h-3.5 w-3.5" /></span>
              <span className="geo-layer-copy"><span>{L("3D structures", "Structures 3D")}</span><small>{L("Buildings, tanks and landmarks", "Bâtiments, réservoirs et repères")}</small></span>
              <span className={`geo-toggle ${facility3dEnabled ? "is-on" : ""}`} aria-hidden="true"><span /></span>
            </button>
            <button type="button" className="geo-layer-toggle" onClick={() => setPipewaysEnabled((enabled) => !enabled)} aria-pressed={pipewaysEnabled}>
              <span className="geo-layer-symbol geo-layer-pipe"><span /></span>
              <span className="geo-layer-copy"><span>{L("Pipeways & racks", "Pipeways et racks")}</span><small>{L("CAD line geometry", "Géométrie linéaire CAO")}</small></span>
              <span className={`geo-toggle ${pipewaysEnabled ? "is-on" : ""}`} aria-hidden="true"><span /></span>
            </button>
            <button type="button" className="geo-layer-toggle" onClick={() => setEquipmentPointsEnabled((enabled) => !enabled)} aria-pressed={equipmentPointsEnabled}>
              <span className="geo-layer-symbol geo-layer-point"><MapPin className="h-3.5 w-3.5" /></span>
              <span className="geo-layer-copy"><span>{L("Sub-unit equipment points", "Points d'équipements par sous-unité")}</span><small>{L("Tag-level point geometry", "Géométrie ponctuelle par tag")}</small></span>
              <span className={`geo-toggle ${equipmentPointsEnabled ? "is-on" : ""}`} aria-hidden="true"><span /></span>
            </button>
            <button type="button" className="geo-layer-toggle" onClick={() => setCadLabelsEnabled((enabled) => !enabled)} aria-pressed={cadLabelsEnabled}>
              <span className="geo-layer-symbol geo-layer-label"><span>TAG</span></span>
              <span className="geo-layer-copy"><span>{L("CAD-style labels", "Étiquettes style CAO")}</span><small>{L("Equipment tags at high zoom", "Tags d'équipement à fort zoom")}</small></span>
              <span className={`geo-toggle ${cadLabelsEnabled ? "is-on" : ""}`} aria-hidden="true"><span /></span>
            </button>
            <button type="button" className="geo-layer-toggle" onClick={toggleTerrain} aria-pressed={view.terrain3d}>
              <span className="geo-layer-symbol geo-layer-terrain"><Mountain className="h-3.5 w-3.5" /></span>
              <span className="geo-layer-copy"><span>{L("Regional terrain relief", "Relief topographique régional")}</span><small>{L("Raster elevation surface", "Surface altimétrique raster")}</small></span>
              <span className={`geo-toggle ${view.terrain3d ? "is-on" : ""}`} aria-hidden="true"><span /></span>
            </button>
          </div>

          <div className="geo-camera-control">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="geo-map-pitch" className="geo-panel-section-label mb-0">{L("Camera pitch", "Inclinaison caméra")}</label>
              <span className="font-mono text-[10px] tabular-nums text-muted-foreground">{Math.round(view.pitch)}°</span>
            </div>
            <input id="geo-map-pitch" type="range" min={MIN_GEO_PITCH} max={MAX_GEO_PITCH} step="1" value={view.pitch} onChange={(event) => setCameraPitch(Number(event.target.value))} aria-label={L("Camera pitch", "Inclinaison caméra")} className="geo-pitch-slider" />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[9px] text-muted-foreground">{L("Level", "À plat")}</span>
              <div className="flex gap-1.5">
                <button type="button" className="geo-rotate-button" onClick={() => rotateCamera(-15)} aria-label={L("Rotate map counterclockwise", "Tourner la carte dans le sens antihoraire")}><RotateCcw className="h-3.5 w-3.5" />15°</button>
                <button type="button" className="geo-rotate-button" onClick={() => rotateCamera(15)} aria-label={L("Rotate map clockwise", "Tourner la carte dans le sens horaire")}><RotateCw className="h-3.5 w-3.5" />15°</button>
              </div>
            </div>
          </div>

          <details className="geo-data-tools">
            <summary>{L("Data tools & provenance", "Données et provenance")}</summary>
            <label className="mt-3 grid gap-1 text-[10px] font-medium text-muted-foreground">
              {L("Height display filter", "Filtre des hauteurs affichées")}
              <select aria-label={L("Filter assets by verified or placeholder height", "Filtrer les actifs par hauteur vérifiée ou provisoire")} value={heightSourceFilter} onChange={(event) => setHeightSourceFilter(event.target.value as HeightSourceFilter)}>
                <option value="all">{L("All records", "Tous les enregistrements")}</option>
                <option value="drawing_verified">{L("Drawing-verified heights", "Hauteurs vérifiées sur plan")}</option>
                <option value="placeholder">{L("Placeholder heights", "Hauteurs provisoires")}</option>
              </select>
            </label>
            <div className="mt-3 flex flex-wrap gap-2">
              <input id="facility-geojson-file" type="file" accept=".geojson,.json,application/geo+json,application/json" className="sr-only" onChange={loadFacilityGeoJson} disabled={!mapReady} aria-label={L("Load local facility GeoJSON", "Charger un GeoJSON local de l'usine")} />
              <label htmlFor="facility-geojson-file" className={`geo-file-action ${mapReady ? "" : "is-disabled"}`}><Upload className="h-3.5 w-3.5" />{L("Facility GeoJSON", "GeoJSON de l'usine")}</label>
              <input id="survey-geojson-file" type="file" accept=".geojson,.json,application/geo+json,application/json" className="sr-only" onChange={loadSurveyGeoJson} disabled={!mapReady} aria-label={L("Load RFC 7946 GeoJSON", "Charger un GeoJSON RFC 7946")} />
              <label htmlFor="survey-geojson-file" className={`geo-file-action ${mapReady ? "" : "is-disabled"}`}><Upload className="h-3.5 w-3.5" />{L("Local GeoJSON overlay", "Couche GeoJSON locale")}</label>
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="outline" className="h-8 text-[10px]" onClick={downloadFacilityStarter}><FileDown className="h-3.5 w-3.5" />{L("Download candidate list", "Télécharger la liste candidate")}</Button>
              {facilityLayerName && <Button type="button" size="sm" variant="ghost" className="h-8 text-[10px]" onClick={resetFacilityData}>{L("Restore bundled data", "Restaurer les données intégrées")}</Button>}
              {surveyLayer && <Button type="button" size="sm" variant="ghost" className="h-8 text-[10px]" onClick={removeSurveyGeoJson}>{L("Remove overlay", "Retirer la couche")}</Button>}
            </div>
            <p className="mt-2 text-[10px] leading-relaxed text-muted-foreground">
              {facilityLayerName
                ? `${facilityLayerName} · ${L("local session only", "session locale uniquement")}`
                : facilityGeometryCount === 0
                  ? L("Bundled data contains searchable candidates but no georeferenced positions. Load reviewed geometry to render structures, points and labels.", "Les données intégrées contiennent des candidats consultables mais aucune position géoréférencée. Chargez une géométrie vérifiée pour afficher structures, points et étiquettes.")
                  : L("Facility geometry comes from the current local/server source. Review its provenance before use.", "La géométrie provient de la source locale/serveur actuelle. Vérifiez sa provenance avant utilisation.")}
            </p>
            {surveyLayer && <p className="mt-1 text-[10px] text-muted-foreground">{surveyLayer.name} · {surveyLayer.featureCount.toLocaleString()} {L("features", "entités")}</p>}
            {facilityError && <p className="mt-2 text-[10px] text-destructive" role="alert">{facilityError}</p>}
            {surveyError && <p className="mt-2 text-[10px] text-destructive" role="alert">{surveyError}</p>}
            <details className="mt-3 border-t border-border pt-3">
              <summary className="cursor-pointer text-[10px] font-semibold text-muted-foreground">{L("Reference and accuracy", "Référence et précision")}</summary>
              <p className="mt-2 font-mono text-[10px] tabular-nums">{formatCoordinatePair(GNL1Z_REFERENCE_POINT)}</p>
              <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">{L("This map-view center is not a surveyed control point, site boundary, entrance, building, or equipment coordinate. Six decimal places express coordinate resolution, not positional accuracy. Do not use it for field navigation, work permits, isolation, or emergency response.", "Ce centre de vue n'est ni un point de contrôle levé, ni une limite, entrée, bâtiment ou coordonnée d'équipement. Ne l'utilisez pas pour la navigation terrain, les permis, les consignations ou les urgences.")}</p>
            </details>
          </details>
        </section>

        {selectedFeature && (
          <div className="geo-feature-toast" role="status">
            <p className="truncate text-xs font-medium">{selectedFeature.sourceName}</p>
            {Object.entries(selectedFeature.properties).slice(0, 2).map(([key, value]) => (
              <p key={key} className="mt-1 truncate font-mono text-[10px] text-muted-foreground">{key}: {propertyLabel(value)}</p>
            ))}
            <p className="mt-1 text-[9px] text-muted-foreground">{L("Local overlay feature · not matched to the register", "Entité locale · non rapprochée du registre")}</p>
          </div>
        )}

        <div className="geo-map-readout" aria-label={L("Map camera readout", "Lecture de la caméra cartographique")}>
          <span className="geo-readout-status"><span className="geo-status-dot" aria-hidden="true" />{facilityGeometryCount === 0
            ? `${facilityData.features.length.toLocaleString()} ${L("searchable places · positions not mapped", "lieux consultables · positions non localisées")}`
            : `${facilityGeometryCount} ${L("mapped features", "entités localisées")}`}</span>
          <span className="geo-readout-camera" title={L("Viewport coordinates are not surveyed asset coordinates", "Les coordonnées de la vue ne sont pas des coordonnées d'actifs levées")}>{L("VIEW", "VUE")} {formatCoordinatePair(view)} · Z {view.zoom.toFixed(1)} · P {Math.round(view.pitch)}° · B {Math.round(view.bearing)}°</span>
        </div>

        {selectedPoint && (
          <div className="geo-pin-chip">
            <Navigation className="h-3.5 w-3.5 shrink-0 text-cyan-500" />
            <span className="font-mono text-[10px] tabular-nums">{formatCoordinatePair(selectedPoint)}</span>
            <button type="button" onClick={() => copyCoordinates(selectedPoint)} aria-label={L("Copy selected coordinates", "Copier les coordonnées sélectionnées")} title={L("Copy coordinates", "Copier les coordonnées")}><Copy className="h-3.5 w-3.5" /></button>
            <button type="button" onClick={() => setSelectedPoint(null)} aria-label={L("Clear selected pin", "Effacer le point sélectionné")} title={L("Clear selected pin", "Effacer le point sélectionné")}><X className="h-3.5 w-3.5" /></button>
          </div>
        )}

        <p className="sr-only" aria-live="polite">{copyMessage}</p>
        <FacilityAssetDrawer
          asset={selectedAssetForDrawer}
          equipment={selectedEquipment}
          pin={selectedPoint}
          quickNotes={quickNotesForSelection}
          persistenceState={persistenceState === "connected" && selectedAssetId && !remoteAssetIds.has(selectedAssetId) ? "offline" : persistenceState}
          inspectionNotes={inspectionNotes}
          inspectionNotesError={inspectionNotesError}
          isSaving={isSavingAudit}
          isAddingNote={isAddingInspectionNote}
          onSaveAudit={saveFacilityAudit}
          onAddInspectionNote={addInspectionNote}
          onAddQuickNote={addQuickNote}
          onShare={copyViewLink}
          onClearPin={() => setSelectedPoint(null)}
          onClose={() => { setSelectedAsset(null); setSelectedEquipment(null); setSelectedPoint(null); }}
        />
      </section>
    </div>
  );
}
