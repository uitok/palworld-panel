import { palDefenderGMApi } from '../../api/paldefenderGM';
import { playersApi } from '../../api/players';
import type { MapEntitiesResponse, MapEntity, PalDefenderGMPlayer, Player } from '../../types';

export const entityKey = (entity: MapEntity) => `${entity.type}:${entity.id}`;
export const guildKey = (entity: MapEntity) => entity.guild_id || entity.guild_name || '';
export const hasCoordinates = (entity: Pick<MapEntity, 'x' | 'y' | 'z'>) =>
  [entity.x, entity.y, entity.z].every(Number.isFinite) && (entity.x !== 0 || entity.y !== 0 || entity.z !== 0);
export const matchesEntity = (entity: MapEntity, needle: string) =>
  !needle || [entity.label, entity.id, entity.guild_name, entity.raw_label].some((value) => value?.toLowerCase().includes(needle));
export const isDense = (entity: MapEntity) => entity.type === 'pal' || entity.type === 'map_object';
export const formatCoordinates = ({ x, y, z }: Pick<MapEntity, 'x' | 'y' | 'z'>) => `${x.toFixed(0)}, ${y.toFixed(0)}, ${z.toFixed(0)}`;

export const entityColor = (entity: MapEntity) => {
  switch (entity.type) {
    case 'player': return entity.is_online ? '#38bdf8' : '#647db0';
    case 'base': return '#f59e0b';
    case 'pal': return '#d76f5a';
    default: return '#94a3b8';
  }
};

const normalizeID = (id: string | undefined) => (id ?? '').toLowerCase().trim().replace(/^steam_/, '').replace(/[^a-z0-9]/g, '');
const emptyPosition = { x: 0, y: 0, z: 0 };
const playerAliases = (player: Player) => [player.id, player.player_uid, player.steam_id, player.gm_user_id ?? ''].map(normalizeID);
const defenderAliases = (player: PalDefenderGMPlayer) => [player.PlayerUID, player.UserId].map(normalizeID);
const isDefenderOnline = (player: PalDefenderGMPlayer) => player.Status.trim().toLowerCase() === 'online';

export async function refreshLivePlayers(previous: MapEntitiesResponse, includeDefender: boolean) {
  const [officialResult, defenderResult] = await Promise.allSettled([
    playersApi.getPlayersList({}, { source: 'server' }),
    includeDefender ? palDefenderGMApi.players() : Promise.resolve(undefined),
  ]);
  const official = officialResult.status === 'fulfilled' ? officialResult.value : undefined;
  const defender = defenderResult.status === 'fulfilled' ? defenderResult.value : undefined;
  if (!official && !defender) return null;

  const oldPlayers = new Map(previous.entities.filter((item) => item.type === 'player').map((item) => [normalizeID(item.id), item]));
  const defendersByAlias = new Map(defender?.Players.flatMap((player) =>
    defenderAliases(player).filter(Boolean).map((alias) => [alias, player] as const)));
  const defenderReliable = Boolean(defender && defender.Meta.PlayerCount === defender.Players.length
    && defender.Meta.OnlineCount === defender.Players.filter(isDefenderOnline).length);
  const entities: MapEntity[] = [];
  const seenDefenders = new Set<PalDefenderGMPlayer>();

  for (const player of official?.items ?? []) {
    const aliases = playerAliases(player);
    const old = aliases.map((alias) => oldPlayers.get(alias)).find(Boolean);
    if (old) oldPlayers.delete(normalizeID(old.id));
    const match = aliases.map((alias) => defendersByAlias.get(alias)).find(Boolean);
    if (match) seenDefenders.add(match);
    const defenderOnline = Boolean(match && isDefenderOnline(match) && (player.is_online || defenderReliable));
    const defenderPosition = match && (hasCoordinates(match.WorldLocation) ? match.WorldLocation : match.MapLocation);
    const position = defenderOnline && defenderPosition && hasCoordinates(defenderPosition) ? defenderPosition : player;
    const isOnline = player.is_online || defenderOnline;
    const live = isOnline && hasCoordinates(position) && (defenderOnline || !player.online_stale);
    const id = old?.id || player.player_uid || player.id;
    entities.push({
      type: 'player', id, label: player.nickname,
      x: position.x, y: position.y, z: position.z, is_online: isOnline, live,
      source: live ? 'live' : 'save',
      guild_id: player.guild_id || old?.guild_id, guild_name: player.guild_name || old?.guild_name,
      level: player.level ?? undefined, ping: player.ping ?? undefined,
    });
  }

  for (const player of defender?.Players ?? []) {
    if (seenDefenders.has(player)) continue;
    const old = defenderAliases(player).map((alias) => oldPlayers.get(alias)).find(Boolean);
    if (!old && (!defenderReliable || !isDefenderOnline(player))) continue;
    if (old) oldPlayers.delete(normalizeID(old.id));
    const isOnline = defenderReliable && isDefenderOnline(player);
    const world = hasCoordinates(player.WorldLocation) ? player.WorldLocation : player.MapLocation;
    const position = isOnline && hasCoordinates(world) ? world : old?.live ? emptyPosition : old ?? emptyPosition;
    const live = isOnline && hasCoordinates(world);
    entities.push({
      ...old, type: 'player', id: old?.id || player.PlayerUID || player.UserId, label: player.Name || old?.label || player.UserId,
      x: position.x, y: position.y, z: position.z, is_online: isOnline, live,
      source: live ? 'live' : 'save', guild_id: player.GuildUUID || old?.guild_id, guild_name: player.GuildName || old?.guild_name,
    });
  }

  for (const player of oldPlayers.values()) {
    if (!player.is_online) entities.push(player);
    else if (!official || (official.items.length === 0 && official.status.state === 'disabled' && !defenderReliable)) entities.push(player);
    else if (!player.live) entities.push({ ...player, is_online: false });
  }
  const live = {
    ...previous.live,
    online_players: entities.filter((entity) => entity.is_online).length,
    refreshed_at: new Date().toISOString(),
  };
  return { entities, live, status: official?.status };
}

const trailLength = 20;
export type PlayerTrails = Map<string, MapEntity[]>;

export function appendPlayerTrails(previous: PlayerTrails, entities: MapEntity[]): PlayerTrails {
  const trails: PlayerTrails = new Map();
  for (const entity of entities) {
    if (entity.type !== 'player' || !entity.is_online || !entity.live || !hasCoordinates(entity)) continue;
    const key = entityKey(entity);
    const trail = previous.get(key) ?? [];
    const last = trail.at(-1);
    trails.set(key, last?.x === entity.x && last.y === entity.y ? trail : [...trail.slice(1 - trailLength), entity]);
  }
  if (trails.size === previous.size && [...trails].every(([key, points]) => previous.get(key) === points)) return previous;
  return trails;
}
