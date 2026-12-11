import { memo, useEffect, useEffectEvent, useMemo, useState } from 'react';
import { divIcon, type LeafletEventHandlerFnMap, type LeafletMouseEvent, type Marker as LeafletMarker } from 'leaflet';
import { Circle, CircleMarker, Marker, Polygon, Polyline, Tooltip, useMap, useMapEvents } from 'react-leaflet';
import type { PalZonesOverlayZone } from '../mods/palzones/overlayData';
import type { MapEntity } from '../../types';
import { mapContainsPoint, mapToWorldPoint, worldToMapPoint, type MapPoint } from '../../utils/palworldMap';
import { MapViewport } from './MapViewport';
import { fitMapZoom } from './mapView';
import { entityColor, entityKey, formatCoordinates, guildKey, isDense, type PlayerTrails } from './liveMapData';

type Coordinate = { x: number; y: number };
export type MapPick = { world: Coordinate; left: number; top: number };
export type MapFocus = { entity: MapEntity; request: number };

interface LiveMapLayersProps {
  entities: MapEntity[];
  selected: string | null;
  focus: MapFocus | null;
  guild: string;
  radius: boolean;
  landmarks: boolean;
  trails?: PlayerTrails;
  zones?: PalZonesOverlayZone[];
  imageEnabled: boolean;
  onSelect: (entity: MapEntity) => void;
  onHover: (point: Coordinate | null) => void;
  onClick: (point: MapPick) => void;
  onContext: (point: MapPick) => void;
}

const zoneColors = { pvp: '#fb7185', safe: '#34d399', 'no-build': '#fbbf24', other: '#a78bfa' };
const baseRadiusUE = 4500; // Visual guide only. The base range is not exposed by the save index.

export default memo(function LiveMapLayers({ imageEnabled, ...props }: LiveMapLayersProps) {
  return (
    <MapViewport label="Palworld 实时坐标地图" className="h-full min-h-[520px]" maxScale={12} imageUrl={imageEnabled ? undefined : false}>
      <LiveLayers {...props} />
    </MapViewport>
  );
});

type PointEntry = { entity: MapEntity; point: MapPoint };

const pickMapPoint = (event: LeafletMouseEvent): MapPick | null => {
  const world = mapToWorldPoint(event.latlng);
  return mapContainsPoint('world', world)
    ? { world, left: event.containerPoint.x, top: event.containerPoint.y }
    : null;
};

const LiveLayers = memo(function LiveLayers({
  entities, selected, focus, guild, radius, landmarks, trails, zones, onSelect, onHover, onClick, onContext,
}: Omit<LiveMapLayersProps, 'imageEnabled'>) {
  const map = useMap();
  const bounds = useMapBounds();
  useMapEvents(useMemo<LeafletEventHandlerFnMap>(() => {
    let frame: number | undefined;
    const cancel = () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = undefined;
    };
    return {
      mousemove: (event: LeafletMouseEvent) => {
        cancel();
        frame = requestAnimationFrame(() => {
          frame = undefined;
          if (map.getContainer().isConnected) onHover(pickMapPoint(event)?.world ?? null);
        });
      },
      mouseout: () => { cancel(); onHover(null); },
      click: (event: LeafletMouseEvent) => {
        const pick = pickMapPoint(event);
        if (pick) onClick(pick);
      },
      contextmenu: (event: LeafletMouseEvent) => {
        event.originalEvent.preventDefault();
        const pick = pickMapPoint(event);
        if (pick) onContext(pick);
      },
      unload: cancel,
    };
  }, [map, onHover, onClick, onContext]));

  const focusMap = useEffectEvent((focusRequest: MapFocus) => {
    const targetZoom = Math.min(map.getMaxZoom(), Math.max(map.getZoom(), fitMapZoom(map) + 0.75));
    const point = worldToMapPoint(focusRequest.entity);
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) map.setView(point, targetZoom, { animate: false });
    else map.flyTo(point, targetZoom, { duration: 0.45 });
  });
  useEffect(() => {
    if (focus) focusMap(focus);
  }, [focus]);

  const points = useMemo(() => entities.map((entity) => ({ entity, point: worldToMapPoint(entity) })), [entities]);
  const sparse = useMemo(() => points.filter((entry) => !isDense(entry.entity)), [points]);
  const dense = useMemo(() => points.filter((entry) => isDense(entry.entity)), [points]);
  const displayedTrails = useMemo(() => sparse.flatMap(({ entity }) => {
    const trail = trails?.get(entityKey(entity));
    return trail && trail.length > 1 ? [{ entity, positions: trail.map((sample) => worldToMapPoint(sample)) }] : [];
  }), [sparse, trails]);

  return (
    <>
      {zones?.map((zone) => (
        <Polygon key={zone.id} positions={zone.points.map((point) => worldToMapPoint(point))}
          pathOptions={{ color: zoneColors[zone.kind], fillOpacity: 0.2, weight: 2, interactive: false }}>
          <Tooltip permanent direction="center" opacity={0.95}>{zone.name}</Tooltip>
        </Polygon>
      ))}
      {displayedTrails.map(({ entity, positions }) => (
        <Polyline key={entityKey(entity)} positions={positions} pathOptions={{ color: entityColor(entity), weight: 2, opacity: 0.65, interactive: false }} />
      ))}
      {radius && sparse.filter(({ entity }) => entity.type === 'base').map(({ entity, point }) => {
        const edge = worldToMapPoint({ x: entity.x + baseRadiusUE, y: entity.y });
        return <Circle key={entityKey(entity)} center={point} radius={Math.abs(edge.lat - point.lat)}
          pathOptions={{ color: entityColor(entity), weight: 1, fillOpacity: 0.08, interactive: false }} />;
      })}
      <DensePoints entries={dense} bounds={bounds} selected={selected} guild={guild} onSelect={onSelect} />
      {sparse.map(({ entity, point }) => (
        <EntityMarker key={entityKey(entity)} entity={entity} point={point}
          selected={selected === entityKey(entity)} highlighted={guild !== '' && guild === guildKey(entity)}
          muted={guild !== '' && guild !== guildKey(entity)} onSelect={onSelect} />
      ))}
      {landmarks && <Landmarks />}
    </>
  );
});

