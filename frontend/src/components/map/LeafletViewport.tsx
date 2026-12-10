import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CRS, DomEvent, latLngBounds, type LatLngBounds, type Map } from 'leaflet';
import { ImageOverlay, MapContainer, useMap } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { MAP_BOUNDS, MAP_SIZE, getMapDefinition, worldToMapPoint, type MapDefinition } from '../../utils/palworldMap';
import type { MapViewportProps } from './MapViewport';
import { fitMapView, fitMapZoom, MAP_CENTER } from './mapView';

const PAN_BOUNDS = latLngBounds(MAP_BOUNDS).pad(0.75);
const gridStyle = {
  position: 'absolute' as const,
  inset: 0,
  backgroundColor: '#152638',
  backgroundImage: 'linear-gradient(to right, #e2e8f018 1px, transparent 1px), linear-gradient(to bottom, #e2e8f018 1px, transparent 1px)',
  backgroundSize: '32px 32px',
};

const mapText = {
  en: { reset: 'Reset view', in: 'Zoom in', out: 'Zoom out', fallback: 'Map image unavailable. Showing grid.', grid: 'Coordinate grid' },
  zh: { reset: '重置视图', in: '放大', out: '缩小', fallback: '底图无法加载，正在显示坐标网格。', grid: '坐标网格' },
};

function ViewportSetup({ doubleClickZoom, label, maxScale }: {
  doubleClickZoom: boolean;
  label: string;
  maxScale: number;
}) {
  const map = useMap();
  useLayoutEffect(() => {
    const container = map.getContainer();
    container.setAttribute('role', 'region');
    container.setAttribute('aria-label', label);
    container.dataset.testid = 'palworld-map-viewport';
  }, [label, map]);

  useLayoutEffect(() => {
    if (doubleClickZoom) map.doubleClickZoom.enable();
    else map.doubleClickZoom.disable();
  }, [doubleClickZoom, map]);

  useLayoutEffect(() => {
    map.invalidateSize({ pan: false });
    let fittedZoom = fitMapZoom(map);
    const setZoomLimits = () => {
      map.setMinZoom(fittedZoom - 1);
      map.setMaxZoom(fittedZoom + Math.log2(maxScale));
    };
    fitMapView(map);
    setZoomLimits();

    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(() => {
      const relativeZoom = map.getZoom() - fittedZoom;
      map.invalidateSize({ pan: false });
      const nextZoom = fitMapZoom(map);
      if (nextZoom === fittedZoom) return;
      fittedZoom = nextZoom;
      const center = map.getCenter();
      setZoomLimits();
      map.setView(center, fittedZoom + relativeZoom, { animate: false });
    });
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [map, maxScale]);
  return null;
}

const boundedPercent = (value: number) => Math.max(0, Math.min(100, value * 100 / MAP_SIZE));

function minimapRect(bounds: LatLngBounds) {
  const left = boundedPercent(bounds.getWest());
  const top = boundedPercent(-bounds.getNorth());
  return {
    left: left + '%',
    top: top + '%',
    width: (boundedPercent(bounds.getEast()) - left) + '%',
    height: (boundedPercent(-bounds.getSouth()) - top) + '%',
  };
}

function scaleBar(map: Map, definition: MapDefinition) {
  const { minimum, maximum } = definition.worldBounds;
  // CRS.Simple coordinates are canvas units. Raw UE lengths are centimetres.
  const metersPerPixel = (maximum.y - minimum.y) / (100 * MAP_SIZE * 2 ** map.getZoom());
  const maxDistance = 90 * metersPerPixel;
  const order = 10 ** Math.floor(Math.log10(maxDistance));
  const division = [5, 2, 1].find((multiple) => multiple * order <= maxDistance) ?? 1;
  const distance = division * order;
  return {
    width: distance / metersPerPixel,
    label: distance >= 1000 ? distance / 1000 + ' km' : distance + ' m',
  };
}

function ViewportControls({ definition, image, imageBounds, language }: {
  definition: MapDefinition;
  image?: string;
  imageBounds: LatLngBounds;
  language: 'zh' | 'en';
}) {
  const map = useMap();
  const controls = useRef<HTMLDivElement>(null);
  const [view, setView] = useState(() => ({ bounds: map.getBounds(), zoom: map.getZoom() }));
  useEffect(() => {
    const container = controls.current;
    if (container) {
      DomEvent.disableClickPropagation(container);
      DomEvent.disableScrollPropagation(container);
    }
    let frame = 0;
    const update = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        const zoom = map.getZoom();
        const origin = map.latLngToContainerPoint([0, 0]);
        const gridSpacing = MAP_SIZE / 8 * 2 ** zoom;
        const style = map.getContainer().style;
        style.backgroundSize = gridSpacing + 'px ' + gridSpacing + 'px';
        style.backgroundPosition = origin.x + 'px ' + origin.y + 'px';
        setView({ bounds: map.getBounds(), zoom });
      });
    };
    map.on('move zoom resize', update);
    update();
    return () => {
      map.off('move zoom resize', update);
      if (container) DomEvent.off(container);
      window.cancelAnimationFrame(frame);
    };
  }, [map]);

  const copy = mapText[language];
  const { width, label } = scaleBar(map, definition);
  const controlClass = 'size-8 border-b border-slate-200 bg-white text-center font-bold leading-8 text-slate-800 last:border-b-0 hover:bg-slate-100 focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-sky-600 disabled:opacity-50';
  return <>
    <div ref={controls} className="absolute left-3 top-3 z-[750] flex flex-col overflow-hidden rounded-md border border-slate-300 shadow">
      <button className={controlClass} type="button" aria-label={copy.in} title={copy.in} disabled={view.zoom >= map.getMaxZoom()} onClick={() => map.zoomIn(0.5)}>+</button>
      <button className={controlClass} type="button" aria-label={copy.out} title={copy.out} disabled={view.zoom <= map.getMinZoom()} onClick={() => map.zoomOut(0.5)}>−</button>
      <button className={controlClass} type="button" aria-label={copy.reset} title={copy.reset} onClick={() => fitMapView(map)}>⌂</button>
    </div>
    <div aria-hidden="true" className="pointer-events-none absolute right-3 top-3 z-[650] h-20 w-20 overflow-hidden rounded-md border border-slate-300/80 shadow sm:h-24 sm:w-24" style={gridStyle}>
      {image && <img src={image} alt="" className="absolute max-w-none" style={minimapRect(imageBounds)} />}
      <div className="absolute border-2 border-amber-300 bg-amber-200/15" style={minimapRect(view.bounds)} />
    </div>
    <div data-testid="palworld-map-scale" className="pointer-events-none absolute bottom-3 right-3 z-[650] min-w-10 border-x-2 border-b-2 border-slate-700 bg-white/85 text-center text-[10px] font-bold leading-[14px] text-slate-800" style={{ width }}>
      {label}
    </div>
  </>;
}

