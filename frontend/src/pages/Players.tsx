import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Ban as BanIcon, Eye, LogOut, RefreshCw, X } from 'lucide-react';
import { getErrorMessage } from '../api/client';
import { playersApi } from '../api/players';
import { saveIndexApi } from '../api/saveIndex';
import { useServerStore } from '../store/useServerStore';
import type { Player } from '../types';
import { DataTable } from '../components/ui/DataTable';
import { StatusBadge } from '../components/ui/StatusBadge';
import { SaveIndexStatusBar } from '../components/ui/SaveIndexStatusBar';
import { SaveDataTabs } from '../components/ui/SaveDataTabs';
import { useDialogs } from '../components/ui/useDialogs';
import { useModalFocus } from '../components/ui/useModalFocus';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { appConfig } from '../config/defaults';
import { useI18n } from '../i18n';

const pageSize = 50;

export const Players: React.FC = () => {
  const { t } = useI18n();
  const { confirm, prompt } = useDialogs();
  const { refreshKey } = useServerStore();
  const queryClient = useQueryClient();
  const [searchText, setSearchText] = useState('');
  const [activeTab, setActiveTab] = useState('all');
  const [page, setPage] = useState(1);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [selectedPlayer, setSelectedPlayer] = useState<Player | null>(null);
  const debouncedSearch = useDebouncedValue(searchText, 250);
  const onlineFilter = activeTab === 'online' ? true : activeTab === 'offline' ? false : undefined;

  useEffect(() => {
    setPage(1);
  }, [activeTab, debouncedSearch]);

  const playersQuery = useQuery({
    queryKey: ['players', { page, q: debouncedSearch, online: onlineFilter, refreshKey }],
    queryFn: () =>
      playersApi.getPlayersList({
        limit: pageSize,
        offset: (page - 1) * pageSize,
        q: debouncedSearch,
        online: onlineFilter,
      }),
    placeholderData: (previous) => previous,
  });

  const rebuildMutation = useMutation({
    mutationFn: saveIndexApi.rebuild,
    onSuccess: () => {
      setNotice(t('players.saveIndexRebuildStarted'));
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ['players'] });
    },
    onError: (rebuildError) => {
      setNotice(null);
      setActionError(getErrorMessage(rebuildError));
    },
  });

  const players = playersQuery.data?.items ?? [];
  const indexStatus = playersQuery.data?.status ?? null;
  const historicalView = playersQuery.data?.view?.online_overlay === false;
  const onlineStatusStale = !historicalView && (players.some((player) => player.online_stale)
    || Boolean(indexStatus?.warnings.some((warning) => warning.includes('online player REST data is stale or unavailable'))));
  const summary = playersQuery.data?.summary;
  const loading = playersQuery.isLoading;
  const error = actionError || (playersQuery.error ? getErrorMessage(playersQuery.error) : null);
  const totalItems = summary?.total ?? players.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));

  const runPlayerAction = async (actionKey: string, action: () => Promise<unknown>, successMessage: string) => {
    setPendingAction(actionKey);
    try {
      await action();
      setNotice(successMessage);
      setActionError(null);
      await queryClient.invalidateQueries({ queryKey: ['players'] });
    } catch (actionError) {
      setNotice(null);
      setActionError(getErrorMessage(actionError));
    } finally {
      setPendingAction(null);
    }
  };

  const kick = async (player: Player) => {
    if (!await confirm({ message: t('players.kickPlayer', { name: player.nickname, steamId: player.steam_id }) })) return;
    const reason = `Kicked from ${appConfig.brand} panel`;
    await runPlayerAction(
      `kick:${player.steam_id}`,
      () => playersApi.kickPlayer(player.steam_id, reason),
      t('players.kickRequestSentToThe', { name: player.nickname }),
    );
  };

  const ban = async (player: Player) => {
    const defaultReason = `Banned from ${appConfig.brand} panel`;
    const reason = await prompt({ message: t('players.enterAReasonForBanning', { name: player.nickname }), defaultValue: defaultReason });
    if (reason === null) return;
    if (!await confirm({ message: t('players.banPlayer', { name: player.nickname, steamId: player.steam_id }) })) return;
    await runPlayerAction(
      `ban:${player.steam_id}`,
      () => playersApi.banPlayer(player.steam_id, player.nickname, reason.trim() || defaultReason),
      t('players.banRequestSentToThe', { name: player.nickname }),
    );
  };

  const headers = [
    { key: 'nickname', label: t('players.playerSteamid') },
    { key: 'level', label: t('players.level') },
    { key: 'guild_name', label: t('players.guild') },
    { key: 'coordinates', label: t('players.coordinates') },
    { key: 'status', label: t('players.status') },
    { key: 'last_seen', label: t('players.lastOnline') },
    { key: 'actions', label: t('players.actions'), align: 'center' as const },
  ];

  return (
    <div className="flex flex-col gap-6 p-4 sm:p-6 lg:p-8">
      <SaveDataTabs />
      {error && (
        <div className="rounded-2xl border border-rose-100 bg-rose-50 px-5 py-3 text-xs font-semibold text-rose-700">
          <AlertCircle className="mr-2 inline" size={14} />
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-2xl border border-sky-100 bg-sky-50 px-5 py-3 text-xs font-semibold text-sky-700">
          {notice}
        </div>
      )}
      {historicalView && (
        <div role="status" className="rounded-2xl border border-sky-200 bg-sky-50 px-5 py-3 text-xs font-semibold leading-5 text-sky-800">
          {t('players.historicalSaveViewWithoutLive')}
        </div>
      )}
      {onlineStatusStale && (
        <div role="status" className="rounded-2xl border border-amber-200 bg-amber-50 px-5 py-3 text-xs font-semibold leading-5 text-amber-800">
          {t('players.officialRestStatusIsUnavailable')}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Summary label={t('players.onlinePlayers')} value={players.filter((player) => player.is_online).length} color="emerald" />
        <Summary label={t('players.offlinePlayers')} value={players.filter((player) => !player.is_online).length} color="slate" />
        <Summary label={t('players.matchingPlayers')} value={totalItems} color="sky" />
      </div>

      <SaveIndexStatusBar
        status={indexStatus}
        loading={playersQuery.isFetching}
        rebuilding={rebuildMutation.isPending}
        onRefresh={() => void playersQuery.refetch()}
        onRebuild={() => rebuildMutation.mutate()}
      />

      <section className="rounded-3xl border border-slate-100 bg-white p-4 shadow-[0_2px_12px_-3px_rgba(15,23,42,0.02)] sm:p-6">
        {loading && players.length === 0 ? (
          <div className="py-12 text-center text-xs font-semibold text-slate-400">
            <RefreshCw className="mr-2 inline animate-spin text-sky-500" size={14} />
            {t('players.loadingPlayerData')}
          </div>
        ) : (
          <DataTable
            headers={headers}
            data={players}
            searchText={searchText}
            onSearchChange={setSearchText}
            searchPlaceholder={t('players.searchByNicknameOrSteamid')}
            tabs={[
              { id: 'all', label: t('players.all') },
              { id: 'online', label: t('players.online') },
              { id: 'offline', label: t('players.offline') },
            ]}
            activeTab={activeTab}
            onTabChange={setActiveTab}
            headerActions={
              <button
                type="button"
                onClick={() => void playersQuery.refetch()}
                disabled={playersQuery.isFetching}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-40"
              >
                <RefreshCw size={13} className={playersQuery.isFetching ? 'animate-spin' : ''} />
                {t('players.refresh')}
              </button>
            }
            pagination={{
              currentPage: page,
              totalPages,
              totalItems,
              itemsPerPage: pageSize,
              onPageChange: setPage,
            }}
            virtualized
            emptyText={error ? t('players.theBackendOrEndpointIs') : t('players.noPlayers')}
            renderCard={(player) => (
              <PlayerCard
                key={player.steam_id}
                player={player}
                pendingAction={pendingAction}
                onDetail={() => setSelectedPlayer(player)}
                onKick={() => kick(player)}
                onBan={() => ban(player)}
              />
            )}
            renderRow={(player) => (
              <tr key={player.steam_id} className="hover:bg-slate-50/50">
                <td className="px-6 py-4">
                  <PlayerIdentity player={player} />
                </td>
                <td className="px-6 py-4 text-xs font-bold text-slate-600">Lv.{player.level}</td>
                <td className="px-6 py-4 text-xs font-semibold text-slate-500">{player.guild_name || '-'}</td>
                <td className="px-6 py-4 font-mono text-xs text-slate-500">
                  {player.x.toFixed(0)}, {player.y.toFixed(0)}, {player.z.toFixed(0)}
                </td>
                <td className="px-6 py-4">
                  <StatusBadge status={player.is_online ? 'Online' : 'Offline'} />
                </td>
                <td className="px-6 py-4 text-xs font-medium text-slate-400">{player.last_online_time}</td>
                <td className="px-6 py-4 text-center">
                  <PlayerActions
                    player={player}
                    pendingAction={pendingAction}
                    onDetail={() => setSelectedPlayer(player)}
                    onKick={() => kick(player)}
                    onBan={() => ban(player)}
                  />
                </td>
              </tr>
            )}
          />
        )}
      </section>
      {selectedPlayer && <PlayerDetail player={selectedPlayer} onClose={() => setSelectedPlayer(null)} />}
    </div>
  );
};

const Summary: React.FC<{ label: string; value: number; color: 'emerald' | 'slate' | 'sky' }> = ({ label, value, color }) => {
  const dot = color === 'emerald' ? 'bg-emerald-500' : color === 'sky' ? 'bg-sky-500' : 'bg-slate-400';
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-slate-100 bg-white px-5 py-3 shadow-sm">
      <span className={`h-2.5 w-2.5 rounded-full ${dot}`} />
      <span className="text-xs font-semibold text-slate-500">
        {label}: {value}
      </span>
    </div>
  );
};

