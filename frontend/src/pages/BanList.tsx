import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, RefreshCw, ShieldAlert, Trash2 } from 'lucide-react';
import { getErrorMessage } from '../api/client';
import { playersApi } from '../api/players';
import type { PlayerAccessEntry } from '../types';
import { DataTable } from '../components/ui/DataTable';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useDialogs } from '../components/ui/useDialogs';
import { useI18n } from '../i18n';

export const BanList: React.FC = () => {
  const { t } = useI18n();
  const { confirm } = useDialogs();
  const [players, setPlayers] = useState<PlayerAccessEntry[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [steamId, setSteamId] = useState('');
  const [nickname, setNickname] = useState('');
  const [reason, setReason] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setPlayers(await playersApi.getBanList());
      setError(null);
    } catch (loadError) {
      setPlayers([]);
      setError(getErrorMessage(loadError));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const keyword = search.toLowerCase();
    return players.filter(
      (player) => (player.nickname || '').toLowerCase().includes(keyword) || player.steam_id.includes(keyword),
    );
  }, [players, search]);

  const unban = async (player: PlayerAccessEntry) => {
    if (!await confirm({ message: t('ops.banList.unbanConfirm', { player: player.nickname || player.steam_id }) })) return;
    setPending(player.steam_id);
    try {
      await playersApi.unbanPlayer(player.steam_id);
      setMessage(t('ops.banList.unbanSuccess'));
      setError(null);
      await load();
    } catch (actionError) {
      setMessage(null);
      setError(getErrorMessage(actionError));
    } finally {
      setPending(null);
    }
  };

  const deleteLocalRecord = async (player: PlayerAccessEntry) => {
    if (!await confirm({ message: t('ops.banList.deleteLocalConfirm', { player: player.nickname || player.steam_id }) })) return;
    setPending(`local:${player.steam_id}`);
    try {
      await playersApi.deleteLocalBan(player.steam_id);
      setMessage(t('ops.banList.deleteLocalSuccess'));
      setError(null);
      await load();
    } catch (actionError) {
      setMessage(null);
      setError(getErrorMessage(actionError));
    } finally {
      setPending(null);
    }
  };

  const addLocalRecord = async (event: React.FormEvent) => {
    event.preventDefault();
    const normalizedSteamID = steamId.trim();
    if (!normalizedSteamID) {
      setMessage(null);
      setError(t('ops.banList.steamIdRequired'));
      return;
    }
    setPending('add');
    try {
      await playersApi.addLocalBan({
        steam_id: normalizedSteamID,
        nickname: nickname.trim() || undefined,
        reason: reason.trim() || undefined,
      });
      setSteamId('');
      setNickname('');
      setReason('');
      setMessage(t('ops.banList.addLocalSuccess'));
      setError(null);
      await load();
    } catch (actionError) {
      setMessage(null);
      setError(getErrorMessage(actionError));
    } finally {
      setPending(null);
    }
  };

  return (
    <div className="flex flex-col gap-6 p-4 sm:p-6 lg:p-8">
      {error && <div className="rounded-2xl border border-rose-100 bg-rose-50 px-5 py-3 text-xs font-semibold text-rose-700">{error}</div>}
      {message && <div className="rounded-2xl border border-amber-100 bg-amber-50 px-5 py-3 text-xs font-semibold text-amber-800">{message}</div>}

      <section className="rounded-3xl border border-slate-100 bg-white p-5 shadow-[0_2px_12px_-3px_rgba(15,23,42,0.02)]">
        <h3 className="flex items-center gap-2 text-[15px] font-bold text-slate-800">
          <ShieldAlert className="text-rose-500" size={18} />
          {t('ops.banList.title')}
        </h3>
        <p className="mt-2 text-xs font-medium leading-relaxed text-slate-400">
          {t('ops.banList.description')}
        </p>
        <form onSubmit={addLocalRecord} className="mt-5 grid grid-cols-1 gap-3 lg:grid-cols-[1.2fr_1fr_1.4fr_auto]">
          <input
            type="text"
            value={steamId}
            onChange={(event) => setSteamId(event.target.value)}
            placeholder="SteamID"
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 focus:border-sky-500 focus:outline-none"
          />
          <input
            type="text"
            value={nickname}
            onChange={(event) => setNickname(event.target.value)}
            placeholder={t('ops.banList.nickname')}
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 focus:border-sky-500 focus:outline-none"
          />
          <input
            type="text"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder={t('ops.banList.reasonField')}
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 focus:border-sky-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={Boolean(pending)}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-40"
          >
            <Plus size={14} />
            {pending === 'add' ? t('ops.banList.submitting') : t('ops.banList.addLocal')}
          </button>
        </form>
      </section>

      <section className="rounded-3xl border border-slate-100 bg-white p-4 shadow-[0_2px_12px_-3px_rgba(15,23,42,0.02)] sm:p-6">
        {loading ? (
          <div className="py-12 text-center text-xs font-semibold text-slate-400">
            <RefreshCw className="mr-2 inline animate-spin text-sky-500" size={14} />
            {t('ops.banList.loading')}
          </div>
        ) : (
          <DataTable
            title={t('ops.banList.list', { count: players.length })}
            headers={[
              { key: 'nickname', label: t('ops.banList.player') },
              { key: 'steam', label: 'SteamID' },
              { key: 'reason', label: t('ops.banList.reason') },
              { key: 'created_at', label: t('ops.banList.recorded') },
              { key: 'status', label: t('ops.banList.status') },
              { key: 'actions', label: t('ops.banList.actions'), align: 'center' as const },
            ]}
            data={filtered}
            searchText={search}
            onSearchChange={setSearch}
            searchPlaceholder={t('ops.banList.search')}
            headerActions={
              <button
                type="button"
                onClick={load}
                disabled={loading}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-40"
              >
                <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
                {t('common.refresh')}
              </button>
            }
            emptyText={error ? t('ops.banList.backendUnavailable') : t('ops.banList.empty')}
            renderCard={(player) => (
              <div key={player.steam_id} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-800">{player.nickname || t('ops.banList.unknownPlayer')}</p>
                    <p className="mt-1 font-mono text-[11px] text-slate-400">{player.steam_id}</p>
                  </div>
                  <StatusBadge status="Error" customText={t('ops.banList.banned')} />
                </div>
                {player.reason && <p className="mt-2 text-[11px] font-semibold text-slate-500">{player.reason}</p>}
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => unban(player)}
                    disabled={pending === player.steam_id || Boolean(pending)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 px-3 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50 disabled:opacity-40"
                  >
                    <Trash2 size={14} />
                    {pending === player.steam_id ? t('ops.banList.submitting') : t('ops.banList.unban')}
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteLocalRecord(player)}
                    disabled={pending === `local:${player.steam_id}` || Boolean(pending)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold text-slate-500 hover:bg-slate-50 disabled:opacity-40"
                  >
                    <Trash2 size={14} />
                    {pending === `local:${player.steam_id}` ? t('ops.banList.deleting') : t('ops.banList.deleteLocal')}
                  </button>
                </div>
              </div>
            )}
            renderRow={(player) => (
              <tr key={player.steam_id} className="hover:bg-slate-50/50">
                <td className="px-6 py-4 text-xs font-bold text-slate-700">{player.nickname || '-'}</td>
                <td className="px-6 py-4 font-mono text-xs text-slate-400">{player.steam_id}</td>
                <td className="px-6 py-4 text-xs font-medium text-slate-500">{player.reason || '-'}</td>
                <td className="px-6 py-4 text-xs font-medium text-slate-400">{player.created_at || '-'}</td>
                <td className="px-6 py-4">
                  <StatusBadge status="Error" customText={t('ops.banList.banned')} />
                </td>
                <td className="px-6 py-4 text-center">
                  <div className="flex justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => unban(player)}
                      disabled={pending === player.steam_id || Boolean(pending)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 px-3 py-2 text-[10px] font-bold text-rose-600 hover:bg-rose-50 disabled:opacity-40"
                    >
                      <Trash2 size={14} />
                      {pending === player.steam_id ? t('ops.banList.submitting') : t('ops.banList.unbanShort')}
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteLocalRecord(player)}
                      disabled={pending === `local:${player.steam_id}` || Boolean(pending)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-[10px] font-bold text-slate-500 hover:bg-slate-50 disabled:opacity-40"
                    >
                      <Trash2 size={14} />
                      {pending === `local:${player.steam_id}` ? t('ops.banList.deleting') : t('ops.banList.deleteLocalShort')}
                    </button>
                  </div>
                </td>
              </tr>
            )}
          />
        )}
      </section>
    </div>
  );
};
