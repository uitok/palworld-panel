import { Suspense, lazy, type ReactNode } from 'react';
import type { MapID, WorldBounds } from '../../utils/palworldMap';

export interface MapViewportProps {
  mapID?: MapID;
  /** Set false to use the grid. A custom image fills the map by default. */
  imageUrl?: string | false;
  imageWorldBounds?: WorldBounds;
  label: string;
  language?: 'zh' | 'en';
  className?: string;
  maxScale?: number;
  doubleClickZoom?: boolean;
  children?: ReactNode;
}

const LeafletViewport = lazy(() => import('./LeafletViewport'));

export function MapViewport(props: MapViewportProps) {
  return (
    <Suspense fallback={<div className={props.className} role="status" aria-busy="true" aria-label={props.label} />}>
      <LeafletViewport {...props} />
    </Suspense>
  );
}
