import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Map as MapIcon, Radio, RefreshCw, Search } from 'lucide-react';
import { Link } from 'react-router-dom';
import { basesApi } from '../api/bases';
import { getErrorMessage } from '../api/client';
import { palDefenderGMApi } from '../api/paldefenderGM';
import { playersApi } from '../api/players';
import { saveIndexApi } from '../api/saveIndex';
import { TeleportDialog } from '../components/gm/TeleportDialog';
import type { MapFocus, MapPick } from '../components/map/LiveMapLayers';
import {
  appendPlayerTrails, entityColor, entityKey, formatCoordinates, guildKey, hasCoordinates, isDense,
  matchesEntity, refreshLivePlayers, type PlayerTrails,
} from '../components/map/liveMapData';
import { LiveMapBaseDetails, LiveMapMessageDialog } from '../components/map/LiveMapDialogs';
import { SaveDataTabs } from '../components/ui/SaveDataTabs';
import { SaveIndexStatusBar } from '../components/ui/SaveIndexStatusBar';
import { useDialogs } from '../components/ui/useDialogs';
import { useEventStream } from '../hooks/useEventStream';
import { useServerStore } from '../store/useServerStore';
import type { MapEntitiesResponse, MapEntity, PalDefenderTeleportRequest } from '../types';
import { worldToGame } from '../utils/palworldMap';

const MapLayers = lazy(() => import('../components/map/LiveMapLayers'));
const liveMapKey = ['live-map'] as const;
const emptyEntities: MapEntity[] = [];
const controlsClass = 'rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-sky-50 disabled:opacity-50';
const filtersWithLabels = [
  ['player', '玩家', '#38bdf8'], ['base', '基地', '#f59e0b'], ['pal', '帕鲁', '#d76f5a'], ['map_object', '地图对象', '#94a3b8'],
] as const;
const defaultFilters: Record<string, boolean> = { player: true, base: true, pal: false, map_object: false };
const pageSize = 24;

