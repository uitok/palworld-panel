import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Hammer, HeartPulse, RefreshCw, Trash2 } from 'lucide-react';
import { getErrorMessage } from '../api/client';
import { palsApi } from '../api/pals';
import { saveIndexApi } from '../api/saveIndex';
import { useServerStore } from '../store/useServerStore';
import type { Pal } from '../types';
import { DataTable } from '../components/ui/DataTable';
import { StatusBadge } from '../components/ui/StatusBadge';
import { SaveIndexStatusBar } from '../components/ui/SaveIndexStatusBar';
import { SaveDataTabs } from '../components/ui/SaveDataTabs';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { useI18n, type TranslationKey } from '../i18n';

const suitabilityKeys: Partial<Record<string, TranslationKey>> = {
  Handiwork: 'pals.handiwork',
  Transport: 'pals.transporting',
  Watering: 'pals.watering',
  Planting: 'pals.planting',
  Generating: 'pals.generatingElectricity',
  Gathering: 'pals.gathering',
  Lumbering: 'pals.lumbering',
  Mining: 'pals.mining',
  Cooling: 'pals.cooling',
  Farming: 'pals.farming',
  Medicine: 'pals.medicineProduction',
};

const workSuitabilityLabel = (type: string, t: (key: TranslationKey) => string) => {
  const key = suitabilityKeys[type];
  return key ? t(key) : type;
};

const pageSize = 50;
const rarityKeys: Record<Pal['rarity'], TranslationKey> = {
  Common: 'pals.common',
  Rare: 'pals.rare',
  Boss: 'pals.boss',
};
const statusFilterByTab: Record<string, string | undefined> = {
  all: undefined,
  working: 'Working',
  battling: 'Battling',
  injured: 'Injured',
  dead: 'Dead',
};

