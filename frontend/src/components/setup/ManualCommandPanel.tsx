import { AlertTriangle, Copy, FileDown, FileText, RefreshCw } from 'lucide-react';
import type React from 'react';

export const ManualCommandPanel: React.FC<{
  title: string;
  description: string;
  command: string;
  warnings?: string[];
  tone: 'amber' | 'rose';
  onCopyCommand: () => void;
  onCopyScript: () => void;
  onDownloadScript: () => void;
  onRefresh: () => void;
}> = ({
  title,
  description,
  command,
  warnings,
  tone,
  onCopyCommand,
  onCopyScript,
  onDownloadScript,
  onRefresh,
}) => {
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
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className={`flex shrink-0 items-center justify-center gap-2 rounded-xl border px-3 py-2 text-xs font-bold ${buttonClass}`}
        >
          <RefreshCw size={13} />
          我已执行，重新检查
        </button>
      </div>

      {command && (
        <div className="mt-4 rounded-2xl bg-slate-950 p-4 text-[12px] font-semibold leading-5 text-emerald-300">
          <code className="break-all">{command}</code>
        </div>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" onClick={onCopyCommand} className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-bold ${buttonClass}`}>
          <Copy size={13} />
          复制命令
        </button>
        <button type="button" onClick={onCopyScript} className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-bold ${buttonClass}`}>
          <FileText size={13} />
          复制完整脚本
        </button>
        <button type="button" onClick={onDownloadScript} className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-bold ${buttonClass}`}>
          <FileDown size={13} />
          下载脚本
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