function MapBackdrop({ definition, imageUrl, imageWorldBounds, language }: {
  definition: MapDefinition;
  imageUrl?: string | false;
  imageWorldBounds?: MapViewportProps['imageWorldBounds'];
  language: 'zh' | 'en';
}) {
  const [failed, setFailed] = useState(false);
  const url = imageUrl ?? definition.image;
  const worldBounds = imageWorldBounds ?? (imageUrl ? definition.worldBounds : definition.imageWorldBounds);
  const bounds = latLngBounds(
    worldToMapPoint(worldBounds.minimum, definition.id),
    worldToMapPoint(worldBounds.maximum, definition.id),
  );
  const showImage = typeof url === 'string' && url.length > 0 && !failed;
  return <>
    {showImage
      ? <ImageOverlay bounds={bounds} url={url} eventHandlers={{ error: () => setFailed(true) }} />
      : <div data-testid="palworld-map-grid" className="pointer-events-none absolute inset-x-0 top-3 z-[650] text-center">
          <span role="status" className="rounded-md bg-slate-950/80 px-2 py-1 text-[11px] font-semibold text-slate-100">
            {failed ? mapText[language].fallback : mapText[language].grid}
          </span>
        </div>}
    <ViewportControls definition={definition} image={showImage ? url : undefined} imageBounds={bounds} language={language} />
  </>;
}

export default function LeafletViewport({
  mapID = 'world', imageUrl, imageWorldBounds, label, language = 'zh', className = 'h-full',
  maxScale = 2, doubleClickZoom = true, children,
}: MapViewportProps) {
  const definition = getMapDefinition(mapID);
  return (
    <div className={'relative isolate overflow-hidden ' + className}>
      <MapContainer
        key={mapID}
        className="absolute inset-0 z-0"
        style={gridStyle}
        center={MAP_CENTER}
        zoom={0}
        minZoom={-8}
        maxZoom={8}
        maxBounds={PAN_BOUNDS}
        zoomSnap={0}
        zoomDelta={0.5}
        crs={CRS.Simple}
        scrollWheelZoom
        wheelPxPerZoomLevel={120}
        touchZoom
        bounceAtZoomLimits={false}
        preferCanvas
        keyboard
        zoomControl={false}
        attributionControl={false}
      >
        <ViewportSetup label={label} maxScale={maxScale} doubleClickZoom={doubleClickZoom} />
        <MapBackdrop key={String(imageUrl)} definition={definition} imageUrl={imageUrl} imageWorldBounds={imageWorldBounds} language={language} />
        {children}
      </MapContainer>
    </div>
  );
}
