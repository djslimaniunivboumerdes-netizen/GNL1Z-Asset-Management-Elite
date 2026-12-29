import * as THREE from "three";
import { MercatorCoordinate } from "maplibre-gl";
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from "maplibre-gl";
import type { FacilityAssetFeature, FacilityAssetProperties } from "@/lib/facilityGeoJson";

export type FacilityLandmarkModel = "lng_tank" | "flare" | "lattice_tower" | "loading_arm" | "pipe_rack" | "equipment_point" | "process_train";
export type FacilityLandmarkLayerKind = "structures" | "pipeways" | "equipment-points";

export interface FacilityLandmarkDescriptor {
  assetId: string;
  model: FacilityLandmarkModel;
  longitude: number;
  latitude: number;
  heightMeters: number;
  heightSource: "placeholder" | "drawing_verified";
  feature: FacilityAssetFeature;
}

export interface FacilityLandmarksMapLayer extends CustomLayerInterface {
  setFeatures: (features: FacilityAssetFeature[]) => void;
  setVisible: (visible: boolean) => void;
  setPipewaysVisible: (visible: boolean) => void;
  setEquipmentPointsVisible: (visible: boolean) => void;
}

const TANK_IDS = new Set(["810-I-901", "810-I-902", "810-I-903"]);
const TOWER_IDS = new Set(["LIGHT-TOWER-01", "LIGHT-TOWER-02", "LIGHT-TOWER-03", "LIGHT-TOWER-04"]);
const METERS_PER_DEGREE_LAT = 111_320;
const METERS_PER_DEGREE_LON = 111_320;
const CATEGORY_COLORS: Record<string, number> = {
  liquefaction: 0x0f766e,
  storage: 0x0284c7,
  utilities: 0xd97706,
  piping: 0x7c3aed,
  marine_jetty: 0xe11d48,
  admin_safety: 0x475569,
  "LNG Storage": 0x0284c7,
  "Liquefaction Process": 0x0f766e,
  "Pipe Rack Corridor": 0x7c3aed,
  "Marine Loading": 0xe11d48,
};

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

/** Return a geometry-derived anchor only; null geometry is never replaced by the map-view center. */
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
    const geometry = feature.geometry;
    const anchor = facilityGeometryAnchor(feature);
    const height = feature.properties.height_m;
    if (!geometry || !anchor || typeof height !== "number" || !Number.isFinite(height) || height <= 0) continue;
    let model: FacilityLandmarkModel | null = null;
    if (TANK_IDS.has(assetId)) model = "lng_tank";
    else if (assetId === "070-D-204") model = "flare";
    else if (TOWER_IDS.has(assetId)) model = "lattice_tower";
    else if (/^830-R-90[1-6]$/.test(assetId)) model = "loading_arm";
    else if (assetId.startsWith("TRAIN-") && feature.properties.process_blocks?.length) model = "process_train";
    else if (geometry.type === "LineString" || geometry.type === "MultiLineString") model = "pipe_rack";
    else if (geometry.type === "Point" || geometry.type === "MultiPoint") model = "equipment_point";
    if (!model) continue;
    descriptors.push({
      assetId,
      model,
      longitude: anchor[0],
      latitude: anchor[1],
      heightMeters: height,
      heightSource: feature.properties.height_source ?? "placeholder",
      feature,
    });
  }
  return descriptors;
}

function makeMaterial(color: number, descriptor: FacilityLandmarkDescriptor): THREE.MeshStandardMaterial {
  const placeholder = descriptor.heightSource === "placeholder";
  return new THREE.MeshStandardMaterial({
    color,
    roughness: 0.72,
    metalness: descriptor.model === "lattice_tower" || descriptor.model === "loading_arm" ? 0.42 : 0.18,
    transparent: placeholder,
    opacity: placeholder ? 0.78 : 0.96,
    depthWrite: true,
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
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length, 6), material);
  beam.position.copy(start).add(end).multiplyScalar(0.5);
  beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
  beam.castShadow = true;
  group.add(beam);
}

