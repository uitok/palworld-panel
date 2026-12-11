import { useI18n } from '../../i18n';
import { CheckCircle2, Download, Play, RefreshCw, Wand2 } from 'lucide-react';
import type React from 'react';
import type { Job } from '../../types';
import { JobProgress } from '../ui/JobProgress';
import type { NextAction, NextActionKind } from './setupStatus';

export const SetupHero: React.FC<{
  action: NextAction;
  platformText: string;
  message: string | null;
  activeJob: Job | null;
  onPrimaryAction: () => void;
  onRefresh: () => void;
}> = ({ action, platformText, message, activeJob, onPrimaryAction, onRefresh }) => {
  const { t } = useI18n();
  return (
    <section className="min-w-0 overflow-hidden rounded-3xl border border-slate-100 bg-white p-5 shadow-[0_2px_12px_-3px_rgba(15,23,42,0.02)] sm:p-6">
      <div className="flex min-w-0 flex-col gap-5 xl:flex-row xl:items-center xl:justify-between">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-[18px] font-bold text-slate-900">
            <Wand2 size={20} className="text-sky-500" />
            {t('setupComponents.oneClickSetup')}
          </h3>
          <p className="mt-2 max-w-2xl text-sm font-medium leading-6 text-slate-500">
            {t('setupComponents.currentEnvironment', { platform: platformText, description: action.description })}
          </p>
          {action.disabledReason && <p className="mt-2 text-xs font-semibold text-amber-700">{action.disabledReason}</p>}
        </div>
        <div className="grid w-full min-w-0 grid-cols-1 gap-2 sm:grid-cols-2 xl:w-72 xl:grid-cols-1">
          <button
            type="button"
            onClick={onPrimaryAction}
            disabled={action.disabled}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-sky-600 px-6 py-4 text-sm font-bold text-white shadow-sm shadow-sky-600/15 hover:bg-sky-700 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {primaryActionIcon(action.kind)}
            {action.label}
          </button>
          <button
            type="button"
            onClick={onRefresh}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
          >
            <RefreshCw size={14} />
            {t('setupComponents.recheck')}
          </button>
        </div>
      </div>

      {message && (
        <div className="mt-5 rounded-2xl border border-sky-100 bg-sky-50 px-4 py-3 text-xs font-semibold text-sky-700">
          {message}
        </div>
      )}

      {activeJob && <JobProgress job={activeJob} variant="detailed" />}
    </section>
  );
};

const primaryActionIcon = (kind: NextActionKind) => {
  switch (kind) {
    case 'start_server':
      return <Play size={18} />;
    case 'running':
      return <CheckCircle2 size={18} />;
    case 'check_docker':
    case 'install_docker':
    case 'bootstrap':
    case 'initialize_config':
    case 'update_game':
      return <Download size={18} />;
    default:
      return <RefreshCw size={18} />;
  }
};
