import type { LatLngTuple, Map } from 'leaflet';
import { MAP_SIZE } from '../../utils/palworldMap';

export const MAP_CENTER: LatLngTuple = [-MAP_SIZE / 2, MAP_SIZE / 2];

/** Zoom at which the entire square playing area fits the current viewport. */
export const fitMapZoom = (map: Map): number => {
  const { x, y } = map.getSize();
  const size = Math.min(x, y);
  return size > 0 ? Math.log2(size / MAP_SIZE) : 0;
};

export const fitMapView = (map: Map) => {
  map.stop();
  map.setView(MAP_CENTER, fitMapZoom(map), { animate: false });
};
