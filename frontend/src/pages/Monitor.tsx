import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, AlertCircle, Bug, Container, Cpu, FileText, HardDrive, MemoryStick, RefreshCw, RotateCcw, ShieldCheck, TriangleAlert } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Area, AreaChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { getErrorMessage } from '../api/client';
import { monitorApi } from '../api/monitor';
import { useServerStore } from '../store/useServerStore';
import type { MonitorSample } from '../types';
import { StatCard } from '../components/ui/StatCard';
import { StatusBadge } from '../components/ui/StatusBadge';
import { chartTooltipFormatter, percent, toMonitorChartPoints } from '../utils/monitor';
import { formatBytes } from '../utils/format';
import { useEventStream } from '../hooks/useEventStream';
import { useI18n, type Locale } from '../i18n';

type Translate = ReturnType<typeof useI18n>['t'];

const snapshotKey = ['monitor', 'snapshot'] as const;
const historyKey = ['monitor', 'history', 120] as const;
const debugKey = ['monitor', 'debug'] as const;
const monitorFallbackMs = 90_000;
const emptyHistory: MonitorSample[] = [];

export const Monitor: React.FC = () => {
  const { locale, t } = useI18n();
  const { refreshKey, autoRefresh } = useServerStore();
  const queryClient = useQueryClient();
  const lastRefreshKey = useRef(refreshKey);
  const snapshotQuery = useQuery({
    queryKey: snapshotKey,
    queryFn: monitorApi.snapshot,
    refetchOnReconnect: autoRefresh,
  });
  const historyQuery = useQuery({
    queryKey: historyKey,
    queryFn: ({ signal }) => monitorApi.history(120, signal),
    refetchOnReconnect: autoRefresh,
  });
  // Monitor events carry sample changes, so refresh the debug setting separately.
  const debugQuery = useQuery({
    queryKey: debugKey,
    queryFn: ({ signal }) => monitorApi.debugStatus(signal),
    refetchInterval: autoRefresh ? monitorFallbackMs : false,
    refetchOnWindowFocus: autoRefresh,
    refetchOnReconnect: autoRefresh,
  });
  const snapshot = snapshotQuery.data?.sample ?? null;
  const history = historyQuery.data ?? emptyHistory;
  const loading = snapshotQuery.isPending || historyQuery.isPending;
  const debugStatus = debugQuery.data;
  const [debugSaving, setDebugSaving] = useState(false);
  const [debugError, setDebugError] = useState<unknown>(null);
  const requestError = debugError || snapshotQuery.error || historyQuery.error || debugQuery.error;
  const error = requestError ? getErrorMessage(requestError) : null;

  useEffect(() => {
    if (lastRefreshKey.current === refreshKey) return;
    lastRefreshKey.current = refreshKey;
    void queryClient.invalidateQueries({ queryKey: ['monitor'] });
  }, [queryClient, refreshKey]);

  useEventStream({
    enabled: autoRefresh,
    topics: ['monitor'],
    fallbackMs: monitorFallbackMs,
    onRefresh: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: snapshotKey, exact: true }),
      queryClient.invalidateQueries({ queryKey: historyKey, exact: true }),
    ]),
  });

  const toggleDebug = async () => {
    if (!debugStatus || debugSaving) return;
    setDebugSaving(true);
    try {
      const next = await monitorApi.setDebug(!debugStatus.enabled);
      queryClient.setQueryData(debugKey, next);
      // Supersede a status request that may have started before the write.
      void queryClient.invalidateQueries({ queryKey: debugKey, exact: true });
      setDebugError(null);
    } catch (toggleError) {
      setDebugError(toggleError);
    } finally {
      setDebugSaving(false);
    }
  };

  const chartData = useMemo(() => toMonitorChartPoints(history), [history]);

  const memoryPct = snapshot ? percent(snapshot.workload_memory_usage_bytes, snapshot.workload_memory_limit_bytes) : null;
  const hasMemoryPercent = chartData.some((point) => point.memoryPercent != null);
  const hasMemoryUsage = chartData.some((point) => point.memoryGiB != null);
  const memoryTrend =
    snapshot?.workload_memory_available && memoryPct != null
      ? `${memoryPct.toFixed(1)}% / ${formatBytes(snapshot.workload_memory_limit_bytes)}`
      : snapshot?.workload_memory_available
        ? t('ops.monitor.memoryWithoutLimit')
        : snapshot?.unavailable_reason || t('ops.monitor.notCollected');
  const diskUsedPct = snapshot
    ? percent(Math.max(0, snapshot.disk_total_bytes - snapshot.disk_free_bytes), snapshot.disk_total_bytes)
    : null;

  if (loading && !snapshot && history.length === 0) {
    return (
      <div className="flex h-full items-center justify-center p-12 text-xs font-semibold text-slate-400">
        <RefreshCw className="mr-2 animate-spin text-sky-500" size={16} />
        {t('ops.monitor.loading')}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6 p-4 sm:p-6 lg:p-8">
      {error && (
        <div className="rounded-2xl border border-rose-100 bg-rose-50 px-5 py-3 text-xs font-semibold text-rose-700">
          <AlertCircle className="mr-2 inline" size={14} />
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6">
        <StatCard
          title={t('ops.monitor.onlinePlayers')}
          value={snapshot ? `${snapshot.current_players} / ${snapshot.max_players || '-'}` : t('ops.monitor.unavailable')}
          icon={<Activity size={16} />}
          trend={t('ops.monitor.sampleSource')}
          trendType="info"
          color="sky"
        />
        <StatCard
          title="CPU"
          value={snapshot?.cpu_available ? `${snapshot.cpu_percent.toFixed(1)}%` : t('ops.monitor.unavailable')}
          icon={<Cpu size={16} />}
          trend={snapshot?.cpu_available ? t('ops.monitor.collected') : snapshot?.unavailable_reason || t('ops.monitor.notCollected')}
          trendType={snapshot?.cpu_available ? 'neutral' : 'down'}
          color="blue"
        />
        <StatCard
          title={t('ops.monitor.hostMemory')}
          value={snapshot?.host_memory_available ? formatBytes(Math.max(0, snapshot.host_memory_total_bytes - snapshot.host_memory_available_bytes)) : t('ops.monitor.unavailable')}
          icon={<MemoryStick size={16} />}
          trend={snapshot?.host_memory_available ? t('ops.monitor.hostMemoryAvailable', { host_memory_available_bytes: formatBytes(snapshot.host_memory_available_bytes), host_memory_total_bytes: formatBytes(snapshot.host_memory_total_bytes) }) : t('ops.monitor.notCollected')}
          trendType={snapshot?.host_memory_available ? 'neutral' : 'down'}
          color="emerald"
        />
        <StatCard
          title={t('ops.monitor.workloadMemory')}
          value={snapshot?.workload_memory_available ? formatBytes(snapshot.workload_memory_usage_bytes) : t('ops.monitor.unavailable')}
          icon={<Container size={16} />}
          trend={memoryTrend}
          trendType={snapshot?.workload_memory_available ? 'neutral' : 'down'}
          color="blue"
        />
        <StatCard
          title={t('ops.monitor.swapSpace')}
          value={snapshot?.host_memory_available && snapshot.host_swap_total_bytes > 0 ? formatBytes(snapshot.host_swap_free_bytes) : t('ops.monitor.notConfigured')}
          icon={<RotateCcw size={16} />}
          trend={snapshot?.host_swap_total_bytes ? t('ops.monitor.swapAvailable', { host_swap_free_bytes: formatBytes(snapshot.host_swap_free_bytes), host_swap_total_bytes: formatBytes(snapshot.host_swap_total_bytes) }) : t('ops.monitor.swapNotConfigured')}
          trendType={snapshot?.host_swap_total_bytes ? 'neutral' : 'info'}
          color="amber"
        />
        <StatCard
          title={t('ops.monitor.disk')}
          value={snapshot?.disk_available ? formatBytes(snapshot.disk_free_bytes) : t('ops.monitor.unavailable')}
          icon={<HardDrive size={16} />}
          trend={diskUsedPct == null ? t('ops.monitor.notCollected') : t('ops.monitor.diskUsed', { value1: diskUsedPct.toFixed(1) })}
          trendType={snapshot?.disk_available ? 'neutral' : 'down'}
          color="amber"
        />
      </div>

      <section className="border-y border-slate-100 bg-white px-5 py-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <TriangleAlert size={16} className={snapshot?.oom_killed ? 'text-rose-500' : 'text-slate-400'} />
              <h3 className="text-[14px] font-bold text-slate-800">{t('ops.monitor.workloadLifecycle')}</h3>
            </div>
            <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-xs font-semibold text-slate-600">
              <span>{!snapshot?.lifecycle_available ? t('ops.monitor.oomUnknown') : snapshot.oom_killed ? t('ops.monitor.oomOccurred') : t('ops.monitor.oomNone')}</span>
              <span>{!snapshot?.lifecycle_available ? t('ops.monitor.exitUnknown') : snapshot.finished_at ? t('ops.monitor.exitCode', { exit_code: snapshot.exit_code }) : t('ops.monitor.noExit')}</span>
              <span>{snapshot?.lifecycle_available ? t('ops.monitor.restartCount', { restart_count: snapshot.restart_count }) : t('ops.monitor.restartUnknown')}</span>
              <span>{t('ops.monitor.started', { time: snapshot?.started_at ? formatLifecycleTime(locale, snapshot.started_at) : t('ops.monitor.notCollected') })}</span>
              <span>{t('ops.monitor.finished', { time: snapshot?.lifecycle_available ? formatLifecycleTime(locale, snapshot.finished_at) : t('ops.monitor.notCollected') })}</span>
            </div>
          </div>
          <Link to="/dashboard" className="inline-flex shrink-0 items-center gap-2 text-xs font-bold text-sky-700 hover:text-sky-800">
            <RotateCcw size={14} />
            {t('ops.monitor.safeRestart')}
          </Link>
        </div>
        {snapshot?.risk_reasons.length ? (
          <ul className="mt-4 grid gap-2 md:grid-cols-2" aria-label={t('ops.monitor.riskReasons')}>
            {snapshot.risk_reasons.map((reason) => (
              <li key={reason.code} className={`border-l-2 px-3 py-2 text-xs font-semibold ${reason.severity === 'critical' ? 'border-rose-400 bg-rose-50 text-rose-800' : 'border-amber-400 bg-amber-50 text-amber-800'}`}>
                <span className="mr-2 font-mono text-[10px]">{reason.code}</span>
                {monitorRiskText(t, reason, snapshot.exit_code)}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-4 text-xs font-semibold text-emerald-700">{t('ops.monitor.noDerivedRisks')}</p>
        )}
      </section>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <ChartCard title={t('ops.monitor.playerHistory')}>
          {chartData.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData} margin={{ top: 5, right: 10, left: -25, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                <XAxis dataKey="time" stroke="#94a3b8" fontSize={10} tickLine={false} />
                <YAxis stroke="#94a3b8" fontSize={10} tickLine={false} allowDecimals={false} />
                <Tooltip contentStyle={{ fontSize: '11px', borderRadius: '12px', border: '1px solid #f1f5f9' }} />
                <Line type="monotone" dataKey="players" name={t('ops.monitor.playerCount')} stroke="#0ea5e9" strokeWidth={2.5} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          ) : (
            <EmptyChart />
          )}
        </ChartCard>

        <ChartCard title={t('ops.monitor.resourceHistory')}>
          {chartData.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData} margin={{ top: 5, right: 10, left: -25, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                <XAxis dataKey="time" stroke="#94a3b8" fontSize={10} tickLine={false} />
                <YAxis yAxisId="percent" stroke="#94a3b8" fontSize={10} tickLine={false} domain={[0, 100]} tickFormatter={(value) => `${value}%`} />
                {!hasMemoryPercent && hasMemoryUsage && (
                  <YAxis yAxisId="memory" orientation="right" stroke="#94a3b8" fontSize={10} tickLine={false} width={36} tickFormatter={(value) => `${value}G`} />
                )}
                <Tooltip formatter={chartTooltipFormatter} contentStyle={{ fontSize: '11px', borderRadius: '12px', border: '1px solid #f1f5f9' }} />
                <Area yAxisId="percent" type="monotone" dataKey="cpu" name="CPU (%)" stroke="#2563eb" fill="#dbeafe" strokeWidth={1.5} connectNulls />
                {hasMemoryPercent ? (
                  <Area yAxisId="percent" type="monotone" dataKey="memoryPercent" name={t('ops.monitor.memoryPercent')} stroke="#4c7ea8" fill="#e7eef4" strokeWidth={1.5} connectNulls />
                ) : hasMemoryUsage ? (
                  <Area yAxisId="memory" type="monotone" dataKey="memoryGiB" name={t('ops.monitor.memoryGiB')} stroke="#4c7ea8" fill="#e7eef4" strokeWidth={1.5} connectNulls />
                ) : null}
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <EmptyChart />
          )}
        </ChartCard>
      </div>

      <section className="rounded-3xl border border-slate-100 bg-white p-5 shadow-[0_2px_12px_-3px_rgba(15,23,42,0.02)]">
        <div className="mb-4 flex items-center gap-2 border-b border-slate-100 pb-3">
          <ShieldCheck size={16} className="text-emerald-500" />
          <h3 className="text-[14px] font-bold text-slate-800">{t('ops.monitor.healthChecks')}</h3>
        </div>
        <div className="grid grid-cols-1 gap-4 text-xs font-semibold text-slate-500 md:grid-cols-2 xl:grid-cols-4">
          <Health label="REST" healthy={Boolean(snapshot?.rest_healthy)} unavailableText={healthFailureLabel(t, 'REST', snapshot?.unavailable_reason)} />
          <Health label="RCON" healthy={Boolean(snapshot?.rcon_healthy)} unavailableText={healthFailureLabel(t, 'RCON', snapshot?.unavailable_reason)} />
          <Health label="Game Port" healthy={Boolean(snapshot?.game_port_healthy)} unavailableText={t('ops.monitor.unreachable')} />
          <Health label="Query Port" healthy={Boolean(snapshot?.query_port_healthy)} unavailableText={t('ops.monitor.unreachable')} />
        </div>
        {snapshot?.unavailable_reason && (
          <div className="mt-4 rounded-2xl border border-amber-100 bg-amber-50 p-4 text-xs font-semibold leading-6 text-amber-800">
            {snapshot.unavailable_reason}
          </div>
        )}
        {healthExplanation(t, snapshot) && (
          <div className="mt-3 rounded-2xl border border-sky-100 bg-sky-50 p-4 text-xs font-semibold leading-6 text-sky-800">
            {healthExplanation(t, snapshot)}
          </div>
        )}
        <p className="mt-4 text-[11px] font-medium text-slate-400">
          {t('ops.monitor.lastSample', { time: snapshot?.created_at ? new Date(snapshot.created_at).toLocaleString(locale) : t('ops.monitor.notCollected') })}
        </p>
      </section>

      <section className="rounded-3xl border border-slate-100 bg-white p-5 shadow-[0_2px_12px_-3px_rgba(15,23,42,0.02)]">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Bug size={16} className="text-violet-500" />
              <h3 className="text-[14px] font-bold text-slate-800">{t('ops.monitor.debugTitle')}</h3>
            </div>
            <p className="mt-2 text-xs font-semibold leading-5 text-slate-500">
              {t('ops.monitor.debugDescription')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void toggleDebug()}
            disabled={!debugStatus || debugSaving}
            className={`inline-flex shrink-0 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold text-white disabled:opacity-50 ${debugStatus?.enabled ? 'bg-rose-500 hover:bg-rose-600' : 'bg-violet-600 hover:bg-violet-700'}`}
          >
            <Bug size={14} />
            {debugSaving ? t('ops.monitor.saving') : debugStatus?.enabled ? t('ops.monitor.disableDebug') : t('ops.monitor.enableDebug')}
          </button>
        </div>
        <div className="mt-4 flex min-w-0 items-start gap-3 rounded-2xl border border-slate-100 bg-slate-50 p-4">
          <FileText size={16} className="mt-0.5 shrink-0 text-slate-400" />
          <div className="min-w-0">
            <p className="text-[11px] font-bold text-slate-500">{t('ops.monitor.logLocation')}</p>
            <p className="mt-1 break-all font-mono text-[11px] font-semibold text-slate-700">{debugStatus?.path || t('ops.monitor.logPathUnavailable')}</p>
            <p className="mt-1 text-[10px] font-medium text-slate-400">
              {t('ops.monitor.debugLogUsage', {
                size: formatBytes(debugStatus?.size || 0),
                limit: formatBytes(debugStatus?.max_bytes || 0),
                count: debugStatus?.max_files || 0,
              })}
            </p>
          </div>
        </div>
      </section>
    </div>
  );
};

const healthFailureLabel = (t: Translate, kind: 'REST' | 'RCON', reason?: string) => {
  const details = reason || '';
  if (kind === 'REST' && /authentication failed|status 401/i.test(details)) return t('ops.monitor.authFailure');
  if (/port .*match|port_mismatch|uses port .* maps/i.test(details)) return t('ops.monitor.portMismatch');
  if (new RegExp(`${kind}:.*disabled`, 'i').test(details)) return t('ops.monitor.disabled');
  if (new RegExp(`${kind}:.*connection refused`, 'i').test(details)) return t('ops.monitor.connectionRefused');
  return kind === 'RCON' ? t('ops.monitor.disabledOrUnreachable') : t('ops.monitor.unreachable');
};

function monitorRiskText(t: Translate, reason: MonitorSample['risk_reasons'][number], exitCode: number) {
  switch (reason.code) {
    case 'host_memory_pressure': return t('ops.monitor.hostMemoryPressure');
    case 'swap_exhaustion': return t('ops.monitor.swapExhaustion');
    case 'workload_memory_pressure': return t('ops.monitor.workloadMemoryPressure');
    case 'oom_killed': return t('ops.monitor.oomKilled');
    case 'abnormal_exit': return t('ops.monitor.abnormalExit', { exitCode });
    default: return reason.message;
  }
}

const formatLifecycleTime = (locale: Locale, value?: string) => {
  if (!value) return '-';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(locale);
};

const healthExplanation = (t: Translate, snapshot: MonitorSample | null) => {
  if (!snapshot || (snapshot.rest_healthy && snapshot.rcon_healthy)) return '';
  const reason = snapshot.unavailable_reason || '';
  if (/REST:.*authentication failed|REST:.*status 401/i.test(reason)) {
    return t('ops.monitor.restAuthExplanation');
  }
  if (/RCON:.*uses port .*maps|RCON:.*does not match Linux container mapping/i.test(reason)) {
    return t('ops.monitor.rconPortExplanation');
  }
  if (/RCON:.*127\.0\.0\.1.*connection refused/i.test(reason)) {
    return t('ops.monitor.rconRefusedExplanation');
  }
  return t('ops.monitor.healthExplanation');
};

const ChartCard: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className="rounded-3xl border border-slate-100 bg-white p-5 shadow-[0_2px_12px_-3px_rgba(15,23,42,0.02)]">
    <h3 className="mb-4 text-[14px] font-bold text-slate-800">{title}</h3>
    <div className="h-72 text-xs">{children}</div>
  </section>
);

const EmptyChart = () => {
  const { t } = useI18n();
  return (
    <div className="flex h-full items-center justify-center rounded-2xl border border-dashed border-slate-200 bg-slate-50 text-xs font-semibold text-slate-400">
      {t('ops.monitor.emptyHistory')}
    </div>
  );
};

const Health: React.FC<{ label: string; healthy: boolean; unavailableText: string }> = ({
  label,
  healthy,
  unavailableText,
}) => {
  const { t } = useI18n();
  return (
    <div className="flex items-center justify-between rounded-2xl border border-slate-100 bg-slate-50 p-4">
      <span className="text-slate-500">{label}</span>
      <StatusBadge status={healthy ? 'success' : 'failed'} customText={healthy ? t('ops.monitor.healthy') : unavailableText} />
    </div>
  );
};
