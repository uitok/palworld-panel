import { useI18n, type TranslationKey } from '../../i18n';
import { ChevronDown, Gauge, Server, Settings2 } from 'lucide-react';
import { serverApi } from '../../api/server';
import type { RuntimeMode } from '../../types';
import { DockerInstallerStep } from './DockerInstallerStep';
import { MirrorPlannerPanel } from './MirrorPlannerPanel';
import { StatusItem } from './PrerequisiteCheckStep';
import type { useDockerSetup } from './useDockerSetup';
import type { useSetupServer } from './useSetupServer';

const runtimeLabels: Record<RuntimeMode, TranslationKey> = {
  windows_steamcmd: 'setupComponents.windowsSteamcmd',
  wine_docker: 'setupComponents.dockerWine',
};

interface AdvancedSetupPanelProps {
  open: boolean;
  setOpen: (open: boolean) => void;
  server: ReturnType<typeof useSetupServer>;
  docker: ReturnType<typeof useDockerSetup>;
  isJobRunning: boolean;
}

export function AdvancedSetupPanel({ open, setOpen, server, docker, isJobRunning }: AdvancedSetupPanelProps) {
  const { t } = useI18n();
  const { host, runtime, status, versionInfo, setRuntimeMode: onRuntimeChange, runJob } = server;
  const isLinuxHost = host?.os === 'linux';
  const isWindowsHost = host?.os === 'windows';
  const onCheckVersion = () => runJob(serverApi.checkVersion);
  const onUpdateIfNeeded = () => runJob(serverApi.updateIfNeeded);
  const onToggle = () => {
    setOpen(!open);
    if (!open) void docker.refreshAdvanced();
  };

  return (
    <section className="rounded-3xl border border-slate-100 bg-white shadow-[0_2px_12px_-3px_rgba(15,23,42,0.02)]">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 p-5 text-left sm:p-6"
      >
        <span>
          <span className="flex items-center gap-2 text-sm font-bold text-slate-800">
            <Settings2 size={16} className="text-indigo-500" />
            {t('setupComponents.advancedSettings')}
          </span>
          <span className="mt-1 block text-xs font-medium text-slate-400">
            {t('setupComponents.advancedSettingsHelp')}
          </span>
        </span>
        <ChevronDown size={18} className={`shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="grid grid-cols-1 gap-5 border-t border-slate-100 p-5 sm:p-6 xl:grid-cols-3">
          <div>
            <h4 className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-800">
              <Server size={16} className="text-sky-500" />
              {t('setupComponents.runtimeMode')}
            </h4>
            <div className="grid grid-cols-1 gap-3">
              {(['windows_steamcmd', 'wine_docker'] as RuntimeMode[]).map((mode) => (
                <button
                  type="button"
                  key={mode}
                  onClick={() => onRuntimeChange(mode)}
                  className={`rounded-2xl border p-4 text-left transition-all ${
                    runtime === mode
                      ? 'border-sky-200 bg-sky-50 text-sky-800'
                      : 'border-slate-100 bg-slate-50/70 text-slate-600 hover:border-slate-200'
                  }`}
                >
                  <span className="text-xs font-bold">{t(runtimeLabels[mode])}</span>
                  <p className="mt-1 text-[11px] font-medium opacity-75">
                    {mode === 'windows_steamcmd'
                      ? t('setupComponents.windowsRuntimeHelp')
                      : t('setupComponents.dockerWineRuntimeHelp')}
                  </p>
                </button>
              ))}
            </div>
          </div>

          {isLinuxHost && <DockerInstallerStep docker={docker} host={host} isJobRunning={isJobRunning} />}

          <div>
            <h4 className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-800">
              <Gauge size={16} className="text-emerald-600" />
              {t('setupComponents.mirrorsAndMaintenance')}
            </h4>

            {isLinuxHost && <MirrorPlannerPanel docker={docker} isJobRunning={isJobRunning} />}

            {isWindowsHost && (
              <div className="rounded-2xl border border-slate-100 bg-slate-50/70 p-3 text-xs font-semibold text-slate-500">
                {t('setupComponents.windowsNoMirror')}
              </div>
            )}

            <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
              <button type="button" onClick={onCheckVersion} className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50">
                {t('setupComponents.checkForUpdates')}
              </button>
              <button type="button" onClick={onUpdateIfNeeded} className="rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-xs font-bold text-sky-700 hover:bg-sky-100">
                {t('setupComponents.checkThenUpdate')}
              </button>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 text-xs font-semibold">
              <StatusItem label={t('setupComponents.process')} value={status?.status || 'stopped'} ok={status?.status === 'running'} />
              <StatusItem label={t('setupComponents.configStatus')} value={status?.pending_restart ? t('setupComponents.pendingRestart') : t('setupComponents.configApplied')} ok={!status?.pending_restart} />
              <StatusItem label={t('setupComponents.gameVersion')} value={versionInfo?.game_version || t('setupComponents.offlineUnknown')} ok={versionInfo?.compatible === true} />
              <StatusItem label={t('setupComponents.currentBuild')} value={versionInfo?.current_build_id || t('setupComponents.unknown')} ok={Boolean(versionInfo?.current_build_id)} />
              <StatusItem label={t('setupComponents.latestBuild')} value={versionInfo?.latest_build_id || t('setupComponents.unchecked')} ok={Boolean(versionInfo?.latest_build_id)} />
              <StatusItem
                label={t('setupComponents.compatibilityRange', { value1: versionInfo?.compatibility_target || '1.x' })}
                value={versionInfo?.compatible === true ? t('setupComponents.compatible') : versionInfo?.compatible === false ? t('setupComponents.incompatible') : t('setupComponents.verifyWhenRunning')}
                ok={versionInfo?.compatible === true}
              />
            </div>

            {versionInfo?.error && (
              <div className="mt-3 rounded-2xl border border-amber-100 bg-amber-50 p-3 text-[11px] font-medium text-amber-800">
                {versionInfo.error}
              </div>
            )}
            {versionInfo?.compatibility_warnings && versionInfo.compatibility_warnings.length > 0 && (
              <div className="mt-3 rounded-2xl border border-amber-100 bg-amber-50 p-3 text-[11px] font-medium text-amber-800">
                {versionInfo.compatibility_warnings.join(' / ')}
              </div>
            )}
            {status?.warnings && status.warnings.length > 0 && (
              <div className="mt-3 rounded-2xl border border-amber-100 bg-amber-50 p-3 text-[11px] font-medium text-amber-800">
                {status.warnings.join(' / ')}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
