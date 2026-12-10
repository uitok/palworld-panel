import booleanContains from '@turf/boolean-contains';
import booleanOverlap from '@turf/boolean-overlap';
import { point, polygon } from '@turf/helpers';
import kinks from '@turf/kinks';
import { MAP_DEFINITIONS, mapContainsPoint, type MapID, type MapPoint } from '../../../utils/palworldMap';

export { MAP_DEFINITIONS, worldToMapPoint, mapToWorldPoint, mapContainsPoint } from '../../../utils/palworldMap';
export type PalZonesLanguage = 'zh' | 'en';
export const zoneText = (language: PalZonesLanguage, zh: string, en: string) => language === 'en' ? en : zh;

export type PalZonesRoleID = 'Player' | 'Otomo' | 'BaseCampPal' | 'PalMonster' | 'WildNPC';
export type PalZonesDamageTarget = PalZonesRoleID | 'Structure';
export type PalZonesWorldAction = 'Build' | 'Dismantle' | 'Ride' | 'Fly' | 'SignEdit' | 'PasswordEdit' | 'Deteriorate';
export type PalZonesMapID = MapID;

export interface PalZonesPoint {
  x: number;
  y: number;
}

export type PalZonesMapPoint = MapPoint;

export interface PalZonesPermissionEntry {
  world?: PalZonesWorldAction[];
  damage?: Array<PalZonesDamageTarget | { DamageMultiplier: number }>;
}

export type PalZonesPermissions = Partial<Record<PalZonesRoleID, PalZonesPermissionEntry>>;

export interface PalZonesZone {
  id: string;
  name: string;
  points: PalZonesPoint[];
  permissions: PalZonesPermissions;
  levelRequirement: number;
}

export interface PalZonesDraft {
  globalPermissions: PalZonesPermissions;
  zones: PalZonesZone[];
}

export interface PalZonesValidationIssue {
  code: 'zone_name_required' | 'zone_name_duplicate' | 'zone_too_few_points' | 'zone_invalid_coordinate' | 'zone_level_invalid' | 'zone_out_of_bounds' | 'zone_self_intersection' | 'zone_overlap';
  path: string;
  message: string;
  zoneIndex: number;
  relatedZoneIndex?: number;
  conflictPoints?: PalZonesPoint[];
}

export interface PermissionDefinition {
  id: PalZonesRoleID;
  label: string;
  damageLabel: string;
}

export const PERMISSION_DEFINITIONS: PermissionDefinition[] = [
  { id: 'Player', label: '玩家', damageLabel: '玩家' },
  { id: 'Otomo', label: '手持帕鲁', damageLabel: '玩家手持帕鲁' },
  { id: 'BaseCampPal', label: '基地帕鲁', damageLabel: '玩家基地帕鲁' },
  { id: 'PalMonster', label: '野生帕鲁', damageLabel: '野生帕鲁' },
  { id: 'WildNPC', label: 'NPC', damageLabel: 'NPC' },
];

export const DAMAGE_TARGETS: Array<{ id: PalZonesDamageTarget; label: string }> = [
  ...PERMISSION_DEFINITIONS.map(({ id, damageLabel }) => ({ id, label: damageLabel })),
  { id: 'Structure', label: '建筑' },
];

export const PLAYER_WORLD_ACTIONS: Array<{ id: PalZonesWorldAction; label: string; group: 'world' | 'effect'; description?: string }> = [
  { id: 'Build', label: '建造', group: 'world' },
  { id: 'Dismantle', label: '拆除', group: 'world' },
  { id: 'Ride', label: '骑乘地面坐骑', group: 'world' },
  { id: 'Fly', label: '骑乘飞行坐骑', group: 'world' },
  { id: 'SignEdit', label: '修改告示牌', group: 'effect', description: '允许修改区域内告示牌内容' },
  { id: 'PasswordEdit', label: '修改密码锁', group: 'effect', description: '允许修改区域内建筑密码' },
  { id: 'Deteriorate', label: '建筑自然劣化', group: 'effect', description: '启用游戏默认的建筑劣化规则' },
];

const roleIDs = new Set(PERMISSION_DEFINITIONS.map((role) => role.id));
const damageTargetIDs = new Set(DAMAGE_TARGETS.map((target) => target.id));
const playerActionIDs = new Set(PLAYER_WORLD_ACTIONS.map((action) => action.id));

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export const createDefaultPermissions = (): PalZonesPermissions => Object.fromEntries(
  PERMISSION_DEFINITIONS.map((role) => [role.id, {
    ...(role.id === 'Player' ? { world: PLAYER_WORLD_ACTIONS.map((action) => action.id) } : {}),
    damage: [...DAMAGE_TARGETS.map((target) => target.id), { DamageMultiplier: 1 }],
  }]),
) as PalZonesPermissions;

