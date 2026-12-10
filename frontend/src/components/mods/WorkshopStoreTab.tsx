import { FileArchive, Info, LogIn, RefreshCw, Search, SlidersHorizontal } from 'lucide-react';
import React from 'react';
import type { WorkshopItem } from '../../types';
import { useI18n, type TranslationKey } from '../../i18n';
import { StatusBadge } from '../ui/StatusBadge';
import { WorkshopAuthModal } from './WorkshopAuthModal';
import { TagList, WorkshopDrawer } from './WorkshopDrawer';
import { formatNumber, formatWorkshopBytes } from './workshopFormat';
import { localizeSteamAuthMessage } from './steamAuthMessage';
import type { useWorkshopStore } from './useWorkshopStore';

const sortOptions = [
  { id: 'popular', labelKey: 'mods.popular' as TranslationKey },
  { id: 'trend', labelKey: 'mods.trending' as TranslationKey },
  { id: 'new', labelKey: 'mods.new' as TranslationKey },
  { id: 'updated', labelKey: 'mods.updated' as TranslationKey },
];

interface WorkshopStoreTabProps {
  active: boolean;
  canAuthenticateSteam: boolean;
  canTranslate: boolean;
  store: ReturnType<typeof useWorkshopStore>;
}

export function WorkshopStoreTab({ active, canAuthenticateSteam, canTranslate, store }: WorkshopStoreTabProps) {
  const { t } = useI18n();
  const {
    workshopAuth, workshopAuthLoading, workshopAuthError, setWorkshopLoginOpen, storeQuery, setStoreQuery,
    tagText, setTagText, loadStore, storeLoading, storeSort, setStoreSort, storeError, storeItems,
    openWorkshopDetail, installWorkshop, storeNextCursor, storeTotal, selectedWorkshop, detailLoading,
    translationLoading, translationError, setSelectedWorkshop, translateSelectedWorkshop,
    workshopLoginOpen, setWorkshopAuth, setWorkshopAuthError, workshopAuthVerified,
  } = store;

  return (
    <>
      {active && (
        <section className="flex flex-col gap-4">
          <div className={`flex flex-col gap-3 rounded-lg border px-4 py-3 sm:flex-row sm:items-center sm:justify-between ${workshopAuth?.logged_in || workshopAuth?.password_configured ? 'border-emerald-100 bg-emerald-50' : 'border-amber-100 bg-amber-50'}`}>
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-800">
                {workshopAuthLoading
                  ? t('modsComponents.loadingSteamSettings')
                  : workshopAuth?.logged_in || workshopAuth?.password_configured
                    ? t('modsComponents.workshopAccount', { value1: workshopAuth.account_name || t('modsComponents.configured') })
                    : t('modsComponents.workshopCredentialsHelp')}
              </p>
              {(workshopAuthError || workshopAuth?.message) && (
                <p className="mt-1 text-[11px] font-semibold leading-5 text-slate-600">{localizeSteamAuthMessage(workshopAuthError || workshopAuth?.message, t)}</p>
              )}
            </div>
            {canAuthenticateSteam && (workshopAuth?.supported !== false || workshopAuth?.qr_supported) && (
              <button type="button" onClick={() => setWorkshopLoginOpen(true)} className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-bold text-white hover:bg-slate-800">
                <LogIn size={14} />
                {workshopAuth?.logged_in || workshopAuth?.password_configured ? t('modsComponents.manageSteamCredentials') : t('modsComponents.configureSteamLogin')}
              </button>
            )}
          </div>
          <div className="rounded-lg border border-slate-100 bg-white p-4">
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_220px_auto]">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
                <input
                  type="search"
                  value={storeQuery}
                  onChange={(event) => setStoreQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') void loadStore(true);
                  }}
                  placeholder={t('mods.searchWorkshop')}
                  className="w-full rounded-lg border border-slate-200 py-2.5 pl-9 pr-3 text-xs font-semibold text-slate-700 focus:border-sky-500 focus:outline-none disabled:bg-slate-50 disabled:text-slate-400"
                />
              </div>
              <div className="relative">
                <SlidersHorizontal className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
                <input
                  type="text"
                  value={tagText}
                  onChange={(event) => setTagText(event.target.value)}
                  placeholder={t('mods.tags')}
                  className="w-full rounded-lg border border-slate-200 py-2.5 pl-9 pr-3 text-xs font-semibold text-slate-700 focus:border-sky-500 focus:outline-none disabled:bg-slate-50 disabled:text-slate-400"
                />
              </div>
              <button
                type="button"
                onClick={() => loadStore(true)}
                disabled={storeLoading}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                <Search size={14} />
                {t('mods.search')}
              </button>
            </div>
            <div className="mt-3 flex max-w-full items-center gap-2 overflow-x-auto">
              {sortOptions.map((option) => {
                const active = storeSort === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => {
                      setStoreSort(option.id);
                      void loadStore(true, { sort: option.id });
                    }}
                    className={`shrink-0 rounded-md border px-3 py-1.5 text-[11px] font-bold disabled:opacity-50 ${
                      active ? 'border-sky-200 bg-sky-50 text-sky-700' : 'border-slate-200 text-slate-500 hover:bg-slate-50'
                    }`}
                  >
                    {t(option.labelKey)}
                  </button>
                );
              })}
            </div>
          </div>

          {storeError && <div className="rounded-lg border border-rose-100 bg-rose-50 px-5 py-4 text-xs font-bold text-rose-700">{storeError}</div>}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {storeItems.map((item) => (
              <WorkshopCard
                key={item.id}
                item={item}
                onDetail={() => openWorkshopDetail(item)}
                onInstall={() => installWorkshop(item.id, false)}
                onInstallEnabled={() => installWorkshop(item.id, true)}
              />
            ))}
          </div>

          {storeLoading && (
            <div className="py-10 text-center text-xs font-semibold text-slate-400">
              <RefreshCw className="mr-2 inline animate-spin text-sky-500" size={14} />
              {t('mods.loadingWorkshop')}
            </div>
          )}
          {!storeLoading && !storeError && storeItems.length === 0 && (
            <div className="rounded-lg border border-dashed border-slate-200 bg-white px-4 py-12 text-center text-xs font-semibold text-slate-400">
              {t('mods.noMatches')}
            </div>
          )}
          {storeNextCursor && (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => loadStore(false)}
                disabled={storeLoading}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
              >
                {t('mods.loadMore')}{storeTotal > 0 ? ` (${storeItems.length}/${storeTotal})` : ''}
              </button>
            </div>
          )}
        </section>
      )}
      {selectedWorkshop && (
        <WorkshopDrawer
          item={selectedWorkshop}
          loading={detailLoading}
          translationLoading={translationLoading}
          translationError={translationError}
          canTranslate={canTranslate}
          onClose={() => setSelectedWorkshop(null)}
          onTranslate={translateSelectedWorkshop}
          onInstall={() => installWorkshop(selectedWorkshop.id, false)}
          onInstallEnabled={() => installWorkshop(selectedWorkshop.id, true)}
        />
      )}
      {workshopLoginOpen && (
        <WorkshopAuthModal
          status={workshopAuth}
          initialError={workshopAuthError}
          canAuthenticate={canAuthenticateSteam}
          onClose={() => setWorkshopLoginOpen(false)}
          onStatusChange={(status) => {
            setWorkshopAuth(status);
            setWorkshopAuthError(null);
          }}
          onVerified={workshopAuthVerified}
        />
      )}
    </>
  );
}

