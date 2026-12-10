import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LiveMap } from './LiveMap';
import { DialogProvider } from '../components/ui/DialogProvider';
import type { MapFocus, MapPick } from '../components/map/LiveMapLayers';
import { entityKey, formatCoordinates } from '../components/map/liveMapData';
import type { MapEntity } from '../types';

const mocks = vi.hoisted(() => ({
  getMapEntities: vi.fn(),
  rebuild: vi.fn(),
  cleanBase: vi.fn(),
  getBase: vi.fn(),
  getPlayer: vi.fn(),
  getPlayersList: vi.fn(),
  getDefenderPlayers: vi.fn(),
  teleport: vi.fn(),
  sendMessage: vi.fn(),
  eventStream: vi.fn(),
  loadZones: vi.fn(),
}));

vi.mock('../api/saveIndex', () => ({
  saveIndexApi: mocks,
}));

vi.mock('../api/bases', () => ({
  basesApi: { cleanBase: mocks.cleanBase, getBase: mocks.getBase },
}));
vi.mock('../store/useServerStore', () => ({
  useServerStore: () => ({ session: { permissions: ['players:write', 'server:control'] } }),
}));
vi.mock('../api/players', async (importOriginal) => ({
  ...await importOriginal<typeof import('../api/players')>(),
  playersApi: { getPlayer: mocks.getPlayer, getPlayersList: mocks.getPlayersList },
}));
vi.mock('../api/paldefenderGM', () => ({
  palDefenderGMApi: { teleport: mocks.teleport, sendMessage: mocks.sendMessage, players: mocks.getDefenderPlayers },
}));
vi.mock('../hooks/useEventStream', () => ({ useEventStream: mocks.eventStream }));
vi.mock('../components/mods/palzones/overlayData', () => ({ loadPalZonesOverlay: mocks.loadZones }));
vi.mock('../components/map/LiveMapLayers', () => ({
  default: ({ entities, onSelect, focus, onContext, zones }: {
    entities: MapEntity[];
    onSelect: (entity: MapEntity) => void;
    focus: MapFocus | null;
    onContext: (point: MapPick) => void;
    zones?: { name: string }[];
  }) => (
    <div role="region" aria-label="地图标记">
      {entities.map((entity) => <button key={entityKey(entity)} type="button" onClick={() => onSelect(entity)}>{entity.label} {formatCoordinates(entity)}</button>)}
      {focus && <output data-testid="focus-target">{focus.entity.id}</output>}
      {zones?.map((zone) => <span key={zone.name}>{zone.name}</span>)}
      <button type="button" onContextMenu={(event) => {
        event.preventDefault();
        onContext({ world: { x: 123, y: -456 }, left: 120, top: 100 });
      }}>地图空白</button>
    </div>
  ),
}));

const renderPage = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter initialEntries={['/map']}>
      <QueryClientProvider client={client}>
        <DialogProvider><LiveMap /></DialogProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
};

