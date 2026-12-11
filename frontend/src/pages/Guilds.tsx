import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, RefreshCw, Users } from 'lucide-react';
import { getErrorMessage } from '../api/client';
import { guildsApi } from '../api/guilds';
import { saveIndexApi } from '../api/saveIndex';
import { useServerStore } from '../store/useServerStore';
import type { Guild } from '../types';
import { DataTable } from '../components/ui/DataTable';
import { SaveIndexStatusBar } from '../components/ui/SaveIndexStatusBar';
import { SaveDataTabs } from '../components/ui/SaveDataTabs';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { useI18n } from '../i18n';

const pageSize = 50;

export const Guilds: React.FC = () => {
  const { t } = useI18n();
  const { refreshKey } = useServerStore();
  const queryClient = useQueryClient();
  const [searchText, setSearchText] = useState('');
  const [page, setPage] = useState(1);
  const [actionError, setActionError] = useState<string | null>(null);
  const debouncedSearch = useDebouncedValue(searchText, 250);

  useEffect(() => {
    setPage(1);
  }, [debouncedSearch]);

  const guildsQuery = useQuery({
    queryKey: ['guilds', { page, q: debouncedSearch, refreshKey }],
    queryFn: () =>
      guildsApi.getGuildsList({
        limit: pageSize,
        offset: (page - 1) * pageSize,
        q: debouncedSearch,
      }),
    placeholderData: (previous) => previous,
  });

  const rebuildMutation = useMutation({
    mutationFn: saveIndexApi.rebuild,
    onSuccess: () => {
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ['guilds'] });
    },
    onError: (rebuildError) => {
      setActionError(getErrorMessage(rebuildError));
    },
  });

  const guilds = guildsQuery.data?.items ?? [];
  const indexStatus = guildsQuery.data?.status ?? null;
  const summary = guildsQuery.data?.summary;
  const loading = guildsQuery.isLoading;
  const error = actionError || (guildsQuery.error ? getErrorMessage(guildsQuery.error) : null);
  const totalItems = summary?.total ?? guilds.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));

  return (
    <div className="flex flex-col gap-6 p-4 sm:p-6 lg:p-8">
      <SaveDataTabs />
      {error && (
        <div className="rounded-2xl border border-rose-100 bg-rose-50 px-5 py-3 text-xs font-semibold text-rose-700">
          <AlertCircle className="mr-2 inline" size={14} />
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Summary label={t('guilds.matchingGuilds')} value={totalItems} />
        <Summary label={t('guilds.totalMembers')} value={guilds.reduce((sum, guild) => sum + guild.members.length, 0)} />
        <Summary label={t('guilds.onlineMembers')} value={guilds.reduce((sum, guild) => sum + guild.online_member_count, 0)} />
      </div>

      <SaveIndexStatusBar
        status={indexStatus}
        loading={guildsQuery.isFetching}
        rebuilding={rebuildMutation.isPending}
        onRefresh={() => void guildsQuery.refetch()}
        onRebuild={() => rebuildMutation.mutate()}
      />

      <section className="rounded-3xl border border-slate-100 bg-white p-4 shadow-[0_2px_12px_-3px_rgba(15,23,42,0.02)] sm:p-6">
        {loading && guilds.length === 0 ? (
          <div className="py-12 text-center text-xs font-semibold text-slate-400">
            <RefreshCw className="mr-2 inline animate-spin text-sky-500" size={14} />
            {t('guilds.loadingGuildData')}
          </div>
        ) : (
          <DataTable
            headers={[
              { key: 'name', label: t('guilds.guild') },
              { key: 'members', label: t('guilds.members') },
              { key: 'online', label: t('guilds.online') },
              { key: 'bases', label: t('guilds.bases') },
              { key: 'owner', label: t('guilds.leaderUid') },
            ]}
            data={guilds}
            searchText={searchText}
            onSearchChange={setSearchText}
            searchPlaceholder={t('guilds.searchByGuildOrLeader')}
            pagination={{
              currentPage: page,
              totalPages,
              totalItems,
              itemsPerPage: pageSize,
              onPageChange: setPage,
            }}
            virtualized
            emptyText={error ? t('guilds.theSaveIndexIsUnavailable') : t('guilds.noGuilds')}
            renderCard={(guild) => <GuildCard key={guild.id} guild={guild} />}
            renderRow={(guild) => (
              <tr key={guild.id} className="hover:bg-slate-50/50">
                <td className="px-6 py-4 text-xs font-bold text-slate-700">{guild.name}</td>
                <td className="px-6 py-4 text-xs font-semibold text-slate-600">{t('guilds.memberCount', { count: guild.members.length })}</td>
                <td className="px-6 py-4 text-xs font-semibold text-emerald-600">{t('guilds.memberCount', { count: guild.online_member_count })}</td>
                <td className="px-6 py-4 text-xs font-semibold text-slate-600">{t('guilds.baseCount', { count: guild.base_ids.length })}</td>
                <td className="px-6 py-4 font-mono text-[10px] text-slate-400">{guild.owner_player_uid || '-'}</td>
              </tr>
            )}
          />
        )}
      </section>
    </div>
  );
};

const Summary: React.FC<{ label: string; value: number }> = ({ label, value }) => (
  <div className="flex items-center gap-3 rounded-2xl border border-slate-100 bg-white px-5 py-3 shadow-sm">
    <Users size={15} className="text-sky-500" />
    <span className="text-xs font-semibold text-slate-500">
      {label}: {value}
    </span>
  </div>
);

const GuildCard: React.FC<{ guild: Guild }> = ({ guild }) => {
  const { t } = useI18n();
  return (
  <div className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
    <p className="truncate text-sm font-bold text-slate-800">{guild.name}</p>
    <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] font-semibold text-slate-500">
      <span>{t('guilds.members2')}{guild.members.length}</span>
      <span>{t('guilds.online2')}{guild.online_member_count}</span>
      <span>{t('guilds.bases2')}{guild.base_ids.length}</span>
      <span className="truncate font-mono">{t('guilds.leader')}{guild.owner_player_uid || '-'}</span>
    </div>
  </div>
);
};
