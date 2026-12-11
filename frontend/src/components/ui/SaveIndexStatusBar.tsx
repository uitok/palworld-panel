import React from 'react';
import { AlertCircle, ChevronDown, Database, RefreshCw, RotateCcw } from 'lucide-react';
import type { SaveIndexStatus } from '../../types';
import { useI18n, type Locale, type TranslationKey, type Translator } from '../../i18n';
import { useEventStream } from '../../hooks/useEventStream';

interface SaveIndexStatusBarProps {
  status: (SaveIndexStatus & { rebuilding?: boolean }) | null;
  loading?: boolean;
  rebuilding?: boolean;
  onRefresh: () => void | Promise<unknown>;
  onRebuild: () => void;
}

const stateText: Partial<Record<string, TranslationKey>> = {
  disabled: 'saveIndex.state.disabled',
  missing: 'saveIndex.state.missing',
  not_indexed: 'saveIndex.state.not_indexed',
  ready: 'saveIndex.state.ready',
  stale: 'saveIndex.state.stale',
  error: 'saveIndex.state.error',
};

const errorCodeHint: Partial<Record<string, TranslationKey>> = {
  save_indexer_unavailable: 'saveIndex.error.save_indexer_unavailable',
  save_index_timeout: 'saveIndex.error.save_index_timeout',
  parser_incompatible: 'saveIndex.error.parser_incompatible',
  level_sav_not_found: 'saveIndex.error.level_sav_not_found',
  save_path_not_found: 'saveIndex.error.save_path_not_found',
  index_failed: 'saveIndex.error.index_failed',
};

const formatTimestamp = (locale: Locale, value?: string) => {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(locale, { hour12: false });
};

const warningLabel = (warnings: string[], t: Translator) => {
  const playerWarnings = warnings.filter((warning) => warning.startsWith('player save warning:')).length;
  const otherWarnings = warnings.length - playerWarnings;
  const parts = [
    playerWarnings > 0 ? t('saveIndex.playerWarnings', { count: playerWarnings }) : '',
    otherWarnings > 0 ? t('saveIndex.otherWarnings', { count: otherWarnings }) : '',
  ].filter(Boolean);
  return parts.join(t('saveIndex.warningSeparator')) || t('saveIndex.warningCount', { count: warnings.length });
};

const SaveIndexAutoRefresh: React.FC<{ onRefresh: () => void | Promise<unknown> }> = ({ onRefresh }) => {
  useEventStream({
    topics: ['save.index'],
    onRefresh,
  });
  return null;
};

export const SaveIndexStatusBar: React.FC<SaveIndexStatusBarProps> = ({
  status,
  loading = false,
  rebuilding = false,
  onRefresh,
  onRebuild,
}) => {
  const { t, locale } = useI18n();
  const rawState = status?.state || 'disabled';
  const state = rawState === 'error' && status?.stale ? 'stale' : rawState;
  const isRebuilding = rebuilding || Boolean(status?.rebuilding);
  const hasError = Boolean(status?.error || status?.error_code);
  const syncing = isRebuilding || Boolean(status?.stale && !hasError);
  const showError = hasError && !syncing;
  const oodleUnavailable = status?.oodle_available === false;
  const shouldListenSaveIndex = Boolean(status?.enabled && status.stale);
  const tone = showError
    ? 'border-amber-200/80 bg-amber-50 text-amber-900'
    : syncing
      ? 'border-sky-200/80 bg-sky-50 text-sky-800'
      : state === 'ready'
        ? 'border-emerald-200/80 bg-emerald-50 text-emerald-800'
        : 'border-slate-200/80 bg-slate-50 text-slate-700';
  const counts = status?.counts;
  const warnings = status?.warnings ?? [];
  const errorKey = status?.error_code ? errorCodeHint[status.error_code] : undefined;
  const stateKey = stateText[state];
  const errorCodeText = errorKey ? t(errorKey) : '';
  const errorText = errorCodeText || status?.error || status?.error_code || '';
  const details = [
    status?.updated_at ? t('saveIndex.updated', { date: formatTimestamp(locale, status.updated_at) }) : '',
    status?.parser ? t('saveIndex.parser', { parser: status.parser }) : '',
    counts ? t('saveIndex.counts', { ...counts }) : '',
  ].filter(Boolean).join(' · ');

  return (
    <div className={`rounded-xl border px-3 py-2.5 text-sm font-semibold ${tone}`}>
      {shouldListenSaveIndex && <SaveIndexAutoRefresh onRefresh={onRefresh} />}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/60">
            {syncing ? <RefreshCw size={15} className="motion-safe:animate-spin" /> : showError ? <AlertCircle size={15} /> : <Database size={15} />}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span role="status">{syncing ? t('saveIndex.syncingInBackground') : stateKey ? t(stateKey) : state}</span>
              {warnings.length > 0 && <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${showError ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-700'}`}>{warningLabel(warnings, t)}</span>}
            </div>
            {details && <p className="mt-0.5 truncate text-[11px] font-medium opacity-75" title={details}>{details}</p>}
            {showError && errorText && (
              <p className="mt-1 max-h-16 overflow-hidden text-[11px] font-semibold leading-5 text-rose-700" title={errorText}>
                {t('saveIndex.errorMessage', { message: errorText })}
                {status?.error_code && <span className="ml-1 rounded bg-rose-100 px-1 py-0.5 font-mono text-[10px] font-bold text-rose-700">{status.error_code}</span>}
              </p>
            )}
            {showError && status?.error_detail && <p className="mt-1 max-h-16 overflow-hidden text-[10px] font-medium leading-4 text-rose-600" title={status.error_detail}>{t('saveIndex.detail', { message: status.error_detail })}</p>}
            {oodleUnavailable && <p className="mt-1 text-[11px] font-medium opacity-75">{t('saveIndex.oodleUnavailable')}</p>}
          </div>
        </div>
        <div className="flex shrink-0 gap-2 pl-9 sm:pl-0">
          <button type="button" onClick={onRefresh} disabled={loading || isRebuilding} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-current/20 bg-white/35 px-2.5 text-[11px] font-bold hover:bg-white/60 disabled:opacity-40">
            <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />{t('common.refresh')}
          </button>
          <button type="button" onClick={onRebuild} disabled={!status?.enabled || loading || isRebuilding} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-current/20 bg-white/35 px-2.5 text-[11px] font-bold hover:bg-white/60 disabled:opacity-40">
            <RotateCcw size={12} className={isRebuilding ? 'motion-safe:animate-spin' : ''} />{t('saveIndex.rebuild')}
          </button>
        </div>
      </div>
      {warnings.length > 0 && (
        <details className="mt-2 border-t border-current/10 pt-2 text-[11px] font-medium">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 font-bold opacity-80">
            <ChevronDown size={12} />{t('saveIndex.warningDetails', { count: warnings.length })}
          </summary>
          <div className="mt-2 max-h-48 space-y-1 overflow-y-auto rounded-lg bg-white/50 p-2 font-mono text-[10px] font-medium leading-4 opacity-80">
            {warnings.map((warning, index) => <p key={`${index}-${warning}`} className="break-all">{warning}</p>)}
          </div>
        </details>
      )}
    </div>
  );
};
