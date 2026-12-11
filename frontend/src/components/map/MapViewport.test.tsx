import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useMap } from 'react-leaflet';
import type { Map } from 'leaflet';
import { MapViewport } from './MapViewport';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function mountViewport(imageUrl: string | false) {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(768);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(512);
  const captureMap = vi.fn<(map: Map) => void>();
  function CaptureMap() {
    captureMap(useMap());
    return null;
  }
  const result = render(
    <MapViewport label="World map" language="en" imageUrl={imageUrl}>
      <CaptureMap />
    </MapViewport>,
  );
  return { ...result, captureMap };
}

describe('MapViewport', () => {
  it('falls back to the coordinate grid when the overlay errors', async () => {
    const { container } = mountViewport('/map-fixture.webp');
    const viewport = await screen.findByRole('region', { name: 'World map' });
    const image = container.querySelector('.leaflet-image-layer');
    expect(image).toHaveAttribute('src', '/map-fixture.webp');
    expect(viewport).toHaveAttribute('tabindex', '0');
    fireEvent.error(image!);
    expect(await screen.findByText('Map image unavailable. Showing grid.')).toBeVisible();
    expect(container.querySelector('.leaflet-image-layer')).not.toBeInTheDocument();
  });

  it('fits the map within its relative zoom range and resets a panned view', async () => {
    const { captureMap } = mountViewport(false);
    expect(await screen.findByText('Coordinate grid')).toBeVisible();
    const map = captureMap.mock.calls.at(-1)![0];
    expect(map.getCenter()).toMatchObject({ lat: -128, lng: 128 });
    expect(map.getZoom()).toBe(1);
    expect(map.getMinZoom()).toBe(0);
    expect(map.getMaxZoom()).toBe(2);
    map.setView([-50, 80], 2, { animate: false });
    expect(map.getCenter()).toMatchObject({ lat: -50, lng: 80 });
    fireEvent.click(screen.getByRole('button', { name: 'Reset view' }));
    await waitFor(() => expect(map.getCenter()).toMatchObject({ lat: -128, lng: 128 }));
    expect(map.getZoom()).toBe(1);
  });
});
