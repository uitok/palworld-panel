import React, { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Activity, AlertTriangle, ArrowUpCircle, Bell, Check, Clock, Copy, Cpu, Home, Play, RefreshCw, Square, Sword, Terminal, Trash2, Users, Zap } from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { getErrorMessage } from '../api/client';
import { monitorApi } from '../api/monitor';
import { serverApi } from '../api/server';
import { setupApi } from '../api/setup';
import { tasksApi } from '../api/tasks';
import { useServerStore } from '../store/useServerStore';
import { ConfirmationPhraseInput } from '../components/ui/ConfirmDialog';
import { Dialog } from '../components/ui/Dialog';
import { StatCard } from '../components/ui/StatCard';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useDialogs } from '../components/ui/useDialogs';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import type { Job } from '../types';
import { bytesToGiB, chartTooltipFormatter, formatCPUPercent, toMonitorChartPoints } from '../utils/monitor';
import { useI18n } from '../i18n';

const stoppedMetrics = {
  server_fps: 0,
  current_players: 0,
  max_players: 32,
  uptime: 0,
  total_pals: 0,
  active_bases: 0,
  frame_time: 0,
};

const formatRAM = (bytes?: number) => {
  if (!bytes) return '0 GB';
  return `${bytesToGiB(bytes).toFixed(1)} GB`;
};

const worldResetPhrase = 'RESET WORLD';

const formatHost = (host: string) =>
  host.includes(':') && !(host.startsWith('[') && host.endsWith(']')) ? `[${host}]` : host;

const copyAddress = async (address: string) => {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(address);
      return true;
    }
  } catch {
    // Clipboard access can be denied even when the API is available.
  }

  const previousFocus = document.activeElement;
  const textarea = document.createElement('textarea');
  textarea.value = address;
  textarea.readOnly = true;
  textarea.tabIndex = -1;
  textarea.style.cssText = 'position: fixed; top: 0; left: 0; opacity: 0; pointer-events: none';
  document.body.append(textarea);
  try {
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, address.length);
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    textarea.remove();
    if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true });
  }
};

