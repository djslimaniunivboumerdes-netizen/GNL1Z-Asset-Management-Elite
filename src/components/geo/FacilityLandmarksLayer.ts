import * as THREE from "three";
import { MercatorCoordinate } from "maplibre-gl";
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from "maplibre-gl";
import type { FacilityAssetFeature } from "@/lib/facilityGeoJson";

export type FacilityLandmarkModel = "lng_tank" | "flare" | "lattice_tower";

export interface FacilityLandmarkDescriptor {
  assetId: string;
  model: FacilityLandmarkModel;
  longitude: number;
  latitude: number;
  heightMeters: number;
  heightSource: "placeholder" | "drawing_verified";
}

export interface FacilityLandmarksMapLayer extends CustomLayerInterface {
  setFeatures: (features: FacilityAssetFeature[]) => void;
  setVisible: (visible: boolean) => void;
}

const TANK_IDS = new Set(["810-I-901", "810-I-902", "810-I-903"]);
const SCHEMATIC_TANK_RADIUS_M = 20;
const SCHEMATIC_FLARE_RADIUS_M = 0.8;
const SCHEMATIC_TOWER_HALF_SPAN_M = 2.1;

function pair(value: unknown): [number, number] | null {
  if (!Array.isArray(value) || value.length < 2) return null;
  const longitude = Number(value[0]);
  const latitude = Number(value[1]);
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) return null;
  if (longitude < -180 || longitude > 180 || latitude < -90 || latitude > 90) return null;
  return [longitude, latitude];
}

function ringCenter(ring: unknown): { center: [number, number]; area: number } | null {
  if (!Array.isArray(ring) || ring.length < 3) return null;
  const points = ring.map(pair).filter((point): point is [number, number] => point !== null);
  if (points.length < 3) return null;
  let twiceArea = 0;
  let longitudeSum = 0;
  let latitudeSum = 0;
  for (let index = 0; index < points.length; index += 1) {
    const next = points[(index + 1) % points.length];
    const cross = points[index][0] * next[1] - next[0] * points[index][1];
    twiceArea += cross;
    longitudeSum += (points[index][0] + next[0]) * cross;
    latitudeSum += (points[index][1] + next[1]) * cross;
  }
  if (Math.abs(twiceArea) < 1e-14) {
    const openPoints = points.slice(0, -1);
    return {
      center: [
        openPoints.reduce((sum, point) => sum + point[0], 0) / openPoints.length,
        openPoints.reduce((sum, point) => sum + point[1], 0) / openPoints.length,
      ],
      area: 0,
    };
  }
  return {
    center: [longitudeSum / (3 * twiceArea), latitudeSum / (3 * twiceArea)],
    area: Math.abs(twiceArea / 2),
  };
}

function polygonCenter(coordinates: unknown): { center: [number, number]; area: number } | null {
  if (!Array.isArray(coordinates) || coordinates.length === 0) return null;
  return ringCenter(coordinates[0]);
}

/** Return a geometry-derived anchor only; null geometry is never replaced by the map view center. */
export function facilityGeometryAnchor(feature: FacilityAssetFeature): [number, number] | null {
  const geometry = feature.geometry;
  if (!geometry) return null;
  if (geometry.type === "Point") return pair(geometry.coordinates);
  if (geometry.type === "MultiPoint") return pair(geometry.coordinates[0]);
  if (geometry.type === "LineString") {
    const coordinates = geometry.coordinates;
    if (coordinates.length === 0) return null;
    return pair(coordinates[Math.floor((coordinates.length - 1) / 2)]);
  }
  if (geometry.type === "MultiLineString") {
    const longest = geometry.coordinates.reduce((best, line) => line.length > best.length ? line : best, [] as number[][]);
    return longest.length ? pair(longest[Math.floor((longest.length - 1) / 2)]) : null;
  }
  if (geometry.type === "Polygon") return polygonCenter(geometry.coordinates)?.center ?? null;
  if (geometry.type === "MultiPolygon") {
    const centers = geometry.coordinates
      .map(polygonCenter)
      .filter((candidate): candidate is { center: [number, number]; area: number } => candidate !== null);
    const totalArea = centers.reduce((sum, candidate) => sum + candidate.area, 0);
    if (!centers.length) return null;
    if (totalArea <= 0) return centers[0].center;
    return [
      centers.reduce((sum, candidate) => sum + candidate.center[0] * candidate.area, 0) / totalArea,
      centers.reduce((sum, candidate) => sum + candidate.center[1] * candidate.area, 0) / totalArea,
    ];
  }
  const first = geometry.geometries.find((child) => child.type !== "GeometryCollection");
  return first ? facilityGeometryAnchor({ ...feature, geometry: first } as FacilityAssetFeature) : null;
}

