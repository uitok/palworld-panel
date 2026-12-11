import { type Translator } from '../../i18n';
import type { DockerInstallPlan, HostCapabilities, Prerequisite, RuntimeMode, ServerStatus, ServerVersionInfo } from '../../types';

export type NextActionKind =
  | 'check_docker'
  | 'install_docker'
  | 'bootstrap'
  | 'initialize_config'
  | 'update_game'
  | 'start_server'
  | 'running'
  | 'blocked'
  | 'loading';

export interface NextAction {
  kind: NextActionKind;
  label: string;
  description: string;
  disabled: boolean;
  disabledReason?: string;
}

export interface SimpleStatus {
  label: string;
  value: string;
  description: string;
  state: 'ok' | 'pending' | 'warning' | 'error';
}

export const getNextAction = ({
  loading,
  status,
  host,
  runtime,
  dockerReady,
  dockerPlan,
  requiredSystemMissing,
  isJobRunning,
  versionInfo,
}: {
  loading: boolean;
  status: ServerStatus | null;
  host: HostCapabilities | null;
  runtime: RuntimeMode;
  dockerReady: boolean;
  dockerPlan: DockerInstallPlan | null;
  requiredSystemMissing: Prerequisite[];
  isJobRunning: boolean;
  versionInfo: ServerVersionInfo | null;
}, t: Translator): NextAction => {
  if (loading) {
    return {
      kind: 'loading',
      label: t('setupComponents.checkingEnvironment'),
      description: t('setupComponents.readingEnvironment'),
      disabled: true,
    };
  }

  if (!host || !status) {
    return {
      kind: 'blocked',
      label: t('setupComponents.recheck'),
      description: t('setupComponents.keyStatusReadHelp'),
      disabled: true,
      disabledReason: t('setupComponents.keyStatusReadFailed'),
    };
  }

  const needsDocker = host.os === 'linux' && runtime === 'wine_docker';
  const blockedReason = host.supported
    ? requiredSystemMissing[0]?.message || requiredSystemMissing[0]?.label
    : host.unsupported_reason || t('setupComponents.unsupportedAutoSetup');

  if (!host.supported || requiredSystemMissing.length > 0) {
    return {
      kind: 'blocked',
      label: status.installed ? t('setupComponents.startServer') : t('setupComponents.installAndInitialize'),
      description: blockedReason || t('setupComponents.environmentNotReady'),
      disabled: true,
      disabledReason: blockedReason,
    };
  }

  if (isJobRunning) {
    return {
      kind: 'blocked',
      label: t('setupComponents.taskRunning'),
      description: t('setupComponents.taskRunningHelp'),
      disabled: true,
    };
  }

  if (status.installed && versionInfo?.update_available) {
    return {
      kind: 'update_game',
      label: t('setupComponents.updateGameServer'),
      description: t('setupComponents.newBuildDetected', { value1: versionInfo.current_build_id || t('setupComponents.unknown'), value2: versionInfo.latest_build_id || t('setupComponents.unknown') }),
      disabled: false,
    };
  }

  if (status.status === 'running') {
    return {
      kind: 'running',
      label: t('setupComponents.gameServerRunning'),
      description: t('setupComponents.checkDashboard'),
      disabled: true,
    };
  }

  if (needsDocker && !dockerReady) {
    if (!dockerPlan) {
      return {
        kind: 'check_docker',
        label: t('setupComponents.checkDocker'),
        description: t('setupComponents.automaticDockerCheck'),
        disabled: false,
      };
    }
    const canAutoInstall = Boolean(dockerPlan?.supported && dockerPlan.can_auto_install);
    return {
      kind: 'install_docker',
      label: t('setupComponents.installDocker'),
      description: canAutoInstall
        ? t('setupComponents.installDockerFirst')
        : t('setupComponents.dockerTerminalInstall'),
      disabled: !canAutoInstall,
      disabledReason: canAutoInstall ? undefined : dockerPlan?.message || t('setupComponents.dockerCannotAutoInstall'),
    };
  }

  if (!status.installed) {
    return {
      kind: 'bootstrap',
      label: host.os === 'windows' ? t('setupComponents.installSteamcmdAndServer') : t('setupComponents.installAndInitialize'),
      description: t('setupComponents.installServerNext'),
      disabled: false,
    };
  }

  if (!status.config_exists) {
    return {
      kind: 'initialize_config',
      label: t('setupComponents.initializeConfig'),
      description: t('setupComponents.generateConfigNext'),
      disabled: false,
    };
  }

  return {
    kind: 'start_server',
    label: t('setupComponents.startServer'),
    description: t('setupComponents.readyToStart'),
    disabled: false,
  };
};

export const getSimpleStatuses = ({
  loading,
  host,
  runtime,
  dockerReady,
  dockerPlan,
  status,
  requiredSystemMissing,
  dockerManualVisible,
}: {
  loading: boolean;
  host: HostCapabilities | null;
  runtime: RuntimeMode;
  dockerReady: boolean;
  dockerPlan: DockerInstallPlan | null;
  status: ServerStatus | null;
  requiredSystemMissing: Prerequisite[];
  dockerManualVisible: boolean;
}, t: Translator): SimpleStatus[] => {
  const systemOk = Boolean(host?.supported && requiredSystemMissing.length === 0);
  const needsDocker = host?.os === 'linux' && runtime === 'wine_docker';
  const systemReason = host?.unsupported_reason || requiredSystemMissing[0]?.message || requiredSystemMissing[0]?.label || t('setupComponents.systemReady');

  return [
    {
      label: t('setupComponents.systemEnvironment'),
      value: loading ? t('setupComponents.checking') : systemOk ? t('setupComponents.available') : t('setupComponents.actionNeeded'),
      description: loading ? t('setupComponents.checkingSystemSupport') : systemReason,
      state: loading ? 'pending' : systemOk ? 'ok' : 'error',
    },
    {
      label: t('setupComponents.dockerEnvironment'),
      value: !needsDocker ? t('setupComponents.notNeeded') : dockerReady ? t('setupComponents.ready') : dockerManualVisible ? t('setupComponents.needsManualInstall') : t('setupComponents.pendingInstall'),
      description: !needsDocker
        ? t('setupComponents.dockerNotNeeded')
        : dockerReady
          ? t('setupComponents.dockerConnected')
          : dockerPlan?.message || t('setupComponents.dockerRequiredFirst'),
      state: !needsDocker || dockerReady ? 'ok' : dockerManualVisible ? 'warning' : 'pending',
    },
    {
      label: t('setupComponents.gameServer'),
      value: status?.status === 'running' ? t('setupComponents.running') : status?.installed ? (status.config_exists ? t('setupComponents.canStart') : t('setupComponents.pendingInitialization')) : t('setupComponents.pendingInstall'),
      description: status?.status === 'running'
        ? t('setupComponents.serverIsRunning')
        : status?.installed
          ? status.config_exists
            ? t('setupComponents.configExistsStartNext')
            : t('setupComponents.installedInitializeNext')
          : t('setupComponents.installGameNext'),
      state: status?.status === 'running' ? 'ok' : status?.installed ? 'pending' : 'warning',
    },
  ];
};

export const platformLabel = (host: HostCapabilities, t: Translator) => {
  const distro = [host.distro_name, host.distro_version].filter(Boolean).join(' ');
  const base = distro || host.os || t('setupComponents.unknown');
  return host.arch ? `${base} / ${host.arch}` : base;
};

export const isDockerPrerequisite = (item: Prerequisite) => {
  const key = `${item.id} ${item.label}`.toLowerCase();
  return key.includes('docker');
};
