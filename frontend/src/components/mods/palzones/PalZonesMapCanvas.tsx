import React, { useEffect, useRef, useState, type ReactNode } from 'react';
import { DomEvent, divIcon, type LatLngTuple, type Marker as LeafletMarker } from 'leaflet';
import { CircleMarker, Marker, Polygon, Polyline, Tooltip, useMap, useMapEvents } from 'react-leaflet';
import { MapViewport } from '../../map/MapViewport';
import type { MapEntity } from '../../../types';
import { clampMapPoint, mapToWorldPoint, worldToMapPoint, type MapPoint } from '../../../utils/palworldMap';
import { zoneText, type PalZonesLanguage, type PalZonesMapID, type PalZonesPoint, type PalZonesZone } from './model';

interface Props {
  mapID: PalZonesMapID;
  zones: PalZonesZone[];
  selectedZoneID: string | null;
  invalidZoneIDs: ReadonlySet<string>;
  conflictPoints: readonly PalZonesPoint[];
  referenceEntities: readonly MapEntity[];
  language: PalZonesLanguage;
  editable: boolean;
  onCreateZone: (points: PalZonesPoint[]) => void;
  onSelectZone: (zoneID: string) => void;
  onMovePoint: (zoneID: string, pointIndex: number, point: PalZonesPoint) => void;
}

const pointIcon = (className: string, size: number) => divIcon({
  className: `rounded-full border-2 border-white shadow-md focus-visible:outline-2 focus-visible:outline-slate-900 ${className}`,
  iconSize: [size, size],
  iconAnchor: [size / 2, size / 2],
});
const vertexIcon = pointIcon('bg-amber-500', 14);
const activeVertexIcon = pointIcon('bg-indigo-700', 18);
const baseIcon = pointIcon('bg-amber-700', 14);
const playerIcon = pointIcon('bg-sky-600', 12);
const controlClass = 'rounded bg-white px-2 py-1 text-[11px] font-bold text-slate-800 shadow hover:bg-sky-50 disabled:opacity-50';

const pointTuple = ({ lat, lng }: MapPoint): LatLngTuple => [lat, lng];
const worldTuple = (point: PalZonesPoint, mapID: PalZonesMapID) => pointTuple(worldToMapPoint(point, mapID));
const finitePoint = (point: PalZonesPoint) => Number.isFinite(point.x) && Number.isFinite(point.y);

function addUniquePoint(points: MapPoint[], raw: MapPoint): MapPoint[] {
  const point = clampMapPoint(raw);
  if (points.some(({ lat, lng }) => lat === point.lat && lng === point.lng)) return points;
  return [...points, point];
}

function DrawController({ mapID, language, onCreateZone }: Pick<Props, 'mapID' | 'language' | 'onCreateZone'>) {
  const [drawing, setDrawing] = useState<MapPoint[]>([]);
  const control = useRef<HTMLDivElement>(null);
  const t = (zh: string, en: string) => zoneText(language, zh, en);
  const finish = (points: MapPoint[]) => {
    if (points.length < 3) return;
    onCreateZone(points.map((point) => mapToWorldPoint(point, mapID)));
    setDrawing([]);
  };
  const map = useMapEvents({
    click(event) {
      if (event.originalEvent.shiftKey) setDrawing((current) => addUniquePoint(current, event.latlng));
    },
    dblclick(event) {
      if (drawing.length >= 2) finish(addUniquePoint(drawing, event.latlng));
    },
  });
  useEffect(() => {
    const element = control.current;
    if (!element) return;
    DomEvent.disableClickPropagation(element);
    DomEvent.disableScrollPropagation(element);
    return () => { DomEvent.off(element); };
  }, []);

  return <>
    {drawing.map((point, index) => <CircleMarker key={index} center={pointTuple(point)} radius={4} pathOptions={{ color: '#38bdf8', fillOpacity: 0.9 }} interactive={false} />)}
    {drawing.length >= 2 && <Polyline positions={drawing.map(pointTuple)} pathOptions={{ color: '#38bdf8', weight: 2, dashArray: '6 6' }} interactive={false} />}
    {drawing.length > 0 && <span aria-hidden="true" className="pointer-events-none absolute left-1/2 top-1/2 z-[650] -translate-x-1/2 -translate-y-1/2 text-lg font-bold text-white drop-shadow-md">+</span>}
    <div ref={control} className="absolute bottom-12 left-3 z-[680] max-w-[calc(100%-1.5rem)] rounded bg-slate-950/85 px-2 py-2 text-white">
      <p className="mb-1 text-[11px]">{t('按住 Shift 单击添加顶点，双击或选择完成绘制。', 'Shift-click to add vertices. Double-click or choose Finish to close the zone.')}</p>
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" className={controlClass} onClick={() => setDrawing((current) => addUniquePoint(current, map.getCenter()))}>{t('在视图中心添加顶点', 'Add vertex at map center')}</button>
        <button type="button" className={controlClass} disabled={drawing.length < 3} onClick={() => finish(drawing)}>{t('完成', 'Finish')}</button>
        <button type="button" className={controlClass} disabled={!drawing.length} onClick={() => setDrawing([])}>{t('取消', 'Cancel')}</button>
        {drawing.length > 0 && <span role="status" className="text-[11px]">{t(`${drawing.length} 个顶点`, `${drawing.length} vertices`)}</span>}
      </div>
    </div>
  </>;
}

