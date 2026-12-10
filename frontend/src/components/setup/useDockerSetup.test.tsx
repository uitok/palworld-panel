import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupApi } from '../../api/setup';
import { tasksApi } from '../../api/tasks';
import type { DockerInstallPlan, HostCapabilities, Job } from '../../types';
import { useDockerSetup } from './useDockerSetup';

vi.mock('../../api/setup', () => ({
  setupApi: { getDockerPlan: vi.fn(), getHost: vi.fn(), installDocker: vi.fn() },
}));
vi.mock('../../api/tasks', () => ({
  isJobDone: (job: Job) => job.status === 'success' || job.status === 'failed',
  tasksApi: { getJobById: vi.fn() },
}));

const host: HostCapabilities = {
  os: 'linux', arch: 'amd64', systemd: true, supported: true, recommended_runtime: 'wine_docker',
  docker: { cli_installed: false, daemon_reachable: false },
  sudo: { is_root: false, sudo_installed: true, passwordless: false, can_elevate: false, needs_password: true },
  current_user_in_docker_group: false, warnings: [],
};

const plan: DockerInstallPlan = {
  host, source: 'aliyun', sources: [], supported: true, can_auto_install: false,
  requires_manual: true, docker_installed: false, docker_ready: false, warnings: [],
  manual_command: 'sudo palpanelctl setup-docker', script: '#!/usr/bin/env bash\n',
};

const setup = () => {
  const server = {
    host, runtime: 'wine_docker' as const, loading: false, refresh: vi.fn(),
    mountedRef: { current: true }, setVersionInfo: vi.fn(), setMessage: vi.fn(), trackJob: vi.fn(),
  };
  return { server, ...renderHook(() => useDockerSetup(server)) };
};

describe('useDockerSetup', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(setupApi.getDockerPlan).mockResolvedValue(plan);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.resetAllMocks();
  });

  it('loads the closed-loop command automatically and refreshes after reconnection', async () => {
    vi.mocked(setupApi.getHost).mockRejectedValueOnce(new Error('restarting')).mockResolvedValue({
      ...host, docker: { cli_installed: true, daemon_reachable: true },
    });
    const { result, server } = setup();
    await act(async () => vi.advanceTimersByTimeAsync(200));
    expect(setupApi.getDockerPlan).toHaveBeenCalledExactlyOnceWith('auto');
    expect(result.current.dockerManualVisible).toBe(true);
    expect(result.current.dockerManualCommand).toBe(plan.manual_command);
    await act(async () => vi.advanceTimersByTimeAsync(3000));
    expect(server.refresh).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(3000));
    expect(server.refresh).toHaveBeenCalledTimes(1);
  });

  it('recovers the persisted install result when job tracking loses the connection', async () => {
    const job: Job = {
      id: 'docker-job', type: 'docker_install', status: 'running', progress: 35,
      message: 'Installing Docker', created_at: '2026-12-10T00:00:00Z',
    };
    const done: Job = { ...job, status: 'success', progress: 100 };
    vi.mocked(setupApi.installDocker).mockResolvedValue(job);
    vi.mocked(setupApi.getHost).mockResolvedValue({ ...host, docker: { cli_installed: true, daemon_reachable: true } });
    vi.mocked(tasksApi.getJobById).mockResolvedValue(done);
    const { result, server } = setup();
    server.trackJob.mockRejectedValueOnce(new Error('restarting'));
    await act(async () => vi.advanceTimersByTimeAsync(200));
    await act(async () => result.current.installDocker());
    await act(async () => vi.advanceTimersByTimeAsync(3000));
    expect(tasksApi.getJobById).toHaveBeenCalledExactlyOnceWith(job.id);
    expect(server.trackJob).toHaveBeenLastCalledWith(done);
    expect(server.refresh).toHaveBeenCalledTimes(1);
  });

  it.each(['missing', 'rejected'])('copies via a temporary textarea when Clipboard API is %s', async (kind) => {
    const { result, server } = setup();
    await act(async () => vi.advanceTimersByTimeAsync(200));

    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const execCommand = Object.getOwnPropertyDescriptor(document, 'execCommand');
    const legacyCopy = vi.fn(() => document.querySelector('textarea')?.value === plan.manual_command);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: kind === 'missing'
      ? undefined
      : { writeText: vi.fn().mockRejectedValue(new Error('insecure context')) } });
    Object.defineProperty(document, 'execCommand', { configurable: true, value: legacyCopy });
    try {
      expect(await result.current.copyManualCommand()).toBe(true);
      expect(legacyCopy).toHaveBeenCalledWith('copy');
      expect(document.querySelector('textarea')).toBeNull();
      expect(server.setMessage).toHaveBeenCalledWith(expect.any(String));
    } finally {
      if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
      else Reflect.deleteProperty(navigator, 'clipboard');
      if (execCommand) Object.defineProperty(document, 'execCommand', execCommand);
      else Reflect.deleteProperty(document, 'execCommand');
    }
  });
});