export function getFacilityLandmarkDescriptors(features: FacilityAssetFeature[]): FacilityLandmarkDescriptor[] {
  const descriptors: FacilityLandmarkDescriptor[] = [];
  for (const feature of features) {
    const assetId = feature.properties.asset_id;
    const model: FacilityLandmarkModel | null = TANK_IDS.has(assetId)
      ? "lng_tank"
      : assetId === "070-D-204"
        ? "flare"
        : /^LIGHT-TOWER-0[1-4]$/.test(assetId)
          ? "lattice_tower"
          : null;
    const anchor = facilityGeometryAnchor(feature);
    const height = feature.properties.height_m;
    if (!model || !anchor || typeof height !== "number" || !Number.isFinite(height) || height <= 0) continue;
    descriptors.push({
      assetId,
      model,
      longitude: anchor[0],
      latitude: anchor[1],
      heightMeters: height,
      heightSource: feature.properties.height_source,
    });
  }
  return descriptors;
}

function makeMaterial(color: number, descriptor: FacilityLandmarkDescriptor): THREE.MeshStandardMaterial {
  const placeholder = descriptor.heightSource === "placeholder";
  return new THREE.MeshStandardMaterial({
    color,
    roughness: 0.72,
    metalness: descriptor.model === "lattice_tower" ? 0.45 : 0.18,
    transparent: placeholder,
    opacity: placeholder ? 0.48 : 0.92,
    depthWrite: !placeholder,
    side: THREE.DoubleSide,
  });
}

function addVerticalCylinder(
  group: THREE.Group,
  radius: number,
  height: number,
  material: THREE.Material,
  segments = 16,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, height, segments), material);
  mesh.rotation.x = Math.PI / 2;
  mesh.position.z = height / 2;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}

function addBeam(
  group: THREE.Group,
  start: THREE.Vector3,
  end: THREE.Vector3,
  radius: number,
  material: THREE.Material,
): void {
  const direction = new THREE.Vector3().subVectors(end, start);
  const length = direction.length();
  if (length <= 0) return;
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length, 5), material);
  beam.position.copy(start).add(end).multiplyScalar(0.5);
  beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
  beam.castShadow = true;
  group.add(beam);
}

function buildTank(descriptor: FacilityLandmarkDescriptor): THREE.Group {
  const group = new THREE.Group();
  const material = makeMaterial(0x0284c7, descriptor);
  const height = descriptor.heightMeters;
  const radius = SCHEMATIC_TANK_RADIUS_M;
  addVerticalCylinder(group, radius, height, material, 32);
  const roof = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, 0.45, 32), material);
  roof.rotation.x = Math.PI / 2;
  roof.position.z = height - 0.2;
  group.add(roof);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.24, 6, 32), material);
  rim.position.z = height;
  group.add(rim);
  return group;
}

function buildFlare(descriptor: FacilityLandmarkDescriptor): THREE.Group {
  const group = new THREE.Group();
  const steel = makeMaterial(0x475569, descriptor);
  const height = descriptor.heightMeters;
  const stackHeight = height * 0.9;
  addVerticalCylinder(group, SCHEMATIC_FLARE_RADIUS_M, stackHeight, steel, 10);
  const top = new THREE.Mesh(
    new THREE.CylinderGeometry(SCHEMATIC_FLARE_RADIUS_M * 1.5, SCHEMATIC_FLARE_RADIUS_M * 1.5, 0.5, 10),
    steel,
  );
  top.rotation.x = Math.PI / 2;
  top.position.z = stackHeight;
  group.add(top);
  for (let level = 0; level < 3; level += 1) {
    const z = stackHeight * (0.48 + level * 0.13);
    for (let quadrant = 0; quadrant < 3; quadrant += 1) {
      const angle = (Math.PI * 2 * quadrant) / 3;
      const supportX = Math.cos(angle) * 1.25;
      const supportY = Math.sin(angle) * 1.25;
      addBeam(
        group,
        new THREE.Vector3(supportX, supportY, z),
        new THREE.Vector3(0, 0, z + stackHeight * 0.12),
        0.075,
        steel,
      );
    }
  }
  const flameMaterial = new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.78 });
  const flame = new THREE.Mesh(new THREE.ConeGeometry(0.85, Math.max(1, height * 0.08), 8), flameMaterial);
  flame.rotation.x = Math.PI / 2;
  flame.position.z = height;
  group.add(flame);
  return group;
}

