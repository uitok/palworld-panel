import { modConfigurationsApi } from '../../../api/modConfigurations';
import { mapForZone, parsePalZones, type PalZonesPoint, type PalZonesZone } from './model';

export interface PalZonesOverlayZone {
  id: string;
  name: string;
  points: PalZonesPoint[];
  kind: 'pvp' | 'safe' | 'no-build' | 'other';
}

/** A build restriction takes precedence for the color, while the permission sets describe combat. */
function overlayKind(zone: PalZonesZone): PalZonesOverlayZone['kind'] {
  if (!zone.permissions.Player?.world?.includes('Build')) return 'no-build';
  const allowsPlayerDamage = (['Player', 'Otomo', 'BaseCampPal'] as const).some((role) => {
    const damage = zone.permissions[role]?.damage;
    const multiplier = damage?.find((value) => typeof value === 'object')?.DamageMultiplier ?? 1;
    return multiplier > 0 && damage?.includes('Player');
  });
  return allowsPlayerDamage ? 'pvp' : 'safe';
}

export async function loadPalZonesOverlay(): Promise<PalZonesOverlayZone[]> {
  const adapters = await modConfigurationsApi.listAdapters();
  const adapter = adapters.find(({ id }) => id === 'palzones');
  const file = adapter?.files.find(({ path, name }) => /(?:^|[/\\])zones\.json$/i.test(path || name));
  if (!adapter || !file) return [];
  const document = await modConfigurationsApi.getAdapter(adapter.id, file.id);
  return parsePalZones(document.content).zones
    .filter((zone) => zone.points.length >= 3 && mapForZone(zone) === 'world')
    .map((zone) => ({ id: zone.id, name: zone.name, points: zone.points, kind: overlayKind(zone) }));
}
