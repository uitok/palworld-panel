import { expect, test, type Page } from '@playwright/test';

const player = {
  type: 'player', id: 'test-player', label: 'Map Pilot', x: 0, y: 0, z: 200,
  is_online: true, live: true, source: 'live', guild_name: 'Map Guild',
};

async function mockMapServer(page: Page) {
  await page.addInitScript(() => localStorage.setItem('palpanel.locale', 'zh-CN'));
  const user = { name: 'admin', role: 'admin', permissions: ['read', 'players:write', 'server:control'] };
  const status = { enabled: true, state: 'ready', stale: false, updated_at: '2026-12-10T00:00:00Z' };
  const entities = [player, ...Array.from({ length: 1200 }, (_, index) => ({
    type: index % 2 ? 'pal' : 'map_object',
    id: `marker-${index}`,
    label: `Marker ${index}`,
    x: ((index * 5791) % 240000) - 120000,
    y: ((index * 2399) % 240000) - 120000,
    z: 0,
    source: 'save',
  }))];
  await page.route((url) => url.pathname.startsWith('/api/'), async (route) => {
    let data: unknown = {};
    switch (new URL(route.request().url()).pathname) {
      case '/api/auth/status':
        data = { initialized: true, authenticated: true, user };
        break;
      case '/api/auth/me':
        data = user;
        break;
      case '/api/map/entities':
        data = {
          entities, status,
          summary: { total: entities.length, returned: entities.length, limit: 2000, offset: 0 },
          live: { available: true, source: 'paldefender', online_players: 1 },
        };
        break;
      case '/api/save/index/status':
        data = status;
        break;
      case '/api/players':
        data = {
          players: [{ id: player.id, player_uid: player.id, nickname: player.label, is_online: true,
            location_x: player.x, location_y: player.y, location_z: player.z }],
          status, view: { scope: 'server', source_kind: 'server', online_overlay: true },
        };
        break;
    }
    await route.fulfill({ json: { ok: true, data } });
  });
}

test('zooms, pans, and resets a live map with 1200 dense entities', async ({ page }, testInfo) => {
  await mockMapServer(page);
  await page.goto('/map');
  const viewport = page.getByTestId('palworld-map-viewport');
  const reset = page.getByRole('button', { name: /重置视图|Reset view/ });
  await expect(viewport).toBeVisible();
  await page.getByRole('button', { name: '帕鲁', exact: true }).click();
  await page.getByRole('button', { name: '地图对象', exact: true }).click();
  await viewport.scrollIntoViewIfNeeded();
  await expect(viewport.locator('canvas').first()).toBeVisible();
  for (const label of ['帕鲁', '地图对象']) {
    await expect(page.getByRole('button', { name: label, exact: true })).toHaveAttribute('aria-pressed', 'true');
  }
  expect(await viewport.locator('.leaflet-marker-icon').count()).toBeLessThan(100);

  const mapImage = viewport.locator('.leaflet-image-layer').first();
  await expect(mapImage).toBeVisible();
  const imageWidth = async () => (await mapImage.boundingBox())?.width ?? 0;
  const initialWidth = await imageWidth();
  const box = await viewport.boundingBox();
  if (!box) throw new Error('Missing live map viewport');
  const pointerX = box.x + box.width * 0.35;
  const pointerY = box.y + box.height * 0.4;
  const readout = page.getByTestId('live-map-coordinates');
  const readGameCoordinates = async () => {
    const match = (await readout.textContent())?.match(/X (-?\d+), Y (-?\d+) · UE/);
    if (!match) throw new Error('Missing game coordinates in map readout');
    return [Number(match[1]), Number(match[2])];
  };

  await page.mouse.move(pointerX, pointerY);
  await expect(readout).toContainText('UE X');
  const beforeZoom = await readGameCoordinates();
  await page.evaluate(() => {
    const samples = new Promise<number[]>((resolve) => {
      const times: number[] = [];
      const sample = (timestamp: number) => {
        times.push(timestamp);
        if (timestamp - times[0] < 850) requestAnimationFrame(sample);
        else resolve(times);
      };
      requestAnimationFrame(sample);
    });
    Reflect.set(window, 'm4FrameSamples', samples);
  });
  await page.mouse.wheel(0, -480);
  await expect.poll(imageWidth).toBeGreaterThan(initialWidth * 1.35);
  // Leave and re-enter the original pixel to refresh the pointer readout after zoom.
  await page.mouse.move(pointerX + 3, pointerY);
  await page.mouse.move(pointerX, pointerY);
  await expect.poll(async () => {
    const afterZoom = await readGameCoordinates();
    return Math.hypot(afterZoom[0] - beforeZoom[0], afterZoom[1] - beforeZoom[1]);
  }).toBeLessThan(16);
  const pane = viewport.locator('.leaflet-map-pane');
  await expect(pane).not.toHaveClass(/leaflet-zoom-anim/);
  const transform = () => pane.evaluate((node) => getComputedStyle(node).transform);
  const zoomed = await transform();
  await page.mouse.move(pointerX, pointerY);
  await page.mouse.down();
  await page.mouse.move(pointerX + 126, pointerY + 64, { steps: 18 });
  await page.mouse.up();
  await expect.poll(transform).not.toBe(zoomed);
  const dragged = await transform();
  await viewport.press('ArrowRight');
  await expect.poll(transform).not.toBe(dragged);
  await reset.click();
  await expect.poll(imageWidth).toBeCloseTo(initialWidth, 0);
  await expect(viewport).toHaveAttribute('tabindex', '0');

  const timestamps = await page.evaluate(() => Reflect.get(window, 'm4FrameSamples') as Promise<number[]>);
  const elapsed = timestamps.length > 1 ? timestamps[timestamps.length - 1] - timestamps[0] : 0;
  if (elapsed > 0) {
    await testInfo.attach('headless frame sample', {
      body: JSON.stringify({ denseEntities: 1200, elapsedMs: elapsed, frames: timestamps.length,
        fps: Math.round((timestamps.length - 1) * 1000 / elapsed) }),
      contentType: 'application/json',
    });
  }
});

test('uses a pannable grid after the terrain image request fails', async ({ page }) => {
  await mockMapServer(page);
  await page.route('**/assets/maps/palworld-map.webp', (route) => route.abort());
  await page.goto('/map');
  const viewport = page.getByTestId('palworld-map-viewport');
  await expect(viewport).toBeVisible();
  await expect(page.getByTestId('palworld-map-grid')).toBeVisible();
  await expect(page.getByTestId('palworld-map-scale')).toBeVisible();
  await expect(page.getByRole('button', { name: /Map Pilot/ }).first()).toBeVisible();
});