function buildTankBund(descriptor: FacilityLandmarkDescriptor): THREE.Group {
  const group = new THREE.Group();
  const radius = descriptor.feature.properties.bund_radius_m ?? 42;
  const wallHeight = 2.6;
  const concrete = makeMaterial(0x94a3b8, descriptor);
  const wall = new THREE.Mesh(
    new THREE.CylinderGeometry(radius, radius, wallHeight, 48, 1, true),
    concrete,
  );
  wall.rotation.x = Math.PI / 2;
  wall.position.z = wallHeight / 2;
  wall.castShadow = true;
  group.add(wall);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.38, 6, 48), concrete);
  rim.position.z = wallHeight;
  group.add(rim);
  return group;
}

function buildFlare(descriptor: FacilityLandmarkDescriptor): THREE.Group {
  const group = new THREE.Group();
  const steel = makeMaterial(0x64748b, descriptor);
  const height = descriptor.heightMeters;
  const stackHeight = height * 0.9;
  addVerticalCylinder(group, 0.8, stackHeight, steel, 10);
  const top = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.15, 0.5, 10), steel);
  top.rotation.x = Math.PI / 2;
  top.position.z = stackHeight;
  group.add(top);
  for (let level = 0; level < 3; level += 1) {
    const z = stackHeight * (0.48 + level * 0.13);
    for (let quadrant = 0; quadrant < 3; quadrant += 1) {
      const angle = (Math.PI * 2 * quadrant) / 3;
      const supportX = Math.cos(angle) * 1.25;
      const supportY = Math.sin(angle) * 1.25;
      addBeam(group, new THREE.Vector3(supportX, supportY, z), new THREE.Vector3(0, 0, z + stackHeight * 0.12), 0.075, steel);
    }
  }
  const cap = new THREE.Mesh(
    new THREE.ConeGeometry(0.8, Math.max(1.2, height * 0.07), 8),
    new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.7 }),
  );
  cap.rotation.x = Math.PI / 2;
  cap.position.z = height;
  group.add(cap);
  return group;
}

function buildLatticeTower(descriptor: FacilityLandmarkDescriptor): THREE.Group {
  const group = new THREE.Group();
  const steel = makeMaterial(0x64748b, descriptor);
  const height = descriptor.heightMeters;
  const base = 2.1;
  const top = base * 0.48;
  const corner = (zRatio: number, xSign: number, ySign: number) => {
    const taper = base + (top - base) * zRatio;
    return new THREE.Vector3(xSign * taper, ySign * taper, height * zRatio);
  };
  const signs: Array<[number, number]> = [[-1, -1], [-1, 1], [1, 1], [1, -1]];
  for (const [xSign, ySign] of signs) addBeam(group, corner(0, xSign, ySign), corner(1, xSign, ySign), 0.11, steel);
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
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 6), new THREE.MeshBasicMaterial({ color: 0xfde68a }));
  lamp.position.z = height;
  group.add(lamp);
  return group;
}

function buildLoadingArm(descriptor: FacilityLandmarkDescriptor): THREE.Group {
  const group = new THREE.Group();
  const steel = makeMaterial(0xf97316, descriptor);
  const height = descriptor.heightMeters;
  addVerticalCylinder(group, 0.52, height * 0.58, steel, 10);
  const pivot = new THREE.Vector3(0, 0, height * 0.58);
  const elbow = new THREE.Vector3(6.2, 0, height * 0.79);
  const end = new THREE.Vector3(12.5, 0, height * 0.71);
  const drop = new THREE.Vector3(12.5, 0, height * 0.38);
  addBeam(group, pivot, elbow, 0.32, steel);
  addBeam(group, elbow, end, 0.25, steel);
  addBeam(group, end, drop, 0.22, steel);
  addBeam(group, new THREE.Vector3(-3, -1.8, 0.25), new THREE.Vector3(3, 1.8, height * 0.58), 0.16, steel);
  return group;
}

