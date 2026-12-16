import { useI18n } from '../../i18n';
import { CheckCircle2, ExternalLink, Languages, PackageCheck, RefreshCw, X } from 'lucide-react';
import React, { useEffect, useId, useState } from 'react';
import type { WorkshopItem } from '../../types';
import { ModalPortal } from '../ui/ModalPortal';
import { StatusBadge } from '../ui/StatusBadge';
import { useModalFocus } from '../ui/useModalFocus';
import { formatNumber, formatSteamTime, formatWorkshopBytes } from './workshopFormat';
import { WorkshopPreviewImage } from './WorkshopPreviewImage';

export const WorkshopDrawer: React.FC<{
  item: WorkshopItem;
  loading: boolean;
  translationLoading: boolean;
  translationError: string | null;
  canTranslate: boolean;
  onClose: () => void;
  onTranslate: (force: boolean) => Promise<void>;
  onInstall: () => void;
  onInstallEnabled: () => void;
}> = ({ item, loading, translationLoading, translationError, canTranslate, onClose, onTranslate, onInstall, onInstallEnabled }) => {
  const { locale, t } = useI18n();
  const titleID = useId();
  const dialog = useModalFocus(onClose);
  const [descriptionView, setDescriptionView] = useState<'original' | 'zh-CN'>(item.translation ? 'zh-CN' : 'original');

  useEffect(() => {
    if (item.translation) setDescriptionView('zh-CN');
  }, [item.translation]);

  return (
    <ModalPortal>
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40">
    <aside ref={dialog} role="dialog" aria-modal="true" aria-labelledby={titleID} tabIndex={-1} className="flex h-full w-full max-w-xl flex-col overflow-y-auto bg-white shadow-xl">
      <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
        <div className="min-w-0">
          <h2 id={titleID} className="truncate text-base font-bold text-slate-900">{item.title}</h2>
          <p className="font-mono text-[11px] font-semibold text-slate-400">{item.id}</p>
        </div>
        <button type="button" onClick={onClose} className="rounded-lg border border-slate-200 p-2 text-slate-500 hover:bg-slate-50" aria-label={t('modsComponents.close')}>
          <X size={16} />
        </button>
      </div>
      {item.preview_url && (
        <div className="aspect-[16/9] w-full shrink-0 bg-slate-100">
          <WorkshopPreviewImage src={item.preview_url} className="h-full w-full object-cover" iconSize={40} />
        </div>
      )}
      <div className="flex flex-col gap-5 p-5">
        {loading && (
          <div className="text-xs font-semibold text-slate-400">
            <RefreshCw className="mr-2 inline animate-spin text-sky-500" size={14} />
            {t('modsComponents.loadingDetails')}
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {item.installed && <StatusBadge status="installed" />}
          {item.enabled && <StatusBadge status="enabled" />}
          {item.update_available && <StatusBadge status="updating" customText={t('modsComponents.updateAvailable')} />}
        </div>
        <div>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            {item.translation ? (
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1">
                <button type="button" onClick={() => setDescriptionView('original')} className={`rounded-md px-3 py-1.5 text-[11px] font-bold ${descriptionView === 'original' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-400'}`}>{t('modsComponents.originalText')}</button>
                <button type="button" onClick={() => setDescriptionView('zh-CN')} className={`rounded-md px-3 py-1.5 text-[11px] font-bold ${descriptionView === 'zh-CN' ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-400'}`}>{t('modsComponents.chineseTranslation')}</button>
              </div>
            ) : <span />}
            {canTranslate && (
              <button
                type="button"
                onClick={() => void onTranslate(Boolean(item.translation))}
                disabled={translationLoading || loading}
                className="inline-flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-700 hover:bg-emerald-100 disabled:opacity-40"
              >
                {translationLoading ? <RefreshCw className="animate-spin" size={14} /> : <Languages size={14} />}
                {item.translation ? t('modsComponents.translateAgain') : t('modsComponents.translateToChinese')}
              </button>
            )}
          </div>
          <p className="whitespace-pre-wrap break-words text-sm leading-6 text-slate-600">
            {descriptionView === 'zh-CN' && item.translation ? item.translation.text : item.summary || '-'}
          </p>
          {item.translation && descriptionView === 'zh-CN' && (
            <p className="mt-3 text-[10px] font-semibold text-slate-400">
              {item.translation.model || t('modsComponents.unknownModel')} · {item.translation.generated_at ? new Date(item.translation.generated_at).toLocaleString(locale) : '-'}{item.translation.cached ? t('modsComponents.cached') : ''}
            </p>
          )}
          {translationError && <p className="mt-3 rounded-lg border border-rose-100 bg-rose-50 px-3 py-2 text-[11px] font-semibold text-rose-700">{translationError}</p>}
        </div>
        <TagList tags={item.tags} />
        <div className="grid grid-cols-2 gap-3 text-xs font-semibold text-slate-500">
          <InfoTile label={t('modsComponents.fileSize')} value={formatWorkshopBytes(item.file_size)} />
          <InfoTile label={t('modsComponents.subscriptions')} value={formatNumber(item.subscriptions, locale)} />
          <InfoTile label={t('modsComponents.created')} value={formatSteamTime(item.time_created, locale)} />
          <InfoTile label={t('modsComponents.updated')} value={formatSteamTime(item.time_updated, locale)} />
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[auto_1fr_1fr]">
          <a
            href={item.steam_url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50"
          >
            <ExternalLink size={14} />
            Steam
          </a>
          <button type="button" onClick={onInstall} className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50">
            <PackageCheck size={14} />
            {item.installed ? t('modsComponents.reinstall') : t('modsComponents.install')}
          </button>
          <button type="button" onClick={onInstallEnabled} className="inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800">
            <CheckCircle2 size={14} />
            {t('modsComponents.installAndEnable')}
          </button>
        </div>
      </div>
    </aside>
  </div>
  </ModalPortal>
  );
};

export const TagList: React.FC<{ tags: string[] }> = ({ tags }) => {
  if (tags.length === 0) {
    return <div className="min-h-[24px]" />;
  }
  return (
    <div className="flex min-h-[24px] flex-wrap gap-1.5">
      {tags.slice(0, 4).map((tag) => (
        <span key={tag} className="rounded-md border border-slate-100 bg-slate-50 px-2 py-0.5 text-[10px] font-bold text-slate-500">
          {tag}
        </span>
      ))}
    </div>
  );
};

const InfoTile: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
    <p className="text-[10px] font-bold uppercase text-slate-400">{label}</p>
    <p className="mt-1 truncate text-xs font-bold text-slate-700">{value}</p>
  </div>
);
