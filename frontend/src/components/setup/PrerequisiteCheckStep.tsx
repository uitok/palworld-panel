import { useI18n } from '../../i18n';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import type React from 'react';
import type { ServerStatus, ServerVersionInfo } from '../../types';
import type { SimpleStatus } from './setupStatus';

interface PrerequisiteCheckStepProps {
  items: SimpleStatus[];
  status: ServerStatus | null;
  versionInfo: ServerVersionInfo | null;
  criticalStatusMissing: boolean;
  message: string | null;
  refresh: () => Promise<void>;
}

export function PrerequisiteCheckStep({ items, status, versionInfo, criticalStatusMissing, message, refresh }: PrerequisiteCheckStepProps) {
  const { t } = useI18n();
  return (
    <>
      <SimpleStatusStrip items={items} />

      {status?.installed && versionInfo && (
        <section className="grid grid-cols-2 gap-3 border-y border-slate-100 bg-white px-4 py-4 sm:grid-cols-4">
          <StatusItem label={t('setupComponents.gameVersion')} value={versionInfo.game_version || t('setupComponents.offlineUnknown')} ok={versionInfo.compatible === true} />
          <StatusItem label={t('setupComponents.currentBuild')} value={versionInfo.current_build_id || t('setupComponents.unknown')} ok={Boolean(versionInfo.current_build_id)} />
          <StatusItem label={t('setupComponents.latestBuild')} value={versionInfo.latest_build_id || t('setupComponents.unchecked')} ok={Boolean(versionInfo.latest_build_id)} />
          <StatusItem
            label={t('setupComponents.compatibilityRange', { value1: versionInfo.compatibility_target || '1.x' })}
            value={versionInfo.compatible === true ? t('setupComponents.compatible') : versionInfo.compatible === false ? t('setupComponents.incompatible') : t('setupComponents.verifyWhenRunning')}
            ok={versionInfo.compatible === true}
          />
          {versionInfo.compatibility_warnings.length > 0 && (
            <p className="col-span-2 text-[11px] font-semibold leading-relaxed text-amber-700 sm:col-span-4">
              {versionInfo.compatibility_warnings.join(' / ')}
            </p>
          )}
        </section>
      )}

      {criticalStatusMissing && (
        <ConnectionIssuePanel
          message={message}
          onRetry={refresh}
        />
      )}

    </>
  );
}

const SimpleStatusStrip: React.FC<{ items: SimpleStatus[] }> = ({ items }) => (
  <section className="grid grid-cols-1 gap-3 md:grid-cols-3">
    {items.map((item) => (
      <div key={item.label} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-[0_2px_12px_-3px_rgba(15,23,42,0.02)]">
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs font-bold text-slate-500">{item.label}</span>
          <span className={`h-2.5 w-2.5 rounded-full ${statusDotClass(item.state)}`} />
        </div>
        <p className="mt-2 text-sm font-bold text-slate-900">{item.value}</p>
        <p className="mt-1 min-h-8 text-xs font-medium leading-4 text-slate-400">{item.description}</p>
      </div>
    ))}
  </section>
);

const ConnectionIssuePanel: React.FC<{
  message: string | null;
  onRetry: () => void;
}> = ({ message, onRetry }) => {
  const { t } = useI18n();
  return (
    <section className="rounded-3xl border border-rose-100 bg-rose-50 p-5 text-rose-900 shadow-sm">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0 flex-1">
          <h4 className="flex items-center gap-2 text-sm font-bold">
            <AlertTriangle size={17} />
            {t('setupComponents.connectionCheckFailed')}
          </h4>
          <p className="mt-2 text-xs font-semibold leading-5 opacity-85">
            {t('setupComponents.connectionIssueHelp')}
          </p>
          {message && <p className="mt-2 break-words text-[11px] font-semibold opacity-80">{message}</p>}
        </div>
        <button
          type="button"
          onClick={onRetry}
          className="flex shrink-0 items-center justify-center gap-2 rounded-xl border border-rose-200 bg-white px-4 py-3 text-xs font-bold text-rose-700 hover:bg-rose-50"
        >
          <RefreshCw size={14} />
          {t('setupComponents.checkAgain')}
        </button>
      </div>
    </section>
  );
};

const statusDotClass = (state: SimpleStatus['state']) => {
  switch (state) {
    case 'ok':
      return 'bg-emerald-500';
    case 'warning':
      return 'bg-amber-500';
    case 'error':
      return 'bg-rose-500';
    case 'pending':
    default:
      return 'bg-sky-500';
  }
};

export const StatusItem: React.FC<{ label: string; value: string; ok: boolean }> = ({ label, value, ok }) => (
  <div className="rounded-2xl border border-slate-100 bg-slate-50/70 p-3">
    <span className="text-[11px] text-slate-400">{label}</span>
    <p className={`mt-1 break-words font-bold ${ok ? 'text-emerald-600' : 'text-slate-700'}`}>{value}</p>
  </div>
);