describe('LiveMap', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.rebuild.mockResolvedValue({ status: 'waiting' });
    mocks.cleanBase.mockResolvedValue({ cleaned: true, saved: true, base: { name: '主基地' } });
    mocks.getBase.mockResolvedValue({ base: { workers: [{ instance_id: 'worker-1', species_name: 'Working Pal', level: 4 }] } });
    mocks.getPlayer.mockResolvedValue({ player: { gm_user_id: 'steam_builder' } });
    mocks.getDefenderPlayers.mockResolvedValue({ Meta: { PlayerCount: 0, OnlineCount: 0 }, Players: [] });
    mocks.teleport.mockResolvedValue({ entries: [] });
    mocks.sendMessage.mockResolvedValue({});
    mocks.loadZones.mockResolvedValue([{ id: 'safe-1', name: 'Peaceful Coast', kind: 'safe', points: [] }]);
    mocks.getMapEntities.mockResolvedValue({
      entities: [
        { type: 'player', id: 'player-1', label: 'Builder', x: 100, y: 200, z: 30, is_online: true, live: true, source: 'live', guild_name: 'Builders' },
        { type: 'player', id: 'player-2', label: 'Offline', x: -100, y: 400, z: 30, is_online: false, live: false, source: 'save' },
        { type: 'base', id: 'base-1', label: '主基地', x: 150, y: 250, z: 20, source: 'save', pals_count: 12 },
        { type: 'pal', id: 'pal-1', label: '捣蛋猫', x: 300, y: 400, z: 0, source: 'save', level: 8 },
      ],
      status: { enabled: true, state: 'ready', updated_at: 'initial-index', available: true, stale: false, building: false, parser_available: true, counts: {}, warnings: [] },
      summary: { total: 4, returned: 4, limit: 100, offset: 0, truncated: false },
      live: { available: true, source: 'paldefender', online_players: 1, refreshed_at: '2026-07-16T00:00:00Z' },
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('shows the live source, online players, and opt-in Pal markers', async () => {
    renderPage();

    expect(await screen.findByText('PalDefender')).toBeInTheDocument();
    expect(screen.getByText(/投影到游戏地图/)).toBeInTheDocument();
    const map = await screen.findByRole('region', { name: '地图标记' });
    expect(within(map).getByRole('button', { name: /Builder 100, 200, 30/ })).toBeInTheDocument();
    expect(within(map).queryByRole('button', { name: /捣蛋猫 300, 400, 0/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '帕鲁' }));
    expect(within(map).getByRole('button', { name: /捣蛋猫 300, 400, 0/ })).toBeInTheDocument();
  });

  it('selects a live base and exposes the guarded cleanup action', async () => {
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: /主基地 150, 250, 20/ }));
    expect(screen.getByText('清理此基地')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '查看工作帕鲁' }));
    expect(await screen.findByText('Working Pal · Lv.4')).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });

    fireEvent.click(screen.getByRole('button', { name: '清理此基地' }));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(mocks.cleanBase).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '清理此基地' }));
    const confirm = screen.getByRole('button', { name: '确认' });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox', { name: /清理基地/ }), { target: { value: '清理基地' } });
    fireEvent.click(confirm);
    await waitFor(() => expect(mocks.cleanBase).toHaveBeenCalledWith('base-1'));
  });

  it('focuses a search result and offers player operations', async () => {
    renderPage();
    await screen.findByText('PalDefender');
    fireEvent.change(screen.getByRole('textbox', { name: '搜索玩家、基地或 ID' }), { target: { value: 'builder' } });
    fireEvent.click(await screen.findByRole('button', { name: '定位 Builder' }));
    expect(await screen.findByTestId('focus-target')).toHaveTextContent('player-1');
    expect(screen.getByRole('link', { name: '打开玩家中心' })).toHaveAttribute('href', '/player-center');
    expect(screen.getByRole('button', { name: '传送玩家' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '发送私聊' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: '发送私聊' }));
    fireEvent.change(screen.getByRole('textbox', { name: '私聊内容' }), { target: { value: '  Welcome  ' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(mocks.sendMessage).toHaveBeenCalledWith('steam_builder', { SendType: 'PlayerChat', Message: 'Welcome' }));
  });

  it('allows switching the player layer to online players only', async () => {
    renderPage();
    await screen.findByText('PalDefender');
    const map = await screen.findByRole('region', { name: '地图标记' });
    expect(within(map).getByRole('button', { name: /Offline -100, 400, 30/ })).toBeInTheDocument();
    const filter = screen.getByRole('button', { name: '仅在线玩家' });
    expect(filter).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(filter);
    expect(filter).toHaveAttribute('aria-pressed', 'true');
    expect(within(map).queryByRole('button', { name: /Offline -100, 400, 30/ })).not.toBeInTheDocument();
  });

  it('converts right-click picks to the selected player teleport request after confirmation', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: '定位 Builder' }));
    fireEvent.contextMenu(await screen.findByRole('button', { name: '地图空白' }));
    expect(screen.getByTestId('live-map-coordinates')).toHaveTextContent('UE X 123.0, Y -456.0');
    fireEvent.click(screen.getByRole('button', { name: '将选中玩家传送到此处' }));
    expect(mocks.teleport).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    await waitFor(() => expect(mocks.teleport).toHaveBeenCalledWith('steam_builder', { Mode: 'coordinates', X: 123, Y: -456 }));
  });

  it('loads read-only PalZones data only while enabling the overlay', async () => {
    renderPage();
    await screen.findByText('PalDefender');
    expect(mocks.loadZones).not.toHaveBeenCalled();
    const layer = screen.getByRole('button', { name: 'PalZones 区域' });
    fireEvent.click(layer);
    expect(await screen.findByText('Peaceful Coast')).toBeInTheDocument();
    fireEvent.click(layer);
    expect(screen.queryByText('Peaceful Coast')).not.toBeInTheDocument();
  });

  it('patches player coordinates on an SSE refresh hint and refetches map objects on index revision change', async () => {
    mocks.getPlayersList.mockResolvedValue({
      items: [{ id: 'steam_builder', player_uid: 'player-1', nickname: 'Builder', x: 600, y: 450, z: 30, is_online: true }],
      status: { state: 'ready', updated_at: 'initial-index' },
    });
    renderPage();
    const map = await screen.findByRole('region', { name: '地图标记' });
    await within(map).findByRole('button', { name: 'Builder 100, 200, 30' });
    const stream = mocks.eventStream.mock.lastCall![0] as { onRefresh: (topics: Set<string>) => Promise<void> };
    await act(async () => { await stream.onRefresh(new Set(['server.status'])); });
    expect(within(map).getByRole('button', { name: 'Builder 600, 450, 30' })).toBeInTheDocument();
    expect(within(map).getByRole('button', { name: '主基地 150, 250, 20' })).toBeInTheDocument();
    expect(mocks.getMapEntities).toHaveBeenCalledTimes(1);
    mocks.getPlayersList.mockResolvedValue({ items: [], status: { state: 'ready', updated_at: 'new-index' } });
    await act(async () => { await stream.onRefresh(new Set(['save.index'])); });
    expect(mocks.getMapEntities).toHaveBeenCalledTimes(2);
  });

  it('mounts the real map with keyboard-selectable markers and a coordinate grid', async () => {
    const { default: RealMapLayers } = await vi.importActual<typeof import('../components/map/LiveMapLayers')>('../components/map/LiveMapLayers');
    const width = vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(640);
    const height = vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(520);
    const player: MapEntity = {
      type: 'player', id: 'player-1', label: 'Builder', x: -400000, y: 0, z: 40, is_online: true, live: true, source: 'live',
    };
    const onSelect = vi.fn();
    const onContext = vi.fn();
    try {
      render(<RealMapLayers entities={[player]} selected={null} focus={null} guild="" radius={false} landmarks={false}
        imageEnabled={false} onSelect={onSelect} onHover={vi.fn()} onClick={vi.fn()} onContext={onContext} />);
      const viewport = await screen.findByRole('region', { name: 'Palworld 实时坐标地图' });
      expect(viewport).toHaveAttribute('tabindex', '0');
      expect(within(viewport).getByTestId('palworld-map-grid')).toBeVisible();
      const marker = within(viewport).getByRole('button', { name: 'Builder -400000, 0, 40' });
      marker.focus();
      fireEvent.keyDown(marker, { key: ' ' });
      expect(onSelect).toHaveBeenCalledWith(player);
      fireEvent.contextMenu(viewport, { clientX: 320, clientY: 260 });
      expect(onContext).toHaveBeenCalledWith(expect.objectContaining({ world: expect.objectContaining({ x: expect.any(Number), y: expect.any(Number) }) }));
      onContext.mockClear();
      fireEvent.contextMenu(viewport, { clientX: 0, clientY: 260 });
      expect(onContext).not.toHaveBeenCalled();
    } finally {
      cleanup();
      width.mockRestore();
      height.mockRestore();
    }
  });
});