function buildEquipmentPoint(descriptor: FacilityLandmarkDescriptor): THREE.Group {
  const group = new THREE.Group();
  const properties = descriptor.feature.properties;
  const radius = properties.model_radius_m ?? (/-J-/.test(descriptor.assetId) ? 1.1 : 1.5);
  const height = Math.max(0.9, descriptor.heightMeters);
  const color = makeMaterial(CATEGORY_COLORS[properties.category] ?? 0x64748b, descriptor);
  addVerticalCylinder(group, radius, height, color, 10);
  if (/-J-/.test(descriptor.assetId)) {
    const motor = new THREE.Mesh(new THREE.BoxGeometry(radius * 1.7, radius * 1.7, Math.max(0.45, height * 0.25)), color);
    motor.position.z = height * 0.9;
    group.add(motor);
  }
  return group;
}

function localMeters(longitude: number, latitude: number, anchorLongitude: number, anchorLatitude: number): [number, number] {
  const east = (longitude - anchorLongitude) * METERS_PER_DEGREE_LON * Math.cos(anchorLatitude * Math.PI / 180);
  const north = (latitude - anchorLatitude) * METERS_PER_DEGREE_LAT;
  return [east, north];
}

function getLinePaths(feature: FacilityAssetFeature): number[][][] {
  const geometry = feature.geometry;
  if (!geometry) return [];
  if (geometry.type === "LineString") return [geometry.coordinates as number[][]];
  if (geometry.type === "MultiLineString") return geometry.coordinates as number[][][];
  if (geometry.type === "GeometryCollection") {
    return geometry.geometries.flatMap((child) => {
      if (child.type === "LineString") return [child.coordinates as number[][]];
      if (child.type === "MultiLineString") return child.coordinates as number[][][];
      return [];
    });
  }
  return [];
}

function buildPipeRack(descriptor: FacilityLandmarkDescriptor): THREE.Group {
  const group = new THREE.Group();
  const steel = makeMaterial(0x38bdf8, descriptor);
  const feature = descriptor.feature;
  const height = Math.max(3.5, descriptor.heightMeters);
  const paths = getLinePaths(feature)
    .map((path) => path.map((coordinate) => pair(coordinate)).filter((coordinate): coordinate is [number, number] => coordinate !== null))
    .filter((path) => path.length >= 2);
  for (const path of paths) {
    const localPath = path.map(([longitude, latitude]) => {
      const [east, north] = localMeters(longitude, latitude, descriptor.longitude, descriptor.latitude);
      return new THREE.Vector3(east, north, 0);
    });
    for (let segment = 0; segment < localPath.length - 1; segment += 1) {
      const start = localPath[segment];
      const end = localPath[segment + 1];
      const direction = new THREE.Vector3().subVectors(end, start);
      const length = direction.length();
      if (length < 0.1) continue;
      const normal = new THREE.Vector3(-direction.y, direction.x, 0).normalize();
      const supportCount = Math.max(1, Math.ceil(length / 24));
      for (let index = 0; index <= supportCount; index += 1) {
        const fraction = index / supportCount;
        const base = start.clone().lerp(end, fraction);
        for (const side of [-1, 1]) {
          const foot = base.clone().addScaledVector(normal, side * 2.0);
          addBeam(group, new THREE.Vector3(foot.x, foot.y, 0.25), new THREE.Vector3(foot.x, foot.y, height), 0.2, steel);
        }
        addBeam(
          group,
          new THREE.Vector3(base.x - normal.x * 2, base.y - normal.y * 2, height),
          new THREE.Vector3(base.x + normal.x * 2, base.y + normal.y * 2, height),
          0.16,
          steel,
        );
      }
      for (const side of [-1, 1]) {
        const offset = normal.clone().multiplyScalar(side * 1.65);
        for (const railHeight of [height - 0.45, height - 1.15, height - 1.85]) {
          addBeam(
            group,
            new THREE.Vector3(start.x + offset.x, start.y + offset.y, railHeight),
            new THREE.Vector3(end.x + offset.x, end.y + offset.y, railHeight),
            0.28,
            steel,
          );
        }
      }
    }
  }
  return group;
}