const useMapBounds = () => {
  const map = useMap();
  const [bounds, setBounds] = useState(() => map.getBounds());
  useEffect(() => {
    const updateBounds = () => setBounds(map.getBounds());
    map.on('moveend resize', updateBounds);
    return () => { map.off('moveend resize', updateBounds); };
  }, [map]);
  return bounds;
};

function DensePoints({
  entries, bounds, selected, guild, onSelect,
}: {
  entries: PointEntry[];
  bounds: ReturnType<typeof useMapBounds>;
  selected: string | null;
  guild: string;
  onSelect: (entity: MapEntity) => void;
}) {
  const map = useMap();
  const zoom = map.getZoom();
  const cluster = zoom < fitMapZoom(map) + 0.6;
  const groups = useMemo(() => {
    const paddedBounds = bounds.pad(0.18);
    const cells = new Map<string, PointEntry[]>();
    for (const entry of entries) {
      if (!paddedBounds.contains(entry.point)) continue;
      const { x, y } = map.project(entry.point, zoom);
      const key = cluster && selected !== entityKey(entry.entity)
        ? `${entry.entity.type}:${Math.floor(x / 36)},${Math.floor(y / 36)}`
        : entityKey(entry.entity);
      const cell = cells.get(key);
      if (cell) cell.push(entry);
      else cells.set(key, [entry]);
    }
    return cells;
  }, [bounds, cluster, entries, map, selected, zoom]);
  return [...groups].map(([key, group]) => {
    const first = group[0];
    const size = group.length;
    const active = selected === entityKey(first.entity);
    const matchesGuild = !guild || group.some(({ entity }) => guildKey(entity) === guild);
    const point = size > 1
      ? { lat: group.reduce((sum, entry) => sum + entry.point.lat, 0) / size, lng: group.reduce((sum, entry) => sum + entry.point.lng, 0) / size }
      : first.point;
    const select = () => {
      if (size > 1) map.flyTo(point, Math.min(map.getMaxZoom(), fitMapZoom(map) + 0.8), { duration: 0.35 });
      else onSelect(first.entity);
    };
    return (
      <CircleMarker key={key} center={point} radius={size > 1 ? Math.min(16, 5 + Math.log2(size)) : active ? 7 : 3}
        pathOptions={{
          color: active || (guild && matchesGuild) ? '#fff' : '#26374e',
          fillColor: entityColor(first.entity), fillOpacity: matchesGuild ? 0.87 : 0.24, weight: active ? 2 : 1,
          bubblingMouseEvents: false,
        }}
        eventHandlers={{ click: select }}>
        <Tooltip direction="top">{size === 1 ? first.entity.label : `${size} 个对象 · 点击展开`}</Tooltip>
      </CircleMarker>
    );
  });
}

