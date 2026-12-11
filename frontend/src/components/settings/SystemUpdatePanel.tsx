import { useEffect, useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import { getErrorMessage } from '../../api/client';
import { systemUpdateApi, type SystemUpdateCheck, type SystemUpdateResult } from '../../api/systemUpdate';
import { useI18n } from '../../i18n';
import { ConfirmDialog } from '../ui/ConfirmDialog';

const labels = {
  en: {
    title: 'PalPanel update',
    intro: 'Check for a stable release of the management panel.',
    current: 'Installed version',
    latest: 'Latest stable release',
    check: 'Check for updates',
    checking: 'Checking…',
    mirror: 'Download mirror prefix',
    direct: 'Leave blank to download from GitHub.',
    approved: 'Approved by the host administrator:',
    mirrorUnavailable: 'The host administrator has not enabled a mirror.',
    preflight: 'Pre-flight checks',
    notes: 'Release notes',
    noNotes: 'No release notes were published.',
    yes: 'Passed',
    no: 'Unavailable',
    update: 'Install update',
    rollback: 'Roll back',
    confirmUpdate: 'Install this PalPanel release?',
    confirmRollback: 'Restore the previous PalPanel release?',
    confirmMessage: 'PalPanel will restart. Keep this page open to monitor its return.',
    awaiting: 'Waiting for PalPanel to restart…',
    reconnect: 'PalPanel is offline. Reconnecting…',
    complete: 'PalPanel is ready',
    timeout: 'Could not confirm the target version. Check the updater logs before retrying.',
    busy: 'A panel update is in progress.',
    checks: {
      installed_version: 'Recognized installed version',
      platform_asset: 'Package for this operating system and architecture',
      checksum_manifest: 'Release checksum manifest',
      local_updater: 'Local updater configured',
      rollback_release: 'Previous release available',
    } as Record<string, string>,
  },
  zh: {
    title: 'PalPanel 系统更新',
    intro: '检查管理面板的最新正式版本。',
    current: '当前版本',
    latest: '最新正式版本',
    check: '检查更新',
    checking: '正在检查…',
    mirror: '下载镜像前缀',
    direct: '留空则从 GitHub 下载。',
    approved: '主机管理员允许的镜像：',
    mirrorUnavailable: '主机管理员尚未启用镜像。',
    preflight: '更新前检查',
    notes: '更新日志',
    noNotes: '此版本未发布更新日志。',
    yes: '通过',
    no: '不可用',
    update: '安装更新',
    rollback: '回滚',
    confirmUpdate: '安装此 PalPanel 版本？',
    confirmRollback: '恢复上一个 PalPanel 版本？',
    confirmMessage: 'PalPanel 将重启。请保持页面打开以便自动重连。',
    awaiting: '正在等待 PalPanel 重启…',
    reconnect: 'PalPanel 已离线，正在重连…',
    complete: 'PalPanel 已就绪',
    timeout: '未能确认目标版本。请先检查更新日志，再重试。',
    busy: '正在执行面板更新。',
    checks: {
      installed_version: '可识别的当前版本',
      platform_asset: '适用于当前系统和架构的安装包',
      checksum_manifest: '发布校验文件',
      local_updater: '本地更新工具已配置',
      rollback_release: '上一个版本可用',
    } as Record<string, string>,
  },
};

export const SystemUpdatePanel = () => {
  const { locale } = useI18n();
  const copy = locale === 'en-US' ? labels.en : labels.zh;
  const [version, setVersion] = useState('');
  const [mirror, setMirror] = useState('');
  const [release, setRelease] = useState<SystemUpdateCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [confirmation, setConfirmation] = useState<'update' | 'rollback' | null>(null);
  const [pending, setPending] = useState<SystemUpdateResult | null>(null);
  const [status, setStatus] = useState<'waiting' | 'reconnecting' | 'complete' | 'timeout' | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    void systemUpdateApi.localStatus(controller.signal).then((local) => {
      if (controller.signal.aborted || !local || typeof local.current_version !== 'string') return;
      setRelease((current) => current ?? local);
      setVersion(local.current_version);
    }).catch(() => {
      if (!controller.signal.aborted) {
        void systemUpdateApi.healthVersion(controller.signal).then(setVersion).catch(() => undefined);
      }
    });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!pending) return;
    const controller = new AbortController();
    const until = Date.now() + 15 * 60 * 1000;
    let next: ReturnType<typeof setTimeout>;
    let matchingProbes = 0;
    const probe = async () => {
      try {
        const active = await systemUpdateApi.healthVersion(AbortSignal.any([controller.signal, AbortSignal.timeout(4000)]));
        if (controller.signal.aborted) return;
        setVersion(active);
        if (active.replace(/^v/, '') === pending.target_version.replace(/^v/, '')) {
          const local = await systemUpdateApi.localStatus(controller.signal).catch(() => null);
          if (controller.signal.aborted) return;
          matchingProbes = local?.busy ? 0 : matchingProbes + 1;
          if (matchingProbes >= 2) {
            setRelease(local);
            setPending(null);
            setStatus('complete');
            return;
          }
        } else {
          matchingProbes = 0;
        }
        setStatus('waiting');
      } catch {
        if (controller.signal.aborted) return;
        matchingProbes = 0;
        setStatus('reconnecting');
      }
      if (Date.now() >= until) {
        setStatus('timeout');
        setPending(null);
        return;
      }
      next = setTimeout(() => void probe(), 2000);
    };
    next = setTimeout(() => void probe(), 1000);
    return () => {
      clearTimeout(next);
      controller.abort();
    };
  }, [pending]);

  const busy = checking || submitting || pending !== null;
  const approvedMirror = release?.configured_mirror;
  const selectedMirror = mirror.trim();
  const mirrorValid = selectedMirror === '' || selectedMirror.replace(/\/$/, '') === approvedMirror;

  const check = async () => {
    setChecking(true);
    setError('');
    try {
      const current = await systemUpdateApi.check(selectedMirror);
      if (current) {
        setRelease(current);
        setVersion(current.current_version);
      }
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setChecking(false);
    }
  };

  const apply = async () => {
    if (!confirmation || !release) return;
    const rollback = confirmation === 'rollback';
    setConfirmation(null);
    setError('');
    setStatus(null);
    setSubmitting(true);
    try {
      const queued = await systemUpdateApi.apply(rollback ? { rollback: true } : { version: release.latest_tag, mirror: selectedMirror || undefined });
      if (queued) {
        setRelease(null);
        setPending(queued);
        setStatus('waiting');
      }
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="space-y-4 rounded-2xl border border-slate-100 bg-white p-5" aria-labelledby="system-update-title">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="system-update-title" className="text-sm font-bold text-slate-800">{copy.title}</h2>
          <p className="mt-1 text-xs font-medium text-slate-500">{copy.intro}</p>
        </div>
        <button type="button" disabled={busy} className="pp-button" onClick={() => void check()}>
          <RefreshCw size={14} className={checking ? 'animate-spin' : ''} />{checking ? copy.checking : copy.check}
        </button>
      </header>
      <dl className="flex flex-wrap gap-5 text-xs">
        <div><dt className="text-slate-500">{copy.current}</dt><dd className="mt-1 font-mono font-bold">{version || '—'}</dd></div>
        <div><dt className="text-slate-500">{copy.latest}</dt><dd className="mt-1 font-mono font-bold">{release?.latest_tag || '—'}</dd></div>
      </dl>
      <label className="block max-w-xl text-xs font-semibold text-slate-700">
        {copy.mirror}
        <input type="url" disabled={busy || (release !== null && !approvedMirror)} className="mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2"
          placeholder={approvedMirror || 'https://ghfast.top'} value={mirror} onChange={(event) => setMirror(event.target.value)} />
        <span className="mt-1 block font-normal text-slate-500">
          {approvedMirror ? `${copy.approved} ${approvedMirror} ${copy.direct}` : release ? copy.mirrorUnavailable : copy.direct}
        </span>
      </label>
      {release && (
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <h3 className="text-xs font-bold text-slate-700">{copy.preflight}</h3>
            <ul className="mt-2 space-y-1 text-xs">
              {(release.checks ?? []).map((item) => (
                <li key={item.id} className="flex flex-wrap justify-between gap-2">
                  <span>{copy.checks[item.id] ?? item.id}</span>
                  <span className={item.ok ? 'text-emerald-700' : 'text-amber-700'}>{item.ok ? copy.yes : copy.no}</span>
                </li>
              ))}
            </ul>
            {release.asset_name && <p className="mt-2 break-all font-mono text-xs text-slate-500">{release.asset_name}</p>}
          </div>
          {release.latest_tag && <div>
            <h3 className="mb-2 text-xs font-bold text-slate-700">{copy.notes}</h3>
            <p className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-slate-50 p-3 text-xs text-slate-700">{release.release_notes || copy.noNotes}</p>
          </div>}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="pp-button accent" disabled={busy || !mirrorValid || !release?.apply_available} onClick={() => setConfirmation('update')}>
          <Download size={14} />{copy.update}
        </button>
        <button type="button" className="pp-button" disabled={busy || !release?.rollback_available} onClick={() => setConfirmation('rollback')}>{copy.rollback}</button>
      </div>
      <div role="status" aria-live="polite" className="text-xs text-slate-600">
        {status === 'waiting' && copy.awaiting}
        {status === 'reconnecting' && copy.reconnect}
        {status === 'complete' && `${copy.complete} · ${version}`}
        {status === 'timeout' && copy.timeout}
        {!status && release?.busy && copy.busy}
      </div>
      {error && <p role="alert" className="text-xs text-rose-700">{error}</p>}
      {confirmation && <ConfirmDialog title={confirmation === 'update' ? copy.confirmUpdate : copy.confirmRollback}
        message={copy.confirmMessage} mobileSheet onConfirm={() => void apply()} onCancel={() => setConfirmation(null)} />}
    </section>
  );
};
