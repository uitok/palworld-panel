import { useI18n } from '../../i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getErrorMessage } from '../../api/client';
import { setupApi } from '../../api/setup';
import { serverApi } from '../../api/server';
import { isJobDone, tasksApi } from '../../api/tasks';
import type { DockerInstallPlan, DockerMirrorID, DockerMirrorPlan, DockerSourceID } from '../../types';
import { settledErrorMessage, settledValue } from './settledResult';
import type { useSetupServer } from './useSetupServer';

export function useDockerSetup({
  host, runtime, loading, refresh, mountedRef, setVersionInfo, setMessage, trackJob,
}: Pick<ReturnType<typeof useSetupServer>, 'host' | 'runtime' | 'loading' | 'refresh' | 'mountedRef' | 'setVersionInfo' | 'setMessage' | 'trackJob'>) {
  const { t } = useI18n();
  const [dockerPlan, setDockerPlan] = useState<DockerInstallPlan | null>(null);
  const [dockerSource, setDockerSource] = useState<DockerSetupSource>('auto');
  const [dockerMirrorPlan, setDockerMirrorPlan] = useState<DockerMirrorPlan | null>(null);
  const [dockerMirror, setDockerMirror] = useState<DockerMirrorID>('auto');
  const [addDockerGroup, setAddDockerGroup] = useState(true);
  const [showDockerManualPanel, setShowDockerManualPanel] = useState(false);
  const [showMirrorManualPanel, setShowMirrorManualPanel] = useState(false);
  const [showManualScript, setShowManualScript] = useState(false);
  const [showMirrorScript, setShowMirrorScript] = useState(false);
  const initialPlanRequested = useRef(false);
  const pendingPlan = useRef<{ source: DockerSetupSource; request: Promise<DockerInstallPlan> } | null>(null);
  const interruptedInstallJob = useRef<string | null>(null);
  const needsDockerForRuntime = host?.os === 'linux' && runtime === 'wine_docker';
  const daemonReachable = Boolean(host?.docker.daemon_reachable);

  const requestDockerPlan = useCallback((source: DockerSetupSource) => {
    initialPlanRequested.current = true;
    if (pendingPlan.current?.source === source) return pendingPlan.current.request;
    // The setup endpoint accepts TUNA. Keep the shared API contract untouched.
    const request = setupApi.getDockerPlan(source as DockerSourceID).then((plan) => {
      if (mountedRef.current && pendingPlan.current?.request === request) setDockerPlan(plan);
      return plan;
    }).finally(() => {
      if (pendingPlan.current?.request === request) pendingPlan.current = null;
    });
    pendingPlan.current = { source, request };
    return request;
  }, [mountedRef]);

  useEffect(() => {
    if (loading || !needsDockerForRuntime || daemonReachable || initialPlanRequested.current) return;
    // Let the critical host status paint first and coalesce an immediate manual check.
    const timer = window.setTimeout(() => {
      if (initialPlanRequested.current) return;
      void requestDockerPlan('auto').catch((error) => {
        if (mountedRef.current) setMessage((current) => current || getErrorMessage(error));
      });
    }, 150);
    return () => window.clearTimeout(timer);
  }, [daemonReachable, loading, mountedRef, needsDockerForRuntime, requestDockerPlan, setMessage]);

  useEffect(() => {
    if (!needsDockerForRuntime || daemonReachable || !dockerPlan?.supported) return;
    let cancelled = false;
    let timer: number;
    const poll = async () => {
      try {
        const currentHost = await setupApi.getHost();
        if (cancelled) return;
        if (currentHost.docker.daemon_reachable) {
          if (interruptedInstallJob.current) {
            const recovered = await tasksApi.getJobById(interruptedInstallJob.current);
            if (cancelled) return;
            if (isJobDone(recovered)) {
              await trackJob(recovered);
              interruptedInstallJob.current = null;
            }
          }
          await refresh();
        }
      } catch {
        // The service may be briefly unavailable while picking up the Docker group.
      }
      if (!cancelled) timer = window.setTimeout(poll, 3000);
    };
    timer = window.setTimeout(poll, 3000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [daemonReachable, dockerPlan?.supported, needsDockerForRuntime, refresh, trackJob]);

  const refreshAdvanced = useCallback(async () => {
    const results = await Promise.allSettled([
      serverApi.getVersion(),
      requestDockerPlan(dockerSource),
      setupApi.getDockerMirrorPlan(dockerMirror),
    ]);
    if (!mountedRef.current) return;

    const [versionRes, , dockerMirrorPlanRes] = results;
    const nextVersionInfo = settledValue(versionRes);
    const nextDockerMirrorPlan = settledValue(dockerMirrorPlanRes);

    if (nextVersionInfo) setVersionInfo(nextVersionInfo);
    if (nextDockerMirrorPlan) setDockerMirrorPlan(nextDockerMirrorPlan);

    const advancedError = settledErrorMessage(results);
    if (advancedError) {
      setMessage((current) => current || advancedError);
    }
  }, [dockerSource, dockerMirror, mountedRef, requestDockerPlan, setMessage, setVersionInfo]);

  const changeDockerSource = async (source: DockerSetupSource) => {
    setDockerSource(source);
    setDockerPlan(null);
    try {
      await requestDockerPlan(source);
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
        source: dockerSource as DockerSourceID,
        add_current_user_to_docker_group: addDockerGroup,
      });
      try {
        await trackJob(job);
      } catch {
        // Keep the job ID while the service restarts so its persisted result can be recovered.
        interruptedInstallJob.current = job.id;
      }
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === 'sudo_required') {
        setShowDockerManualPanel(true);
        setMessage(t('setupComponents.manualDockerRequired'));
      } else {
        setMessage(getErrorMessage(error));
      }
      try {
        await requestDockerPlan(dockerSource);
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

  const copyText = async (value: string, successMessage: string): Promise<boolean> => {
    if (!value) return false;
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
        copied = true;
      }
    } catch {
      // The Clipboard API may fail on HTTP or be blocked by browser permissions.
    }
    if (!copied) copied = copyViaTextarea(value);
    setMessage(copied ? successMessage : t('setupComponents.clipboardCopyFailed'));
    return copied;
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

export type DockerSetupSource = DockerSourceID | 'tuna';

const copyViaTextarea = (value: string) => {
  const focused = document.activeElement;
  const textarea = document.createElement('textarea');
  textarea.value = value;
  textarea.readOnly = true;
  textarea.style.position = 'fixed';
  textarea.style.left = '-9999px';
  document.body.appendChild(textarea);
  try {
    textarea.select();
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    textarea.remove();
    if (focused instanceof HTMLElement) focused.focus();
  }
};

const dockerManualCommandFor = (plan: DockerInstallPlan, addDockerGroup: boolean) => {
  if (!plan.script_path && !plan.manual_command) return '';
  if (plan.manual_command?.startsWith('sudo palpanelctl setup-docker')) return plan.manual_command;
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
