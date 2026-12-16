import { useEffect, useRef, useState } from 'react';
import { CloudDownload, RefreshCw, RotateCcw, Upload } from 'lucide-react';
import { catalogSyncApi, type CatalogSyncStatus } from '../../api/catalogSync';
import { getErrorMessage } from '../../api/client';
import { useI18n } from '../../i18n';

export function CatalogSyncPanel({ setMessage }: { setMessage: (msg: string | null) => void }) {
  const { locale } = useI18n();
  const zh = locale === 'zh-CN';
  const [status, setStatus] = useState<CatalogSyncStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const load = async (check = false, silent = false) => {
    setBusy(true);
    try {
      setStatus(await catalogSyncApi.status(check));
    } catch (error) {
      if (!silent) setMessage(getErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void load(false, true);
  }, []);

  const runAction = async (fn: () => Promise<CatalogSyncStatus>, okMsg: string) => {
    setBusy(true);
    try {
      setStatus(await fn());
      setMessage(okMsg);
    } catch (error) {
      setMessage(getErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const handleUpload = async (file?: File) => {
    if (!file) return;
    if (!/\.zip$/i.test(file.name)) {
      setMessage(zh ? '请选择 .zip 格式的图鉴/图标包。' : 'Select a .zip catalog package.');
      return;
    }
    await runAction(() => catalogSyncApi.upload(file), zh ? '离线图鉴与图标包已热生效。' : 'Offline catalog package applied.');
    if (fileInput.current) fileInput.current.value = '';
  };

  const handleReset = async () => {
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    setConfirmReset(false);
    await runAction(() => catalogSyncApi.reset(), zh ? '已重置为内置图鉴与图标。' : 'Reset to built-in catalog.');
  };

  return (
    <section className="rounded-2xl border border-slate-100 bg-white p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm font-bold text-slate-800">{zh ? '云端图鉴与图标包（本仓库热更新）' : 'Cloud Catalog & Icons'}</h2>
          <p className="mt-1 text-xs text-slate-400">
            {zh ? `从 GitHub 仓库 ${status?.repo || 'uitok/palworld-panel'} 拉取增量帕鲁/物品/皮肤字典与图标，无需重启面板。` : `Sync incremental Pal/Item/Skin catalogs and icons from ${status?.repo || 'uitok/palworld-panel'} without restarting.`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => void load(true)} className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
            <RefreshCw size={14} className={busy ? 'animate-spin' : ''} /> {zh ? '检查云端' : 'Check'}
          </button>
          <button type="button" disabled={busy} onClick={() => void runAction(() => catalogSyncApi.sync(), zh ? '已从本仓库同步最新图鉴与图标并热生效。' : 'Synced latest catalog package.')} className="inline-flex items-center gap-1.5 rounded-xl bg-sky-500 px-3 py-2 text-xs font-bold text-white hover:bg-sky-600 disabled:opacity-50">
            <CloudDownload size={14} /> {zh ? '一键同步' : 'Sync now'}
          </button>
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-sky-200 px-3 py-2 text-xs font-bold text-sky-700 hover:bg-sky-50">
            <Upload size={14} /> {zh ? '离线 ZIP' : 'Upload ZIP'}
            <input ref={fileInput} type="file" accept=".zip,application/zip" disabled={busy} onChange={(e) => void handleUpload(e.target.files?.[0])} className="hidden" />
          </label>
          {status?.installed && (
            <button type="button" disabled={busy} onClick={() => void handleReset()} className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 px-3 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50 disabled:opacity-50">
              <RotateCcw size={14} /> {confirmReset ? (zh ? '确认重置？' : 'Confirm reset?') : (zh ? '重置内置' : 'Reset')}
            </button>
          )}
        </div>
      </div>
      {status && (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl bg-slate-50 px-4 py-3 text-xs text-slate-600">
          <span>{zh ? '当前状态' : 'Mode'}：<strong>{status.installed ? (status.manifest?.version || status.stats.overlay_version || 'overlay') : (zh ? '仅内置' : 'Built-in')}</strong></span>
          <span>{zh ? '帕鲁' : 'Pals'}：<strong>{status.stats.pals}</strong></span>
          <span>{zh ? '物品' : 'Items'}：<strong>{status.stats.items}</strong></span>
          <span>{zh ? '科技' : 'Techs'}：<strong>{status.stats.technologies}</strong></span>
          {status.stats.skills != null && <span>{zh ? '技能' : 'Skills'}：<strong>{status.stats.skills}</strong></span>}
          {status.stats.skins != null && <span>{zh ? '装扮' : 'Skins'}：<strong>{status.stats.skins}</strong></span>}
          <span>{zh ? '云端覆盖图标' : 'Overlay icons'}：<strong>{status.asset_counts.pals + status.asset_counts.items + status.asset_counts.skins}</strong></span>
          {status.latest_release && <span className="text-sky-700">{zh ? '云端最新' : 'Latest'}：{status.latest_release.tag_name}</span>}
          {status.check_error && <span className="text-amber-700">{status.check_error}</span>}
        </div>
      )}
    </section>
  );
}
