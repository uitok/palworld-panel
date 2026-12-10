import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Copy, MapPin, ShieldAlert, Sparkles, Users } from 'lucide-react';
import { getErrorMessage } from '../api/client';
import { basesApi } from '../api/bases';
import { saveIndexApi } from '../api/saveIndex';
import { useServerStore } from '../store/useServerStore';
import type { Base } from '../types';
import { DataTable } from '../components/ui/DataTable';
import { StatusBadge } from '../components/ui/StatusBadge';
import { SaveIndexStatusBar } from '../components/ui/SaveIndexStatusBar';
import { SaveDataTabs } from '../components/ui/SaveDataTabs';
import { useDialogs } from '../components/ui/useDialogs';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { useI18n } from '../i18n';

const pageSize = 50;

export const Bases: React.FC = () => {
  const { t } = useI18n();
  const { confirm } = useDialogs();
  const { refreshKey } = useServerStore();
  const queryClient = useQueryClient();
  const [searchText, setSearchText] = useState('');
  const [page, setPage] = useState(1);
  const [selectedBaseId, setSelectedBaseId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const debouncedSearch = useDebouncedValue(searchText, 250);

  useEffect(() => {
    setPage(1);
  }, [debouncedSearch]);

  const basesQuery = useQuery({
    queryKey: ['bases', { page, q: debouncedSearch, refreshKey }],
    queryFn: () =>
      basesApi.getBasesList({
        limit: pageSize,
        offset: (page - 1) * pageSize,
        q: debouncedSearch,
      }),
    placeholderData: (previous) => previous,
  });

  const rebuildMutation = useMutation({
    mutationFn: saveIndexApi.rebuild,
    onSuccess: () => {
      setNotice(t('bases.saveIndexRebuildStarted'));
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ['bases'] });
    },
    onError: (rebuildError) => {
      setNotice(null);
      setActionError(getErrorMessage(rebuildError));
    },
  });

  const cleanMutation = useMutation({
    mutationFn: (base: Base) => basesApi.cleanBase(base.id),
    onSuccess: (result) => {
      setNotice(t('bases.baseClearedAndTheWorld', { name: result.base.name }));
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ['bases'] });
      void queryClient.invalidateQueries({ queryKey: ['base-detail', selectedBaseId] });
    },
    onError: (cleanError) => {
      setNotice(null);
      setActionError(getErrorMessage(cleanError));
    },
  });

  const bases = basesQuery.data?.items ?? [];
  const indexStatus = basesQuery.data?.status ?? null;
  const summary = basesQuery.data?.summary;
  const loading = basesQuery.isLoading;
  const error = actionError || (basesQuery.error ? getErrorMessage(basesQuery.error) : null);
  const detailQuery = useQuery({
    queryKey: ['base-detail', selectedBaseId],
    queryFn: () => basesApi.getBase(selectedBaseId as string),
    enabled: Boolean(selectedBaseId),
  });
  const totalItems = summary?.total ?? bases.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));

  const cleanBase = async (base: Base) => {
    if (cleanMutation.isPending) return;
    const confirmed = await confirm({
      message: t('bases.clearBasePaldefenderWillDestroy', { name: base.name }),
    });
    if (confirmed) cleanMutation.mutate(base);
  };

  const copyCoords = async (base: Base) => {
    const cmd = `/teleportto ${base.x.toFixed(0)} ${base.y.toFixed(0)} ${base.z.toFixed(0)}`;
    await navigator.clipboard?.writeText(cmd);
    setNotice(t('bases.teleportCommandCopied', { command: cmd }));
  };

  const headers = [
    { key: 'name', label: t('bases.baseGuild') },
    { key: 'coordinates', label: t('bases.worldCoordinates') },
    { key: 'structures', label: t('bases.structures') },
    { key: 'pals', label: t('bases.workingPals') },
    { key: 'members', label: t('bases.onlineMembers') },
    { key: 'status', label: t('bases.defenseStatus') },
    { key: 'actions', label: t('bases.actions'), align: 'center' as const },
  ];

  return (
    <div className="flex flex-col gap-6 p-4 sm:p-6 lg:p-8">
      <SaveDataTabs />
      {notice && (
        <div className="rounded-2xl border border-sky-100 bg-sky-50 px-5 py-3.5 text-xs font-semibold text-sky-700">
          <Sparkles size={16} className="mr-2 inline" />
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-2xl border border-rose-100 bg-rose-50 px-5 py-3.5 text-xs font-semibold text-rose-700">
          <AlertCircle size={16} className="mr-2 inline" />
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
        <Summary icon={<MapPin size={18} />} label={t('bases.activeBases')} value={t('bases.baseCount', { count: bases.length })} />
        <Summary icon={<ShieldAlert size={18} />} label={t('bases.basesUnderRaid')} value={t('bases.baseCount', { count: bases.filter((base) => base.status === 'Raid').length })} danger={bases.some((base) => base.status === 'Raid')} />
        <Summary icon={<Users size={18} />} label={t('bases.totalStructures')} value={t('bases.structureCount', { count: bases.reduce((acc, base) => acc + base.structures_count, 0) })} />
      </div>

      <SaveIndexStatusBar
        status={indexStatus}
        loading={basesQuery.isFetching}
        rebuilding={rebuildMutation.isPending}
        onRefresh={() => void basesQuery.refetch()}
        onRebuild={() => rebuildMutation.mutate()}
      />

      {selectedBaseId && (
        <section className="rounded-3xl border border-sky-100 bg-sky-50 p-5 text-sm text-slate-700">
          {detailQuery.isLoading ? (
            <p className="font-semibold text-sky-700">{t('bases.loadingBaseDetails')}</p>
          ) : detailQuery.error ? (
            <p className="font-semibold text-rose-700">{getErrorMessage(detailQuery.error)}</p>
          ) : detailQuery.data ? (
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="font-bold text-slate-800">{detailQuery.data.base.name}</p>
                <p className="mt-1 text-xs font-semibold text-slate-500">
                  {t('bases.guildLabel', { guild: detailQuery.data.base.guild_name || t('bases.unassigned'), coordinates: [detailQuery.data.base.x, detailQuery.data.base.y, detailQuery.data.base.z].map((coordinate) => coordinate.toFixed(0)).join(', ') })}
                </p>
                <p className="mt-2 text-xs font-semibold text-slate-500">
                  {t('bases.structuresLabel', { structures: detailQuery.data.base.structures_count, pals: detailQuery.data.base.pals_count, containers: detailQuery.data.base.containers?.length ?? 0 })}
                </p>
              </div>
              <button type="button" onClick={() => setSelectedBaseId(null)} className="pp-button">
                {t('bases.closeDetails')}
              </button>
            </div>
          ) : null}
        </section>
      )}

      <section className="rounded-3xl border border-slate-100 bg-white p-4 shadow-[0_2px_12px_-3px_rgba(15,23,42,0.02)] sm:p-6">
        {loading && bases.length === 0 ? (
          <div className="py-12 text-center text-xs font-semibold text-slate-400">
            <AlertCircle className="mr-2 inline text-sky-500" size={14} />
            {t('bases.loadingBaseData')}
          </div>
        ) : (
          <DataTable
            headers={headers}
            data={bases}
            searchText={searchText}
            onSearchChange={setSearchText}
            searchPlaceholder={t('bases.searchByBaseOrGuild')}
            pagination={{
              currentPage: page,
              totalPages,
              totalItems,
              itemsPerPage: pageSize,
              onPageChange: setPage,
            }}
            virtualized
            emptyText={error ? t('bases.theBackendOrEndpointIs') : t('bases.noBases')}
            renderCard={(base) => (
              <BaseCard
                key={base.id}
                base={base}
                onCopy={() => copyCoords(base)}
                onDetails={() => setSelectedBaseId(base.id)}
                onClean={() => void cleanBase(base)}
              />
            )}
            renderRow={(base) => (
              <tr key={base.id} className="hover:bg-slate-50/50">
                <td className="px-6 py-4">
                  <div className="min-w-0">
                    <button type="button" onClick={() => setSelectedBaseId(base.id)} className="truncate text-left text-xs font-bold text-slate-700 hover:text-sky-700">{base.name}</button>
                    <p className="mt-0.5 text-[10px] font-semibold text-slate-400">{base.guild_name}</p>
                  </div>
                </td>
                <td className="px-6 py-4 font-mono text-xs text-slate-500">
                  {base.x.toFixed(0)}, {base.y.toFixed(0)}, {base.z.toFixed(0)}
                </td>
                <td className="px-6 py-4 text-xs font-semibold text-slate-600">{t('bases.structureCount', { count: base.structures_count })}</td>
                <td className="px-6 py-4 text-xs font-semibold text-slate-600">{t('bases.palCapacity', { count: base.pals_count })}</td>
                <td className="px-6 py-4">
                  {base.online_members.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {base.online_members.map((member) => (
                        <span key={member} className="rounded-lg border border-sky-100 bg-sky-50 px-2 py-0.5 text-[10px] font-bold text-sky-700">
                          {member}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span className="text-[10px] font-semibold text-slate-400">{t('bases.noPlayersOnline')}</span>
                  )}
                </td>
                <td className="px-6 py-4">
                  <StatusBadge status={base.status} />
                </td>
                <td className="px-6 py-4">
                  <div className="flex justify-center gap-2">
                    <button type="button" onClick={() => copyCoords(base)} className="rounded-lg border border-slate-200 p-2 text-slate-500 hover:bg-slate-50" aria-label={t('bases.copyCoordinates')}>
                      <Copy size={14} />
                    </button>
                    <button type="button" onClick={() => setSelectedBaseId(base.id)} className="rounded-lg border border-slate-200 px-3 py-2 text-[10px] font-bold text-slate-500 hover:bg-slate-50">
                      {t('bases.details')}
                    </button>
                    <button type="button" onClick={() => void cleanBase(base)} className="rounded-lg border border-rose-200 px-3 py-2 text-[10px] font-bold text-rose-600 hover:bg-rose-50">
                      {t('bases.clear')}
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

const Summary: React.FC<{ icon: React.ReactNode; label: string; value: string; danger?: boolean }> = ({
  icon,
  label,
  value,
  danger = false,
}) => (
  <div className="flex items-center justify-between rounded-2xl border border-slate-100 bg-white p-5 shadow-[0_2px_12px_-3px_rgba(15,23,42,0.02)]">
    <div>
      <p className="text-[11px] font-semibold text-slate-400">{label}</p>
      <p className={`mt-1 text-2xl font-bold ${danger ? 'text-rose-500' : 'text-slate-800'}`}>{value}</p>
    </div>
    <div className={`flex h-9 w-9 items-center justify-center rounded-xl border ${danger ? 'border-rose-100 bg-rose-50 text-rose-500' : 'border-slate-100 bg-slate-50 text-slate-500'}`}>
      {icon}
    </div>
  </div>
);

const BaseCard: React.FC<{ base: Base; onCopy: () => void; onDetails: () => void; onClean: () => void }> = ({
  base,
  onCopy,
  onDetails,
  onClean,
}) => {
  const { t } = useI18n();
  return (
  <div className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="truncate text-sm font-bold text-slate-800">{base.name}</p>
        <p className="mt-1 truncate text-[11px] font-semibold text-slate-400">{base.guild_name}</p>
      </div>
      <StatusBadge status={base.status} />
    </div>
    <div className="mt-4 grid grid-cols-2 gap-2 text-[11px] font-semibold text-slate-500">
      <span>{t('bases.structures2')}{base.structures_count}</span>
      <span>{t('bases.pals')}{base.pals_count} / 20</span>
      <span className="col-span-2 font-mono">
        {t('bases.coordinates')}{base.x.toFixed(0)}, {base.y.toFixed(0)}, {base.z.toFixed(0)}
      </span>
      <span className="col-span-2 truncate">{t('bases.onlineMembers2')}{base.online_members.join(', ') || t('bases.none')}</span>
    </div>
    <div className="mt-4 grid grid-cols-3 gap-2">
      <button type="button" onClick={onCopy} className="rounded-xl border border-slate-200 py-2 text-xs font-bold text-slate-600">
        {t('bases.copy')}
      </button>
      <button type="button" onClick={onDetails} className="rounded-xl border border-slate-200 py-2 text-xs font-bold text-slate-600">
        {t('bases.details')}
      </button>
      <button type="button" onClick={onClean} className="rounded-xl border border-slate-200 py-2 text-xs font-bold text-slate-600">
        {t('bases.clear')}
      </button>
    </div>
  </div>
);
};
