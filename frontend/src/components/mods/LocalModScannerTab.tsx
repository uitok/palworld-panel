import { DownloadCloud, Eye, EyeOff, FolderSearch, RefreshCw, Trash2, Wrench } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import type { LocalModAction, LocalModFinding } from '../../types';
import { useI18n } from '../../i18n';
import { DataTable } from '../ui/DataTable';
import { StatusBadge } from '../ui/StatusBadge';
import type { useLocalMods } from './useLocalMods';

interface LocalModScannerTabProps {
  active: boolean;
  canWrite: boolean;
  scan: ReturnType<typeof useLocalMods>;
}

const localHeaders = [
  { key: 'name', label: 'Mod' },
  { key: 'source', label: '来源' },
  { key: 'confidence', label: '置信度' },
  { key: 'status', label: '状态' },
  { key: 'paths', label: '路径' },
  { key: 'actions', label: '操作', align: 'center' as const },
];

export function LocalModScannerTab({ active, canWrite, scan }: LocalModScannerTabProps) {
  const { t } = useI18n();
  const { localScan, localScanLoading, localScanError, localActionBusy, runLocalScan, actOnLocalFinding } = scan;
  const [localScanSearch, setLocalScanSearch] = useState('');
  const filteredLocalFindings = useMemo(() => {
    const findings = localScan?.findings || [];
    const keyword = localScanSearch.trim().toLowerCase();
    if (!keyword) return findings;
    return findings.filter((finding) =>
      [
        finding.name,
        finding.package_name || '',
        finding.version || '',
        finding.source,
        finding.ownership,
        finding.confidence,
        finding.state,
        ...finding.paths,
        ...(finding.issues || []),
      ].some((value) => value.toLowerCase().includes(keyword)),
    );
  }, [localScan, localScanSearch]);

  if (!active) return null;

  return (
    <section className="rounded-lg border border-slate-100 bg-white p-4 sm:p-6">
      <div className="flex flex-col gap-3 border-b border-slate-100 pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-[15px] font-bold text-slate-800">{t('mods.localScan')}</h2>
          <p className="mt-1 break-all font-mono text-[10px] font-semibold text-slate-400" title={localScan?.server_dir || undefined}>
            {localScan?.server_dir || t('mods.waitingScan')}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void runLocalScan()}
          disabled={localScanLoading}
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw size={14} className={localScanLoading ? 'animate-spin' : ''} />
          {t('mods.rescan')}
        </button>
      </div>

      <div className="my-4 flex items-start gap-3 rounded-lg border border-sky-100 bg-sky-50 px-4 py-3 text-xs font-semibold leading-5 text-sky-800">
        <FolderSearch size={16} className="mt-0.5 shrink-0" />
        <p>每次操作都会重新扫描并校验结果修订。未知、链接或不完整文件不会自动导入或删除；删除仅限可验证的 PalPanel 管理目录并要求明确确认。</p>
      </div>

      {localScanError && (
        <div role="alert" className="mb-4 rounded-lg border border-rose-100 bg-rose-50 px-4 py-3 text-xs font-bold text-rose-700">
          {localScanError}
        </div>
      )}

      {localScan && (
        <div className="mb-5 grid gap-3 border-b border-slate-100 pb-5 sm:grid-cols-3">
          <LocalScanMetric label="检测结果" value={`${localScan.findings.length} 项`} />
          <LocalScanMetric label="跳过路径" value={`${localScan.skipped_paths.length} 项`} />
          <LocalScanMetric label="扫描时间" value={formatLocalScanTime(localScan.scanned_at)} />
          {localScan.warnings.length > 0 && (
            <div className="rounded-lg border border-amber-100 bg-amber-50 px-3 py-2 sm:col-span-3">
              <p className="text-[10px] font-bold text-amber-700">扫描警告</p>
              <ul className="mt-1 grid gap-1 text-[11px] font-semibold text-amber-800">
                {localScan.warnings.map((warning) => <li key={warning} className="break-words">{warning}</li>)}
              </ul>
            </div>
          )}
          {localScan.skipped_paths.length > 0 && (
            <details className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 sm:col-span-3">
              <summary className="cursor-pointer text-[11px] font-bold text-slate-600">查看已跳过路径（{localScan.skipped_paths.length}）</summary>
              <ul className="mt-2 grid gap-1 font-mono text-[10px] font-semibold text-slate-500">
                {localScan.skipped_paths.map((path) => <li key={path} className="break-all">{path}</li>)}
              </ul>
            </details>
          )}
        </div>
      )}

      {localScanLoading && !localScan ? (
        <div className="py-12 text-center text-xs font-semibold text-slate-400">
          <RefreshCw className="mr-2 inline animate-spin text-sky-500" size={14} />
          正在扫描本地 Mod...
        </div>
      ) : localScan ? (
        <DataTable
          title={`检测结果（${localScan.findings.length}）`}
          headers={localHeaders}
          data={filteredLocalFindings}
          searchText={localScanSearch}
          onSearchChange={setLocalScanSearch}
          searchPlaceholder="搜索名称、来源、状态或路径"
          emptyText="未检测到匹配的本地 Mod"
          renderCard={(finding) => (
            <LocalFindingCard
              finding={finding}
              canWrite={canWrite}
              busy={localActionBusy}
              onAction={actOnLocalFinding}
            />
          )}
          renderRow={(finding, index) => (
            <tr key={`${finding.source}-${finding.name}-${index}`} className="align-top hover:bg-slate-50/50">
              <td className="px-6 py-4">
                <LocalFindingIdentity finding={finding} />
              </td>
              <td className="px-6 py-4">
                <p className="text-xs font-bold text-slate-700">{localSourceText[finding.source]}</p>
                <p className="mt-1 text-[10px] font-semibold text-slate-400">{localOwnershipText[finding.ownership]}</p>
              </td>
              <td className="px-6 py-4">
                <ConfidenceBadge confidence={finding.confidence} />
              </td>
              <td className="px-6 py-4">
                <LocalFindingState finding={finding} />
              </td>
              <td className="max-w-md px-6 py-4">
                <LocalFindingPaths paths={finding.paths} />
              </td>
              <td className="px-6 py-4 text-center">
                <LocalFindingActions
                  finding={finding}
                  canWrite={canWrite}
                  busy={localActionBusy}
                  onAction={actOnLocalFinding}
                />
              </td>
            </tr>
          )}
        />
      ) : null}
    </section>
  );
}

