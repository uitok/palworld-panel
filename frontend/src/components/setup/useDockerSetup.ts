import { useI18n } from '../../i18n';
import { useCallback, useState } from 'react';
import { getErrorMessage } from '../../api/client';
import { setupApi } from '../../api/setup';
import { serverApi } from '../../api/server';
import type { DockerInstallPlan, DockerMirrorID, DockerMirrorPlan, DockerSourceID } from '../../types';
import { settledErrorMessage, settledValue } from './settledResult';
import type { useSetupServer } from './useSetupServer';

export function useDockerSetup({
  host, runtime, mountedRef, setVersionInfo, setMessage, trackJob,
}: Pick<ReturnType<typeof useSetupServer>, 'host' | 'runtime' | 'mountedRef' | 'setVersionInfo' | 'setMessage' | 'trackJob'>) {
  const { t } = useI18n();
  const [dockerPlan, setDockerPlan] = useState<DockerInstallPlan | null>(null);
  const [dockerSource, setDockerSource] = useState<DockerSourceID>('auto');
  const [dockerMirrorPlan, setDockerMirrorPlan] = useState<DockerMirrorPlan | null>(null);
  const [dockerMirror, setDockerMirror] = useState<DockerMirrorID>('auto');
  const [addDockerGroup, setAddDockerGroup] = useState(true);
  const [showDockerManualPanel, setShowDockerManualPanel] = useState(false);
  const [showMirrorManualPanel, setShowMirrorManualPanel] = useState(false);
  const [showManualScript, setShowManualScript] = useState(false);
  const [showMirrorScript, setShowMirrorScript] = useState(false);

  const refreshAdvanced = useCallback(async () => {
    const results = await Promise.allSettled([
      serverApi.getVersion(),
      setupApi.getDockerPlan(dockerSource),
      setupApi.getDockerMirrorPlan(dockerMirror),
    ]);
    if (!mountedRef.current) return;

    const [versionRes, dockerPlanRes, dockerMirrorPlanRes] = results;
    const nextVersionInfo = settledValue(versionRes);
    const nextDockerPlan = settledValue(dockerPlanRes);
    const nextDockerMirrorPlan = settledValue(dockerMirrorPlanRes);

    if (nextVersionInfo) setVersionInfo(nextVersionInfo);
    if (nextDockerPlan) setDockerPlan(nextDockerPlan);
    if (nextDockerMirrorPlan) setDockerMirrorPlan(nextDockerMirrorPlan);

    const advancedError = settledErrorMessage(results);
    if (advancedError) {
      setMessage((current) => current || advancedError);
    }
  }, [dockerSource, dockerMirror, mountedRef, setMessage, setVersionInfo]);

  const changeDockerSource = async (source: DockerSourceID) => {
    setDockerSource(source);
    try {
      const plan = await setupApi.getDockerPlan(source);
      setDockerPlan(plan);
    } catch (error) {
      setMessage(getErrorMessage(error));
    }
  };

  const changeDockerMirror = async (mirror: DockerMirrorID) => {
    setDockerMirror(mirror);
    try {
      const plan = await setupApi.getDockerMirrorPlan(mirror);
      setDockerMirrorPlan(plan);
    } catch (error) {
      setMessage(getErrorMessage(error));
    }
  };

  const installDocker = async () => {
    try {
      const job = await setupApi.installDocker({
        source: dockerSource,
        add_current_user_to_docker_group: addDockerGroup,
      });
      await trackJob(job);
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === 'sudo_required') {
        setShowDockerManualPanel(true);
        setMessage(t('setupComponents.manualDockerRequired'));
      } else {
        setMessage(getErrorMessage(error));
      }
      try {
        const plan = await setupApi.getDockerPlan(dockerSource);
        setDockerPlan(plan);
      } catch {
        // Keep the current plan visible when the refresh fails after an action error.
      }
    }
  };

  const configureDockerMirrors = async () => {
    try {
      const job = await setupApi.configureDockerMirrors({ mirror: dockerMirror });
      await trackJob(job);
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === 'sudo_required') {
        setShowMirrorManualPanel(true);
        setMessage(t('setupComponents.manualMirrorsRequired'));
      } else {
        setMessage(getErrorMessage(error));
      }
      try {
        const plan = await setupApi.getDockerMirrorPlan(dockerMirror);
        setDockerMirrorPlan(plan);
      } catch {
        // Keep the current mirror plan visible when refresh fails after an action error.
      }
    }
  };

  const copyText = async (value: string, successMessage: string) => {
    if (!value || typeof navigator === 'undefined' || !navigator.clipboard) return;
    await navigator.clipboard.writeText(value);
    setMessage(successMessage);
  };

  const downloadScript = (filename: string, script?: string) => {
    if (!script || typeof window === 'undefined') return;
    const blob = new Blob([script], { type: 'text/x-shellscript' });
    const url = window.URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    window.URL.revokeObjectURL(url);
  };

  const isLinuxHost = host?.os === 'linux';
  const dockerReady = Boolean(dockerPlan?.docker_ready || host?.docker.daemon_reachable);
  const needsDockerForRuntime = Boolean(isLinuxHost && runtime === 'wine_docker');
  const dockerManualVisible = Boolean(
    needsDockerForRuntime && !dockerReady && dockerPlan?.script && (dockerPlan.requires_manual || showDockerManualPanel),
  );
  const mirrorManualVisible = Boolean(isLinuxHost && showMirrorManualPanel && dockerMirrorPlan?.script);
  const dockerManualCommand = dockerPlan ? dockerManualCommandFor(dockerPlan, addDockerGroup) : '';
  const dockerMirrorManualCommand = dockerMirrorPlan ? dockerMirrorManualCommandFor(dockerMirrorPlan) : '';

  const copyManualCommand = () => copyText(dockerManualCommand, t('setupComponents.dockerCommandCopied'));
  const copyManualScript = () => copyText(dockerPlan?.script || '', t('setupComponents.dockerScriptCopied'));
  const downloadManualScript = () => downloadScript('install-docker.sh', dockerPlan?.script);
  const copyMirrorCommand = () => copyText(dockerMirrorManualCommand, t('setupComponents.mirrorCommandCopied'));
  const copyMirrorScript = () => copyText(dockerMirrorPlan?.script || '', t('setupComponents.mirrorScriptCopied'));
  const downloadMirrorScript = () => downloadScript('configure-docker-mirrors.sh', dockerMirrorPlan?.script);

  return {
    dockerPlan, dockerSource, dockerMirrorPlan, dockerMirror, dockerReady, addDockerGroup, setAddDockerGroup,
    dockerManualVisible, mirrorManualVisible, dockerManualCommand, dockerMirrorManualCommand,
    changeDockerSource, changeDockerMirror, installDocker, configureDockerMirrors, refreshAdvanced,
    showManualScript, showMirrorScript, setShowManualScript, setShowMirrorScript, setShowMirrorManualPanel,
    copyManualCommand, copyManualScript, downloadManualScript, copyMirrorCommand, copyMirrorScript, downloadMirrorScript,
  };
}

const dockerManualCommandFor = (plan: DockerInstallPlan, addDockerGroup: boolean) => {
  if (!plan.script_path && !plan.manual_command) return '';
  if (!addDockerGroup) return plan.manual_command || `sudo bash ${shellQuote(plan.script_path || 'install-docker.sh')}`;
  const targetUser = plan.host.current_user || 'palpanel';
  const scriptPath = plan.script_path || 'install-docker.sh';
  return `sudo env ADD_CURRENT_USER_TO_DOCKER_GROUP=1 TARGET_DOCKER_USER=${shellQuote(targetUser)} bash ${shellQuote(scriptPath)}`;
};

const dockerMirrorManualCommandFor = (plan: DockerMirrorPlan) => {
  if (!plan.script_path && !plan.manual_command) return '';
  return plan.manual_command || `sudo bash ${shellQuote(plan.script_path || 'configure-docker-mirrors.sh')}`;
};

const shellQuote = (value: string) => {
  if (!value) return "''";
  return `'${value.replaceAll("'", `'"'"'`)}'`;
};