export const Dashboard: React.FC = () => {
  const { locale, t } = useI18n();
  const { confirm } = useDialogs();
  const { status: cachedStatus, setStatus, metrics: cachedMetrics, setMetrics, autoRefresh, refreshKey, triggerRefresh, session } = useServerStore();
  const [logSearch, setLogSearch] = useState('');
  const [logLevel, setLogLevel] = useState('');
  const [logChannel, setLogChannel] = useState<'game' | 'launcher' | 'paldefender-rest' | 'paldefender-summon-damage' | 'paldefender-damage'>('game');
  const [notice, setNotice] = useState<string | null>(null);
  const [copyResult, setCopyResult] = useState<{ address: string; success: boolean } | null>(null);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetConfirmation, setResetConfirmation] = useState('');
  const [resetJob, setResetJob] = useState<Job | null>(null);
  const [resetSubmitting, setResetSubmitting] = useState(false);
  const [versionJob, setVersionJob] = useState<Job | null>(null);
  const [versionBusy, setVersionBusy] = useState(false);
  const debouncedLogSearch = useDebouncedValue(logSearch, 300);
  const canResetWorld = Boolean(session?.permissions.includes('world:reset'));
  const canControlServer = !session || session.permissions.includes('server:control') || session.role === 'admin';

  const statusQuery = useQuery({
    queryKey: ['dashboard-status', refreshKey],
    queryFn: serverApi.getStatus,
    refetchInterval: autoRefresh ? 5000 : false,
    placeholderData: (previous) => previous,
  });

  const status = statusQuery.data ?? cachedStatus;
  const startupQuery = useQuery({
    queryKey: ['dashboard-startup', refreshKey],
    queryFn: () => setupApi.getStartup(),
    placeholderData: (previous) => previous,
    retry: false,
  });
  const startupResp = startupQuery.data;
  const startup = startupResp?.startup;
  const joinDetails = startupResp as { server_name?: string; server_password_configured?: boolean } | undefined;
  const roomName = typeof joinDetails?.server_name === 'string' ? joinDetails.server_name.trim() : '';
  const passwordConfigured = joinDetails?.server_password_configured;
  const publicHost = startup?.public_ip?.trim();
  const joinHost = publicHost || window.location.hostname || '127.0.0.1';
  const gamePort = status?.ports?.game || startup?.port || 8211;
  const joinPort = (publicHost && startup?.public_port) || gamePort;
  const joinAddress = `${formatHost(joinHost)}:${joinPort}`;
  const copyFeedback = copyResult?.address === joinAddress ? copyResult.success : undefined;

  useEffect(() => {
    if (!copyResult) return;
    const timeout = window.setTimeout(() => setCopyResult(null), 2000);
    return () => window.clearTimeout(timeout);
  }, [copyResult]);

  const metricsQuery = useQuery({
    queryKey: ['dashboard-metrics', refreshKey],
    queryFn: serverApi.getMetrics,
    enabled: status?.status === 'running',
    refetchInterval: autoRefresh && status?.status === 'running' ? 5000 : false,
    placeholderData: (previous) => previous,
  });

  const historyQuery = useQuery({
    queryKey: ['dashboard-history', 48, refreshKey],
    queryFn: () => monitorApi.history(48),
    placeholderData: (previous) => previous,
  });

  const snapshotQuery = useQuery({
    queryKey: ['dashboard-monitor-snapshot', refreshKey],
    queryFn: monitorApi.snapshot,
    refetchInterval: autoRefresh ? 5000 : false,
    placeholderData: (previous) => previous,
  });

  const logsQuery = useQuery({
    queryKey: ['dashboard-logs', 80, debouncedLogSearch, logLevel, logChannel, status?.status, refreshKey],
    queryFn: () => serverApi.getLogs(80, debouncedLogSearch, logLevel, '', logChannel),
    enabled: Boolean(status),
    refetchInterval: autoRefresh && status?.status === 'running' ? 3000 : false,
    placeholderData: (previous) => previous,
  });

  const worldQuery = useQuery({
    queryKey: ['dashboard-world', status?.status, refreshKey],
    queryFn: serverApi.getWorld,
    enabled: canResetWorld,
    placeholderData: (previous) => previous,
  });

  const versionQuery = useQuery({
    queryKey: ['dashboard-version', refreshKey],
    queryFn: () => (typeof serverApi.getVersion === 'function' ? serverApi.getVersion() : Promise.resolve(null)),
    enabled: Boolean(status?.installed),
    placeholderData: (previous) => previous,
    retry: false,
  });
  const versionInfo = versionQuery.data;
  const zh = locale === 'zh-CN';

  useEffect(() => {
    if (!statusQuery.data) return;
    setStatus(statusQuery.data);
    if (statusQuery.data.status !== 'running') {
      setMetrics(stoppedMetrics);
    }
  }, [setMetrics, setStatus, statusQuery.data]);

  useEffect(() => {
    if (metricsQuery.data) setMetrics(metricsQuery.data);
  }, [metricsQuery.data, setMetrics]);

  const chartData = useMemo(() => toMonitorChartPoints(historyQuery.data ?? []), [historyQuery.data]);

  const metrics = status?.status === 'running' ? (metricsQuery.data ?? cachedMetrics) : stoppedMetrics;
  const logResponse = logsQuery.data;
  const logs = logResponse?.logs ?? '';
  const loading = statusQuery.isLoading && !status;
  const queryNotice =
    notice ||
    (statusQuery.error
      ? getErrorMessage(statusQuery.error)
      : metricsQuery.error
        ? getErrorMessage(metricsQuery.error)
        : snapshotQuery.error
          ? getErrorMessage(snapshotQuery.error)
          : logsQuery.error
            ? getErrorMessage(logsQuery.error)
            : null);

  const refreshDashboard = async () => {
    await Promise.all([
      statusQuery.refetch(),
      startupQuery.refetch(),
      metricsQuery.refetch(),
      snapshotQuery.refetch(),
      historyQuery.refetch(),
      logsQuery.refetch(),
      ...(canResetWorld ? [worldQuery.refetch()] : []),
    ]);
  };

  const control = async (action: 'start' | 'stop' | 'forceStop') => {
    const text =
      action === 'start'
        ? t('ops.dashboard.confirmStart')
        : action === 'forceStop'
          ? t('ops.dashboard.confirmForceStop')
          : t('ops.dashboard.confirmStop');
    if (!await confirm({ message: text })) return;
    try {
      if (action === 'start') await serverApi.start();
      if (action === 'stop') await serverApi.safeStop(60, t('ops.dashboard.stopBroadcast'));
      if (action === 'forceStop') await serverApi.forceStop();
      setNotice(action === 'start' ? t('ops.dashboard.startSent') : action === 'forceStop' ? t('ops.dashboard.forceStopSent') : t('ops.dashboard.stopSubmitted'));
      triggerRefresh();
    } catch (error) {
      setNotice(getErrorMessage(error));
    }
  };

  const runVersionAction = async (kind: 'check' | 'update') => {
    if (kind === 'update' && status?.status === 'running') {
      const confirmed = await confirm({
        title: zh ? '更新 Palworld 服务端' : 'Update Palworld Server',
        message: zh
          ? '服务端正在运行中，更新前将自动备份并停止游戏服务端，确认立即更新吗？'
          : 'The server is running. It will be backed up and stopped before updating. Continue?',
      });
      if (!confirmed) return;
    }
    setVersionBusy(true);
    try {
      const job = kind === 'update' ? await serverApi.updateIfNeeded() : await serverApi.checkVersion();
      setVersionJob(job);
      const done = await tasksApi.waitForJob(job.id, setVersionJob);
      setNotice(
        done.status === 'success'
          ? (done.message || (kind === 'update' ? (zh ? '服务端更新已完成' : 'Server update completed.') : (zh ? '版本检查已完成' : 'Version check completed.')))
          : (done.error || (zh ? '服务端版本操作失败' : 'Server version task failed.')),
      );
      await Promise.all([statusQuery.refetch(), versionQuery.refetch()]);
      triggerRefresh();
    } catch (error) {
      setNotice(getErrorMessage(error));
    } finally {
      setVersionBusy(false);
    }
  };

  const openWorldReset = async () => {
    setResetConfirmation('');
    setResetJob(null);
    setResetOpen(true);
    await worldQuery.refetch();
  };

  const resetWorld = async () => {
    const world = worldQuery.data;
    if (!world?.active_world_id || resetConfirmation !== worldResetPhrase) return;
    setResetSubmitting(true);
    try {
      const job = await serverApi.resetWorld(world.active_world_id, resetConfirmation);
      setResetJob(job);
      const done = await tasksApi.waitForJob(job.id, setResetJob);
      setNotice(done.status === 'success' ? t('ops.dashboard.resetSuccess') : done.error || t('ops.dashboard.resetFailure'));
      await Promise.all([statusQuery.refetch(), worldQuery.refetch(), logsQuery.refetch()]);
      triggerRefresh();
    } catch (error) {
      setNotice(getErrorMessage(error));
    } finally {
      setResetSubmitting(false);
    }
  };

  const logEmptyText = (() => {
    if (logs) return logs;
    switch (logResponse?.reason) {
      case 'waiting_for_output':
        return t('ops.dashboard.waitingLogs');
      case 'not_started':
        return t('ops.dashboard.stoppedLogs');
      case 'no_available_output':
        return t('ops.dashboard.noOutput');
      case 'no_collection_source':
        return t('ops.dashboard.noLogSource');
      default:
        return t('ops.dashboard.noLogs');
    }
  })();

  const formatUptime = (seconds?: number) => {
    if (!seconds) return t('ops.dashboard.offline');
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    return t('ops.dashboard.uptime', { days, hours, minutes });
  };

  const latestChart = useMemo(() => chartData[chartData.length - 1], [chartData]);
  const latestSample = snapshotQuery.data?.sample ?? historyQuery.data?.[historyQuery.data.length - 1];
  const hasMemoryPercent = chartData.some((point) => point.memoryPercent != null);
  const hasMemoryUsage = chartData.some((point) => point.memoryGiB != null);
  const latestMemoryText = !latestSample?.memory_available
    ? t('ops.dashboard.memoryUnavailable')
    : latestChart?.memoryPercent != null
      ? t('ops.dashboard.memoryPercent', { percent: latestChart.memoryPercent.toFixed(1) })
      : latestChart?.memoryGiB != null
        ? t('ops.dashboard.memoryGiB', { size: latestChart.memoryGiB.toFixed(1) })
        : t('ops.dashboard.memoryValue', { memory_usage_bytes: formatRAM(latestSample.memory_usage_bytes) });
  const latestCPUText = latestSample?.cpu_available && Number.isFinite(latestSample.cpu_percent)
    ? formatCPUPercent(latestSample.cpu_percent, true)
    : t('ops.monitor.unavailable');
  const serverFacts = [
    { label: t('ops.dashboard.gamePort'), value: status?.ports?.game || 8211, detail: `REST ${status?.ports?.rest || 8212}`, icon: <Bell size={16} />, tone: 'text-sky-700 bg-sky-50' },
    { label: t('ops.dashboard.totalPals'), value: metrics?.total_pals || 0, detail: t('ops.dashboard.saveMetricsSource'), icon: <Sword size={16} />, tone: 'text-blue-700 bg-blue-50' },
    { label: t('ops.dashboard.activeBases'), value: metrics?.active_bases || 0, detail: t('ops.dashboard.worldStats'), icon: <Home size={16} />, tone: 'text-amber-700 bg-amber-50' },
    { label: 'Server FPS', value: metrics?.server_fps || 0, detail: `${metrics?.frame_time || 0} ms / frame`, icon: <Activity size={16} />, tone: 'text-emerald-700 bg-emerald-50' },
  ];

  if (loading && !status) {
    return (
      <div className="flex h-full items-center justify-center p-12 text-xs font-semibold text-slate-400">
        <RefreshCw className="mr-2 animate-spin text-sky-500" size={16} />
        {t('ops.dashboard.loading')}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6 p-4 sm:p-6 lg:p-8">
      {queryNotice && (
        <div className="rounded-xl border border-sky-200/80 bg-sky-50 px-4 py-3 text-sm font-semibold text-sky-800">
          {queryNotice}
        </div>
      )}

      <section className="pp-hero">
        <div className="pp-hero__state">
          <span className={`pp-pulse ${status?.status === 'running' ? '' : 'is-down'}`} />
          <span>
            <strong className="pp-hero__name">Palworld Dedicated Server</strong>
            <span className="pp-hero__addr">0.0.0.0:{status?.ports?.game || 8211} · REST {status?.ports?.rest || 8212}</span>
          </span>
        </div>
        <span className="pp-hero__divider" />
        <span className="pp-hero__item">{t('ops.dashboard.uptimeLabel')}<strong>{formatUptime(metrics?.uptime)}</strong></span>
        <span className="pp-hero__item">{t('ops.dashboard.onlinePlayers')}<strong>{metrics?.current_players || 0} / {metrics?.max_players || 32}</strong></span>
        <span className="pp-hero__item">Server FPS<strong>{metrics?.server_fps || 0}</strong></span>
        <div className="pp-hero__actions">
          <button type="button" onClick={() => void control('start')} disabled={status?.status === 'running' || versionBusy} className="pp-btn pp-btn--ghost pp-btn--sm"><Play size={13} />{t('ops.dashboard.start')}</button>
          <button type="button" onClick={() => void control('stop')} disabled={status?.status !== 'running' || versionBusy} className="pp-btn pp-btn--danger-ghost pp-btn--sm"><Square size={13} />{t('ops.dashboard.stop')}</button>
          {canControlServer && status?.installed && (
            versionInfo?.update_available ? (
              <button
                type="button"
                disabled={versionBusy}
                onClick={() => void runVersionAction('update')}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-extrabold text-white shadow-sm hover:bg-amber-600 disabled:opacity-50"
              >
                <ArrowUpCircle size={14} />
                {zh ? '更新游戏服务端' : 'Update Server'}
              </button>
            ) : (
              <button
                type="button"
                disabled={versionBusy}
                onClick={() => void runVersionAction('check')}
                className="inline-flex items-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-xs font-bold text-sky-700 hover:bg-sky-100 disabled:opacity-50"
              >
                <RefreshCw size={13} className={versionBusy ? 'animate-spin' : ''} />
                {zh ? '检查游戏更新' : 'Check Game Update'}
              </button>
            )
          )}
        </div>
      </section>

      {(versionInfo?.update_available || (versionJob && versionJob.status === 'running')) && (
        <section role="status" className="flex flex-col gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-sm font-extrabold text-amber-900">
              <ArrowUpCircle size={17} className="shrink-0 text-amber-600" />
              <span>
                {versionJob && versionJob.status === 'running'
                  ? (zh ? `正在执行版本任务：${versionJob.message || versionJob.type} (${versionJob.progress}%)` : `Running version task: ${versionJob.message || versionJob.type} (${versionJob.progress}%)`)
                  : (zh ? `发现 Palworld 服务端新版本（Build ${versionInfo?.current_build_id || '-'} → ${versionInfo?.latest_build_id || '-'}）` : `Palworld server update available (Build ${versionInfo?.current_build_id || '-'} -> ${versionInfo?.latest_build_id || '-'})`)}
              </span>
            </div>
            {versionInfo?.compatibility_warnings?.length ? (
              <p className="mt-1 text-xs font-semibold text-amber-800">{versionInfo.compatibility_warnings.join('；')}</p>
            ) : (
              <p className="mt-1 text-xs font-medium text-amber-800">
                {zh ? '点击右侧按钮将自动备份当前存档与配置，并通过 SteamCMD 更新服务端至最新版本。' : 'Click the button to back up saves/config and update the server via SteamCMD.'}
              </p>
            )}
          </div>
          {canControlServer && (
            <div className="flex shrink-0 flex-wrap gap-2">
              <button
                type="button"
                disabled={versionBusy}
                onClick={() => void runVersionAction('update')}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2.5 text-xs font-extrabold text-white shadow-sm hover:bg-amber-700 disabled:opacity-50"
              >
                <ArrowUpCircle size={15} />
                {zh ? '立即备份并更新服务端' : 'Backup & Update Server'}
              </button>
              <button
                type="button"
                disabled={versionBusy}
                onClick={() => void runVersionAction('check')}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-white px-3 py-2.5 text-xs font-bold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
              >
                <RefreshCw size={13} className={versionBusy ? 'animate-spin' : ''} />
                {zh ? '重新检查' : 'Re-check'}
              </button>
            </div>
          )}
        </section>
      )}

      <section aria-labelledby="dashboard-join-title" className="flex flex-col gap-4 rounded-2xl border border-sky-200 bg-sky-50 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id="dashboard-join-title" className="text-sm font-bold text-slate-900">{t('ops.dashboard.joinAddress')}</h3>
            <span className="rounded-full bg-white px-2.5 py-1 text-xs font-semibold text-sky-800">
              {t(publicHost ? 'ops.dashboard.joinPublicSource' : 'ops.dashboard.joinPanelSource')}
            </span>
          </div>
          <code className="mt-1 block break-all font-mono text-lg font-bold text-slate-900">{joinAddress}</code>
          {(roomName || typeof passwordConfigured === 'boolean') && (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs font-medium text-slate-600">
              {roomName && <span className="break-all">{t('ops.dashboard.joinRoomName', { name: roomName })}</span>}
              {typeof passwordConfigured === 'boolean' && (
                <span className="rounded-full bg-white px-2.5 py-1">
                  {t(passwordConfigured ? 'ops.dashboard.joinPasswordSet' : 'ops.dashboard.joinNoPassword')}
                </span>
              )}
            </div>
          )}
        </div>
        <div className="flex shrink-0 flex-col items-start gap-1 sm:items-end">
          <button
            type="button"
            disabled={startupQuery.isPending}
            onClick={async () => setCopyResult({ address: joinAddress, success: await copyAddress(joinAddress) })}
            className="inline-flex h-9 items-center gap-2 rounded-lg border border-sky-200 bg-white px-3 text-xs font-bold text-sky-800 hover:bg-sky-100 disabled:opacity-50"
          >
            {copyFeedback ? <Check size={14} /> : <Copy size={14} />}
            <span aria-live="polite">{t(copyFeedback ? 'ops.dashboard.joinCopied' : 'ops.dashboard.joinCopy')}</span>
          </button>
          {copyFeedback === false && <span role="status" className="text-xs text-rose-700">{t('ops.dashboard.joinCopyFailed')}</span>}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard title={t('ops.dashboard.onlinePlayers')} value={`${metrics?.current_players || 0} / ${metrics?.max_players || 32}`} icon={<Users size={16} />} trend={t('ops.dashboard.monitorSource')} trendType="info" color="sky" />
        <StatCard title={t('ops.dashboard.serverStatus')} value={status?.status === 'running' ? t('ops.dashboard.running') : t('ops.dashboard.stopped')} icon={<Activity size={16} />} trend={status?.setup_step || 'prerequisites'} trendType={status?.status === 'running' ? 'up' : 'down'} color={status?.status === 'running' ? 'emerald' : 'rose'} />
        <StatCard title={t('ops.dashboard.systemUsage')} value={latestCPUText} icon={<Cpu size={16} />} trend={latestMemoryText} trendType="neutral" color="blue" />
        <StatCard title={t('ops.dashboard.worldUptime')} value={formatUptime(metrics?.uptime)} icon={<Clock size={16} />} trend={status?.pending_restart ? t('ops.dashboard.restartPending') : t('ops.dashboard.configActive')} trendType={status?.pending_restart ? 'down' : 'up'} color="emerald" />
      </div>

      <section className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-slate-200 bg-slate-200 lg:grid-cols-4">
        {serverFacts.map((fact) => (
          <div key={fact.label} className="flex min-w-0 items-center gap-3 bg-white px-4 py-4 sm:px-5">
            <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${fact.tone}`}>{fact.icon}</span>
            <span className="min-w-0">
              <span className="block truncate text-xs font-semibold text-slate-500">{fact.label}</span>
              <strong className="mt-0.5 block truncate text-lg font-bold tracking-tight text-slate-900">{fact.value}</strong>
              <span className="hidden truncate text-[11px] font-medium text-slate-400 sm:block">{fact.detail}</span>
            </span>
          </div>
        ))}
      </section>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm sm:p-6 xl:col-span-2">
          <div className="mb-5 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <h3 className="text-base font-bold tracking-tight text-slate-900">{t('ops.dashboard.playersAndLoad')}</h3>
            <span className="text-xs font-semibold text-slate-500">{t('ops.dashboard.historySource')}</span>
          </div>
          <div className="grid h-[420px] grid-cols-1 gap-6 lg:h-64 lg:grid-cols-2">
            <div className="flex min-h-0 flex-col gap-2">
              <span className="text-xs font-bold text-slate-500">{t('ops.dashboard.playersTrend')}</span>
              {chartData.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={chartData} margin={{ top: 5, right: 10, left: -25, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#edf1f6" />
                    <XAxis dataKey="time" stroke="#8997aa" fontSize={10} tickLine={false} axisLine={false} />
                    <YAxis stroke="#8997aa" fontSize={10} tickLine={false} axisLine={false} allowDecimals={false} />
                    <Tooltip contentStyle={{ fontSize: '12px', borderRadius: '10px', border: '1px solid #dce3ec', boxShadow: '0 12px 30px -18px rgba(8,17,31,.35)' }} />
                    <Line type="monotone" dataKey="players" name={t('ops.dashboard.playerCount')} stroke="#356a9a" strokeWidth={2.5} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              ) : (
                <EmptyChart />
              )}
            </div>
            <div className="flex min-h-0 flex-col gap-2">
              <span className="text-xs font-bold text-slate-500">{t('ops.dashboard.resourceTrend')}</span>
              {chartData.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartData} margin={{ top: 5, right: 10, left: -25, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#edf1f6" />
                    <XAxis dataKey="time" stroke="#8997aa" fontSize={10} tickLine={false} axisLine={false} />
                    <YAxis yAxisId="percent" stroke="#8997aa" fontSize={10} tickLine={false} axisLine={false} domain={[0, 100]} tickFormatter={(value) => `${value}%`} />
                    {!hasMemoryPercent && hasMemoryUsage && (
                      <YAxis yAxisId="memory" orientation="right" stroke="#8997aa" fontSize={10} tickLine={false} axisLine={false} width={34} tickFormatter={(value) => `${value}G`} />
                    )}
                    <Tooltip formatter={chartTooltipFormatter} contentStyle={{ fontSize: '12px', borderRadius: '10px', border: '1px solid #dce3ec', boxShadow: '0 12px 30px -18px rgba(8,17,31,.35)' }} />
                    <Area yAxisId="percent" type="monotone" dataKey="cpu" name="CPU (%)" stroke="#4f7cff" fill="#dfe9ff" strokeWidth={1.5} connectNulls />
                    {hasMemoryPercent ? (
                      <Area yAxisId="percent" type="monotone" dataKey="memoryPercent" name={t('ops.dashboard.chartMemoryPercent')} stroke="#4c7ea8" fill="#e7eef4" strokeWidth={1.5} connectNulls />
                    ) : hasMemoryUsage ? (
                      <Area yAxisId="memory" type="monotone" dataKey="memoryGiB" name={t('ops.dashboard.chartMemoryGiB')} stroke="#4c7ea8" fill="#e7eef4" strokeWidth={1.5} connectNulls />
                    ) : null}
                  </AreaChart>
                </ResponsiveContainer>
              ) : (
                <EmptyChart />
              )}
            </div>
          </div>
        </section>

        <section className="flex flex-col justify-between rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm sm:p-6">
          <div>
            <h3 className="text-base font-bold tracking-tight text-slate-900">{t('ops.dashboard.processControl')}</h3>
            <p className="mt-2 text-sm font-medium leading-6 text-slate-500">
              {t('ops.dashboard.processDescription')}
            </p>
            <div className="mt-5 rounded-xl border border-slate-200/80 bg-slate-50 p-4">
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-semibold text-slate-600">{t('ops.dashboard.currentStatus')}</span>
                <StatusBadge status={status?.status || 'stopped'} />
              </div>
              <p className="mt-3 break-all font-mono text-[10px] text-slate-400">
                {status?.paths?.palworld_settings || t('ops.dashboard.missingConfigPath')}
              </p>
            </div>
          </div>
          <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <button
              type="button"
              onClick={() => control('start')}
              disabled={status?.status === 'running' || status?.status === 'starting'}
              className="flex h-10 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-3 text-xs font-bold text-white transition-colors hover:bg-emerald-700 disabled:opacity-40"
            >
              <Play size={14} />
              {t('ops.dashboard.start')}
            </button>
            <button
              type="button"
              onClick={() => control('stop')}
              disabled={status?.status === 'stopped' || status?.status === 'stopping'}
              className="flex h-10 items-center justify-center gap-2 rounded-xl bg-rose-600 px-3 text-xs font-bold text-white transition-colors hover:bg-rose-700 disabled:opacity-40"
            >
              <Square size={14} />
              {t('ops.dashboard.stop')}
            </button>
            <button
              type="button"
              onClick={() => control('forceStop')}
              disabled={status?.status === 'stopped' || status?.status === 'stopping'}
              className="flex h-10 items-center justify-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 text-xs font-bold text-amber-800 transition-colors hover:bg-amber-100 disabled:opacity-40"
            >
              <Zap size={14} />
              {t('ops.dashboard.forceStop')}
            </button>
          </div>
          {canResetWorld && (
            <button
              type="button"
              onClick={() => void openWorldReset()}
              className="mt-3 flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 text-xs font-bold text-rose-700 transition-colors hover:bg-rose-100"
            >
              <Trash2 size={14} />
              {t('ops.dashboard.resetWorld')}
            </button>
          )}
        </section>
      </div>

      <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm sm:p-6">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <div className="rounded-lg bg-slate-100 p-2 text-slate-600">
              <Terminal size={15} />
            </div>
            <h3 className="text-base font-bold tracking-tight text-slate-900">{t('ops.dashboard.liveLogs')}</h3>
            {logResponse && (
              <span className="truncate rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-500">
                {logResponse.source === 'paldefender-game' ? t('ops.dashboard.gameEvents') : logResponse.source === 'paldefender-rest' ? 'PalDefender REST' : logResponse.source === 'paldefender-summon-damage' ? t('ops.dashboard.paldefenderSummonDamage') : logResponse.source === 'paldefender-damage' ? t('ops.dashboard.paldefenderDamage') : logResponse.source === 'file' ? t('ops.dashboard.launcherLogs') : logResponse.source === 'docker' ? t('ops.dashboard.dockerLogs') : t('ops.dashboard.noSource')}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => void refreshDashboard()}
            className="flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50"
          >
            <RefreshCw size={13} />
            {t('common.refresh')}
          </button>
        </div>
        <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-[180px_1fr_160px]">
          <select
            aria-label={t('ops.dashboard.logSource')}
            value={logChannel}
            onChange={(event) => setLogChannel(event.target.value as 'game' | 'launcher' | 'paldefender-rest' | 'paldefender-summon-damage' | 'paldefender-damage')}
            className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 shadow-sm focus:border-sky-500 focus:outline-none"
          >
            <option value="game">{t('ops.dashboard.gameEvents')}</option>
            <option value="launcher">{t('ops.dashboard.launcherOutput')}</option>
            <option value="paldefender-rest">PalDefender REST</option>
            <option value="paldefender-summon-damage">{t('ops.dashboard.paldefenderSummonDamage')}</option>
            <option value="paldefender-damage">{t('ops.dashboard.paldefenderDamage')}</option>
          </select>
          <input
            type="search"
            value={logSearch}
            onChange={(event) => setLogSearch(event.target.value)}
            placeholder={t('ops.dashboard.searchLogs')}
            className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 shadow-sm focus:border-sky-500 focus:outline-none"
          />
          <select
            value={logLevel}
            onChange={(event) => setLogLevel(event.target.value)}
            className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 shadow-sm focus:border-sky-500 focus:outline-none"
          >
            <option value="">{t('ops.dashboard.allLogLevels')}</option>
            <option value="error">Error</option>
            <option value="warn">Warn</option>
            <option value="info">Info</option>
          </select>
        </div>
        <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-xl border border-slate-800 bg-slate-950 p-4 font-mono text-[12px] leading-6 text-emerald-300 shadow-inner">
          {logEmptyText}
        </pre>
      </section>

      {resetOpen && canResetWorld && (
        <Dialog title={<span className="flex items-center gap-2"><AlertTriangle size={18} className="text-rose-600" />{t('ops.dashboard.resetTitle')}</span>} onClose={() => setResetOpen(false)} className="max-w-xl">
          <div className="mt-4 space-y-5">
            {worldQuery.isLoading ? (
              <div className="py-8 text-center text-xs font-semibold text-slate-400"><RefreshCw className="mr-2 inline animate-spin" size={14} />{t('ops.dashboard.loadingWorld')}</div>
            ) : (
              <>
                <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="rounded-lg border border-slate-100 bg-slate-50 p-3"><dt className="text-[10px] font-bold text-slate-400">{t('ops.dashboard.worldId')}</dt><dd className="mt-1 break-all font-mono text-xs font-bold text-slate-700">{worldQuery.data?.active_world_id || '-'}</dd></div>
                  <div className="rounded-lg border border-slate-100 bg-slate-50 p-3"><dt className="text-[10px] font-bold text-slate-400">{t('ops.dashboard.worldModified')}</dt><dd className="mt-1 text-xs font-bold text-slate-700">{worldQuery.data?.last_modified ? new Date(worldQuery.data.last_modified).toLocaleString(locale) : '-'}</dd></div>
                  <div className="rounded-lg border border-slate-100 bg-slate-50 p-3"><dt className="text-[10px] font-bold text-slate-400">{t('ops.dashboard.worldStatus')}</dt><dd className="mt-1 text-xs font-bold text-slate-700">{worldQuery.data?.server_running ? t('ops.dashboard.worldRestart') : t('ops.dashboard.stopped')}</dd></div>
                </dl>

                <div className="rounded-lg border border-emerald-100 bg-emerald-50 p-4">
                  <p className="text-xs font-bold text-emerald-800">{t('ops.dashboard.resetKeeps')}</p>
                  <p className="mt-2 text-[11px] font-semibold leading-6 text-emerald-700">{t('ops.dashboard.resetKeptFiles')}</p>
                </div>

                {!worldQuery.data?.reset_available && (
                  <div className="rounded-lg border border-amber-100 bg-amber-50 px-4 py-3 text-xs font-semibold text-amber-700">
                    {t('ops.dashboard.resetUnavailable', { reason: worldQuery.data?.reset_unavailable_reason || t('ops.dashboard.worldUnavailable') })}
                  </div>
                )}

                <ConfirmationPhraseInput phrase={worldResetPhrase} value={resetConfirmation} onChange={setResetConfirmation} />
              </>
            )}

            {resetJob && (
              <div className="rounded-lg border border-slate-100 bg-slate-50 p-4">
                <div className="flex items-center justify-between gap-3 text-xs font-semibold text-slate-600"><span>{resetJob.message || t('ops.dashboard.resetJob')}</span><span>{resetJob.progress}%</span></div>
                <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-200"><div className="h-full bg-rose-500 transition-all" style={{ width: `${resetJob.progress}%` }} /></div>
                {resetJob.error && <p className="mt-3 break-words text-[11px] font-semibold leading-5 text-rose-700">{resetJob.error}</p>}
              </div>
            )}

            <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
              <button type="button" onClick={() => setResetOpen(false)} className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50">{t('common.close')}</button>
              <button
                type="button"
                onClick={() => void resetWorld()}
                disabled={!worldQuery.data?.reset_available || resetConfirmation !== worldResetPhrase || resetSubmitting}
                className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {resetSubmitting ? <RefreshCw className="animate-spin" size={14} /> : <Trash2 size={14} />}
                {t('ops.dashboard.executeReset')}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
};

const EmptyChart = () => {
  const { t } = useI18n();
  return (
    <div className="flex h-full items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50 text-sm font-medium text-slate-500">
      {t('ops.dashboard.emptyHistory')}
    </div>
  );
};
