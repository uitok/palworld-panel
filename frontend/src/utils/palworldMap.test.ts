import { describe, expect, it } from 'vitest';
import {
  LEGACY_GAME_CALIBRATION, WORLD_TREE_GAME_CALIBRATION, clampCanvasPoint, clampMapPoint, clampWorldPoint, canvasToGame, canvasToWorld,
  gameToCanvas, gameToWorld, getMapDefinition, mapContainsPoint, mapToWorldPoint,
  worldToCanvas, worldToGame, worldToMapPoint,
} from './palworldMap';

describe('Palworld map projection', () => {
  it('converts UE axes into the order shown in-game (east, north)', () => {
    expect(worldToGame({ x: -375247, y: -18 })).toEqual({ x: 0, y: 0 });
    expect(worldToGame({ x: -373797, y: -3643 })).toEqual({ x: -5, y: 2 });
    expect(gameToWorld({ x: 0, y: 0 })).toEqual({ x: -375247, y: -18 });
  });

  it('uses the World Tree calibration when converting its canvas coordinates', () => {
    const treeOrigin = { x: -358540, y: -382365 };
    expect(gameToWorld({ x: 0, y: 0 }, WORLD_TREE_GAME_CALIBRATION)).toEqual(treeOrigin);
    const center = { x: 128, y: 128 };
    expect(canvasToGame(center, 'tree')).toEqual(worldToGame(canvasToWorld(center, 'tree'), WORLD_TREE_GAME_CALIBRATION));
  });

  it('supports an independently calibrated game origin and scale', () => {
    const calibration = { origin: { x: 100, y: -200 }, worldUnitsPerGameUnit: 5 };
    const game = { x: 3, y: -4 };
    const world = { x: 80, y: -185 };
    expect(gameToWorld(game, calibration)).toEqual(world);
    expect(worldToGame(world, calibration)).toEqual(game);
  });

  it.each(['world', 'tree'] as const)('fits both corners of %s with east right and north up', (id) => {
    const bounds = getMapDefinition(id).worldBounds;
    expect(worldToCanvas(bounds.minimum, id)).toEqual({ x: 0, y: 256 });
    expect(worldToCanvas(bounds.maximum, id)).toEqual({ x: 256, y: 0 });
    expect(worldToMapPoint(bounds.minimum, id)).toEqual({ lat: -256, lng: 0 });
    expect(worldToMapPoint(bounds.maximum, id)).toEqual({ lat: 0, lng: 256 });
  });

  it.each(['world', 'tree'] as const)('round-trips %s at 2048 px with less than one pixel error', (id) => {
    for (let x = 0; x <= 2048; x += 64) {
      for (let y = 0; y <= 2048; y += 64) {
        const point = { x, y };
        const world = canvasToWorld(point, id, 2048);
        const game = canvasToGame(point, id, 2048);
        const actual = gameToCanvas(game, id, 2048);
        expect(Math.hypot(actual.x - point.x, actual.y - point.y)).toBeLessThan(1);
        const fromLeaflet = mapToWorldPoint(worldToMapPoint(world, id), id);
        expect(fromLeaflet.x).toBeCloseTo(world.x, 6);
        expect(fromLeaflet.y).toBeCloseTo(world.y, 6);
      }
    }
  });

  it('preserves the source calibration of the bundled world image', () => {
    const bounds = getMapDefinition('world').imageWorldBounds;
    const southwest = worldToGame(bounds.minimum, LEGACY_GAME_CALIBRATION);
    const northeast = worldToGame(bounds.maximum, LEGACY_GAME_CALIBRATION);
    expect(southwest.x).toBeCloseTo(-998.4);
    expect(southwest.y).toBeCloseTo(-998.4);
    expect(northeast.x).toBeCloseTo(998.4);
    expect(northeast.y).toBeCloseTo(998.4);
  });

  it('keeps the original Rayne Syndicate Tower coordinates in the legacy atlas frame', () => {
    const tower = gameToWorld({ x: 112, y: -431 }, LEGACY_GAME_CALIBRATION);
    expect(tower.x).toBeCloseTo(-320051.005);
    expect(tower.y).toBeCloseTo(209435.76);
  });

  it('clamps only when requested and checks bounds inclusively', () => {
    const bounds = getMapDefinition('world').worldBounds;
    const outside = { x: bounds.maximum.x + 1, y: bounds.minimum.y - 1 };
    expect(mapContainsPoint('world', outside)).toBe(false);
    expect(mapContainsPoint('world', bounds.minimum)).toBe(true);
    expect(mapContainsPoint('world', bounds.maximum)).toBe(true);
    expect(clampWorldPoint(outside)).toEqual({ x: bounds.maximum.x, y: bounds.minimum.y });
    expect(clampCanvasPoint({ x: -15, y: 2050 }, 2048)).toEqual({ x: 0, y: 2048 });
    expect(clampMapPoint({ lat: 5, lng: 260 })).toEqual({ lat: 0, lng: 256 });
    expect(worldToMapPoint(outside).lat).toBeGreaterThan(0);
  });
});
