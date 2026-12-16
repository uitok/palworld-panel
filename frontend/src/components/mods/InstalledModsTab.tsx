import { Power, RefreshCw, Trash2 } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import type { ModItem, PalDefenderStatus, WorkshopItem } from '../../types';
import { useI18n, type Translator } from '../../i18n';
import { DataTable } from '../ui/DataTable';
import { StatusBadge } from '../ui/StatusBadge';
import { WorkshopPreviewImage } from './WorkshopPreviewImage';

interface InstalledModsTabProps {
  active: boolean;
  mods: ModItem[];
  securityStatus: PalDefenderStatus | null;
  loading: boolean;
  storeStatusByWorkshopID: ReadonlyMap<string, WorkshopItem>;
  installWorkshop: (itemID: string, enable: boolean) => Promise<void>;
  toggleMod: (mod: ModItem) => Promise<void>;
  deleteMod: (mod: ModItem) => Promise<void>;
}

const headers = (t: Translator) => ([
  { key: 'name', label: 'Mod' },
  { key: 'package', label: 'PackageName' },
  { key: 'source', label: t('modsComponents.source') },
  { key: 'status', label: t('modsComponents.status') },
  { key: 'updated', label: t('modsComponents.updated') },
  { key: 'actions', label: t('modsComponents.actions'), align: 'center' as const },
]);