const EntityMarker = memo(function EntityMarker({ entity, point, selected, highlighted, muted, onSelect }: {
  entity: MapEntity;
  point: MapPoint;
  selected: boolean;
  highlighted: boolean;
  muted: boolean;
  onSelect: (entity: MapEntity) => void;
}) {
  const [marker, setMarker] = useState<LeafletMarker | null>(null);
  const alwaysLabel = Boolean(selected || entity.is_online || entity.type === 'base');
  const icon = useMemo(() => {
    const dot = document.createElement('span');
    const size = entity.type === 'base' ? 14 : 12;
    Object.assign(dot.style, {
      display: 'block', width: `${size}px`, height: `${size}px`,
      background: entityColor(entity), border: selected || highlighted ? '2px solid white' : '2px solid #1e293b',
      borderRadius: entity.type === 'base' ? '3px' : '50%', transform: entity.type === 'base' ? 'rotate(45deg)' : '',
      boxShadow: selected ? '0 0 0 5px #0284c7a8' : entity.is_online || highlighted ? '0 0 0 4px #f8fafc55' : '',
      opacity: muted && !selected ? '0.36' : '1', cursor: 'pointer',
    });
    return divIcon({ className: 'livemap-marker', html: dot, iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
  }, [entity, highlighted, muted, selected]);
  useEffect(() => {
    const element = marker?.getElement();
    if (!element) return;
    element.tabIndex = 0;
    element.setAttribute('role', 'button');
    element.setAttribute('aria-label', `${entity.label} ${formatCoordinates(entity)}`);
    element.setAttribute('aria-pressed', String(selected));
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      event.stopPropagation();
      onSelect(entity);
    };
    element.addEventListener('keydown', onKey);
    return () => element.removeEventListener('keydown', onKey);
  }, [entity, icon, marker, onSelect, selected]);
  return (
    <Marker ref={setMarker} position={point} icon={icon} bubblingMouseEvents={false} keyboard
      zIndexOffset={selected ? 500 : highlighted ? 200 : 0} eventHandlers={{ click: () => onSelect(entity) }}>
      <Tooltip key={String(alwaysLabel)} permanent={alwaysLabel} direction="top" offset={[0, -6]}>{entity.label}</Tooltip>
    </Marker>
  );
});

// Selected Palpagos 1.0 travel anchors in raw UE units, so no legacy display
// conversion is needed. Reference: PalworldSaveTools (MIT), e4e1439b274c1140.
// https://github.com/deafdudecomputers/PalworldSaveTools/blob/e4e1439b274c1140eed5690051ce59ab14b68027/resources/game_data/fast_travel_points.json
const travelPoints = [
  { name: '初始之丘', x: -358785, y: 267940 },
  { name: '小型聚落', x: -346617.56, y: 191706.6 },
  { name: '破败教会', x: -314840, y: 186850 },
  { name: '荒岛', x: -108666.75, y: 79119.87 },
  { name: '黑曜火山山腰', x: -327531.78, y: -70410.55 },
  { name: '沙丘入口', x: -50300.984, y: 287392.38 },
  { name: '沙漠之镇', x: 35588.66, y: 321331.25 },
  { name: '绝对零度之地', x: 102159.82, y: 48527.027 },
  { name: '樱花十字路口', x: -25915.371, y: -78926.164 },
  { name: '天坠之地风化平原', x: -792350, y: -251110 },
  { name: '雷恩盗猎集团高塔入口', x: -317777.2, y: 212103.31, tower: true },
  { name: '帕鲁保护团体高塔入口', x: -265220, y: 173530, tower: true },
  { name: '永炎同心会高塔入口', x: -367707.78, y: -114950.9, tower: true },
  { name: '自卫队高塔入口', x: 29780.533, y: 406913.2, tower: true },
  { name: '基因研究部队高塔入口', x: 89624.984, y: 94363.32, tower: true },
  { name: '月花众高塔入口', x: -25522.21, y: -118365.34, tower: true },
  { name: '天坠之地高塔入口', x: -888080, y: -433080, tower: true },
] as const;

function Landmarks() {
  return travelPoints.map((point) => <LandmarkMarker key={point.name} point={point} />);
}

function LandmarkMarker({ point }: { point: (typeof travelPoints)[number] }) {
  const [marker, setMarker] = useState<LeafletMarker | null>(null);
  const icon = useMemo(() => {
    const dot = document.createElement('span');
    dot.className = 'block size-2.5 rounded-full border border-white';
    dot.style.backgroundColor = 'tower' in point ? '#fb7185' : '#2dd4bf';
    return divIcon({ className: 'livemap-landmark', html: dot, iconSize: [10, 10], iconAnchor: [5, 5] });
  }, [point]);
  useEffect(() => {
    const element = marker?.getElement();
    if (!marker || !element) return;
    element.tabIndex = 0;
    element.setAttribute('role', 'button');
    element.setAttribute('aria-label', point.name);
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      event.stopPropagation();
      marker.openTooltip();
    };
    element.addEventListener('keydown', onKey);
    return () => element.removeEventListener('keydown', onKey);
  }, [marker, point]);
  return <Marker ref={setMarker} position={worldToMapPoint(point)} icon={icon} bubblingMouseEvents={false} keyboard
    eventHandlers={{ click: () => { marker?.openTooltip(); } }}>
    <Tooltip direction="top">{point.name}</Tooltip>
  </Marker>;
}
