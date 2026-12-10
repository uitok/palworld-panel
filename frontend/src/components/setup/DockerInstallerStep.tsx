import { useI18n } from '../../i18n';
import { Download, FileText, Terminal } from 'lucide-react';
import type { HostCapabilities } from '../../types';
import { ManualCommandPanel } from './ManualCommandPanel';
import { StatusItem } from './PrerequisiteCheckStep';
import type { DockerSetupSource, useDockerSetup } from './useDockerSetup';

type DockerSetup = ReturnType<typeof useDockerSetup>;

export function DockerInstallerStep({ docker, host, isJobRunning }: {
  docker: DockerSetup;
  host: HostCapabilities | null;
  isJobRunning: boolean;
}) {
  const { t } = useI18n();
  const {
    dockerReady, dockerPlan, dockerSource, changeDockerSource: onDockerSourceChange,
    addDockerGroup, setAddDockerGroup: onAddDockerGroupChange, installDocker: onInstallDocker,
    showManualScript, setShowManualScript,
  } = docker;
  const onToggleManualScript = () => setShowManualScript((value) => !value);
  const canInstallDocker = Boolean(!dockerReady && !isJobRunning && dockerPlan?.supported && dockerPlan.can_auto_install);
  return (
    <div>
      <h4 className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-800">
        <Terminal size={16} className="text-slate-700" />
        {t('setupComponents.dockerEnvironment')}
      </h4>
      <div className="grid grid-cols-2 gap-3 text-xs font-semibold">
        <StatusItem label={t('setupComponents.installStatus')} value={dockerReady ? t('setupComponents.ready') : t('setupComponents.notReady')} ok={dockerReady} />
        <StatusItem label="sudo" value={host?.sudo.can_elevate ? t('setupComponents.autoAvailable') : t('setupComponents.manualRequired')} ok={Boolean(host?.sudo.can_elevate)} />
      </div>

      <label className="mt-4 flex flex-col gap-1.5 text-xs font-semibold text-slate-500">
        {t('setupComponents.dockerSource')}
        <select
          value={dockerSource}
          onChange={(event) => onDockerSourceChange(event.target.value as DockerSetupSource)}
          className="rounded-xl border border-slate-200 bg-white p-3 text-xs font-semibold text-slate-700 focus:border-sky-500 focus:outline-none"
        >
          <option value="auto">auto</option>
          <option value="official">official</option>
          <option value="aliyun">aliyun</option>
          <option value="tuna">tuna</option>
          <option value="azurecn">azurecn</option>
        </select>
      </label>

      {dockerPlan?.source_url && (
        <p className="mt-2 break-all text-[11px] font-medium text-slate-400">
          {dockerPlan.source} / {dockerPlan.source_url}
        </p>
      )}

      <label className="mt-4 flex items-center gap-2 text-xs font-semibold text-slate-600">
        <input
          type="checkbox"
          checked={addDockerGroup}
          onChange={(event) => onAddDockerGroupChange(event.target.checked)}
          className="h-4 w-4 rounded border-slate-300 text-sky-500 focus:ring-sky-500"
        />
        {t('setupComponents.addDockerGroup')}
      </label>

      <div className="mt-4 grid grid-cols-1 gap-2">
        <button
          type="button"
          onClick={onInstallDocker}
          disabled={!canInstallDocker}
          className="flex items-center justify-center gap-2 rounded-xl bg-sky-600 px-3 py-2 text-xs font-bold text-white hover:bg-sky-700 disabled:opacity-40"
        >
          <Download size={13} />
          {t('setupComponents.installDocker')}
        </button>
        {dockerPlan?.script && (
          <button
            type="button"
            onClick={onToggleManualScript}
            className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50"
          >
            <FileText size={13} />
            {showManualScript ? t('setupComponents.hideDockerScript') : t('setupComponents.showDockerScript')}
          </button>
        )}
      </div>

      {dockerPlan?.message && <p className="mt-3 text-[11px] font-semibold text-slate-500">{dockerPlan.message}</p>}
      {showManualScript && dockerPlan?.script && (
        <pre className="mt-4 max-h-[320px] overflow-auto rounded-2xl bg-slate-950 p-4 text-[11px] font-semibold leading-5 text-emerald-300">{dockerPlan.script}</pre>
      )}
    </div>
  );
}

export function DockerManualInstallation({ docker, host, refresh }: {
  docker: DockerSetup;
  host: HostCapabilities | null;
  refresh: () => Promise<void>;
}) {
  const { t } = useI18n();
  const { dockerManualVisible, dockerPlan, dockerManualCommand, copyManualCommand, copyManualScript, downloadManualScript } = docker;
  return (
    <>
      {dockerManualVisible && dockerPlan && (
        <ManualCommandPanel
          title={t('setupComponents.manualDockerRequired')}
          description={dockerPlan.message || host?.sudo.message || t('setupComponents.manualDockerHelp')}
          detail={t('setupComponents.dockerSetupRestartHelp')}
          command={dockerManualCommand}
          warnings={dockerPlan.warnings}
          tone="amber"
          onCopyCommand={copyManualCommand}
          onCopyScript={copyManualScript}
          onDownloadScript={downloadManualScript}
          onRefresh={refresh}
        />
      )}

    </>
  );
}