function buildLatticeTower(descriptor: FacilityLandmarkDescriptor): THREE.Group {
  const group = new THREE.Group();
  const steel = makeMaterial(0x475569, descriptor);
  const height = descriptor.heightMeters;
  const base = SCHEMATIC_TOWER_HALF_SPAN_M;
  const top = base * 0.48;
  const corner = (zRatio: number, xSign: number, ySign: number) => {
    const taper = base + (top - base) * zRatio;
    return new THREE.Vector3(xSign * taper, ySign * taper, height * zRatio);
  };
  const signs: Array<[number, number]> = [[-1, -1], [-1, 1], [1, 1], [1, -1]];
  for (const [xSign, ySign] of signs) {
    addBeam(group, corner(0, xSign, ySign), corner(1, xSign, ySign), 0.11, steel);
  }
  const levels = [0, 0.25, 0.5, 0.75, 1];
  for (const level of levels) {
    for (let index = 0; index < signs.length; index += 1) {
      const current = signs[index];
      const next = signs[(index + 1) % signs.length];
      addBeam(group, corner(level, current[0], current[1]), corner(level, next[0], next[1]), 0.075, steel);
    }
  }
  for (let index = 0; index < levels.length - 1; index += 1) {
    const bottom = levels[index];
    const upper = levels[index + 1];
    for (const side of [0, 1]) {
      const left = signs[side];
      const right = signs[side + 1];
      addBeam(group, corner(bottom, left[0], left[1]), corner(upper, right[0], right[1]), 0.055, steel);
      addBeam(group, corner(bottom, right[0], right[1]), corner(upper, left[0], left[1]), 0.055, steel);
    }
  }
  const lamp = new THREE.Mesh(
    new THREE.SphereGeometry(0.28, 8, 6),
    new THREE.MeshBasicMaterial({ color: 0xfde68a }),
  );
  lamp.position.z = height;
  group.add(lamp);
  return group;
}

function disposeGroup(group: THREE.Group): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  group.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    geometries.add(object.geometry);
    if (Array.isArray(object.material)) object.material.forEach((material) => materials.add(material));
    else materials.add(object.material);
  });
  geometries.forEach((geometry) => geometry.dispose());
  materials.forEach((material) => material.dispose());
  group.clear();
}

export function createFacilityLandmarksLayer(): FacilityLandmarksMapLayer {
  let map: MapLibreMap | null = null;
  let renderer: THREE.WebGLRenderer | null = null;
  let scene: THREE.Scene | null = null;
  let models = new THREE.Group();
  let features: FacilityAssetFeature[] = [];
  let visible = true;
  const camera = new THREE.Camera();
  camera.matrixAutoUpdate = false;

  const rebuildModels = () => {
    if (!scene) return;
    scene.remove(models);
    disposeGroup(models);
    models = new THREE.Group();
    for (const descriptor of getFacilityLandmarkDescriptors(features)) {
      const mercator = MercatorCoordinate.fromLngLat(
        { lng: descriptor.longitude, lat: descriptor.latitude },
        0,
      );
      const model = descriptor.model === "lng_tank"
        ? buildTank(descriptor)
        : descriptor.model === "flare"
          ? buildFlare(descriptor)
          : buildLatticeTower(descriptor);
      model.position.set(mercator.x, mercator.y, mercator.z);
      const scale = mercator.meterInMercatorCoordinateUnits();
      // Negative mercator Y keeps local north aligned with the map while Z is up.
      model.scale.set(scale, -scale, scale);
      model.userData.assetId = descriptor.assetId;
      model.userData.heightSource = descriptor.heightSource;
      models.add(model);
    }
    scene.add(models);
    map?.triggerRepaint();
  };

  const layer: FacilityLandmarksMapLayer = {
    id: "gnl1z-facility-landmarks-3d",
    type: "custom",
    renderingMode: "3d",
    onAdd: (mapInstance, gl) => {
      map = mapInstance;
      scene = new THREE.Scene();
      scene.add(new THREE.AmbientLight(0xffffff, 1.25));
      const sun = new THREE.DirectionalLight(0xffffff, 2.0);
      sun.position.set(-0.4, -0.6, 1.0);
      scene.add(sun);
      renderer = new THREE.WebGLRenderer({
        canvas: mapInstance.getCanvas(),
        context: gl,
        antialias: true,
        alpha: true,
      });
      renderer.autoClear = false;
      renderer.setPixelRatio(1);
      rebuildModels();
    },
    render: (_gl: WebGL2RenderingContext, options: CustomRenderMethodInput) => {
      if (!visible || !renderer || !scene || models.children.length === 0) return;
      camera.projectionMatrix.fromArray(options.modelViewProjectionMatrix);
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
      camera.matrixWorld.identity();
      camera.matrixWorldInverse.identity();
      renderer.resetState();
      renderer.render(scene, camera);
    },
    onRemove: () => {
      disposeGroup(models);
      renderer?.dispose();
      renderer = null;
      scene = null;
      map = null;
    },
    setFeatures: (nextFeatures) => {
      features = nextFeatures;
      rebuildModels();
    },
    setVisible: (nextVisible) => {
      visible = nextVisible;
      map?.triggerRepaint();
    },
  };
  return layer;
}