export function LiveMap() {
  const client = useQueryClient();
  const { confirm } = useDialogs();
  const { session } = useServerStore();
  const canManagePlayers = Boolean(session?.permissions.includes('players:write'));
  const canCleanBases = Boolean(session?.permissions.includes('server:control'));
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [filters, setFilters] = useState(defaultFilters);
  const [search, setSearch] = useState('');
  const [guild, setGuild] = useState('');
  const [onlyOnline, setOnlyOnline] = useState(false);
  const [showRadius, setShowRadius] = useState(false);
  const [showLandmarks, setShowLandmarks] = useState(false);
  const [showTrails, setShowTrails] = useState(false);
  const [showZones, setShowZones] = useState(false);
  const [showImage, setShowImage] = useState(true);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [focus, setFocus] = useState<MapFocus | null>(null);
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const [lastPicked, setLastPicked] = useState<MapPick | null>(null);
  const [context, setContext] = useState<MapPick | null>(null);
  const mapHost = useRef<HTMLDivElement>(null);
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const [teleportPlayer, setTeleportPlayer] = useState<MapEntity | null>(null);
  const [messagePlayer, setMessagePlayer] = useState<MapEntity | null>(null);
  const [baseDetails, setBaseDetails] = useState<{ entity: MapEntity; section: 'containers' | 'workers' } | null>(null);
  const [baseTarget, setBaseTarget] = useState('');
  const [trails, setTrails] = useState<PlayerTrails>(() => new Map());

  const mapQuery = useQuery({
    queryKey: liveMapKey,
    queryFn: ({ signal }) => saveIndexApi.getMapEntities('server', signal),
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  useEventStream({
    enabled: autoRefresh,
    topics: ['save.index', 'server.status'],
    // This branch exposes named refresh topics and player snapshots, but no
    // position payload producer. Keep live refreshes off the full map endpoint.
    onRefresh: async () => {
      const current = client.getQueryData<MapEntitiesResponse>(liveMapKey);
      if (!current) return;
      const snapshot = await refreshLivePlayers(current, current.live.source === 'paldefender');
      if (!snapshot || current !== client.getQueryData(liveMapKey)) return;
      const updatedAt = snapshot.status?.updated_at;
      if (updatedAt && updatedAt !== current.status.updated_at) {
        await client.invalidateQueries({ queryKey: liveMapKey, exact: true });
        return;
      }
      client.setQueryData<MapEntitiesResponse>(liveMapKey, {
        ...current,
        entities: [...snapshot.entities, ...current.entities.filter((entity) => entity.type !== 'player')],
        live: snapshot.live,
      });
    },
  });

  const zonesQuery = useQuery({
    queryKey: ['live-map', 'palzones-overlay'],
    queryFn: async () => (await import('../components/mods/palzones/overlayData')).loadPalZonesOverlay(),
    enabled: showZones,
    retry: false,
  });

  const refreshMap = () => client.invalidateQueries({ queryKey: liveMapKey, exact: true });
  const rebuild = useMutation({ mutationFn: saveIndexApi.rebuild, onSuccess: () => void refreshMap() });
  const clean = useMutation({
    mutationFn: (entity: MapEntity) => basesApi.cleanBase(entity.id),
    onSuccess: (result) => {
      setNotice(`已清理基地“${result.base.name}”，世界已保存`);
      void refreshMap();
    },
  });
  const teleport = useMutation({
    mutationFn: async ({ player, request }: { player: MapEntity; request: PalDefenderTeleportRequest }) => {
      const resolveID = async (id: string) => {
        const { player: detail } = await playersApi.getPlayer(id, 'server');
        return detail.gm_user_id || detail.steam_id || id;
      };
      const identifier = await resolveID(player.id);
      const destination = request.Mode === 'player' ? { ...request, TargetPlayer: await resolveID(request.TargetPlayer) } : request;
      return palDefenderGMApi.teleport(identifier, destination);
    },
    onSuccess: () => setNotice('传送命令已发送'),
  });
  const message = useMutation({
    mutationFn: async ({ player, text }: { player: MapEntity; text: string }) => {
      const { player: detail } = await playersApi.getPlayer(player.id, 'server');
      return palDefenderGMApi.sendMessage(detail.gm_user_id || detail.steam_id || player.id, { SendType: 'PlayerChat', Message: text });
    },
    onSuccess: () => setNotice('私聊消息已发送'),
  });

  const allEntities = mapQuery.data?.entities ?? emptyEntities;
  useEffect(() => setTrails((previous) => appendPlayerTrails(previous, allEntities)), [allEntities]);
  const validEntities = useMemo(() => allEntities.filter(hasCoordinates), [allEntities]);
  const onlinePlayers = useMemo(() => allEntities.filter((entity) => entity.type === 'player' && entity.is_online), [allEntities]);
  const bases = useMemo(() => validEntities.filter((entity) => entity.type === 'base'), [validEntities]);
  const guilds = useMemo(() => {
    const names = new Map<string, string>();
    for (const item of validEntities) if (guildKey(item)) names.set(guildKey(item), item.guild_name || guildKey(item));
    return [...names].sort(([, first], [, second]) => first.localeCompare(second));
  }, [validEntities]);
  const needle = search.trim().toLowerCase();
  const filteredEntities = useMemo(() => validEntities.filter((entity) => filters[entity.type]
    && !(onlyOnline && entity.type === 'player' && !entity.is_online)), [validEntities, filters, onlyOnline]);
  const searchMatches = useMemo(() => filteredEntities.filter((entity) => matchesEntity(entity, needle)), [filteredEntities, needle]);
  const selected = allEntities.find((entity) => entityKey(entity) === selectedKey);
  const visibleEntities = useMemo(() => (
    selected && filteredEntities.includes(selected) && !searchMatches.includes(selected) ? [...searchMatches, selected] : searchMatches
  ), [filteredEntities, searchMatches, selected]);
  const denseMatches = useMemo(() => searchMatches.filter(isDense), [searchMatches]);

  const selectEntity = useCallback((entity: MapEntity) => {
    setSelectedKey(entityKey(entity));
    setBaseTarget('');
    setContext(null);
  }, []);
  const focusEntity = (entity: MapEntity) => {
    selectEntity(entity);
    setFilters((value) => value[entity.type] ? value : { ...value, [entity.type]: true });
    if (entity.type === 'player' && !entity.is_online) setOnlyOnline(false);
    if (hasCoordinates(entity)) setFocus((previous) => ({ entity, request: (previous?.request ?? 0) + 1 }));
  };

  const copy = useCallback(async ({ world }: MapPick) => {
    setActionError('');
    try {
      const game = worldToGame(world);
      await navigator.clipboard.writeText(`X ${Math.round(game.x)}, Y ${Math.round(game.y)} (UE X ${world.x.toFixed(1)}, Y ${world.y.toFixed(1)})`);
      setNotice('坐标已复制');
    } catch {
      setActionError('无法访问剪贴板');
    }
  }, []);

  const onClick = useCallback((point: MapPick) => {
    setLastPicked(point);
    setContext(null);
    void copy(point);
  }, [copy]);

  const onContext = useCallback((point: MapPick) => {
    setLastPicked(point);
    setContext(point);
  }, []);
  const contextInitialFocus = useCallback((button: HTMLButtonElement | null) => { button?.focus({ preventScroll: true }); }, []);
  const closeContext = () => {
    setContext(null);
    mapHost.current?.querySelector<HTMLElement>('.leaflet-container')?.focus({ preventScroll: true });
  };

  const performTeleport = async (player: MapEntity, request: PalDefenderTeleportRequest) => {
    if (!canManagePlayers || !player.is_online || teleport.isPending) return false;
    try {
      await teleport.mutateAsync({ player, request });
      return true;
    } catch {
      return false;
    }
  };

  const teleportTo = async (player: MapEntity, position: { x: number; y: number; z?: number }, destination: string) => {
    if (!canManagePlayers || !player.is_online) return;
    if (await confirm({ title: `传送 ${player.label}`, message: `将此玩家传送至${destination}？` })) {
      await performTeleport(player, { Mode: 'coordinates', X: position.x, Y: position.y, ...(position.z === undefined ? {} : { Z: position.z }) });
    }
  };

  const cleanBase = async (entity: MapEntity) => {
    if (!canCleanBases || clean.isPending) return;
    if (await confirm({
      title: `清理基地“${entity.label}”`,
      message: '将通过 PalDefender 摧毁坐标附近的整个基地，并请求保存世界。此操作不可撤销。',
      confirmationPhrase: '清理基地',
    })) clean.mutate(entity);
  };

  const onlineSelected = selected?.type === 'player' && selected.is_online ? selected : null;
  const activePoint = hover ?? lastPicked?.world;
  const gamePoint = activePoint && worldToGame(activePoint);
  const queryError = mapQuery.error || rebuild.error || clean.error || teleport.error || message.error || (showZones && zonesQuery.error);
  const displayedError = actionError || (queryError ? getErrorMessage(queryError) : '');
  const layerData = {
    entities: visibleEntities, selected: selectedKey, focus, guild,
    radius: showRadius, landmarks: showLandmarks, trails: showTrails ? trails : undefined,
    zones: showZones ? zonesQuery.data : undefined, imageEnabled: showImage, onSelect: selectEntity,
    onHover: setHover, onClick, onContext,
  };

  return (
    <div className="mx-auto flex w-full max-w-[1720px] flex-col gap-5 p-4 sm:p-6 lg:p-8">
      <SaveDataTabs />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Metric label="在线玩家" value={onlinePlayers.length} />
        <Metric label="地图实体" value={allEntities.length} />
        <Metric label="当前显示" value={visibleEntities.length} />
        <Metric label="实时来源" value={liveSourceLabel(mapQuery.data?.live)} />
      </div>
      {displayedError && <div role="alert" className="rounded-2xl border border-rose-100 bg-rose-50 px-5 py-3 text-xs font-semibold text-rose-700">{displayedError}</div>}
      {notice && <div role="status" className="rounded-2xl border border-emerald-100 bg-emerald-50 px-5 py-3 text-xs font-semibold text-emerald-700">{notice}</div>}
      <SaveIndexStatusBar status={mapQuery.data?.status ?? null} loading={mapQuery.isFetching} rebuilding={rebuild.isPending}
        onRefresh={() => void mapQuery.refetch()} onRebuild={() => rebuild.mutate()} />

      <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm shadow-slate-200/60">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 bg-slate-50 px-5 py-4">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-bold text-slate-800"><MapIcon size={17} className="text-sky-600" />Palpagos 实时地图</h2>
            <p className="mt-1 text-[11px] font-medium text-slate-500">在线玩家随服务器快照更新，存档坐标统一投影到游戏地图。</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative min-w-48">
              <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input aria-label="搜索玩家、基地或 ID" placeholder="搜索玩家、基地或 ID" value={search} onChange={(event) => setSearch(event.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-8 pr-3 text-xs font-semibold text-slate-700" />
            </label>
            <button type="button" aria-pressed={autoRefresh} onClick={() => setAutoRefresh(!autoRefresh)} className={controlsClass}>
              <Radio size={13} className="mr-1 inline" />自动刷新
            </button>
            <button type="button" onClick={() => void mapQuery.refetch()} className={controlsClass} aria-label="刷新地图"><RefreshCw size={14} /></button>
          </div>
        </header>
        <div role="group" aria-label="地图图层" className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-5 py-3">
          {filtersWithLabels.map(([type, label, color]) => (
            <Toggle key={type} label={label} pressed={filters[type]} onToggle={() => setFilters((value) => ({ ...value, [type]: !value[type] }))} color={color} />
          ))}
          <Toggle label="仅在线玩家" pressed={onlyOnline} onToggle={() => setOnlyOnline(!onlyOnline)} />
          <Toggle label="基地范围（估算）" pressed={showRadius} onToggle={() => setShowRadius(!showRadius)} />
          <Toggle label="传送点与高塔" pressed={showLandmarks} onToggle={() => setShowLandmarks(!showLandmarks)} />
          <Toggle label="在线轨迹" pressed={showTrails} onToggle={() => setShowTrails(!showTrails)} />
          <Toggle label="PalZones 区域" pressed={showZones} onToggle={() => setShowZones(!showZones)} />
          <Toggle label="地图底图" pressed={showImage} onToggle={() => setShowImage(!showImage)} />
          <label className="text-xs font-semibold text-slate-600">公会高亮
            <select className={`${controlsClass} ml-2`} value={guild} onChange={(event) => setGuild(event.target.value)}>
              <option value="">全部公会</option>
              {guilds.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          {showZones && zonesQuery.isFetching && <span role="status" className="text-xs text-slate-500">正在加载区域…</span>}
          {showZones && zonesQuery.data?.length === 0 && <span className="text-xs text-slate-500">未配置可显示的区域</span>}
        </div>

        <div className="grid min-h-[620px] xl:grid-cols-[minmax(0,1fr)_310px]">
          <div ref={mapHost} className="relative isolate grid min-h-[520px] overflow-hidden border-b border-slate-200 bg-slate-900 xl:border-b-0 xl:border-r">
            <Suspense fallback={<div className="grid h-full min-h-[520px] place-items-center text-sm text-white">地图加载中…</div>}>
              <MapLayers {...layerData} />
            </Suspense>
            <div className="absolute bottom-4 left-4 z-[500] flex max-w-[calc(100%-2rem)] flex-wrap items-center gap-2 rounded-xl bg-slate-950/85 px-3 py-2 text-xs text-white">
              <span data-testid="live-map-coordinates">{activePoint && gamePoint
                ? `X ${Math.round(gamePoint.x)}, Y ${Math.round(gamePoint.y)} · UE X ${activePoint.x.toFixed(1)}, Y ${activePoint.y.toFixed(1)}`
                : '移动指针查看坐标，点击复制，右键打开坐标操作'}</span>
              {lastPicked && <button type="button" onClick={() => void copy(lastPicked)} className="rounded border border-slate-400 px-2 py-1">复制地图坐标</button>}
            </div>
            {context && (
              <div aria-label="地图坐标操作" role="group" tabIndex={-1}
                onKeyDown={(event) => { if (event.key === 'Escape') closeContext(); }}
                className="absolute z-[600] flex w-52 flex-col gap-1 rounded-xl border border-slate-200 bg-white p-2 shadow-xl"
                style={{ left: `clamp(8px, ${context.left}px, calc(100% - 13.5rem))`, top: `clamp(8px, ${context.top}px, calc(100% - 9rem))` }}>
                <button ref={contextInitialFocus} type="button" className={controlsClass}
                  onClick={() => { void copy(context); closeContext(); }}>复制此处坐标</button>
                {onlineSelected && canManagePlayers && <button type="button" className={controlsClass} disabled={teleport.isPending} onClick={() => {
                  closeContext();
                  void teleportTo(onlineSelected, context.world, `UE (${context.world.x.toFixed(0)}, ${context.world.y.toFixed(0)})`);
                }}>将选中玩家传送到此处</button>}
                <button type="button" className={controlsClass} onClick={closeContext}>关闭坐标操作</button>
              </div>
            )}
          </div>

          <aside className="min-w-0 space-y-4 bg-slate-50 p-4">
            <section aria-label="选中对象" className="rounded-2xl border border-slate-200 bg-white p-4">
              <h3 className="text-xs font-bold text-slate-500">选中对象</h3>
              {selected ? (
                <div className="mt-2 space-y-2">
                  <p className="truncate text-sm font-bold text-slate-800">{selected.label}</p>
                  <p className="break-all font-mono text-[11px] text-slate-500">{selected.id}</p>
                  {hasCoordinates(selected) && <p className="font-mono text-xs text-slate-600">UE {formatCoordinates(selected)}</p>}
                  {selected.guild_name && <p className="text-xs text-slate-600">公会：{selected.guild_name}</p>}
                  {selected.type === 'player' && (
                    <div className="flex flex-wrap gap-2">
                      <Link className={controlsClass} to="/player-center">打开玩家中心</Link>
                      {onlineSelected && canManagePlayers && <>
                        <button type="button" className={controlsClass} onClick={() => { teleport.reset(); setTeleportPlayer(selected); }}>传送玩家</button>
                        <button type="button" className={controlsClass} onClick={() => { message.reset(); setMessagePlayer(selected); }}>发送私聊</button>
                        {bases.length > 0 && <div className="flex w-full flex-wrap gap-2">
                          <select aria-label="目标基地" className={`${controlsClass} min-w-0 flex-1`} value={baseTarget} onChange={(event) => setBaseTarget(event.target.value)}>
                            <option value="">目标基地</option>
                            {bases.map((base) => <option key={entityKey(base)} value={base.id}>{base.label}</option>)}
                          </select>
                          <button type="button" className={controlsClass} disabled={!baseTarget || teleport.isPending} onClick={() => {
                            const base = bases.find((item) => item.id === baseTarget);
                            if (base) void teleportTo(selected, base, `基地“${base.label}”`);
                          }}>传送到基地</button>
                        </div>}
                      </>}
                    </div>
                  )}
                  {selected.type === 'base' && (
                    <div className="flex flex-wrap gap-2">
                      <button type="button" className={controlsClass} onClick={() => setBaseDetails({ entity: selected, section: 'containers' })}>查看仓库</button>
                      <button type="button" className={controlsClass} onClick={() => setBaseDetails({ entity: selected, section: 'workers' })}>查看工作帕鲁</button>
                      {canCleanBases && <button type="button" className={`${controlsClass} bg-rose-50 text-rose-700`} disabled={clean.isPending}
                        onClick={() => void cleanBase(selected)}>清理此基地</button>}
                    </div>
                  )}
                </div>
              ) : <p className="mt-2 text-xs text-slate-600">选择地图标记以查看坐标和操作。</p>}
            </section>
            {needle && <EntityList key={needle} title="搜索结果" items={searchMatches} selectedKey={selectedKey} onSelect={focusEntity} />}
            {!needle && <EntityList title="在线玩家" items={onlinePlayers} selectedKey={selectedKey} onSelect={focusEntity} />}
            {!needle && denseMatches.length > 0 && <EntityList title="帕鲁与地图对象" items={denseMatches} selectedKey={selectedKey} onSelect={focusEntity}
              buttonName={(item) => `${item.label} ${formatCoordinates(item)}`} />}
          </aside>
        </div>
      </section>
      {teleportPlayer && <TeleportDialog open playerName={teleportPlayer.label} pending={teleport.isPending}
        options={onlinePlayers.filter((player) => player.id !== teleportPlayer.id).map((player) => ({ id: player.id, name: player.label }))}
        onClose={() => setTeleportPlayer(null)} onSubmit={(request) => performTeleport(teleportPlayer, request)} />}
      {messagePlayer && <LiveMapMessageDialog player={messagePlayer} pending={message.isPending}
        error={message.error ? getErrorMessage(message.error) : undefined} onClose={() => setMessagePlayer(null)}
        onSend={async (text) => {
          try {
            await message.mutateAsync({ player: messagePlayer, text });
            setMessagePlayer(null);
          } catch {
            // Keep the draft and display the API error in the dialog.
          }
        }} />}
      {baseDetails && <LiveMapBaseDetails {...baseDetails} onClose={() => setBaseDetails(null)} />}
    </div>
  );
}

function EntityList({ title, items, selectedKey, onSelect, buttonName }: {
  title: string;
  items: MapEntity[];
  selectedKey: string | null;
  onSelect: (item: MapEntity) => void;
  buttonName?: (item: MapEntity) => string;
}) {
  const [currentPage, setPage] = useState(0);
  const lastPage = Math.max(0, Math.ceil(items.length / pageSize) - 1);
  const page = Math.min(currentPage, lastPage);
  return (
    <section aria-label={title}>
      <h3 className="mb-2 text-xs font-bold text-slate-700">{title} · {items.length}</h3>
      <div className="flex max-h-64 flex-col gap-1 overflow-y-auto pr-1">
        {items.slice(page * pageSize, (page + 1) * pageSize).map((item) => (
          <button key={entityKey(item)} type="button" aria-label={buttonName?.(item) ?? `定位 ${item.label}`}
            aria-pressed={selectedKey === entityKey(item)} className={`${controlsClass} flex items-center gap-2 text-left aria-pressed:bg-sky-100`}
            onClick={() => onSelect(item)}>
            <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full" style={{ background: entityColor(item) }} />
            <span className="truncate">{item.label}</span>
            {hasCoordinates(item) && <span className="ml-auto shrink-0 font-mono text-[9px] text-slate-500">{formatCoordinates(item)}</span>}
          </button>
        ))}
        {items.length === 0 && <p className="text-xs text-slate-500">没有匹配对象</p>}
      </div>
      {lastPage > 0 && <div className="mt-2 flex items-center justify-between text-xs text-slate-600">
        <button type="button" className={controlsClass} disabled={page === 0} onClick={() => setPage(page - 1)}>上一页</button>
        <span>{page + 1} / {lastPage + 1}</span>
        <button type="button" className={controlsClass} disabled={page === lastPage} onClick={() => setPage(page + 1)}>下一页</button>
      </div>}
    </section>
  );
}

function Toggle({ label, pressed, onToggle, color }: {
  label: string; pressed: boolean; onToggle: () => void; color?: string;
}) {
  return <button type="button" aria-pressed={pressed} className={`${controlsClass} aria-pressed:border-sky-300 aria-pressed:bg-sky-50 aria-pressed:text-sky-800`} onClick={onToggle}>
    {color && <span aria-hidden="true" className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ backgroundColor: color }} />}{label}
  </button>;
}

function Metric({ label, value }: { label: string; value: string | number }) {
  return <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
    <p className="text-[10px] font-bold text-slate-500">{label}</p><p className="mt-1 truncate text-sm font-bold text-slate-800">{value}</p>
  </div>;
}

function liveSourceLabel(live?: MapEntitiesResponse['live']) {
  if (!live?.available) return '仅存档';
  if (live.source === 'paldefender') return 'PalDefender';
  return live.source === 'palworld_rest' ? '官方 REST' : live.source || '实时';
}
