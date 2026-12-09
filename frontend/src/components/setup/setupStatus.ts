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
}): NextAction => {
  if (loading) {
    return {
      kind: 'loading',
      label: '正在检查环境',
      description: '正在读取系统环境和服务端状态。',
      disabled: true,
    };
  }

  if (!host || !status) {
    return {
      kind: 'blocked',
      label: '重新检查',
      description: '无法读取服务端关键状态，请检查后端连接后重新检查。',
      disabled: true,
      disabledReason: '关键状态读取失败',
    };
  }

  const needsDocker = host.os === 'linux' && runtime === 'wine_docker';
  const blockedReason = host.supported
    ? requiredSystemMissing[0]?.message || requiredSystemMissing[0]?.label
    : host.unsupported_reason || '当前系统暂不支持自动开服。';

  if (!host.supported || requiredSystemMissing.length > 0) {
    return {
      kind: 'blocked',
      label: status.installed ? '启动服务端' : '安装并初始化服务端',
      description: blockedReason || '系统环境还没有准备好。',
      disabled: true,
      disabledReason: blockedReason,
    };
  }

  if (isJobRunning) {
    return {
      kind: 'blocked',
      label: '任务执行中',
      description: '正在执行安装或维护任务，请等待任务完成。',
      disabled: true,
    };
  }

  if (status.installed && versionInfo?.update_available) {
    return {
      kind: 'update_game',
      label: '更新游戏服务端',
      description: `检测到新 Build ${versionInfo.current_build_id || '未知'} -> ${versionInfo.latest_build_id || '未知'}。更新前会自动备份，完成后恢复原运行状态。`,
      disabled: false,
    };
  }

  if (status.status === 'running') {
    return {
      kind: 'running',
      label: '服务端运行中',
      description: '服务端已经启动，可以进入仪表盘查看运行状态。',
      disabled: true,
    };
  }

  if (needsDocker && !dockerReady) {
    if (!dockerPlan) {
      return {
        kind: 'check_docker',
        label: '检查 Docker 环境',
        description: 'Docker 安装方案会在需要时单独检测，不阻塞开服向导首屏。',
        disabled: false,
      };
    }
    const canAutoInstall = Boolean(dockerPlan?.supported && dockerPlan.can_auto_install);
    return {
      kind: 'install_docker',
      label: '安装 Docker 环境',
      description: canAutoInstall
        ? '先准备 Docker 环境，然后继续安装游戏服务端。'
        : '需要先在服务器终端执行下方命令安装 Docker。',
      disabled: !canAutoInstall,
      disabledReason: canAutoInstall ? undefined : dockerPlan?.message || '当前账号不能自动安装 Docker，请按下方命令手动执行。',
    };
  }

  if (!status.installed) {
    return {
      kind: 'bootstrap',
      label: host.os === 'windows' ? '安装 SteamCMD 和帕鲁服务端' : '安装并初始化服务端',
      description: '下一步会安装游戏服务端并生成默认配置。',
      disabled: false,
    };
  }

  if (!status.config_exists) {
    return {
      kind: 'initialize_config',
      label: '初始化配置',
      description: '服务端已安装，下一步生成默认配置文件。',
      disabled: false,
    };
  }

  return {
    kind: 'start_server',
    label: '启动服务端',
    description: '环境和配置已经就绪，可以启动服务端。',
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
}): SimpleStatus[] => {
  const systemOk = Boolean(host?.supported && requiredSystemMissing.length === 0);
  const needsDocker = host?.os === 'linux' && runtime === 'wine_docker';
  const systemReason = host?.unsupported_reason || requiredSystemMissing[0]?.message || requiredSystemMissing[0]?.label || '系统可以继续开服流程。';

  return [
    {
      label: '系统环境',
      value: loading ? '检查中' : systemOk ? '可用' : '需处理',
      description: loading ? '正在检查系统支持情况。' : systemReason,
      state: loading ? 'pending' : systemOk ? 'ok' : 'error',
    },
    {
      label: 'Docker 环境',
      value: !needsDocker ? '不需要' : dockerReady ? '已就绪' : dockerManualVisible ? '需手动安装' : '待安装',
      description: !needsDocker
        ? '当前安装方式不依赖 Docker。'
        : dockerReady
          ? 'Docker 可以正常连接。'
          : dockerPlan?.message || '先完成 Docker 环境，再安装服务端。',
      state: !needsDocker || dockerReady ? 'ok' : dockerManualVisible ? 'warning' : 'pending',
    },
    {
      label: '游戏服务端',
      value: status?.status === 'running' ? '运行中' : status?.installed ? (status.config_exists ? '可启动' : '待初始化') : '待安装',
      description: status?.status === 'running'
        ? '服务端正在运行。'
        : status?.installed
          ? status.config_exists
            ? '配置已存在，下一步启动服务端。'
            : '服务端已安装，下一步初始化配置。'
          : '下一步安装游戏服务端。',
      state: status?.status === 'running' ? 'ok' : status?.installed ? 'pending' : 'warning',
    },
  ];
};

export const platformLabel = (host: HostCapabilities) => {
  const distro = [host.distro_name, host.distro_version].filter(Boolean).join(' ');
  const base = distro || host.os || '未知';
  return host.arch ? `${base} / ${host.arch}` : base;
};

export const isDockerPrerequisite = (item: Prerequisite) => {
  const key = `${item.id} ${item.label}`.toLowerCase();
  return key.includes('docker');
};