function buildProcessTrain(descriptor: FacilityLandmarkDescriptor): THREE.Group {
  const group = new THREE.Group();
  const blocks = descriptor.feature.properties.process_blocks ?? [];
  const blockColors = [0x22d3ee, 0x14b8a6, 0x38bdf8, 0x818cf8, 0xa78bfa, 0xf59e0b];
  blocks.forEach((block, index) => {
    const height = Math.max(3, block.height_m);
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(block.width_m, block.depth_m, height),
      makeMaterial(blockColors[index % blockColors.length], descriptor),
    );
    mesh.position.set(block.x_offset_m, 0, height / 2 + 0.25);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.tag = block.tag;
    mesh.userData.name = block.name;
    group.add(mesh);
  });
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
  let resizeHandler: (() => void) | null = null;
  let models = new THREE.Group();
  let features: FacilityAssetFeature[] = [];
  let structuresVisible = true;
  let pipewaysVisible = true;
  let equipmentPointsVisible = true;
  const camera = new THREE.Camera();
  camera.matrixAutoUpdate = false;

  const updateModelVisibility = () => {
    models.children.forEach((model) => {
      const layer = model.userData.layer as FacilityLandmarkLayerKind;
      model.visible = layer === "pipeways"
        ? pipewaysVisible
        : layer === "equipment-points"
          ? equipmentPointsVisible
          : structuresVisible;
    });
  };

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
        ? buildTankBund(descriptor)
        : descriptor.model === "flare"
          ? buildFlare(descriptor)
          : descriptor.model === "lattice_tower"
            ? buildLatticeTower(descriptor)
            : descriptor.model === "loading_arm"
              ? buildLoadingArm(descriptor)
              : descriptor.model === "pipe_rack"
                ? buildPipeRack(descriptor)
                : descriptor.model === "process_train"
                  ? buildProcessTrain(descriptor)
                  : buildEquipmentPoint(descriptor);
      model.position.set(mercator.x, mercator.y, mercator.z);
      const scale = mercator.meterInMercatorCoordinateUnits();
      // Negative mercator Y keeps local north aligned with the map while Z is up.
      model.scale.set(scale, -scale, scale);
      model.userData.assetId = descriptor.assetId;
      model.userData.heightSource = descriptor.heightSource;
      model.userData.layer = descriptor.model === "pipe_rack"
        ? "pipeways"
        : descriptor.model === "equipment_point" || descriptor.model === "loading_arm"
          ? "equipment-points"
          : "structures";
      models.add(model);
    }
    updateModelVisibility();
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
      resizeHandler = () => {
        if (!renderer || !map) return;
        const canvas = map.getCanvas();
        renderer.setSize(canvas.width, canvas.height, false);
      };
      mapInstance.on("resize", resizeHandler);
      resizeHandler();
      rebuildModels();
    },
    render: (_gl: WebGL2RenderingContext, options: CustomRenderMethodInput) => {
      if (!renderer || !scene || models.children.length === 0 || !models.children.some((model) => model.visible)) return;
      camera.projectionMatrix.fromArray(options.modelViewProjectionMatrix);
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
      camera.matrixWorld.identity();
      camera.matrixWorldInverse.identity();
      renderer.resetState();
      try {
        renderer.render(scene, camera);
      } finally {
        renderer.resetState();
      }
    },
    onRemove: () => {
      if (map && resizeHandler) map.off("resize", resizeHandler);
      resizeHandler = null;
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
    setVisible: (visible) => {
      structuresVisible = visible;
      updateModelVisibility();
      map?.triggerRepaint();
    },
    setPipewaysVisible: (visible) => {
      pipewaysVisible = visible;
      updateModelVisibility();
      map?.triggerRepaint();
    },
    setEquipmentPointsVisible: (visible) => {
      equipmentPointsVisible = visible;
      updateModelVisibility();
      map?.triggerRepaint();
    },
  };
  return layer;
}
