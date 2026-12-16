import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Gamepad2, KeyRound, RefreshCw, RotateCcw, Save, ShieldCheck, Sparkles, Wand2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { getErrorMessage } from '../api/client';
import { palDefenderPanelPermissions, securityApi, type PalDefenderCapabilities } from '../api/security';
import { tasksApi } from '../api/tasks';
import type { Job, PalDefenderRelease, PalDefenderStatus, TokenResult } from '../types';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useDialogs } from '../components/ui/useDialogs';
import { useI18n } from '../i18n';
import { SecurityConfigEditor, type ConfigDocument, type SecurityConfigMode } from './SecurityConfigEditor';

const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024;

function parseSecurityConfig(text: string): ConfigDocument | null {
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as ConfigDocument : null;
  } catch {
    return null;
  }
}

export const Security: React.FC = () => {
  const { confirm } = useDialogs();
  const { locale } = useI18n();
  const zh = locale === 'zh-CN';
  const [status, setStatus] = useState<PalDefenderStatus | null>(null);
  const [releases, setReleases] = useState<PalDefenderRelease[]>([]);
  const [configText, setConfigText] = useState('{}');
  const [configMode, setConfigMode] = useState<SecurityConfigMode>('structured');
  const [savedConfig, setSavedConfig] = useState<ConfigDocument>({});
  const draft = useMemo(() => parseSecurityConfig(configText), [configText]);
  const [capabilities, setCapabilities] = useState<PalDefenderCapabilities | null>(null);
  const [capabilitiesError, setCapabilitiesError] = useState<string | null>(null);
  const [archive, setArchive] = useState<File | null>(null);
  const archiveInput = useRef<HTMLInputElement>(null);
  const [tokenName, setTokenName] = useState('AdminPanel');
  const [tokenResult, setTokenResult] = useState<TokenResult | null>(null);
  const [activeJob, setActiveJob] = useState<Job | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const commitConfig = (config: ConfigDocument) => {
    setSavedConfig(config);
    setConfigText(JSON.stringify(config, null, 2));
  };

  const refreshCapabilities = async () => {
    try {
      setCapabilities(await securityApi.capabilities());
      setCapabilitiesError(null);
    } catch (error) {
      setCapabilities(null);
      setCapabilitiesError(getErrorMessage(error));
    }
  };

  const load = async () => {
    setLoading(true);
    const releaseRequest = securityApi.releases().then(setReleases).catch(() => setReleases([]));
    const capabilityRequest = refreshCapabilities();
    try {
      const nextStatus = await securityApi.status();
      setStatus(nextStatus);
      if (nextStatus.installed && !nextStatus.needs_first_start) commitConfig(await securityApi.getConfig());
    } catch (error) {
      setMessage(getErrorMessage(error));
    } finally {
      setLoading(false);
      await Promise.all([releaseRequest, capabilityRequest]);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const trackJob = async (job: Job) => {
    setActiveJob(job);
    const done = await tasksApi.waitForJob(job.id, setActiveJob);
    setMessage(done.status === 'success' ? 'PalDefender 任务已完成' : done.error || 'PalDefender 任务失败');
    await load();
  };

  const mutate = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      setMessage(getErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const runJob = (start: () => Promise<Job>) => mutate(async () => trackJob(await start()));

  const rollback = () => mutate(async () => {
    if (!await confirm({ message: zh ? '回滚到最近一次 PalDefender 备份并替换当前配置草稿？' : 'Restore the last PalDefender backup and replace the current config draft?' })) return;
    setStatus(await securityApi.rollback());
    setMessage(zh ? '已回滚到最近备份' : 'Restored the last backup.');
    await load();
  });

  const togglePalDefender = (action: 'disable' | 'enable') => mutate(async () => {
    const disabling = action === 'disable';
    const confirmed = await confirm({
      message: disabling
        ? (zh ? '停用 PalDefender 前请先停服。配置与 REST Token 会保留，GM 扩展暂不可用，是否继续？' : 'Stop the game server before disabling PalDefender. Config and REST tokens are preserved, while GM extensions remain unavailable. Continue?')
        : (zh ? '恢复启用 PalDefender 前请先停服。现有配置与 REST Token 会保留，是否继续？' : 'Stop the game server before re-enabling PalDefender. Existing config and REST tokens are preserved. Continue?'),
    });
    if (!confirmed) return;
    setStatus(await (disabling ? securityApi.disable() : securityApi.enable()));
    setMessage(disabling ? (zh ? 'PalDefender 已停用，基础功能仍可用。' : 'PalDefender disabled. Core server features remain available.') : (zh ? 'PalDefender 已恢复启用。' : 'PalDefender re-enabled.'));
    await load();
  });

  const applyPreset = () => mutate(async () => {
    if (!await confirm({ message: zh ? '保存 Balanced 预设并替换当前草稿？' : 'Save the Balanced preset and replace the current draft?' })) return;
    commitConfig(await securityApi.applyPreset('balanced'));
    setMessage(zh ? '已应用 Balanced 推荐配置' : 'Balanced preset saved.');
  });

  const saveConfig = () => mutate(async () => {
    if (!draft) return;
    const saved = await securityApi.putConfig(draft);
    setSavedConfig(saved);
    setConfigText((current) => current === configText ? JSON.stringify(saved, null, 2) : current);
    setMessage(zh ? 'PalDefender 配置已保存' : 'PalDefender config saved.');
  });

  const createToken = () => mutate(async () => {
    const token = await securityApi.createToken(tokenName.trim(), [...palDefenderPanelPermissions]);
    setTokenResult(token);
    setMessage(zh ? '已生成面板专用 REST Token，请妥善保存' : 'REST token created. Store it securely.');
    await refreshCapabilities();
  });

  const revokeToken = () => mutate(async () => {
    const name = tokenName.trim();
    if (!name || !await confirm({ message: zh ? `吊销 REST Token「${name}」？` : `Revoke REST token “${name}”?` })) return;
    const result = await securityApi.revokeToken(name);
    if (!result.revoked) {
      setMessage(zh ? '未能确认 Token 已移除。' : 'Token removal could not be confirmed.');
      return;
    }
    if (tokenResult?.name === name) setTokenResult(null);
    setMessage(result.reload_required
      ? (zh ? 'Token 已移除。请重启游戏服务器以完成吊销。' : 'Token removed. Restart the game server to complete revocation.')
      : (zh ? 'Token 已吊销，服务器已拒绝该凭据。' : 'Token revoked and rejected by the server.'));
    await refreshCapabilities();
  });

  const reloadConfig = () => mutate(async () => {
    const result = await securityApi.reloadConfig();
    setMessage(result.reloaded
      ? (zh ? 'PalDefender 已重新加载配置' : 'PalDefender config reloaded.')
      : (zh ? '未能确认配置已重新加载。' : 'Config reload could not be confirmed.'));
    await refreshCapabilities();
  });

  const uploadArchive = () => mutate(async () => {
    if (!archive) return;
    if (!/\.zip$/i.test(archive.name) || archive.size === 0 || archive.size > MAX_ARCHIVE_BYTES) {
      setMessage(zh ? '请选择大小不超过 64 MiB 的非空 ZIP 文件。' : 'Select a non-empty ZIP file up to 64 MiB.');
      return;
    }
    if (!await confirm({ message: zh ? `安装离线包「${archive.name}」？请确认来源可信。` : `Install “${archive.name}”? Only install packages you trust.` })) return;
    setStatus(await securityApi.installArchive(archive));
    setArchive(null);
    if (archiveInput.current) archiveInput.current.value = '';
    setMessage(zh ? '离线包已安装。' : 'Offline package installed.');
    await refreshCapabilities();
  });

  const latest = releases[0];

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 p-4 sm:p-6 lg:p-8">
      {message && <div role="status" className="rounded-2xl border border-sky-100 bg-sky-50 px-5 py-3 text-xs font-semibold text-sky-700">{message}</div>}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <section className="rounded-3xl border border-slate-100 bg-white p-5 shadow-[0_2px_12px_-3px_rgba(15,23,42,0.02)]">
          <h3 className="mb-4 flex items-center gap-2 text-[15px] font-bold text-slate-800">
            <ShieldCheck size={18} className="text-emerald-500" />
            PalDefender 状态
          </h3>
          {loading || !status ? (
            <p className="text-xs font-semibold text-slate-400">正在读取状态...</p>
          ) : (
            <div className="flex flex-col gap-3">
              {(status.disabled || status.degraded) && (
                <div role="status" className={`rounded-2xl border p-3 text-xs font-bold ${status.disabled ? 'border-slate-200 bg-slate-100 text-slate-700' : 'border-amber-200 bg-amber-50 text-amber-800'}`}>
                  <p>{status.disabled ? '已停用（安全模式）' : '异常/未适配（降级）'}</p>
                  <p className="mt-1 font-semibold">基础功能（启停、备份、官方 REST API 玩家/踢封/公告）仍可正常使用，GM 扩展待卫士更新后恢复。</p>
                </div>
              )}
              {status.incompatible_reason && <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-semibold text-amber-800">{status.incompatible_reason}</div>}
              {status.scan_errors?.length ? <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700"><p>扫描错误摘要</p><ul className="mt-1 list-disc pl-4">{status.scan_errors.slice(0, 3).map((error) => <li key={error}>{error}</li>)}</ul></div> : null}
              <InfoRow label="安装状态" value={status.installed ? '已安装' : '未安装'} ok={status.installed} />
              <InfoRow label="版本" value={status.version || '未知'} ok={Boolean(status.version)} />
              <InfoRow label="更新来源" value={status.release_source === 'github_latest' ? 'GitHub 最新稳定版' : status.release_source} ok={status.release_source === 'github_latest'} />
              <InfoRow label="REST API" value={status.rest_api_enabled ? '已启用' : '未启用'} ok={status.rest_api_enabled} />
              <InfoRow label="PalDefender 加载" value={status.load_verified ? '启动日志已确认' : '尚未确认'} ok={status.load_verified} />
              <InfoRow
                label="UE4SS"
                value={status.ue4ss.version ? `${status.ue4ss.state} (${status.ue4ss.version})` : status.ue4ss.state}
                ok={status.ue4ss.compatible}
              />
              <InfoRow label="UE4SS 加载" value={status.ue4ss.load_verified ? '启动日志已确认' : '尚未确认'} ok={status.ue4ss.load_verified} />
              <InfoRow label="首次启动" value={status.needs_first_start ? '需要启动生成配置' : '已就绪'} ok={!status.needs_first_start} />
              {status.ue4ss.message && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-[11px] font-semibold text-slate-700">
                  {status.ue4ss.message}
                  {status.ue4ss.error && <p className="mt-1 text-rose-600">{status.ue4ss.error}</p>}
                </div>
              )}
              {status.warnings.length > 0 && (
                <div className="rounded-2xl border border-amber-100 bg-amber-50 p-3 text-[11px] font-semibold text-amber-800">
                  {status.warnings.join(' / ')}
                </div>
              )}
            </div>
          )}
        </section>

        <section className="rounded-3xl border border-slate-100 bg-white p-5 shadow-[0_2px_12px_-3px_rgba(15,23,42,0.02)]">
          <h3 className="mb-4 flex items-center gap-2 text-[15px] font-bold text-slate-800">
            <Sparkles size={18} className="text-sky-500" />
            GitHub 最新版
          </h3>
          <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4">
            <p className="text-[11px] font-semibold text-slate-400">Latest</p>
            <p className="mt-1 text-lg font-bold text-slate-800">{latest?.tag_name || '未获取到 Release'}</p>
            <p className="mt-1 text-[11px] font-medium text-slate-400">
              {latest?.published_at || 'GitHub API 不可达时显示为空状态'}
            </p>
            <p className="mt-3 text-[11px] font-semibold text-slate-500">
              {(latest?.assets || []).map((asset) => asset.name).join(' / ') || '暂无资产信息'}
            </p>
            <p className="mt-3 text-[10px] font-medium leading-4 text-slate-500">安装和更新都会读取官方最新稳定版，并校验 GitHub Release 公布的 SHA-256。</p>
          </div>
          {activeJob && (
            <div className="mt-4 rounded-2xl border border-slate-100 bg-slate-50 p-3">
              <div className="flex items-center justify-between gap-3 text-xs font-bold text-slate-700">
                <span>{activeJob.message || activeJob.type}</span>
                <StatusBadge status={activeJob.status === 'running' ? 'running_job' : activeJob.status} />
              </div>
              <div className="mt-3 h-2 rounded-full bg-white">
                <div className="h-full rounded-full bg-sky-500" style={{ width: `${activeJob.progress}%` }} />
              </div>
            </div>
          )}
          <div className="mt-4 grid grid-cols-2 gap-2">
            <button type="button" disabled={busy} onClick={() => runJob(securityApi.install)} className="rounded-xl bg-sky-500 px-4 py-2 text-xs font-bold text-white hover:bg-sky-600 disabled:opacity-50">
              安装
            </button>
            <button type="button" disabled={busy} onClick={() => runJob(securityApi.update)} className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50">
              更新
            </button>
            <button type="button" disabled={busy} onClick={rollback} className="col-span-2 flex items-center justify-center gap-2 rounded-xl border border-rose-200 px-4 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50 disabled:opacity-50">
              <RotateCcw size={14} />
              回滚最近备份
            </button>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button type="button" disabled={busy || !status?.installed || status.disabled} onClick={() => togglePalDefender('disable')} className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50">停用（安全模式）</button>
            <button type="button" disabled={busy || !status?.disabled} onClick={() => togglePalDefender('enable')} className="rounded-xl border border-emerald-200 px-4 py-2 text-xs font-bold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50">恢复启用</button>
          </div>
          <div className="mt-4 flex flex-col gap-2 border-t border-slate-100 pt-3">
            <label className="text-xs font-bold text-slate-700">
              {zh ? '离线 ZIP 安装包' : 'Offline ZIP package'}
              <input
                ref={archiveInput}
                type="file"
                accept=".zip,application/zip"
                disabled={busy}
                onChange={(event) => setArchive(event.target.files?.[0] ?? null)}
                className="mt-2 block w-full rounded-lg border border-slate-200 p-2 text-xs"
              />
            </label>
            <button type="button" disabled={busy || !archive} onClick={uploadArchive}
              className="rounded-xl border border-sky-200 px-4 py-2 text-xs font-bold text-sky-700 hover:bg-sky-50 disabled:opacity-50">
              {zh ? '安装 ZIP' : 'Install ZIP'}
            </button>
          </div>
          <Link to="/gm" className="mt-3 flex items-center justify-center gap-2 rounded-lg border border-sky-200 px-4 py-2.5 text-xs font-bold text-sky-700 hover:bg-sky-50">
            <Gamepad2 size={14} /> 打开 GM 工具
          </Link>
        </section>

        <section className="rounded-3xl border border-slate-100 bg-white p-5 shadow-[0_2px_12px_-3px_rgba(15,23,42,0.02)]">
          <h3 className="mb-4 flex items-center gap-2 text-[15px] font-bold text-slate-800">
            <KeyRound size={18} className="text-indigo-500" />
            REST Token
          </h3>
          <div className="flex flex-col gap-3">
            <input
              type="text"
              aria-label={zh ? 'Token 名称' : 'Token name'}
              maxLength={256}
              value={tokenName}
              disabled={busy}
              onChange={(event) => setTokenName(event.target.value)}
              className="rounded-xl border border-slate-200 p-3 text-xs font-semibold text-slate-700 focus:border-sky-500 focus:outline-none"
            />
            <button type="button" onClick={createToken} disabled={busy || !tokenName.trim()}
              className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50">
              {zh ? '生成 GM Token' : 'Create GM token'}
            </button>
            <button type="button" onClick={revokeToken} disabled={busy || !tokenName.trim()}
              className="rounded-xl border border-rose-200 px-4 py-2 text-xs font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-50">
              {zh ? '吊销 Token' : 'Revoke token'}
            </button>
            {tokenResult && (
              <div className="rounded-2xl border border-emerald-100 bg-emerald-50 p-3">
                <p className="text-[11px] font-bold text-emerald-800">Token 仅显示一次</p>
                <p className="mt-2 break-all font-mono text-[11px] font-semibold text-emerald-700">{tokenResult.token}</p>
              </div>
            )}
          </div>
        </section>
      </div>

      <section className="rounded-3xl border border-slate-100 bg-white p-5 shadow-[0_2px_12px_-3px_rgba(15,23,42,0.02)]">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[15px] font-bold text-slate-800">{zh ? 'PalDefender 能力' : 'PalDefender capabilities'}</h3>
          <button type="button" disabled={busy} onClick={() => mutate(refreshCapabilities)}
            className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
            {zh ? '刷新能力' : 'Refresh capabilities'}
          </button>
        </div>
        {capabilitiesError && <p className="text-sm text-rose-700">{capabilitiesError}</p>}
        {capabilities ? <CapabilitiesSummary report={capabilities} zh={zh} /> : !capabilitiesError && (
          <p className="text-xs text-slate-500">{zh ? '正在检测能力…' : 'Checking capabilities…'}</p>
        )}
      </section>

      <section className="rounded-3xl border border-slate-100 bg-white p-5 shadow-[0_2px_12px_-3px_rgba(15,23,42,0.02)]">
        <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h3 className="text-[15px] font-bold text-slate-800">Config.json</h3>
            <p className="mt-1 text-xs font-medium text-slate-400">
              如果 PalDefender 目录尚未生成，可先应用 balanced preset，首次启动后再 reload。
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={applyPreset} disabled={busy || loading} className="flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50">
              <Wand2 size={14} />
              Balanced
            </button>
            <button type="button" onClick={saveConfig} disabled={busy || loading || !draft} className="flex items-center gap-2 rounded-xl bg-sky-500 px-4 py-2 text-xs font-bold text-white hover:bg-sky-600 disabled:opacity-50">
              <Save size={14} />
              {zh ? '保存配置' : 'Save config'}
            </button>
            <button type="button" onClick={reloadConfig} disabled={busy} className="flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50">
              <RefreshCw size={14} />
              Reload
            </button>
          </div>
        </div>
        <div className="mb-4 rounded-2xl border border-amber-100 bg-amber-50/80 px-4 py-3 text-xs font-semibold leading-5 text-amber-900">
          {zh
            ? 'PalDefender v1.10.0 跨服导入规则说明：新生成的 Pals/ImportRules/Default.json 默认不再封禁 8 只神兽/Boss 帕鲁导入（同目录会生成 ExampleDefault.json 供参考）；旧服升级后沿用原有 Default.json，如需放开请从 BannedPalIDs 中移除对应帕鲁 ID。'
            : 'PalDefender v1.10.0 import rules note: newly generated Pals/ImportRules/Default.json no longer bans the 8 legendary/Boss Pals from importing by default (see ExampleDefault.json for a sample); existing servers retain their current Default.json unless edited manually.'}
        </div>
        <SecurityConfigEditor mode={configMode} setMode={setConfigMode} text={configText} setText={setConfigText}
          saved={savedConfig} draft={draft} zh={zh} />
      </section>
    </div>
  );
};

function CapabilitiesSummary({ report, zh }: { report: PalDefenderCapabilities; zh: boolean }) {
  const permissions = report.rest_permissions ?? [];
  const missing = report.missing_permissions ?? [];
  const warnings = report.warnings ?? [];
  const version = report.version?.VersionLong || report.version?.Version;
  return (
    <div className="flex flex-col gap-3">
      {(report.disabled || report.degraded) && <div role="status" className={`rounded-xl border p-3 text-xs font-bold ${report.disabled ? 'border-slate-200 bg-slate-100 text-slate-700' : 'border-amber-200 bg-amber-50 text-amber-800'}`}>{report.disabled ? '已停用（安全模式）' : '异常/未适配（降级）'}{report.incompatible_reason && <p className="mt-1 font-semibold">{report.incompatible_reason}</p>}</div>}
      {report.scan_errors?.length ? <ul className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{report.scan_errors.slice(0, 3).map((error) => <li key={error}>{error}</li>)}</ul> : null}
      <InfoRow label={zh ? 'REST API 连通性' : 'REST API reachability'} ok={report.rest_reachable}
        value={report.rest_reachable ? (version || (zh ? '可连接' : 'Reachable')) : (zh ? '无法连接' : 'Unreachable')} />
      <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {Object.entries(report.features ?? {}).map(([name, enabled]) => (
          <div key={name} className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 p-2 text-xs">
            <dt className="break-all font-semibold text-slate-700">{name.replaceAll('_', ' ')}</dt>
            <dd><StatusBadge status={enabled ? 'success' : 'missing'} customText={enabled ? (zh ? '可用' : 'Available') : (zh ? '不可用' : 'Unavailable')} /></dd>
          </div>
        ))}
      </dl>
      <div className="grid gap-3 text-xs sm:grid-cols-2">
        <div>
          <h4 className="mb-1 font-bold text-slate-800">{zh ? '已配置的 REST 权限' : 'Configured REST permissions'}</h4>
          <ul className="break-all font-mono text-slate-700">
            {permissions.length ? permissions.map((permission) => <li key={permission}>{permission}</li>) : <li>{zh ? '无' : 'None'}</li>}
          </ul>
        </div>
        <div>
          <h4 className="mb-1 font-bold text-slate-800">{zh ? '缺少的推荐权限' : 'Missing recommended permissions'}</h4>
          <ul className="break-all font-mono text-amber-800">
            {missing.length ? missing.map((permission) => <li key={permission}>{permission}</li>) : <li>{zh ? '无' : 'None'}</li>}
          </ul>
        </div>
      </div>
      {warnings.length > 0 && <ul className="rounded-xl bg-amber-50 p-3 text-xs text-amber-800">
        {warnings.map((warning, index) => <li key={`${index}-${warning}`}>{warning}</li>)}
      </ul>}
    </div>
  );
}

const InfoRow: React.FC<{ label: string; value: string; ok: boolean }> = ({ label, value, ok }) => (
  <div className="flex items-center justify-between rounded-2xl border border-slate-100 bg-slate-50/70 p-3">
    <span className="text-xs font-semibold text-slate-500">{label}</span>
    <StatusBadge status={ok ? 'success' : 'missing'} customText={value} />
  </div>
);
