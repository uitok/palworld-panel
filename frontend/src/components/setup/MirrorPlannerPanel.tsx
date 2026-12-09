import { FileText, Gauge } from 'lucide-react';
import type { DockerMirrorID } from '../../types';
import { ManualCommandPanel } from './ManualCommandPanel';
import type { useDockerSetup } from './useDockerSetup';

type DockerSetup = ReturnType<typeof useDockerSetup>;

const dockerMirrorOptions: { value: DockerMirrorID; label: string }[] = [
  { value: 'auto', label: 'auto' },
  { value: 'daocloud', label: 'DaoCloud' },
  { value: 'one_ms', label: '1ms' },
  { value: 'registry_cyou', label: 'registry.cyou' },
  { value: 'dockerproxy_net', label: 'dockerproxy.net' },
  { value: 'dockerproxy_link', label: 'dockerproxy.link' },
  { value: 'docker_jiaxin', label: 'docker.jiaxin.site' },
  { value: 'docker_xuanyuan', label: 'docker.xuanyuan.me' },
  { value: 'free_hubfast', label: 'free.hubfast.cn' },
];

export function MirrorPlannerPanel({ docker, isJobRunning }: { docker: DockerSetup; isJobRunning: boolean }) {
  const {
    dockerMirror, dockerMirrorPlan, changeDockerMirror: onDockerMirrorChange, configureDockerMirrors: onConfigureMirrors,
    showMirrorScript, setShowMirrorScript, setShowMirrorManualPanel,
  } = docker;
  const onToggleMirrorScript = () => {
    setShowMirrorManualPanel(true);
    setShowMirrorScript((value) => !value);
  };
  const canConfigureMirrors = Boolean(
    !isJobRunning &&
      dockerMirrorPlan?.supported &&
      dockerMirrorPlan.can_auto_configure &&
      dockerMirrorPlan.selected_mirrors.length > 0,
  );
  return (
  <>
    <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-500">
      Docker Hub 镜像加速
      <select
        value={dockerMirror}
        onChange={(event) => onDockerMirrorChange(event.target.value as DockerMirrorID)}
        className="rounded-xl border border-slate-200 bg-white p-3 text-xs font-semibold text-slate-700 focus:border-sky-500 focus:outline-none"
      >
        {dockerMirrorOptions.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
    <p className="mt-2 text-[11px] font-medium text-slate-400">拉取镜像慢或超时时使用。</p>

    {dockerMirrorPlan?.selected_mirrors && dockerMirrorPlan.selected_mirrors.length > 0 && (
      <div className="mt-3 rounded-2xl border border-emerald-100 bg-emerald-50 p-3 text-[11px] font-semibold text-emerald-700">
        <p>已选择：{dockerMirrorPlan.selected_mirrors.join(' / ')}</p>
        {dockerMirrorPlan.existing_mirrors && dockerMirrorPlan.existing_mirrors.length > 0 && (
          <p className="mt-1 break-all text-emerald-600">原配置：{dockerMirrorPlan.existing_mirrors.join(' / ')}</p>
        )}
      </div>
    )}

    {dockerMirrorPlan?.message && <p className="mt-3 text-[11px] font-semibold text-slate-500">{dockerMirrorPlan.message}</p>}

    <div className="mt-4 grid grid-cols-1 gap-2">
      <button
        type="button"
        onClick={onConfigureMirrors}
        disabled={!canConfigureMirrors}
        className="flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-600 disabled:opacity-40"
      >
        <Gauge size={13} />
        配置镜像加速
      </button>
      {dockerMirrorPlan?.script && (
        <button
          type="button"
          onClick={onToggleMirrorScript}
          className="flex items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-700 hover:bg-emerald-100"
        >
          <FileText size={13} />
          {showMirrorScript ? '隐藏镜像加速脚本' : '查看镜像加速脚本'}
        </button>
      )}
    </div>

    {showMirrorScript && dockerMirrorPlan?.script && (
      <pre className="mt-4 max-h-[320px] overflow-auto rounded-2xl bg-slate-950 p-4 text-[11px] font-semibold leading-5 text-emerald-300">{dockerMirrorPlan.script}</pre>
    )}
  </>
  );
}

export function MirrorManualConfiguration({ docker, refresh }: { docker: DockerSetup; refresh: () => Promise<void> }) {
  const { mirrorManualVisible, dockerMirrorPlan, dockerMirrorManualCommand, copyMirrorCommand, copyMirrorScript, downloadMirrorScript } = docker;
  return (
    <>
      {mirrorManualVisible && dockerMirrorPlan && (
        <ManualCommandPanel
          title="需要手动配置 Docker 镜像加速"
          description={dockerMirrorPlan.message || '自动配置需要管理员权限。请复制下面命令到服务器终端执行。'}
          command={dockerMirrorManualCommand}
          warnings={dockerMirrorPlan.warnings}
          tone="rose"
          onCopyCommand={copyMirrorCommand}
          onCopyScript={copyMirrorScript}
          onDownloadScript={downloadMirrorScript}
          onRefresh={refresh}
        />
      )}

    </>
  );
}
