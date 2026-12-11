import { useState } from 'react';
import { useI18n } from '../i18n';
import { setupApi } from '../api/setup';
import { serverApi } from '../api/server';
import { isJobDone } from '../api/tasks';
import { AdvancedSetupPanel } from '../components/setup/AdvancedSetupPanel';
import { DockerManualInstallation } from '../components/setup/DockerInstallerStep';
import { MirrorManualConfiguration } from '../components/setup/MirrorPlannerPanel';
import { PrerequisiteCheckStep } from '../components/setup/PrerequisiteCheckStep';
import { SetupHero } from '../components/setup/SetupHero';
import { StartupConfigStep } from '../components/setup/StartupConfigStep';
import { WindowsImportStep } from '../components/setup/WindowsImportStep';
import { getNextAction, getSimpleStatuses, isDockerPrerequisite, platformLabel, type NextAction } from '../components/setup/setupStatus';
import { useDockerSetup } from '../components/setup/useDockerSetup';
import { useSetupServer } from '../components/setup/useSetupServer';
import { useWindowsImport } from '../components/setup/useWindowsImport';

export const Setup = () => {
  const { t } = useI18n();
  const server = useSetupServer();
  const {
    loading, status, prerequisites, runtime, startup, versionInfo, host, activeJob, message,
    refresh, runJob, saveStartup, updateStartup, initializeConfig, startServer,
  } = server;
  const docker = useDockerSetup(server);
  const { dockerPlan, dockerReady, dockerManualVisible, refreshAdvanced, installDocker } = docker;
  const windowsImport = useWindowsImport(server);
  const windowsServerSource = windowsImport.source;
  const [showAdvanced, setShowAdvanced] = useState(false);

  const requiredSystemMissing = prerequisites.filter((item) => item.required && !item.ok && !isDockerPrerequisite(item));
  const isWindowsHost = host?.os === 'windows';
  const isJobRunning = Boolean(activeJob && !isJobDone(activeJob));
  const platformText = host ? platformLabel(host, t) : t('setupComponents.platformLoading');
  const detectedNextAction = getNextAction({
    loading,
    status,
    host,
    runtime,
    dockerReady,
    dockerPlan,
    requiredSystemMissing,
    isJobRunning,
    versionInfo,
  }, t);
  const needsWindowsSource = Boolean(isWindowsHost && status && !status.installed);
  const nextAction: NextAction = needsWindowsSource && windowsServerSource !== 'install'
    ? {
        kind: 'blocked',
        label: windowsServerSource === 'existing' ? t('setupComponents.waitingForImport') : t('setupComponents.chooseSetupMode'),
        description: windowsServerSource === 'existing'
          ? t('setupComponents.enterDirectoryToImport')
          : t('setupComponents.chooseSetupHelp'),
        disabled: true,
      }
    : detectedNextAction;
  const simpleStatuses = getSimpleStatuses({
    loading,
    host,
    runtime,
    dockerReady,
    dockerPlan,
    status,
    requiredSystemMissing,
    dockerManualVisible,
  }, t);

  const handlePrimaryAction = async () => {
    switch (nextAction.kind) {
      case 'check_docker':
        setShowAdvanced(true);
        await refreshAdvanced();
        break;
      case 'install_docker':
        await installDocker();
        break;
      case 'bootstrap':
        await runJob(setupApi.bootstrap);
        break;
      case 'initialize_config':
        await initializeConfig();
        break;
      case 'update_game':
        await runJob(serverApi.updateIfNeeded);
        break;
      case 'start_server':
        await startServer();
        break;
      default:
        break;
    }
  };

  const criticalStatusMissing = !loading && (!host || !status);

  return (
    <div className="mx-auto flex min-w-0 w-full max-w-7xl flex-col gap-6 overflow-x-clip p-4 sm:p-6 lg:p-8">
      {needsWindowsSource && <WindowsImportStep {...windowsImport} />}

      <SetupHero
        action={nextAction}
        platformText={platformText}
        message={message}
        activeJob={activeJob}
        onPrimaryAction={handlePrimaryAction}
        onRefresh={refresh}
      />

      <PrerequisiteCheckStep
        items={simpleStatuses}
        status={status}
        versionInfo={versionInfo}
        criticalStatusMissing={criticalStatusMissing}
        message={message}
        refresh={refresh}
      />
      <DockerManualInstallation docker={docker} host={host} refresh={refresh} />
      <MirrorManualConfiguration docker={docker} refresh={refresh} />
      <AdvancedSetupPanel open={showAdvanced} setOpen={setShowAdvanced} server={server} docker={docker} isJobRunning={isJobRunning} />
      <StartupConfigStep startup={startup} saveStartup={saveStartup} updateStartup={updateStartup} />
    </div>
  );
};