export const Pals: React.FC = () => {
  const { t } = useI18n();
  const { refreshKey } = useServerStore();
  const queryClient = useQueryClient();
  const [searchText, setSearchText] = useState('');
  const [activeFilterTab, setActiveFilterTab] = useState('all');
  const [page, setPage] = useState(1);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const debouncedSearch = useDebouncedValue(searchText, 250);
  const statusFilter = statusFilterByTab[activeFilterTab];

  useEffect(() => {
    setPage(1);
  }, [activeFilterTab, debouncedSearch]);

  const palsQuery = useQuery({
    queryKey: ['pals', { page, q: debouncedSearch, status: statusFilter, refreshKey }],
    queryFn: () =>
      palsApi.getPalsList({
        limit: pageSize,
        offset: (page - 1) * pageSize,
        q: debouncedSearch,
        status: statusFilter,
      }),
    placeholderData: (previous) => previous,
  });

  const rebuildMutation = useMutation({
    mutationFn: saveIndexApi.rebuild,
    onSuccess: () => {
      setNotice(t('pals.saveIndexRebuildStarted'));
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ['pals'] });
    },
    onError: (rebuildError) => {
      setNotice(null);
      setActionError(getErrorMessage(rebuildError));
    },
  });

  const pals = palsQuery.data?.items ?? [];
  const indexStatus = palsQuery.data?.status ?? null;
  const summary = palsQuery.data?.summary;
  const loading = palsQuery.isLoading;
  const error = actionError || (palsQuery.error ? getErrorMessage(palsQuery.error) : null);
  const totalItems = summary?.total ?? pals.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));

  const unsupported = async (promise: Promise<{ message: string }>) => {
    const result = await promise;
    setNotice(result.message);
  };

  const headers = [
    { key: 'name', label: t('pals.palRarity') },
    { key: 'level', label: t('pals.level') },
    { key: 'health', label: t('pals.health') },
    { key: 'suitability', label: t('pals.workSuitability') },
    { key: 'owner', label: t('pals.owner') },
    { key: 'status', label: t('pals.status') },
    { key: 'actions', label: t('pals.actions'), align: 'center' as const },
  ];

  return (
    <div className="flex flex-col gap-6 p-4 sm:p-6 lg:p-8">
      <SaveDataTabs />
      {notice && (
        <div className="rounded-2xl border border-amber-100 bg-amber-50 px-5 py-3 text-xs font-semibold text-amber-800">
          <AlertCircle className="mr-2 inline" size={14} />
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-2xl border border-rose-100 bg-rose-50 px-5 py-3 text-xs font-semibold text-rose-700">
          <AlertCircle className="mr-2 inline" size={14} />
          {error}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Summary label={t('pals.allPals')} value={pals.length} tone="emerald" />
        <Summary label={t('pals.working')} value={pals.filter((pal) => pal.status === 'Working').length} tone="sky" />
        <Summary label={t('pals.injured')} value={pals.filter((pal) => pal.status === 'Injured').length} tone="amber" />
        <Summary label={t('pals.dead')} value={pals.filter((pal) => pal.status === 'Dead').length} tone="rose" />
      </div>

      <SaveIndexStatusBar
        status={indexStatus}
        loading={palsQuery.isFetching}
        rebuilding={rebuildMutation.isPending}
        onRefresh={() => void palsQuery.refetch()}
        onRebuild={() => rebuildMutation.mutate()}
      />

      <section className="rounded-3xl border border-slate-100 bg-white p-4 shadow-[0_2px_12px_-3px_rgba(15,23,42,0.02)] sm:p-6">
        {loading && pals.length === 0 ? (
          <div className="py-12 text-center text-xs font-semibold text-slate-400">
            <RefreshCw className="mr-2 inline animate-spin text-sky-500" size={14} />
            {t('pals.loadingPalData')}
          </div>
        ) : (
          <DataTable
            headers={headers}
            data={pals}
            searchText={searchText}
            onSearchChange={setSearchText}
            searchPlaceholder={t('pals.searchByPalNameOr')}
            tabs={[
              { id: 'all', label: t('pals.all') },
              { id: 'working', label: t('pals.working') },
              { id: 'battling', label: t('pals.battling') },
              { id: 'injured', label: t('pals.injured') },
              { id: 'dead', label: t('pals.dead') },
            ]}
            activeTab={activeFilterTab}
            onTabChange={setActiveFilterTab}
            pagination={{
              currentPage: page,
              totalPages,
              totalItems,
              itemsPerPage: pageSize,
              onPageChange: setPage,
            }}
            virtualized
            emptyText={error ? t('pals.theBackendOrEndpointIs') : t('pals.noPals')}
            renderCard={(pal) => (
              <PalCard
                key={pal.id}
                pal={pal}
                onHeal={() => unsupported(palsApi.heal(pal.id))}
                onDelete={() => unsupported(palsApi.delete(pal.id))}
              />
            )}
            renderRow={(pal) => {
              const hpPercent = Math.min(100, Math.max(0, (pal.health / Math.max(1, pal.max_health)) * 100));
              return (
                <tr key={pal.id} className="hover:bg-slate-50/50">
                  <td className="px-6 py-4">
                    <PalIdentity pal={pal} />
                  </td>
                  <td className="px-6 py-4 text-xs font-bold text-slate-600">Lv.{pal.level}</td>
                  <td className="px-6 py-4">
                    <HealthBar pal={pal} hpPercent={hpPercent} />
                  </td>
                  <td className="px-6 py-4">
                    <Suitability pal={pal} />
                  </td>
                  <td className="px-6 py-4">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-bold text-slate-600">{pal.owner_nickname}</p>
                      <p className="truncate font-mono text-[9px] text-slate-400">{pal.owner_steam_id}</p>
                    </div>
                  </td>
                  <td className="px-6 py-4">
                    <StatusBadge status={pal.status} />
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => unsupported(palsApi.heal(pal.id))}
                        className="rounded-lg border border-slate-200 p-2 text-slate-500 hover:bg-slate-50"
                        aria-label={t('pals.healPal')}
                      >
                        <HeartPulse size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={() => unsupported(palsApi.delete(pal.id))}
                        className="rounded-lg border border-rose-200 p-2 text-rose-500 hover:bg-rose-50"
                        aria-label={t('pals.releasePal')}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            }}
          />
        )}
      </section>
    </div>
  );
};

const Summary: React.FC<{ label: string; value: number; tone: 'emerald' | 'sky' | 'amber' | 'rose' }> = ({
  label,
  value,
  tone,
}) => {
  const dot = {
    emerald: 'bg-emerald-500',
    sky: 'bg-sky-500',
    amber: 'bg-amber-500',
    rose: 'bg-rose-500',
  }[tone];
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-slate-100 bg-white px-4 py-3 shadow-sm">
      <span className={`h-2.5 w-2.5 rounded-full ${dot}`} />
      <span className="text-xs font-semibold text-slate-500">
        {label}: {value}
      </span>
    </div>
  );
};