const PlayerIdentity: React.FC<{ player: Player }> = ({ player }) => (
  <div className="flex min-w-0 items-center gap-3">
    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-sky-50 text-xs font-bold text-sky-600">
      {player.nickname.substring(0, 2).toUpperCase()}
    </div>
    <div className="min-w-0">
      <p className="truncate text-xs font-bold text-slate-700">{player.nickname}</p>
      <p className="truncate font-mono text-[10px] text-slate-400">{player.steam_id}</p>
    </div>
  </div>
);

const PlayerActions: React.FC<{
  player: Player;
  pendingAction: string | null;
  onDetail: () => void;
  onKick: () => void;
  onBan: () => void;
}> = ({ player, pendingAction, onDetail, onKick, onBan }) => {
  const { t } = useI18n();
  const kickPending = pendingAction === `kick:${player.steam_id}`;
  const banPending = pendingAction === `ban:${player.steam_id}`;
  return (
    <div className="flex justify-center gap-2">
      <button
        type="button"
        title={t('players.viewDetails')}
        onClick={onDetail}
        className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 px-3 py-2 text-[10px] font-bold text-sky-600 hover:bg-sky-50"
      >
        <Eye size={12} />
        {t('players.details')}
      </button>
      <button
        type="button"
        title={t('players.kickPlayer2')}
        onClick={onKick}
        disabled={!player.is_online || kickPending || Boolean(pendingAction)}
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-[10px] font-bold text-slate-500 hover:bg-slate-50 disabled:opacity-40"
      >
        <LogOut size={12} />
        {kickPending ? t('players.submitting') : t('players.kick')}
      </button>
      <button
        type="button"
        title={t('players.banPlayer2')}
        onClick={onBan}
        disabled={banPending || Boolean(pendingAction)}
        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 px-3 py-2 text-[10px] font-bold text-rose-600 hover:bg-rose-50 disabled:opacity-40"
      >
        <BanIcon size={12} />
        {banPending ? t('players.submitting') : t('players.ban')}
      </button>
    </div>
  );
};

