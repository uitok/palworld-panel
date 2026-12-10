import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArchiveRestore, ArrowRightLeft, CheckCircle2, Database, FileArchive, Pencil, RefreshCw, Server, Trash2, Upload } from 'lucide-react';
import { getErrorMessage } from '../api/client';
import { saveSourcesApi, type SaveImportInspection } from '../api/saveSources';
import { MigrationWizardButton, SaveMigrationWizard } from '../components/save/SaveMigrationWizard';
import { useDialogs } from '../components/ui/useDialogs';
import { useI18n } from '../i18n';
import type { SaveSource } from '../types';
import { formatBytes } from '../utils/format';

export const SaveSources: React.FC = () => {
  const { confirm } = useDialogs();
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [notice, setNotice] = useState('');
  const [inspection, setInspection] = useState<SaveImportInspection | null>(null);
  const [candidateID, setCandidateID] = useState('');
  const [renamingID, setRenamingID] = useState('');
  const [renameValue, setRenameValue] = useState('');
  const [migrationSourceID, setMigrationSourceID] = useState<string | null>(null);
  const [recentImport, setRecentImport] = useState<SaveSource | null>(null);
  const sources = useQuery({ queryKey: ['save-sources'], queryFn: saveSourcesApi.list });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['save-sources'] });
  const importMutation = useMutation({
    mutationFn: async ({ current, selected }: { current: SaveImportInspection; selected: string }) => {
      if (!selected) throw new Error('请选择一个可导入的世界');
      if (current.selected_candidate_id !== selected) {
        await saveSourcesApi.selectImportCandidate(current.id, selected);
      }
      return saveSourcesApi.importInspected(current.id, name);
    },
    onSuccess: (source) => {
      setFile(null);
      setName('');
      setInspection(null);
      setCandidateID('');
      setNotice('');
      setRecentImport(source);
      setMigrationSourceID(source.id);
      void refresh();
    },
    onError: (error) => {
      setInspection(null);
      setCandidateID('');
      setNotice(getErrorMessage(error));
    },
  });
  const inspectMutation = useMutation({
    mutationFn: () => {
      if (!file) throw new Error('请选择包含 Level.sav 的 ZIP 或 TAR 文件');
      return saveSourcesApi.inspectArchive(file, name);
    },
    onSuccess: (next) => {
      setInspection(next);
      setCandidateID(next.selected_candidate_id);
      setNotice('');
      const selectedCandidate = next.candidates.find((candidate) => candidate.id === next.selected_candidate_id);
      if (!next.requires_selection && next.selected_candidate_id && selectedCandidate?.warnings.length === 0) {
        importMutation.mutate({ current: next, selected: next.selected_candidate_id });
      }
    },
    onError: (error) => setNotice(getErrorMessage(error)),
  });
  const action = useMutation({
    mutationFn: async ({ type, id, value }: { type: 'activate' | 'rebuild' | 'remove' | 'rename'; id: string; value?: string }) => {
      if (type === 'activate') return saveSourcesApi.activate(id);
      if (type === 'rebuild') return saveSourcesApi.rebuild(id);
      if (type === 'rename') return saveSourcesApi.rename(id, value || '');
      return saveSourcesApi.remove(id);
    },
    onSuccess: () => { setRenamingID(''); setRenameValue(''); void refresh(); },
    onError: (error) => setNotice(getErrorMessage(error)),
  });

  const submitRename = (id: string, current: string) => {
    const next = renameValue.trim();
    if (!next || next === current) { setRenamingID(''); return; }
    action.mutate({ type: 'rename', id, value: next });
  };

  const active = sources.data?.items.find((item) => item.active);
  const sourceItems = sources.data?.items || [];
  const migrationSources = recentImport && !sourceItems.some((item) => item.id === recentImport.id)
    ? [...sourceItems, recentImport] : sourceItems;
  const archived = Boolean(active && active.kind !== 'server');
  const status = sources.data?.active_status;
  return (
    <div className="page-shell">
      <div className="page-titlebar">
        <div><p className="eyebrow">Save workspace</p><h1>存档中心</h1><p>管理服务器存档和导入的本地存档，当前激活源会用于世界数据与配种计算。</p></div>
        <div className="flex flex-wrap gap-2"><MigrationWizardButton onClick={() => setMigrationSourceID(active?.id || sourceItems[0]?.id || '')} /><button type="button" className="pp-button" onClick={() => void sources.refetch()}><RefreshCw size={15} />刷新</button></div>
      </div>

      <section className="status-strip compact-status">
        <div className="server-hero"><div><span className="eyebrow">当前数据源</span><h2>{active?.name || '尚未选择'}</h2>{active && <p>{archived ? '只读归档快照' : '实时服务器世界'}</p>}<p>{status?.updated_at ? `索引更新于 ${new Date(status.updated_at).toLocaleString('zh-CN')}` : '等待首次索引'}</p></div><span className={`state-pill ${status?.state === 'ready' ? 'ok' : 'warn'}`}>{status?.state || 'unknown'}</span></div>
        <Metric label="玩家" value={status?.counts.players || 0} />
        <Metric label="帕鲁" value={status?.counts.pals || 0} />
        <Metric label="基地" value={status?.counts.bases || 0} />
      </section>

      {archived && <p role="status" className="pp-notice">此快照仅用于离线分析。玩家迁移向导的目标始终是服务器世界，迁移可能暂停服务器。</p>}
      {notice && <div className="pp-notice">{notice}</div>}
      {recentImport && <div className="pp-notice flex items-center justify-between gap-2">
        <span role="status">{t('saveMigration.importReady', { name: recentImport.name })}</span>
        <button type="button" className="pp-button accent" onClick={() => setMigrationSourceID(recentImport.id)}>
          <ArrowRightLeft size={14} />{t('saveMigration.deployOrMigrate')}
        </button>
      </div>}

      {migrationSourceID !== null && <SaveMigrationWizard
        key={migrationSourceID}
        sources={migrationSources}
        activeSourceID={migrationSourceID || undefined}
        onClose={() => setMigrationSourceID(null)}
      />}

      <div className="content-grid two-column">
        <section className="pp-card">
          <div className="pp-card-head"><div><h2>可用存档</h2><p>服务器源始终跟踪 PalPanel 当前接管的世界。激活导入存档只切换面板查看/分析的数据源，不会部署到运行中的服务器。</p></div><Database size={18} /></div>
          <div className="source-list">
            {sourceItems.map((source) => (
              <article key={source.id} className={`source-row ${source.active ? 'active' : ''}`}>
                <span className="source-icon">{source.kind === 'server' ? <Server size={18} /> : <FileArchive size={18} />}</span>
                {renamingID === source.id ? (
                  <div className="source-copy">
                    <input
                      autoFocus
                      aria-label="存档名称"
                      value={renameValue}
                      maxLength={80}
                      onChange={(event) => setRenameValue(event.target.value)}
                      onKeyDown={(event) => { if (event.key === 'Enter') submitRename(source.id, source.name); if (event.key === 'Escape') setRenamingID(''); }}
                    />
                  </div>
                ) : (
                  <div className="source-copy"><strong>{source.name}</strong><span>{source.kind === 'server' ? '实时服务器世界' : '只读归档快照'} · {source.active ? '正在使用' : '未激活'}</span></div>
                )}
                <div className="source-actions">
                  {renamingID === source.id ? <>
                    <button type="button" className="pp-button accent" disabled={action.isPending} onClick={() => submitRename(source.id, source.name)}><CheckCircle2 size={14} />保存</button>
                    <button type="button" className="pp-button" onClick={() => setRenamingID('')}>取消</button>
                  </> : <>
                    <button type="button" className="pp-button" onClick={() => { setRenamingID(source.id); setRenameValue(source.name); }}><Pencil size={14} />重命名</button>
                    {source.kind === 'import' && <button type="button" className="pp-button accent" onClick={() => setMigrationSourceID(source.id)}>
                      <ArrowRightLeft size={14} />{t('saveMigration.deployOrMigrate')}
                    </button>}
                    {!source.active && <button type="button" className="pp-button accent" onClick={() => action.mutate({ type: 'activate', id: source.id })}><CheckCircle2 size={14} />激活</button>}
                    {source.active && <button type="button" className="pp-button" onClick={() => action.mutate({ type: 'rebuild', id: source.id })}><RefreshCw size={14} />重建</button>}
                    {source.kind !== 'server' && !source.active && <button type="button" className="icon-danger" aria-label="删除存档" onClick={async () => {
                      if (await confirm({ message: '删除这个导入存档？' })) action.mutate({ type: 'remove', id: source.id }, {
                        onSuccess: () => {
                          if (recentImport?.id === source.id) setRecentImport(null);
                          if (migrationSourceID === source.id) setMigrationSourceID(null);
                        },
                      });
                    }}><Trash2 size={15} /></button>}
                  </>}
                </div>
              </article>
            ))}
          </div>
        </section>

        <section className="pp-card upload-card">
          <div className="pp-card-head"><div><h2>导入本地存档</h2><p>上传标准 Steam 或服务端世界 ZIP/TAR。</p></div><ArchiveRestore size={18} /></div>
          <label className="field-label">显示名称<input value={name} onChange={(event) => setName(event.target.value)} placeholder="例如：单人世界 2026-07-16" /></label>
          {!inspection && <>
            <label className="file-drop"><Upload size={24} /><strong>{file?.name || '选择 ZIP 或 TAR 存档'}</strong><span>支持 .zip、.tar、.tar.gz、.tgz，归档中必须包含 Level.sav</span><input aria-label="存档归档文件" type="file" accept=".zip,.tar,.tar.gz,.tgz,application/zip,application/x-tar,application/gzip" onChange={(event) => { setFile(event.target.files?.[0] || null); setInspection(null); setCandidateID(''); }} /></label>
            <button type="button" disabled={!file || inspectMutation.isPending || importMutation.isPending} className="pp-button accent wide" onClick={() => inspectMutation.mutate()}>{inspectMutation.isPending || importMutation.isPending ? <RefreshCw className="animate-spin" size={15} /> : <Upload size={15} />}检查存档</button>
          </>}
          {inspection && <div className="save-candidate-picker">
            <div className="pp-card-head"><div><h3>{inspection.requires_selection ? '选择要导入的世界' : inspection.selected_candidate_id ? '已识别到一个世界' : '没有可导入的世界'}</h3><p>{inspection.requires_selection ? '检测到多个有效世界，必须明确选择一个。' : inspection.selected_candidate_id ? '检查已完成，可重试导入或重新选择归档。' : '请查看候选错误后重新选择归档。'}</p></div><FileArchive size={17} /></div>
            <div className="source-list">
              {inspection.candidates.map((candidate) => {
                const label = candidate.world_id || candidate.relative_path;
                return <label key={candidate.id} className={`source-row ${candidateID === candidate.id ? 'active' : ''} ${candidate.valid ? '' : 'disabled'}`}>
                  <input type="radio" name="save-world-candidate" aria-label={`世界 ${label}`} value={candidate.id} disabled={!candidate.valid || importMutation.isPending} checked={candidateID === candidate.id} onChange={() => setCandidateID(candidate.id)} />
                  <div className="source-copy">
                    <strong>{label}</strong>
                    <span>{candidate.relative_path} · {candidate.player_count} 名玩家 · {formatBytes(candidate.level_size, { binary: true, maxUnit: 'MiB' })}</span>
                    {candidate.warnings.map((warning) => <span key={`warning-${warning}`} className="candidate-warning">警告：{readableCandidateError(warning)}</span>)}
                    {candidate.errors.map((error) => <span key={`error-${error}`} className="candidate-error">{readableCandidateError(error)}</span>)}
                  </div>
                </label>;
              })}
            </div>
            <div className="candidate-actions">
              <button type="button" className="pp-button" disabled={importMutation.isPending} onClick={() => { setInspection(null); setCandidateID(''); }}>重新选择归档</button>
              <button type="button" className="pp-button accent" disabled={!candidateID || importMutation.isPending} onClick={() => importMutation.mutate({ current: inspection, selected: candidateID })}>{importMutation.isPending ? <RefreshCw className="animate-spin" size={15} /> : <Upload size={15} />}导入所选世界</button>
            </div>
          </div>}
        </section>
      </div>
    </div>
  );
};

const Metric: React.FC<{ label: string; value: number }> = ({ label, value }) => <div className="metric"><span className="eyebrow">{label}</span><strong>{value}</strong><span>当前索引</span></div>;

const candidateErrorHints: Record<string, string> = {
  parser_incompatible: '存档格式不兼容（可能是 sav-cli 缺少 Oodle 解压，需使用带 cgo 的发布包）',
  level_sav_not_found: '未找到 Level.sav',
  save_path_not_found: '存档路径不存在',
  index_failed: '索引失败，请查看 sav-cli 日志',
};

const readableCandidateError = (error: string): string => {
  for (const [code, hint] of Object.entries(candidateErrorHints)) {
    if (error.includes(code)) return `${error} — ${hint}`;
  }
  return error;
};
