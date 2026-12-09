import { ChevronDown, Gauge, Server, Settings2 } from 'lucide-react';
import { serverApi } from '../../api/server';
import type { RuntimeMode } from '../../types';
import { DockerInstallerStep } from './DockerInstallerStep';
import { MirrorPlannerPanel } from './MirrorPlannerPanel';
import { StatusItem } from './PrerequisiteCheckStep';
import type { useDockerSetup } from './useDockerSetup';
import type { useSetupServer } from './useSetupServer';

const runtimeLabels: Record<RuntimeMode, string> = {
  windows_steamcmd: 'Windows SteamCMD（推荐正式服）',
  wine_docker: 'Docker + Wine（兼容 Windows Mod）',
};

interface AdvancedSetupPanelProps {
  open: boolean;
  setOpen: (open: boolean) => void;
  server: ReturnType<typeof useSetupServer>;
  docker: ReturnType<typeof useDockerSetup>;
  isJobRunning: boolean;
}

export function AdvancedSetupPanel({ open, setOpen, server, docker, isJobRunning }: AdvancedSetupPanelProps) {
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
            高级设置
          </span>
          <span className="mt-1 block text-xs font-medium text-slate-400">
            运行方式、网络和维护选项。
          </span>
        </span>
        <ChevronDown size={18} className={`shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="grid grid-cols-1 gap-5 border-t border-slate-100 p-5 sm:p-6 xl:grid-cols-3">
          <div>
            <h4 className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-800">
              <Server size={16} className="text-sky-500" />
              Runtime 运行方式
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
                  <span className="text-xs font-bold">{runtimeLabels[mode]}</span>
                  <p className="mt-1 text-[11px] font-medium opacity-75">
                    {mode === 'windows_steamcmd'
                      ? '使用本机 SteamCMD 管理 Windows 版服务端。'
                      : '使用 Docker + Wine 运行 Windows 版服务端和 Mod。'}
                  </p>
                </button>
              ))}
            </div>
          </div>

          {isLinuxHost && <DockerInstallerStep docker={docker} host={host} isJobRunning={isJobRunning} />}

          <div>
            <h4 className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-800">
              <Gauge size={16} className="text-emerald-600" />
              镜像加速与维护
            </h4>

            {isLinuxHost && <MirrorPlannerPanel docker={docker} isJobRunning={isJobRunning} />}

            {isWindowsHost && (
              <div className="rounded-2xl border border-slate-100 bg-slate-50/70 p-3 text-xs font-semibold text-slate-500">
                Windows 模式不需要 Docker 镜像加速。
              </div>
            )}

            <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
              <button type="button" onClick={onCheckVersion} className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50">
                检查更新
              </button>
              <button type="button" onClick={onUpdateIfNeeded} className="rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-xs font-bold text-sky-700 hover:bg-sky-100">
                检查后更新
              </button>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 text-xs font-semibold">
              <StatusItem label="进程" value={status?.status || 'stopped'} ok={status?.status === 'running'} />
              <StatusItem label="配置状态" value={status?.pending_restart ? '待重启' : '已生效'} ok={!status?.pending_restart} />
              <StatusItem label="游戏版本" value={versionInfo?.game_version || '离线未知'} ok={versionInfo?.compatible === true} />
              <StatusItem label="当前 Build" value={versionInfo?.current_build_id || '未知'} ok={Boolean(versionInfo?.current_build_id)} />
              <StatusItem label="最新 Build" value={versionInfo?.latest_build_id || '未检查'} ok={Boolean(versionInfo?.latest_build_id)} />
              <StatusItem
                label={`兼容范围 ${versionInfo?.compatibility_target || '1.x'}`}
                value={versionInfo?.compatible === true ? '兼容' : versionInfo?.compatible === false ? '不匹配' : '待运行确认'}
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
