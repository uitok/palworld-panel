export type MapID = 'world' | 'tree';
export type WorldPoint = { x: number; y: number };
export type GamePoint = { x: number; y: number };
export type CanvasPoint = { x: number; y: number };
export type MapPoint = { lat: number; lng: number };
export type WorldBounds = { minimum: WorldPoint; maximum: WorldPoint };

export interface GameCalibration {
  /** Raw Unreal coordinates of in-game (0, 0). */
  origin: WorldPoint;
  worldUnitsPerGameUnit: number;
}

export interface MapDefinition {
  id: MapID;
  label: string;
  image: string;
  worldBounds: WorldBounds;
  imageWorldBounds: WorldBounds;
}

export const MAP_SIZE = 256;
export const MAP_BOUNDS: [[number, number], [number, number]] = [[-MAP_SIZE, 0], [0, MAP_SIZE]];

// Palworld 1.0 coordinate calibration (PalworldSaveTools, palworld_coord).
// Keep transforms continuous and leave display rounding to callers.
export const GAME_CALIBRATION: GameCalibration = {
  origin: { x: -375247, y: -18 },
  worldUnitsPerGameUnit: 725,
};

export const WORLD_TREE_GAME_CALIBRATION: GameCalibration = {
  origin: { x: -358540, y: -382365 },
  worldUnitsPerGameUnit: 724,
};

// The bundled image and original landmark data use the pre-1.0 calibration.
export const LEGACY_GAME_CALIBRATION: GameCalibration = {
  origin: { x: -122500, y: 158100 },
  worldUnitsPerGameUnit: 458.355,
};

const gameCalibrationFor = (mapID: MapID) => mapID === 'tree' ? WORLD_TREE_GAME_CALIBRATION : GAME_CALIBRATION;

/** Palworld shows east first (UE Y) and north second (UE X). */
export const worldToGame = (point: WorldPoint, calibration: GameCalibration = GAME_CALIBRATION): GamePoint => ({
  x: (point.y - calibration.origin.y) / calibration.worldUnitsPerGameUnit,
  y: (point.x - calibration.origin.x) / calibration.worldUnitsPerGameUnit,
});

export const gameToWorld = (point: GamePoint, calibration: GameCalibration = GAME_CALIBRATION): WorldPoint => ({
  x: calibration.origin.x + point.y * calibration.worldUnitsPerGameUnit,
  y: calibration.origin.y + point.x * calibration.worldUnitsPerGameUnit,
});

// The older bundled raster covers only part of the editor's playable extent.
// Register that image independently so the full world remains drawable.
const imageHalfExtent = 7.8 * MAP_SIZE / 2;
const treeBounds = {
  minimum: { x: 347351.5, y: -818197 },
  maximum: { x: 689148.5, y: -476400 },
};

export const MAP_DEFINITIONS: readonly MapDefinition[] = [
  {
    id: 'world',
    label: '主世界',
    image: '/assets/maps/palworld-map.webp',
    worldBounds: { minimum: { x: -1099400, y: -724400 }, maximum: { x: 349400, y: 724400 } },
    imageWorldBounds: {
      minimum: gameToWorld({ x: -imageHalfExtent, y: -imageHalfExtent }, LEGACY_GAME_CALIBRATION),
      maximum: gameToWorld({ x: imageHalfExtent, y: imageHalfExtent }, LEGACY_GAME_CALIBRATION),
    },
  },
  {
    id: 'tree',
    label: '世界树',
    image: '/assets/maps/palzones-world-tree.webp',
    worldBounds: treeBounds,
    imageWorldBounds: treeBounds,
  },
];

export const getMapDefinition = (mapID: MapID = 'world'): MapDefinition =>
  MAP_DEFINITIONS.find(({ id }) => id === mapID) ?? MAP_DEFINITIONS[0];

export const worldToCanvas = (point: WorldPoint, mapID: MapID = 'world', size = MAP_SIZE): CanvasPoint => {
  const { minimum, maximum } = getMapDefinition(mapID).worldBounds;
  return {
    x: ((point.y - minimum.y) / (maximum.y - minimum.y)) * size,
    y: ((maximum.x - point.x) / (maximum.x - minimum.x)) * size,
  };
};

export const canvasToWorld = (point: CanvasPoint, mapID: MapID = 'world', size = MAP_SIZE): WorldPoint => {
  const { minimum, maximum } = getMapDefinition(mapID).worldBounds;
  return {
    x: maximum.x - (point.y / size) * (maximum.x - minimum.x),
    y: minimum.y + (point.x / size) * (maximum.y - minimum.y),
  };
};

export const gameToCanvas = (
  point: GamePoint, mapID: MapID = 'world', size = MAP_SIZE, calibration: GameCalibration = gameCalibrationFor(mapID),
): CanvasPoint => worldToCanvas(gameToWorld(point, calibration), mapID, size);

export const canvasToGame = (
  point: CanvasPoint, mapID: MapID = 'world', size = MAP_SIZE, calibration: GameCalibration = gameCalibrationFor(mapID),
): GamePoint => worldToGame(canvasToWorld(point, mapID, size), calibration);

export const worldToMapPoint = (point: WorldPoint, mapID: MapID = 'world'): MapPoint => {
  const { x, y } = worldToCanvas(point, mapID);
  return { lat: y === 0 ? 0 : -y, lng: x };
};

export const mapToWorldPoint = (point: MapPoint, mapID: MapID = 'world'): WorldPoint =>
  canvasToWorld({ x: point.lng, y: -point.lat }, mapID);

const clamp = (value: number, minimum: number, maximum: number) => Math.max(minimum, Math.min(maximum, value));

export const clampCanvasPoint = (point: CanvasPoint, size = MAP_SIZE): CanvasPoint => ({
  x: clamp(point.x, 0, size),
  y: clamp(point.y, 0, size),
});

export const clampMapPoint = (point: MapPoint): MapPoint => ({
  lat: clamp(point.lat, -MAP_SIZE, 0),
  lng: clamp(point.lng, 0, MAP_SIZE),
});

export const clampWorldPoint = (point: WorldPoint, mapID: MapID = 'world'): WorldPoint => {
  const { minimum, maximum } = getMapDefinition(mapID).worldBounds;
  return { x: clamp(point.x, minimum.x, maximum.x), y: clamp(point.y, minimum.y, maximum.y) };
};

export const mapContainsPoint = (mapID: MapID, point: WorldPoint): boolean => {
  const { minimum, maximum } = getMapDefinition(mapID).worldBounds;
  return point.x >= minimum.x && point.x <= maximum.x && point.y >= minimum.y && point.y <= maximum.y;
};
