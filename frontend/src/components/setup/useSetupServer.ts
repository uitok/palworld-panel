import { useI18n } from '../../i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getErrorMessage } from '../../api/client';
import { setupApi } from '../../api/setup';
import { serverApi } from '../../api/server';
import { isJobDone, tasksApi } from '../../api/tasks';
import type { HostCapabilities, Job, Prerequisite, RuntimeMode, ServerStatus, ServerVersionInfo, StartupConfig, StartupResponse, StartupRoomUpdate } from '../../types';
import { settledErrorMessage, settledValue } from './settledResult';

const recoverableSetupJobTypes = new Set([
  'bootstrap',
  'install',
  'docker_install',
  'docker_mirror_configure',
  'update',
  'smart_update',
  'version_check',
]);

const isRecoverableSetupJob = (job: Job) => recoverableSetupJobTypes.has(job.type) && !isJobDone(job);

export function useSetupServer() {
  const { t } = useI18n();
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<ServerStatus | null>(null);
  const [prerequisites, setPrerequisites] = useState<Prerequisite[]>([]);
  const [runtime, setRuntime] = useState<RuntimeMode>('wine_docker');
  const [startup, setStartup] = useState<StartupResponse | null>(null);
  const [versionInfo, setVersionInfo] = useState<ServerVersionInfo | null>(null);
  const [host, setHost] = useState<HostCapabilities | null>(null);
  const [activeJob, setActiveJob] = useState<Job | null>(null);
  const [jobRecoveryComplete, setJobRecoveryComplete] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const trackedJobIdRef = useRef<string | null>(null);
  const automaticVersionCheckAttemptedRef = useRef(false);

  const refresh = useCallback(async () => {
    if (mountedRef.current) {
      setLoading(true);
    }
    const results = await Promise.allSettled([
      serverApi.getStatus(),
      setupApi.getPrerequisites(),
      setupApi.getRuntime(),
      setupApi.getStartup(),
      setupApi.getHost(),
      serverApi.getVersion(),
    ]);
    if (!mountedRef.current) return;

    const [statusRes, checksRes, runtimeRes, startupRes, hostRes, versionRes] = results;
    const nextStatus = settledValue(statusRes);
    const checks = settledValue(checksRes);
    const nextRuntime = settledValue(runtimeRes);
    const startupResValue = settledValue(startupRes);
    const hostResValue = settledValue(hostRes);
    const versionResValue = settledValue(versionRes);

    if (nextStatus) setStatus(nextStatus);
    if (checks) setPrerequisites(checks);
    if (nextRuntime) setRuntime(nextRuntime.mode);
    if (startupResValue) setStartup(startupResValue);
    if (hostResValue) setHost(hostResValue);
    if (versionResValue) setVersionInfo(versionResValue);

    setMessage(settledErrorMessage(results));
    setLoading(false);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    if (loading || (host && status)) return;
    const timer = window.setTimeout(() => void refresh(), 5000);
    return () => window.clearTimeout(timer);
  }, [host, loading, refresh, status]);

  const trackJob = useCallback(async (job: Job) => {
    if (!job.id) return;
    if (trackedJobIdRef.current === job.id) {
      setActiveJob(job);
      return;
    }
    trackedJobIdRef.current = job.id;
    setActiveJob(job);
    const shouldContinue = () => mountedRef.current && trackedJobIdRef.current === job.id;
    const done = await tasksApi.waitForJob(job.id, (nextJob) => {
      if (shouldContinue()) {
        setActiveJob(nextJob);
      }
    }, shouldContinue);
    if (!mountedRef.current || trackedJobIdRef.current !== job.id) {
      return;
    }
    setActiveJob(done);
    trackedJobIdRef.current = null;
    setMessage(done.status === 'success' ? t('setupComponents.taskCompleted') : done.error || t('setupComponents.taskFailed'));
    await refresh();
    if (done.type === 'update' || done.type === 'smart_update' || done.type === 'version_check') {
      const refreshedVersion = await serverApi.getVersion();
      if (mountedRef.current) setVersionInfo(refreshedVersion);
    }
  }, [refresh, t]);

  useEffect(() => {
    let cancelled = false;

    const recoverActiveJob = async () => {
      try {
        const jobs = await tasksApi.getJobs();
        const job = jobs.find(isRecoverableSetupJob);
        if (cancelled || !job || trackedJobIdRef.current === job.id) {
          return;
        }
        await trackJob(job);
      } catch {
        // Job recovery is opportunistic; the regular status refresh still drives the setup page.
      } finally {
        if (!cancelled && mountedRef.current) setJobRecoveryComplete(true);
      }
    };

    void recoverActiveJob();
    return () => {
      cancelled = true;
    };
  }, [trackJob]);

  useEffect(() => {
    if (
      !jobRecoveryComplete
      || loading
      || !status?.installed
      || !versionInfo?.current_build_id
      || versionInfo.latest_build_id
      || (activeJob && !isJobDone(activeJob))
      || automaticVersionCheckAttemptedRef.current
    ) return;

    automaticVersionCheckAttemptedRef.current = true;
    void (async () => {
      try {
        const job = await serverApi.checkVersion();
        await trackJob(job);
      } catch (error) {
        if (mountedRef.current) setMessage(getErrorMessage(error));
      }
    })();
  }, [activeJob, jobRecoveryComplete, loading, status?.installed, trackJob, versionInfo?.current_build_id, versionInfo?.latest_build_id]);

  const runJob = async (start: () => Promise<Job>) => {
    try {
      const job = await start();
      await trackJob(job);
    } catch (error) {
      setMessage(getErrorMessage(error));
    }
  };

  const setRuntimeMode = async (mode: RuntimeMode) => {
    try {
      setRuntime(mode);
      await setupApi.setRuntime(mode);
      await refresh();
    } catch (error) {
      setMessage(getErrorMessage(error));
    }
  };

  const updateStartup = (key: keyof StartupConfig, value: string | number | boolean) => {
    if (!startup) return;
    setStartup({ ...startup, startup: { ...startup.startup, [key]: value } });
  };

  const saveStartup = async (room: StartupRoomUpdate) => {
    if (!startup) return false;
    try {
      const saved = await setupApi.setStartup({ ...startup.startup, ...room });
      setStartup(saved);
      setStatus((previous) => previous && { ...previous, pending_restart: saved.pending_restart });
      setMessage(t('setupComponents.startupArgumentsSaved'));
      return true;
    } catch (error) {
      setMessage(getErrorMessage(error));
      return false;
    }
  };

  const initializeConfig = async () => {
    try {
      const result = await setupApi.initializeConfig();
      setMessage(result.path ? t('setupComponents.configInitializedAt', { path: result.path }) : t('setupComponents.configInitialized'));
      await refresh();
    } catch (error) {
      setMessage(getErrorMessage(error));
    }
  };

  const startServer = async () => {
    try {
      await serverApi.start();
      setMessage(t('setupComponents.serverStartSent'));
      await refresh();
    } catch (error) {
      setMessage(getErrorMessage(error));
    }
  };


  return {
    loading, status, prerequisites, runtime, setRuntime, startup, versionInfo, setVersionInfo, host,
    activeJob, message, setMessage, mountedRef, refresh, trackJob, runJob, setRuntimeMode, updateStartup,
    saveStartup, initializeConfig, startServer,
  };
}