export const createEmptyPalZonesDraft = (): PalZonesDraft => ({
  globalPermissions: createDefaultPermissions(),
  zones: [],
});

export const createPalZonesZone = (permissions: PalZonesPermissions, points: PalZonesPoint[], index = 0): PalZonesZone => ({
  id: `zone-${Date.now()}-${index}`,
  name: `区域 ${index + 1}`,
  points,
  permissions: clone(permissions),
  levelRequirement: 1,
});

const parseDamage = (raw: unknown, path: string, language: PalZonesLanguage): PalZonesPermissionEntry['damage'] => {
  if (!Array.isArray(raw)) throw new Error(`${path} ${zoneText(language, '必须是数组', 'must be an array')}`);
  const output: NonNullable<PalZonesPermissionEntry['damage']> = [];
  for (const [index, item] of raw.entries()) {
    if (typeof item === 'string') {
      if (!damageTargetIDs.has(item as PalZonesDamageTarget)) throw new Error(`${path}[${index}] ${zoneText(language, '包含未知伤害目标', 'contains an unknown damage target')} ${item}`);
      if (!output.includes(item as PalZonesDamageTarget)) output.push(item as PalZonesDamageTarget);
      continue;
    }
    if (!isRecord(item) || Object.keys(item).some((key) => key !== 'DamageMultiplier')) throw new Error(`${path}[${index}] ${zoneText(language, '不是合法伤害倍率', 'is not a valid damage multiplier')}`);
    const multiplier = Number(item.DamageMultiplier);
    if (!Number.isFinite(multiplier) || multiplier < 0) throw new Error(`${path}[${index}].DamageMultiplier ${zoneText(language, '必须是非负数', 'must be a nonnegative number')}`);
    if (!output.some((entry) => isRecord(entry))) output.push({ DamageMultiplier: multiplier });
  }
  return output;
};

const parsePermissions = (raw: unknown, path: string, includeDefaults: boolean, language: PalZonesLanguage): PalZonesPermissions => {
  if (raw == null && includeDefaults) return createDefaultPermissions();
  if (!isRecord(raw)) throw new Error(`${path} ${zoneText(language, '必须是对象', 'must be an object')}`);
  for (const role of Object.keys(raw)) {
    if (!roleIDs.has(role as PalZonesRoleID)) throw new Error(`${path}.${role} ${zoneText(language, '是未知权限角色', 'is an unknown permission role')}`);
  }
  const defaults = createDefaultPermissions();
  const output: PalZonesPermissions = {};
  for (const definition of PERMISSION_DEFINITIONS) {
    const supplied = raw[definition.id];
    if (supplied == null) {
      if (includeDefaults) output[definition.id] = clone(defaults[definition.id] ?? {});
      continue;
    }
    if (!isRecord(supplied)) throw new Error(`${path}.${definition.id} ${zoneText(language, '必须是对象', 'must be an object')}`);
    if (Object.keys(supplied).some((key) => key !== 'world' && key !== 'damage')) throw new Error(`${path}.${definition.id} ${zoneText(language, '包含未知字段', 'contains unknown fields')}`);
    const entry: PalZonesPermissionEntry = {};
    if (supplied.world != null) {
      if (!Array.isArray(supplied.world)) throw new Error(`${path}.${definition.id}.world ${zoneText(language, '必须是数组', 'must be an array')}`);
      entry.world = supplied.world.map((action, index) => {
        if (typeof action !== 'string' || definition.id !== 'Player' || !playerActionIDs.has(action as PalZonesWorldAction)) {
          throw new Error(`${path}.${definition.id}.world[${index}] ${zoneText(language, '包含未知动作', 'contains an unknown action')}`);
        }
        return action as PalZonesWorldAction;
      }).filter((action, index, actions) => actions.indexOf(action) === index);
    }
    if (supplied.damage != null) entry.damage = parseDamage(supplied.damage, `${path}.${definition.id}.damage`, language);
    output[definition.id] = entry;
  }
  return output;
};