const WorkshopCard: React.FC<{
  item: WorkshopItem;
  onDetail: () => void;
  onInstall: () => void;
  onInstallEnabled: () => void;
}> = ({ item, onDetail, onInstall, onInstallEnabled }) => {
  const { locale, t } = useI18n();
  return (
  <article className="flex min-h-[360px] flex-col overflow-hidden rounded-lg border border-slate-100 bg-white shadow-sm">
    <div className="aspect-[16/9] bg-slate-100">
      {item.preview_url ? (
        <img src={item.preview_url} alt="" className="h-full w-full object-cover" loading="lazy" />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-slate-300">
          <FileArchive size={36} />
        </div>
      )}
    </div>
    <div className="flex flex-1 flex-col gap-3 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="line-clamp-2 text-sm font-bold text-slate-800">{item.title}</h3>
          <p className="mt-1 font-mono text-[10px] text-slate-400">{item.id}</p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          {item.installed && <StatusBadge status="installed" />}
          {item.enabled && <StatusBadge status="enabled" />}
          {item.update_available && <StatusBadge status="updating" customText={t('modsComponents.updateAvailable')} />}
        </div>
      </div>
      <p className="line-clamp-3 min-h-[48px] text-xs font-medium leading-4 text-slate-500">{item.summary || '-'}</p>
      <TagList tags={item.tags} />
      <div className="mt-auto flex items-center justify-between gap-3 text-[11px] font-semibold text-slate-400">
        <span>{formatWorkshopBytes(item.file_size)}</span>
        <span>{t('modsComponents.subscriptionCount', { count: formatNumber(item.subscriptions, locale) })}</span>
      </div>
      <div className="grid grid-cols-[auto_1fr_1fr] gap-2">
        <button type="button" onClick={onDetail} className="rounded-lg border border-slate-200 p-2 text-slate-500 hover:bg-slate-50" aria-label={t('modsComponents.viewDetails')}>
          <Info size={14} />
        </button>
        <button type="button" onClick={onInstall} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50">
          {item.installed ? t('modsComponents.reinstall') : t('modsComponents.install')}
        </button>
        <button type="button" onClick={onInstallEnabled} className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-bold text-white hover:bg-slate-800">
          {t('modsComponents.installAndEnable')}
        </button>
      </div>
    </div>
  </article>
);
};