const PlayerCard: React.FC<{
  player: Player;
  pendingAction: string | null;
  onDetail: () => void;
  onKick: () => void;
  onBan: () => void;
}> = ({ player, pendingAction, onDetail, onKick, onBan }) => {
  const { t } = useI18n();
  return (
  <div className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
    <div className="flex items-start justify-between gap-3">
      <PlayerIdentity player={player} />
      <StatusBadge status={player.is_online ? 'Online' : 'Offline'} />
    </div>
    <div className="mt-4 grid grid-cols-2 gap-2 text-[11px] font-semibold text-slate-500">
      <span>{t('players.levelPrefix')}{player.level}</span>
      <span className="truncate">{t('players.guildPrefix')}{player.guild_name || '-'}</span>
      <span className="col-span-2 font-mono">
        {t('players.coordinatesPrefix')}{player.x.toFixed(0)}, {player.y.toFixed(0)}, {player.z.toFixed(0)}
      </span>
      <span className="col-span-2 text-slate-400">{t('players.lastOnlinePrefix')}{player.last_online_time}</span>
    </div>
    <div className="mt-4">
      <PlayerActions player={player} pendingAction={pendingAction} onDetail={onDetail} onKick={onKick} onBan={onBan} />
    </div>
  </div>
);
};

const PlayerDetail: React.FC<{ player: Player; onClose: () => void }> = ({ player, onClose }) => {
  const { t } = useI18n();
  const dialog = useModalFocus(onClose);
  const inventoryEntries = Object.entries(player.inventory_summary || {});
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-slate-900/20 px-3 py-3 backdrop-blur-sm sm:px-6 sm:py-6">
      <aside ref={dialog} role="dialog" aria-modal="true" aria-label={player.nickname} tabIndex={-1} className="flex h-full w-full max-w-md flex-col rounded-2xl border border-slate-100 bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-slate-800">{player.nickname}</p>
            <p className="truncate font-mono text-[10px] text-slate-400">{player.steam_id || player.player_uid || '-'}</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-200 p-2 text-slate-500 hover:bg-slate-50" aria-label={t('players.closeDetails')}>
            <X size={14} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <div className="grid grid-cols-2 gap-3 text-xs">
            <Detail label={t('players.level')} value={`Lv.${player.level}`} />
            <Detail label={t('players.status')} value={player.is_online ? t('players.online') : t('players.offline')} />
            <Detail label={t('players.guild')} value={player.guild_name || '-'} />
            <Detail label={t('players.lastOnline')} value={player.last_online_time || '-'} />
            <Detail label={t('players.playerUid')} value={player.player_uid || '-'} mono />
            <Detail label="Steam ID" value={player.steam_id || '-'} mono />
            <Detail label={t('players.coordinates')} value={`${player.x.toFixed(0)}, ${player.y.toFixed(0)}, ${player.z.toFixed(0)}`} mono />
            <Detail label="Ping" value={player.ping == null ? '-' : `${player.ping} ms`} />
          </div>
          <div className="mt-5">
            <p className="text-[11px] font-bold uppercase text-slate-400">{t('players.inventorySummary')}</p>
            {inventoryEntries.length > 0 ? (
              <div className="mt-2 grid grid-cols-2 gap-2">
                {inventoryEntries.map(([key, value]) => (
                  <div key={key} className="rounded-xl border border-slate-100 bg-slate-50 px-3 py-2">
                    <p className="truncate text-[10px] font-semibold text-slate-400">{key}</p>
                    <p className="mt-1 truncate text-xs font-bold text-slate-700">{String(value)}</p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-2 text-xs font-semibold text-slate-400">{t('players.noInventorySummary')}</p>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
};

const Detail: React.FC<{ label: string; value: string; mono?: boolean }> = ({ label, value, mono = false }) => (
  <div className="rounded-xl border border-slate-100 bg-slate-50 px-3 py-2">
    <p className="text-[10px] font-semibold text-slate-400">{label}</p>
    <p className={`mt-1 truncate text-xs font-bold text-slate-700 ${mono ? 'font-mono' : ''}`}>{value}</p>
  </div>
);