export const parsePalZones = (content: string, language: PalZonesLanguage = 'zh'): PalZonesDraft => {
  const mustBeObject = zoneText(language, '必须是对象', 'must be an object');
  const mustBeArray = zoneText(language, '必须是数组', 'must be an array');
  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch (error) {
    throw new Error(`${zoneText(language, 'zones.json 不是合法 JSON', 'zones.json is not valid JSON')}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!isRecord(raw)) throw new Error(`zones.json ${mustBeObject}`);
  if (!isRecord(raw.global)) throw new Error(`global ${mustBeObject}`);
  if (!Array.isArray(raw.zones)) throw new Error(`zones ${mustBeArray}`);
  const zones = raw.zones.map((value, zoneIndex): PalZonesZone => {
    const path = `zones[${zoneIndex}]`;
    if (!isRecord(value)) throw new Error(`${path} ${mustBeObject}`);
    if (!Array.isArray(value.points)) throw new Error(`${path}.points ${mustBeArray}`);
    const points = value.points.map((point, pointIndex) => {
      if (!isRecord(point)) throw new Error(`${path}.points[${pointIndex}] ${mustBeObject}`);
      return { x: readNumber(point.x), y: readNumber(point.y) };
    });
    return {
      id: `zone-${zoneIndex + 1}`,
      name: typeof value.name === 'string' ? value.name : '',
      points,
      permissions: parsePermissions(value.permissions ?? {}, `${path}.permissions`, false, language),
      levelRequirement: readNumber(value.levelRequirement),
    };
  });
  return { globalPermissions: parsePermissions(raw.global.permissions, 'global.permissions', true, language), zones };
};

const readNumber = (value: unknown) => typeof value === 'number' || (typeof value === 'string' && value.trim() !== '') ? Number(value) : NaN;

const serializePermissions = (permissions: PalZonesPermissions, includeAllRoles: boolean): PalZonesPermissions => {
  const result: PalZonesPermissions = {};
  for (const role of PERMISSION_DEFINITIONS) {
    const source = permissions[role.id];
    if (!source && !includeAllRoles) continue;
    const entry: PalZonesPermissionEntry = {};
    if (source?.world?.length) entry.world = [...source.world];
    if (source?.damage?.length) entry.damage = clone(source.damage);
    else if (includeAllRoles) entry.damage = [{ DamageMultiplier: 1 }];
    if (Object.keys(entry).length || includeAllRoles) result[role.id] = entry;
  }
  return result;
};

export const serializePalZones = (draft: PalZonesDraft): string => `${JSON.stringify({
  global: { permissions: serializePermissions(draft.globalPermissions, true) },
  zones: draft.zones.map((zone) => ({
    name: zone.name.trim() || 'PalZones',
    points: zone.points.map((point) => ({ x: point.x.toFixed(2), y: point.y.toFixed(2) })),
    permissions: serializePermissions(zone.permissions, false),
    levelRequirement: zone.levelRequirement,
  })),
}, null, 2)}\n`;

export const mapForZone = (zone: PalZonesZone): PalZonesMapID | null =>
  zone.points.length ? MAP_DEFINITIONS.find((map) => zone.points.every((point) => mapContainsPoint(map.id, point)))?.id ?? null : null;

const polygonFeature = (zone: PalZonesZone) => polygon([[
  ...zone.points.map((point) => [point.x, point.y]),
  [zone.points[0].x, zone.points[0].y],
]]);

type ZonePolygon = ReturnType<typeof polygonFeature>;
const cross = (ax: number, ay: number, bx: number, by: number) => ax * by - ay * bx;

function hasPolygonArea(points: PalZonesPoint[]): boolean {
  const origin = points[0];
  return points.slice(1, -1).reduce((area, from, index) => {
    const to = points[index + 2];
    return area + cross(from.x - origin.x, from.y - origin.y, to.x - origin.x, to.y - origin.y);
  }, 0) !== 0;
}

/** Turf's overlap predicate also matches shared vertices and edges. Test the interiors. */
function boundaryEntersPolygon(source: ZonePolygon, target: ZonePolygon): boolean {
  const sourceRing = source.geometry.coordinates[0];
  const targetRing = target.geometry.coordinates[0];
  for (let edge = 0; edge < sourceRing.length - 1; edge += 1) {
    const [x, y] = sourceRing[edge];
    const dx = sourceRing[edge + 1][0] - x;
    const dy = sourceRing[edge + 1][1] - y;
    const cuts = [0, 1];
    for (let other = 0; other < targetRing.length - 1; other += 1) {
      const [qx, qy] = targetRing[other];
      const sx = targetRing[other + 1][0] - qx;
      const sy = targetRing[other + 1][1] - qy;
      const denominator = cross(dx, dy, sx, sy);
      if (denominator === 0) continue;
      const alongSource = cross(qx - x, qy - y, sx, sy) / denominator;
      const alongTarget = cross(qx - x, qy - y, dx, dy) / denominator;
      if (alongSource > 0 && alongSource < 1 && alongTarget >= 0 && alongTarget <= 1) cuts.push(alongSource);
    }
    cuts.sort((a, b) => a - b);
    for (let i = 1; i < cuts.length; i += 1) {
      if (cuts[i - 1] === cuts[i]) continue;
      const midpoint = (cuts[i - 1] + cuts[i]) / 2;
      if (booleanContains(target, point([x + dx * midpoint, y + dy * midpoint]))) return true;
    }
  }
  return false;
}

function polygonsOverlap(left: ZonePolygon, right: ZonePolygon): boolean {
  if (booleanContains(left, right) || booleanContains(right, left)) return true;
  return booleanOverlap(left, right) && (boundaryEntersPolygon(left, right) || boundaryEntersPolygon(right, left));
}

export const validatePalZonesDraft = (draft: PalZonesDraft, language: PalZonesLanguage = 'zh'): PalZonesValidationIssue[] => {
  const issues: PalZonesValidationIssue[] = [];
  const simple = new Map<number, ZonePolygon>();
  const names = new Map<string, number>();
  draft.zones.forEach((zone, zoneIndex) => {
    const prefix = `zones[${zoneIndex}]`;
    const name = zone.name.trim();
    const duplicate = names.get(name.toLocaleLowerCase());
    if (!name) issues.push({ code: 'zone_name_required', path: `${prefix}.name`, message: zoneText(language, '区域缺少名称', 'Zone name is required'), zoneIndex });
    else if (duplicate != null) issues.push({ code: 'zone_name_duplicate', path: `${prefix}.name`, message: zoneText(language, `区域名称与区域 ${duplicate + 1} 重复`, `Repeats the name of zone ${duplicate + 1}`), zoneIndex, relatedZoneIndex: duplicate });
    else names.set(name.toLocaleLowerCase(), zoneIndex);
    const hasFiniteCoordinates = zone.points.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y));
    if (zone.points.length < 3) issues.push({ code: 'zone_too_few_points', path: `${prefix}.points`, message: zoneText(language, '区域至少需要 3 个坐标点', 'A zone needs at least three vertices'), zoneIndex });
    if (!hasFiniteCoordinates) issues.push({ code: 'zone_invalid_coordinate', path: `${prefix}.points`, message: zoneText(language, '区域包含无效坐标', 'The zone contains invalid coordinates'), zoneIndex });
    if (!Number.isInteger(zone.levelRequirement) || zone.levelRequirement < 1 || zone.levelRequirement > 100) issues.push({ code: 'zone_level_invalid', path: `${prefix}.levelRequirement`, message: zoneText(language, '进入等级必须是 1 至 100 的整数', 'Entry level must be an integer from 1 to 100'), zoneIndex });
    if (zone.points.length >= 3 && hasFiniteCoordinates && !mapForZone(zone)) issues.push({ code: 'zone_out_of_bounds', path: `${prefix}.points`, message: zoneText(language, '区域坐标未完整落在主世界或世界树地图内', 'The zone must fit inside the main world or World Tree map'), zoneIndex });
    if (zone.points.length >= 3 && hasFiniteCoordinates) {
      try {
        const feature = polygonFeature(zone);
        const conflictPoints = kinks(feature).features.map(({ geometry }) => ({ x: geometry.coordinates[0], y: geometry.coordinates[1] }));
        if (conflictPoints.length) issues.push({ code: 'zone_self_intersection', path: `${prefix}.points`, message: zoneText(language, '区域边界存在自交', 'The zone boundary crosses itself'), zoneIndex, conflictPoints });
        else if (!hasPolygonArea(zone.points)) {
          issues.push({ code: 'zone_self_intersection', path: `${prefix}.points`, message: zoneText(language, '区域边界无法构成有效多边形', 'The boundary has no polygon area'), zoneIndex });
        } else simple.set(zoneIndex, feature);
      } catch {
        issues.push({ code: 'zone_self_intersection', path: `${prefix}.points`, message: zoneText(language, '区域边界无法构成有效多边形', 'The boundary is not a valid polygon'), zoneIndex });
      }
    }
  });
  const polygons = [...simple.entries()];
  for (let left = 0; left < polygons.length; left += 1) {
    for (let right = left + 1; right < polygons.length; right += 1) {
      const [leftIndex, leftFeature] = polygons[left];
      const [rightIndex, rightFeature] = polygons[right];
      if (polygonsOverlap(leftFeature, rightFeature)) {
        const other = draft.zones[leftIndex].name || `#${leftIndex + 1}`;
        issues.push({ code: 'zone_overlap', path: `zones[${rightIndex}].points`, message: zoneText(language, `与“${other}”重叠`, `Overlaps “${other}”`), zoneIndex: rightIndex, relatedZoneIndex: leftIndex });
      }
    }
  }
  return issues;
};