const PalIdentity: React.FC<{ pal: Pal }> = ({ pal }) => {
  const { t, locale } = useI18n();
  const rarityKey = rarityKeys[pal.rarity];
  const rarity = locale === 'zh-CN' && pal.rarity_name ? pal.rarity_name : rarityKey ? t(rarityKey) : pal.rarity;
  return (
  <div className="flex min-w-0 items-center gap-3" title={pal.character_id}>
    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-slate-200/50 bg-slate-100 text-xs font-semibold text-slate-600">
      {pal.name.charAt(0)}
    </div>
    <div className="min-w-0">
      <p className="truncate text-xs font-bold text-slate-700">{pal.name}</p>
      <span className="mt-1 inline-flex rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[9px] font-bold text-slate-500">
        {pal.nickname && pal.species_name ? `${pal.species_name} · ` : ''}
        {rarity}
      </span>
    </div>
  </div>
  );
};

const HealthBar: React.FC<{ pal: Pal; hpPercent: number }> = ({ pal, hpPercent }) => (
  <div className="flex w-32 max-w-full flex-col gap-1.5">
    <div className="flex justify-between text-[10px] font-bold text-slate-500">
      <span>
        {pal.health} / {pal.max_health}
      </span>
      <span>{hpPercent.toFixed(0)}%</span>
    </div>
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
      <div
        style={{ width: `${hpPercent}%` }}
        className={`h-full rounded-full ${pal.status === 'Dead' ? 'bg-slate-300' : hpPercent < 30 ? 'bg-rose-500' : hpPercent < 60 ? 'bg-amber-500' : 'bg-emerald-500'}`}
      />
    </div>
  </div>
);

const Suitability: React.FC<{ pal: Pal }> = ({ pal }) => {
  const { t } = useI18n();
  return (
  <div className="flex max-w-[220px] flex-wrap gap-1">
    {pal.work_suitability.map((work) => (
      <span
        key={`${work.type}-${work.level}`}
        className="inline-flex items-center gap-0.5 rounded-lg border border-slate-200/50 bg-slate-50 px-1.5 py-0.5 text-[9px] font-semibold text-slate-500"
      >
        <Hammer size={8} />
        {workSuitabilityLabel(work.type, t)} Lv.{work.level}
      </span>
    ))}
  </div>
  );
};

const PalCard: React.FC<{ pal: Pal; onHeal: () => void; onDelete: () => void }> = ({ pal, onHeal, onDelete }) => {
  const { t } = useI18n();
  const hpPercent = Math.min(100, Math.max(0, (pal.health / Math.max(1, pal.max_health)) * 100));
  return (
    <div className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <PalIdentity pal={pal} />
        <StatusBadge status={pal.status} />
      </div>
      <div className="mt-4">
        <HealthBar pal={pal} hpPercent={hpPercent} />
      </div>
      <div className="mt-4">
        <Suitability pal={pal} />
      </div>
      <p className="mt-3 truncate text-[11px] font-semibold text-slate-500">{t('pals.owner2')}{pal.owner_nickname}</p>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button type="button" onClick={onHeal} className="rounded-xl border border-slate-200 py-2 text-xs font-bold text-slate-600">
          {t('pals.heal')}
        </button>
        <button type="button" onClick={onDelete} className="rounded-xl border border-rose-200 py-2 text-xs font-bold text-rose-600">
          {t('pals.release')}
        </button>
      </div>
    </div>
  );
};
