import { useI18n } from '../../i18n';
import { AlertTriangle, Copy, FileDown, FileText, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import type React from 'react';

export const ManualCommandPanel: React.FC<{
  title: string;
  description: string;
  detail?: string;
  command: string;
  warnings?: string[];
  tone: 'amber' | 'rose';
  onCopyCommand: () => Promise<boolean>;
  onCopyScript: () => Promise<boolean>;
  onDownloadScript: () => void;
  onRefresh: () => void;
}> = ({
  title,
  description,
  detail,
  command,
  warnings,
  tone,
  onCopyCommand,
  onCopyScript,
  onDownloadScript,
  onRefresh,
}) => {
  const { t } = useI18n();
  const [copied, setCopied] = useState<{ kind: 'command' | 'script' } | null>(null);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(null), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const copy = async (kind: 'command' | 'script') => {
    const success = await (kind === 'command' ? onCopyCommand() : onCopyScript());
    setCopied(success ? { kind } : null);
  };
  const toneClass =
    tone === 'rose'
      ? 'border-rose-200 bg-rose-50 text-rose-900'
      : 'border-amber-200 bg-amber-50 text-amber-900';
  const buttonClass =
    tone === 'rose'
      ? 'border-rose-200 bg-white/75 text-rose-800 hover:bg-white'
      : 'border-amber-200 bg-white/75 text-amber-800 hover:bg-white';

  return (
    <section className={`rounded-3xl border p-5 shadow-sm ${toneClass}`}>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <h4 className="flex items-center gap-2 text-sm font-bold">
            <AlertTriangle size={17} />
            {title}
          </h4>
          <p className="mt-2 text-xs font-semibold leading-5 opacity-85">{description}</p>
          {detail && <p className="mt-2 text-xs font-semibold leading-5 opacity-85">{detail}</p>}
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className={`flex shrink-0 items-center justify-center gap-2 rounded-xl border px-3 py-2 text-xs font-bold ${buttonClass}`}
        >
          <RefreshCw size={13} />
          {t('setupComponents.recheckAfterCommand')}
        </button>
      </div>

      {command && (
        <div className="mt-4 rounded-2xl bg-slate-950 p-4 text-[12px] font-semibold leading-5 text-emerald-300">
          <code className="break-all">{command}</code>
        </div>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" onClick={() => void copy('command')} className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-bold ${buttonClass}`}>
          <Copy size={13} />
          {copied?.kind === 'command' ? t('setupComponents.clipboardCopied') : t('setupComponents.copyCommand')}
        </button>
        <button type="button" onClick={() => void copy('script')} className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-bold ${buttonClass}`}>
          <FileText size={13} />
          {copied?.kind === 'script' ? t('setupComponents.clipboardCopied') : t('setupComponents.copyFullScript')}
        </button>
        <button type="button" onClick={onDownloadScript} className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-bold ${buttonClass}`}>
          <FileDown size={13} />
          {t('setupComponents.downloadScript')}
        </button>
      </div>

      {warnings && warnings.length > 0 && (
        <div className="mt-4 rounded-2xl border border-white/70 bg-white/60 p-3 text-[11px] font-semibold leading-5">
          {warnings.join(' / ')}
        </div>
      )}
    </section>
  );
};