export function InstalledModsTab({
  active, mods, securityStatus, loading, storeStatusByWorkshopID, installWorkshop, toggleMod, deleteMod,
}: InstalledModsTabProps) {
  const { t } = useI18n();
  const [installedSearch, setInstalledSearch] = useState('');
  const filteredInstalled = useMemo(() => {
    const keyword = installedSearch.trim().toLowerCase();
    if (!keyword) return mods;
    return mods.filter(
      (mod) =>
        mod.name.toLowerCase().includes(keyword) ||
        mod.package_name.toLowerCase().includes(keyword) ||
        mod.id.toLowerCase().includes(keyword) ||
        String(mod.workshop_id || '').toLowerCase().includes(keyword),
    );
  }, [mods, installedSearch]);

  if (!active) return null;

  return (
    <section className="rounded-lg border border-slate-100 bg-white p-4 sm:p-6">
      <InstalledRuntimeComponents status={securityStatus} loading={loading} />
      {loading ? (
        <div className="py-12 text-center text-xs font-semibold text-slate-400">
          <RefreshCw className="mr-2 inline animate-spin text-sky-500" size={14} />
          {t('mods.loadingInstalled')}
        </div>
      ) : (
        <DataTable
          title={t('mods.installedTitle', { count: mods.length })}
          headers={headers(t)}
          data={filteredInstalled}
          searchText={installedSearch}
          onSearchChange={setInstalledSearch}
          searchPlaceholder={t('modsComponents.installedSearch')}
          emptyText={t('modsComponents.noMods')}
          renderCard={(mod) => {
            const status = storeStatusByWorkshopID.get(mod.workshop_id || mod.id);
            return (
              <ModCard
                key={mod.id}
                mod={mod}
                updateAvailable={Boolean(status?.update_available)}
                onToggle={() => toggleMod(mod)}
                onDelete={() => deleteMod(mod)}
                onUpdate={() => installWorkshop(mod.workshop_id || mod.id, mod.enabled)}
              />
            );
          }}
          renderRow={(mod) => {
            const status = storeStatusByWorkshopID.get(mod.workshop_id || mod.id);
            const updateAvailable = Boolean(status?.update_available);
            return (
              <tr key={mod.id} className="hover:bg-slate-50/50">
                <td className="px-6 py-4">
                  <div className="flex items-center gap-3">
                    <ModPreview mod={mod} />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-bold text-slate-700">{mod.name}</p>
                      <p className="truncate font-mono text-[10px] text-slate-400">{mod.workshop_id || mod.id}</p>
                    </div>
                  </div>
                </td>
                <td className="px-6 py-4 text-xs font-semibold text-slate-600">{mod.package_name || '-'}</td>
                <td className="px-6 py-4 text-xs font-semibold text-slate-500">{mod.source === 'workshop' ? 'Workshop' : 'Upload'}</td>
                <td className="px-6 py-4">
                  <StatusBadge status={mod.enabled ? 'enabled' : 'disabled'} />
                </td>
                <td className="px-6 py-4">
                  {updateAvailable ? <StatusBadge status="updating" customText={t('modsComponents.updateAvailable')} /> : <span className="text-xs font-medium text-slate-400">-</span>}
                </td>
                <td className="px-6 py-4 text-center">
                  <div className="flex justify-center gap-2">
                    {mod.source === 'workshop' && (
                      <button
                        type="button"
                        onClick={() => installWorkshop(mod.workshop_id || mod.id, mod.enabled)}
                        className="rounded-lg border border-slate-200 p-2 text-slate-500 hover:bg-slate-50"
                        aria-label={t('modsComponents.reinstallOrUpdate')}
                      >
                        <RefreshCw size={14} />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => toggleMod(mod)}
                      className="rounded-lg border border-slate-200 p-2 text-slate-500 hover:bg-slate-50"
                      aria-label={t('modsComponents.toggleMod')}
                    >
                      <Power size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteMod(mod)}
                      className="rounded-lg border border-rose-200 p-2 text-rose-500 hover:bg-rose-50"
                      aria-label={t('modsComponents.deleteMod')}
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
  );
}

const InstalledRuntimeComponents: React.FC<{
  status: PalDefenderStatus | null;
  loading: boolean;
}> = ({ status, loading }) => {
  const { t } = useI18n();
  const components = [
    {
      name: 'UE4SS',
      installed: Boolean(status?.ue4ss.installed),
      version: status?.ue4ss.version,
      loadVerified: Boolean(status?.ue4ss.load_verified),
      detail: status?.ue4ss.message,
    },
    {
      name: 'PalDefender',
      installed: Boolean(status?.installed),
      version: status?.version,
      loadVerified: Boolean(status?.load_verified),
      detail: status?.needs_first_start ? t('modsComponents.runtimeFirstStart') : undefined,
    },
  ];

  return (
    <div className="mb-5 border-b border-slate-100 pb-5">
      <div className="mb-3 flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-[15px] font-bold text-slate-800">{t('modsComponents.runtimeComponents')}</h2>
          <p className="mt-1 text-[11px] font-semibold text-slate-500">
            {t('modsComponents.runtimeDetection')}
          </p>
        </div>
        <span className="text-[10px] font-semibold text-slate-400">{t('modsComponents.runtimeOtherMods')}</span>
      </div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {components.map((component) => (
          <div key={component.name} className="rounded-lg border border-slate-200 bg-slate-50/70 p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-800">{component.name}</p>
                <p className="mt-1 truncate font-mono text-[10px] text-slate-400">
                  {loading ? t('modsComponents.runtimeDetecting') : component.version || t('modsComponents.runtimeNoVersion')}
                </p>
              </div>
              <StatusBadge
                status={loading ? 'running_job' : component.installed ? 'success' : 'missing'}
                customText={loading ? t('modsComponents.detecting') : component.installed ? t('modsComponents.installed') : t('modsComponents.notInstalled')}
              />
            </div>
            {!loading && component.installed && (
              <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] font-semibold text-slate-600">
                <StatusBadge
                  status={component.loadVerified ? 'success' : 'waiting'}
                  customText={component.loadVerified ? t('modsComponents.startupVerified') : t('modsComponents.startupUnverified')}
                />
                {component.detail && <span className="min-w-0 break-words">{component.detail}</span>}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};

const ModCard: React.FC<{
  mod: ModItem;
  updateAvailable: boolean;
  onToggle: () => void;
  onDelete: () => void;
  onUpdate: () => void;
}> = ({ mod, updateAvailable, onToggle, onDelete, onUpdate }) => {
  const { t } = useI18n();
  return (
  <div className="rounded-lg border border-slate-100 bg-white p-4 shadow-sm">
    <div className="flex items-start justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <ModPreview mod={mod} />
        <div className="min-w-0">
          <p className="truncate text-sm font-bold text-slate-800">{mod.name}</p>
          <p className="mt-1 truncate font-mono text-[11px] text-slate-400">{mod.package_name || mod.workshop_id || mod.id}</p>
        </div>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        <StatusBadge status={mod.enabled ? 'enabled' : 'disabled'} />
        {updateAvailable && <StatusBadge status="updating" customText={t('modsComponents.updateAvailable')} />}
      </div>
    </div>
    <div className="mt-4 grid grid-cols-3 gap-2">
      {mod.source === 'workshop' ? (
        <button type="button" onClick={onUpdate} className="rounded-lg border border-slate-200 py-2 text-xs font-bold text-slate-600">
          {t('modsComponents.updated')}
        </button>
      ) : (
        <span className="rounded-lg border border-slate-100 py-2 text-center text-xs font-bold text-slate-300">-</span>
      )}
      <button type="button" onClick={onToggle} className="rounded-lg border border-slate-200 py-2 text-xs font-bold text-slate-600">
        {mod.enabled ? t('modsComponents.disable') : t('modsComponents.enable')}
      </button>
      <button type="button" onClick={onDelete} className="rounded-lg border border-rose-200 py-2 text-xs font-bold text-rose-600">
        {t('modsComponents.delete')}
      </button>
    </div>
  </div>
);
};

const ModPreview: React.FC<{ mod: ModItem }> = ({ mod }) => (
  <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-slate-100 text-slate-400">
    <WorkshopPreviewImage src={mod.preview_url} className="h-full w-full object-cover" iconSize={16} />
  </div>
);