const localSourceText: Record<LocalModFinding['source'], string> = {
  workshop: 'Workshop',
  legacy_pak: 'Pak / LogicMods',
  ue4ss: 'UE4SS',
  database: '数据库记录',
};

const localOwnershipText: Record<LocalModFinding['ownership'], string> = {
  managed: 'PalPanel 管理',
  manual: '手动放置',
};

const localStateText: Record<LocalModFinding['state'], string> = {
  present: '文件存在',
  missing_files: '文件缺失',
  unknown: '未知 Mod',
  disabled: '已禁用',
  duplicate: '重复 Mod',
  incomplete: '安装不完整',
};

const localClassificationText: Record<LocalModFinding['classifications'][number], string> = {
  managed: '已管理',
  manual: '手动安装',
  present: '文件存在',
  missing_files: '文件缺失',
  unknown: '未知',
  disabled: '已禁用',
  duplicate: '重复',
  incomplete: '不完整',
};

const localStateBadge: Record<LocalModFinding['state'], string> = {
  present: 'installed',
  missing_files: 'Error',
  unknown: 'Warning',
  disabled: 'disabled',
  duplicate: 'Warning',
  incomplete: 'Error',
};

const LocalScanMetric: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
    <p className="text-[10px] font-bold text-slate-400">{label}</p>
    <p className="mt-1 break-words text-xs font-bold text-slate-700">{value}</p>
  </div>
);

const LocalFindingIdentity: React.FC<{ finding: LocalModFinding }> = ({ finding }) => (
  <div className="min-w-0">
    <p className="break-words text-xs font-bold text-slate-800">{finding.name}</p>
    <p className="mt-1 break-all font-mono text-[10px] font-semibold text-slate-400">{finding.package_name || '-'}</p>
    <div className="mt-1 flex flex-wrap gap-x-2 text-[10px] font-semibold text-slate-400">
      {finding.version && <span>版本 {finding.version}</span>}
      {finding.database_mods && finding.database_mods.length > 0 && <span>数据库记录 {finding.database_mods.length} 条</span>}
    </div>
  </div>
);

const ConfidenceBadge: React.FC<{ confidence: LocalModFinding['confidence'] }> = ({ confidence }) => {
  const text = confidence === 'high' ? '高' : confidence === 'medium' ? '中' : '低';
  const style = confidence === 'high'
    ? 'border-emerald-100 bg-emerald-50 text-emerald-700'
    : confidence === 'medium'
      ? 'border-amber-100 bg-amber-50 text-amber-700'
      : 'border-slate-100 bg-slate-50 text-slate-600';
  return <span className={`inline-flex rounded-lg border px-2.5 py-0.5 text-[11px] font-bold ${style}`}>{text}</span>;
};

const LocalFindingState: React.FC<{ finding: LocalModFinding }> = ({ finding }) => (
  <div className="grid min-w-0 gap-2">
    <div className="flex flex-wrap gap-1.5">
      <StatusBadge status={localStateBadge[finding.state]} customText={localStateText[finding.state]} />
      {finding.ignored && <StatusBadge status="Warning" customText="已忽略" />}
      {finding.state !== 'disabled' && <StatusBadge status={finding.enabled ? 'enabled' : 'disabled'} />}
      {finding.duplicate && finding.state !== 'duplicate' && <StatusBadge status="Warning" customText="重复" />}
    </div>
    {finding.classifications.length > 0 && (
      <p className="text-[10px] font-semibold leading-4 text-slate-400">
        {finding.classifications.map((classification) => localClassificationText[classification]).join(' · ')}
      </p>
    )}
    {finding.issues && finding.issues.length > 0 && (
      <ul className="grid gap-1 text-[10px] font-semibold leading-4 text-rose-600">
        {finding.issues.map((issue, index) => <li key={`${issue}-${index}`} className="break-words">{issue}</li>)}
      </ul>
    )}
  </div>
);