function FocusZone({ mapID, zone }: { mapID: PalZonesMapID; zone?: PalZonesZone }) {
  const map = useMap();
  const lastFocus = useRef<string | null>(null);
  useEffect(() => {
    if (!zone) {
      lastFocus.current = null;
      return;
    }
    if (lastFocus.current === zone.id || zone.points.length < 3 || !zone.points.every(finitePoint)) return;
    lastFocus.current = zone.id;
    map.fitBounds(zone.points.map((point) => worldTuple(point, mapID)), { padding: [46, 46], maxZoom: map.getMaxZoom() - 0.5 });
  }, [map, mapID, zone]);
  return null;
}

interface NamedMarkerProps {
  point: LatLngTuple;
  icon: ReturnType<typeof pointIcon>;
  label: string;
  active?: boolean;
  draggable?: boolean;
  onSelect?: () => void;
  onDrag?: (point: MapPoint) => void;
  children?: ReactNode;
}

function NamedMarker({ point, icon, label, active, draggable, onSelect, onDrag, children }: NamedMarkerProps) {
  const ref = useRef<LeafletMarker | null>(null);
  useEffect(() => {
    const marker = ref.current;
    if (!marker) return;
    const element = marker.getElement();
    if (!element) return;
    element.setAttribute('aria-label', label);
    if (active != null) element.setAttribute('aria-pressed', String(active));
    const activate = (event: KeyboardEvent) => {
      if (event.key !== ' ' && event.key !== 'Enter') return;
      event.preventDefault();
      event.stopPropagation();
      onSelect?.();
      if (children) marker.openTooltip();
    };
    element.addEventListener('keydown', activate);
    return () => element.removeEventListener('keydown', activate);
  }, [active, children, icon, label, onSelect]);
  return <Marker
    ref={ref}
    position={point}
    icon={icon}
    draggable={draggable}
    eventHandlers={{
      click: (event) => {
        const marker = event.target as LeafletMarker;
        onSelect?.();
        if (children) marker.openTooltip();
      },
      dragend: (event) => onDrag?.((event.target as LeafletMarker).getLatLng()),
    }}
  >
    {children && <Tooltip direction="top" offset={[0, -7]}>{children}</Tooltip>}
  </Marker>;
}

export const PalZonesMapCanvas: React.FC<Props> = ({
  mapID, zones, selectedZoneID, invalidZoneIDs, conflictPoints, referenceEntities, language, editable, onCreateZone, onSelectZone, onMovePoint,
}) => {
  const [activeVertex, setActiveVertex] = useState<{ zoneID: string; index: number } | null>(null);
  const t = (zh: string, en: string) => zoneText(language, zh, en);
  const selected = zones.find((zone) => zone.id === selectedZoneID);
  const selectedPolygons = zones.filter((zone) => zone.points.length >= 3 && zone.points.every(finitePoint));
  return (
    <div data-testid="palzones-map">
      <MapViewport
        mapID={mapID}
        language={language}
        label={t('PalZones 区域地图', 'PalZones editing map')}
        className="h-[520px] min-h-[420px] lg:h-[650px]"
        maxScale={8}
        doubleClickZoom={!editable}
      >
        {selectedPolygons.map((zone) => <Polygon
          key={zone.id}
          positions={zone.points.map((point) => worldTuple(point, mapID))}
          pathOptions={{
            color: invalidZoneIDs.has(zone.id) ? '#ef4444' : zone.id === selectedZoneID ? '#f59e0b' : '#0ea5e9',
            weight: zone.id === selectedZoneID ? 3 : 2,
            fillOpacity: 0.22,
          }}
          eventHandlers={{ click: () => onSelectZone(zone.id) }}
        ><Tooltip sticky>{zone.name || t('未命名区域', 'Unnamed zone')}</Tooltip></Polygon>)}

        {referenceEntities.map((entity) => {
          const label = `${entity.type === 'base' ? t('基地', 'Base') : t('在线玩家', 'Online player')} · ${entity.label}`;
          return <NamedMarker key={`reference-${entity.type}-${entity.id}`} point={worldTuple(entity, mapID)} icon={entity.type === 'base' ? baseIcon : playerIcon} label={label}>{label}</NamedMarker>;
        })}

        {conflictPoints.map((point, index) => <CircleMarker
          key={`conflict-${index}`}
          center={worldTuple(point, mapID)}
          radius={6}
          pathOptions={{ color: '#fff', weight: 2, fillColor: '#dc2626', fillOpacity: 1 }}
        ><Tooltip>{t('边界交叉点', 'Boundary intersection')}</Tooltip></CircleMarker>)}

        {selected?.points.map((point, index) => {
          if (!finitePoint(point)) return null;
          const active = activeVertex?.zoneID === selected.id && activeVertex.index === index;
          const label = t(`顶点 ${index + 1}`, `Vertex ${index + 1}`);
          return <NamedMarker
            key={`${selected.id}-${index}`}
            point={worldTuple(point, mapID)}
            icon={active ? activeVertexIcon : vertexIcon}
            label={label}
            active={active}
            draggable={editable}
            onSelect={() => setActiveVertex({ zoneID: selected.id, index })}
            onDrag={(next) => onMovePoint(selected.id, index, mapToWorldPoint(clampMapPoint(next), mapID))}
          >{label} · UE ({point.x.toFixed(2)}, {point.y.toFixed(2)})</NamedMarker>;
        })}

        {editable && <DrawController mapID={mapID} language={language} onCreateZone={onCreateZone} />}
        <FocusZone mapID={mapID} zone={selected} />
      </MapViewport>
    </div>
  );
};