const LocalFindingPaths: React.FC<{ paths: string[] }> = ({ paths }) => {
  if (paths.length === 0) return <span className="text-[10px] font-semibold text-slate-400">未找到磁盘路径</span>;
  return (
    <ul className="grid gap-1.5 font-mono text-[10px] font-semibold leading-4 text-slate-500">
      {paths.map((path, index) => <li key={`${path}-${index}`} className="break-all" title={path}>{path}</li>)}
    </ul>
  );
};

const localActionLabels: Record<LocalModAction, string> = {
  import: '导入',
  repair: '修复记录',
  ignore: '忽略',
  unignore: '取消忽略',
  delete: '删除',
};

const LocalActionIcon: React.FC<{ action: LocalModAction }> = ({ action }) => {
  if (action === 'import') return <DownloadCloud size={13} />;
  if (action === 'repair') return <Wrench size={13} />;
  if (action === 'ignore') return <EyeOff size={13} />;
  if (action === 'unignore') return <Eye size={13} />;
  return <Trash2 size={13} />;
};

const LocalFindingActions: React.FC<{
  finding: LocalModFinding;
  canWrite: boolean;
  busy: string | null;
  onAction: (finding: LocalModFinding, action: LocalModAction) => void;
}> = ({ finding, canWrite, busy, onAction }) => {
  const available = finding.actions.filter((item) => item.available);
  const importCapability = finding.actions.find((item) => item.action === 'import');
  const showUnsupportedReason = !importCapability?.available && Boolean(importCapability?.reason) && (
    finding.source === 'ue4ss' || finding.source === 'legacy_pak' || finding.state === 'unknown' || finding.state === 'incomplete'
  );
  return (
    <div className="grid min-w-[9rem] gap-2">
      {canWrite && available.length > 0 && (
        <div className="flex flex-wrap justify-center gap-1.5">
          {available.map((capability) => {
            const key = `${finding.id}:${capability.action}`;
            const destructive = capability.action === 'delete';
            return (
              <button
                key={capability.action}
                type="button"
                title={capability.confirmation_required ? `${localActionLabels[capability.action]}（需要确认）` : localActionLabels[capability.action]}
                onClick={() => onAction(finding, capability.action)}
                disabled={busy !== null}
                className={`inline-flex items-center justify-center gap-1 rounded-md border px-2 py-1.5 text-[10px] font-bold disabled:opacity-50 ${
                  destructive ? 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {busy === key ? <RefreshCw size={13} className="animate-spin" /> : <LocalActionIcon action={capability.action} />}
                {localActionLabels[capability.action]}
              </button>
            );
          })}
        </div>
      )}
      {!canWrite && <p className="text-[10px] font-semibold text-slate-400">需要 Mod 管理权限</p>}
      {showUnsupportedReason && <p className="text-left text-[10px] font-semibold leading-4 text-amber-700">{importCapability?.reason}</p>}
    </div>
  );
};

const LocalFindingCard: React.FC<{
  finding: LocalModFinding;
  canWrite: boolean;
  busy: string | null;
  onAction: (finding: LocalModFinding, action: LocalModAction) => void;
}> = ({ finding, canWrite, busy, onAction }) => (
  <article className="rounded-lg border border-slate-100 bg-white p-4 shadow-sm">
    <div className="flex items-start justify-between gap-3">
      <LocalFindingIdentity finding={finding} />
      <ConfidenceBadge confidence={finding.confidence} />
    </div>
    <div className="mt-4 grid grid-cols-2 gap-3 border-y border-slate-100 py-3">
      <div>
        <p className="text-[10px] font-bold text-slate-400">来源</p>
        <p className="mt-1 text-xs font-bold text-slate-700">{localSourceText[finding.source]}</p>
        <p className="mt-0.5 text-[10px] font-semibold text-slate-400">{localOwnershipText[finding.ownership]}</p>
      </div>
      <div>
        <p className="mb-1 text-[10px] font-bold text-slate-400">状态</p>
        <LocalFindingState finding={finding} />
      </div>
    </div>
    <div className="mt-3">
      <p className="mb-1.5 text-[10px] font-bold text-slate-400">路径</p>
      <LocalFindingPaths paths={finding.paths} />
    </div>
    <div className="mt-3 border-t border-slate-100 pt-3">
      <LocalFindingActions finding={finding} canWrite={canWrite} busy={busy} onAction={onAction} />
    </div>
  </article>
);

const formatLocalScanTime = (value: string) => {
  if (!value) return '-';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'medium' }).format(parsed);
};
