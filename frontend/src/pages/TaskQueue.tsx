import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, DownloadCloud, FolderDown, Play, RefreshCw, Trash2 } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { getErrorMessage } from '../api/client';
import { schedulesApi } from '../api/schedules';
import { tasksApi } from '../api/tasks';
import { useServerStore } from '../store/useServerStore';
import type { Alert, Job, Schedule, ScheduleType } from '../types';
import { DataTable } from '../components/ui/DataTable';
import { StatusBadge } from '../components/ui/StatusBadge';
import { useDialogs } from '../components/ui/useDialogs';
import { useEventStream } from '../hooks/useEventStream';
import { useI18n, type Locale, type TranslationKey } from '../i18n';

type Translate = ReturnType<typeof useI18n>['t'];

const scheduleTypes: Array<{ value: ScheduleType; label: TranslationKey }> = [
  { value: 'save', label: 'ops.taskQueue.saveWorld' },
  { value: 'backup', label: 'ops.taskQueue.createBackup' },
  { value: 'safe_restart', label: 'ops.taskQueue.scheduledSafeRestart' },
  { value: 'update', label: 'ops.taskQueue.updateServer' },
  { value: 'smart_update', label: 'ops.taskQueue.checkAndUpdateJob' },
  { value: 'version_check', label: 'ops.taskQueue.checkUpdate' },
];

const jobTypeLabel = (t: Translate, type: string) => {
  switch (type) {
    case 'backup':
      return t('ops.taskQueue.backupJob');
    case 'update':
      return t('ops.taskQueue.serverUpdateJob');
    case 'version_check':
      return t('ops.taskQueue.checkUpdate');
    case 'smart_update':
      return t('ops.taskQueue.checkAndUpdateJob');
    case 'install':
      return t('ops.taskQueue.serverInstallJob');
    case 'bootstrap':
      return t('ops.taskQueue.initialSetupJob');
    case 'docker_install':
      return t('ops.taskQueue.dockerInstallJob');
    case 'workshop_download':
      return t('ops.taskQueue.workshopDownloadJob');
    case 'paldefender_install':
      return t('ops.taskQueue.paldefenderInstallJob');
    case 'paldefender_update':
      return t('ops.taskQueue.paldefenderUpdateJob');
    case 'restart':
      return t('ops.taskQueue.serverRestartJob');
    case 'broadcast':
      return t('ops.taskQueue.broadcastJob');
    case 'save':
      return t('ops.taskQueue.saveWorld');
    case 'shutdown':
      return t('ops.taskQueue.serverShutdownJob');
    case 'safe_restart':
      return t('ops.taskQueue.safeRestartJob');
    case 'safe_stop':
      return t('ops.taskQueue.safeShutdownJob');
    case 'restore':
      return t('ops.taskQueue.restoreBackupJob');
    default:
      return type;
  }
};

const scheduleTypeLabel = (t: Translate, type: string) => {
  const label = scheduleTypes.find((item) => item.value === type)?.label;
  return label ? t(label) : type;
};

const browserTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const jobsKey = ['task-queue', 'jobs'] as const;
const schedulesKey = ['task-queue', 'schedules'] as const;
const alertsKey = ['task-queue', 'alerts'] as const;
const emptyJobs: Job[] = [];
const emptyAlerts: Alert[] = [];

export const TaskQueue: React.FC = () => {
  const { locale, t } = useI18n();
  const { refreshKey } = useServerStore();
  const { confirm } = useDialogs();
  const queryClient = useQueryClient();
  const lastRefreshKey = useRef(refreshKey);
  const [searchParams, setSearchParams] = useSearchParams();
  const jobsQuery = useQuery({ queryKey: jobsKey, queryFn: ({ signal }) => tasksApi.getJobs(signal) });
  const schedulesQuery = useQuery({ queryKey: schedulesKey, queryFn: ({ signal }) => schedulesApi.list(signal) });
  const alertsQuery = useQuery({ queryKey: alertsKey, queryFn: ({ signal }) => schedulesApi.alerts(100, signal) });
  const jobs = Array.isArray(jobsQuery.data) ? jobsQuery.data : emptyJobs;
  const schedules = schedulesQuery.data ?? [];
  const alerts = alertsQuery.data ?? emptyAlerts;
  const loading = jobsQuery.isPending;
  const scheduleLoading = schedulesQuery.isPending;
  const [message, setMessage] = useState<string | null>(null);
  const loadError = jobsQuery.error || schedulesQuery.error || alertsQuery.error;
  const error = loadError ? getErrorMessage(loadError) : null;
  const requestedTab = searchParams.get('tab');
  const initialTab = requestedTab === 'schedules' || requestedTab === 'alerts' ? requestedTab : 'jobs';
  const [activeTab, setActiveTabState] = useState<'jobs' | 'schedules' | 'alerts'>(initialTab);
  const [draft, setDraft] = useState({
    type: 'backup' as ScheduleType,
    mode: 'interval' as 'interval' | 'daily',
    interval_minutes: 60,
    time_of_day: '04:00',
    timezone: browserTimezone,
    waittime: 60,
    message: undefined as string | undefined,
  });

  const { refetch: fetchJobs } = jobsQuery;
  const fetchSchedulesAndAlerts = () => Promise.all([schedulesQuery.refetch(), alertsQuery.refetch()]);

  useEffect(() => {
    if (lastRefreshKey.current === refreshKey) return;
    lastRefreshKey.current = refreshKey;
    void queryClient.invalidateQueries({ queryKey: ['task-queue'] });
  }, [queryClient, refreshKey]);

  useEffect(() => {
    if (requestedTab === 'jobs' || requestedTab === 'schedules' || requestedTab === 'alerts') {
      setActiveTabState(requestedTab);
    }
  }, [requestedTab]);

  const setActiveTab = (tab: 'jobs' | 'schedules' | 'alerts') => {
    setActiveTabState(tab);
    setSearchParams(tab === 'jobs' ? {} : { tab });
  };

  useEventStream({
    topics: ['jobs', 'alerts'],
    onRefresh: (topics) => Promise.all([
      topics.has('jobs') && queryClient.invalidateQueries({ queryKey: jobsKey, exact: true }),
      topics.has('alerts') && queryClient.invalidateQueries({ queryKey: alertsKey, exact: true }),
    ]),
  });

  const openAlerts = useMemo(() => alerts.filter((alert) => alert.status !== 'acked'), [alerts]);

  const createBackup = async () => {
    try {
      await tasksApi.createBackupJob();
      await fetchJobs();
      setMessage(t('ops.taskQueue.backupSubmitted'));
    } catch (actionError) {
      setMessage(getErrorMessage(actionError));
    }
  };

  const createUpdate = async () => {
    try {
      await tasksApi.createUpdateJob();
      await fetchJobs();
      setMessage(t('ops.taskQueue.updateSubmitted'));
    } catch (actionError) {
      setMessage(getErrorMessage(actionError));
    }
  };

  const createSchedule = async () => {
    try {
      await schedulesApi.create({
        type: draft.type,
        enabled: true,
        interval_minutes: draft.mode === 'interval' ? draft.interval_minutes : undefined,
        time_of_day: draft.mode === 'daily' ? draft.time_of_day : undefined,
        timezone: draft.mode === 'daily' ? draft.timezone : undefined,
        waittime: draft.type === 'safe_restart' ? draft.waittime : undefined,
        message: draft.type === 'safe_restart' ? (draft.message ?? t('ops.taskQueue.defaultRestartMessage')) : undefined,
      });
      setMessage(t('ops.taskQueue.scheduleCreated'));
      await fetchSchedulesAndAlerts();
    } catch (actionError) {
      setMessage(getErrorMessage(actionError));
    }
  };

  const toggleSchedule = async (schedule: Schedule) => {
    try {
      await schedulesApi.update(schedule.id, { ...schedule, enabled: !schedule.enabled });
      await fetchSchedulesAndAlerts();
    } catch (actionError) {
      setMessage(getErrorMessage(actionError));
    }
  };

  const runSchedule = async (schedule: Schedule) => {
    try {
      await schedulesApi.run(schedule.id);
      setMessage(t('ops.taskQueue.scheduleRan', { type: scheduleTypeLabel(t, schedule.type) }));
      await Promise.all([fetchJobs(), fetchSchedulesAndAlerts()]);
    } catch (actionError) {
      setMessage(getErrorMessage(actionError));
    }
  };

  const deleteSchedule = async (schedule: Schedule) => {
    if (!await confirm({ message: t('ops.taskQueue.deleteScheduleConfirm', { type: scheduleTypeLabel(t, schedule.type) }) })) return;
    try {
      await schedulesApi.delete(schedule.id);
      await fetchSchedulesAndAlerts();
    } catch (actionError) {
      setMessage(getErrorMessage(actionError));
    }
  };

  const ackAlert = async (alert: Alert) => {
    try {
      await schedulesApi.ackAlert(alert.id);
      await fetchSchedulesAndAlerts();
    } catch (actionError) {
      setMessage(getErrorMessage(actionError));
    }
  };

  const jobHeaders = [
    { key: 'id', label: t('ops.taskQueue.jobId') },
    { key: 'type', label: t('ops.taskQueue.type') },
    { key: 'status', label: t('ops.taskQueue.status') },
    { key: 'progress', label: t('ops.taskQueue.progress') },
    { key: 'message', label: t('ops.taskQueue.message') },
    { key: 'created_at', label: t('ops.taskQueue.created') },
    { key: 'updated_at', label: t('ops.taskQueue.lastActivity') },
  ];

  const scheduleHeaders = [
    { key: 'type', label: t('ops.taskQueue.type') },
    { key: 'rule', label: t('ops.taskQueue.rule') },
    { key: 'enabled', label: t('ops.taskQueue.status') },
    { key: 'last', label: t('ops.taskQueue.lastRun') },
    { key: 'next', label: t('ops.taskQueue.nextRun') },
    { key: 'actions', label: t('ops.taskQueue.actions'), align: 'center' as const },
  ];

  const alertHeaders = [
    { key: 'severity', label: t('ops.taskQueue.severity') },
    { key: 'title', label: t('ops.taskQueue.title') },
    { key: 'message', label: t('ops.taskQueue.message') },
    { key: 'source', label: t('ops.taskQueue.source') },
    { key: 'created_at', label: t('ops.taskQueue.created') },
    { key: 'actions', label: t('ops.taskQueue.actions'), align: 'center' as const },
  ];

  return (
    <div className="flex flex-col gap-6 p-4 sm:p-6 lg:p-8">
      {error && <div className="rounded-2xl border border-rose-100 bg-rose-50 px-5 py-3 text-xs font-semibold text-rose-700">{error}</div>}
      {message && <div className="rounded-2xl border border-sky-100 bg-sky-50 px-5 py-3 text-xs font-semibold text-sky-700">{message}</div>}

      <div className="flex flex-col gap-3 sm:flex-row">
        <button
          type="button"
          onClick={createBackup}
          className="flex items-center justify-center gap-2 rounded-2xl bg-sky-500 px-5 py-3 text-xs font-semibold text-white hover:bg-sky-600"
        >
          <FolderDown size={14} />
          {t('ops.taskQueue.backupNow')}
        </button>

        <button
          type="button"
          onClick={createUpdate}
          className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white px-5 py-3 text-xs font-semibold text-slate-600 hover:bg-slate-50"
        >
          <DownloadCloud size={14} />
          {t('ops.taskQueue.checkAndUpdate')}
        </button>
      </div>

      <section className="rounded-3xl border border-slate-100 bg-white p-4 shadow-[0_2px_12px_-3px_rgba(15,23,42,0.02)] sm:p-6">
        <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center overflow-x-auto rounded-xl border border-slate-100/70 bg-slate-100/60 p-0.5">
            {[
              ['jobs', t('ops.taskQueue.jobsTab', { count: jobs.length })],
              ['schedules', t('ops.taskQueue.schedulesTab', { count: schedules.length })],
              ['alerts', t('ops.taskQueue.alertsTab', { count: openAlerts.length })],
            ].map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id as 'jobs' | 'schedules' | 'alerts')}
                className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold ${
                  activeTab === id ? 'border border-slate-100/70 bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => {
              fetchJobs();
              fetchSchedulesAndAlerts();
            }}
            className="flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50"
          >
            <RefreshCw size={14} />
            {t('common.refresh')}
          </button>
        </div>

        {activeTab === 'jobs' &&
          (loading && jobs.length === 0 ? (
            <div className="py-12 text-center text-xs font-semibold text-slate-400">
              <RefreshCw className="mr-2 inline animate-spin text-sky-500" size={14} />
              {t('ops.taskQueue.loadingJobs')}
            </div>
          ) : (
            <DataTable
              headers={jobHeaders}
              data={jobs}
              title={t('ops.taskQueue.jobHistory')}
              emptyText={error ? t('ops.taskQueue.backendUnavailable') : t('ops.taskQueue.emptyJobs')}
              renderCard={(job) => <JobCard key={job.id} job={job} />}
              renderRow={(job) => (
                <tr key={job.id} className="hover:bg-slate-50/50">
                  <td className="px-6 py-4 font-mono text-xs font-bold text-slate-600">#{job.id}</td>
                  <td className="px-6 py-4 text-xs font-bold text-slate-700">{jobTypeLabel(t, job.type)}</td>
                  <td className="px-6 py-4">
                    <StatusBadge status={job.status === 'running' ? 'running_job' : job.status} />
                  </td>
                  <td className="px-6 py-4">
                    <Progress job={job} />
                  </td>
                  <td className="max-w-[320px] px-6 py-4 text-xs font-medium text-slate-500">
                    <p>{job.error || job.message || '-'}</p>
                    {isSteamCMDInstallStage(job) && (
                      <p className="mt-1.5 text-[10px] font-semibold leading-4 text-sky-700">
                        {t('ops.taskQueue.steamcmdProgress')}
                      </p>
                    )}
                  </td>
                  <td className="px-6 py-4 text-xs font-medium text-slate-400">{formatJobTime(locale, job.created_at)}</td>
                  <td className="px-6 py-4 text-xs font-medium text-slate-400" title={job.updated_at || job.created_at}>
                    {jobActivityText(t, locale, job.updated_at || job.created_at)}
                  </td>
                </tr>
              )}
            />
          ))}

        {activeTab === 'schedules' && (
          <div className="flex flex-col gap-5">
            <ScheduleForm draft={draft} setDraft={setDraft} onSubmit={createSchedule} />
            {scheduleLoading && schedules.length === 0 ? (
              <div className="py-12 text-center text-xs font-semibold text-slate-400">{t('ops.taskQueue.loadingSchedules')}</div>
            ) : (
              <DataTable
                headers={scheduleHeaders}
                data={schedules}
                title={t('ops.taskQueue.schedules')}
                emptyText={t('ops.taskQueue.emptySchedules')}
                renderCard={(schedule) => (
                  <ScheduleCard
                    key={schedule.id}
                    schedule={schedule}
                    onToggle={() => toggleSchedule(schedule)}
                    onRun={() => runSchedule(schedule)}
                    onDelete={() => deleteSchedule(schedule)}
                  />
                )}
                renderRow={(schedule) => (
                  <tr key={schedule.id} className="hover:bg-slate-50/50">
                    <td className="px-6 py-4 text-xs font-bold text-slate-700">{scheduleTypeLabel(t, schedule.type)}</td>
                    <td className="px-6 py-4 text-xs font-semibold text-slate-500">{scheduleRule(t, schedule)}</td>
                    <td className="px-6 py-4">
                      <StatusBadge status={schedule.enabled ? 'enabled' : 'disabled'} />
                    </td>
                    <td className="px-6 py-4 text-xs font-medium text-slate-400">{schedule.last_run_at || '-'}</td>
                    <td className="px-6 py-4 text-xs font-medium text-slate-400">{schedule.next_run_at || '-'}</td>
                    <td className="px-6 py-4 text-center">
                      <ScheduleActions
                        enabled={schedule.enabled}
                        onToggle={() => toggleSchedule(schedule)}
                        onRun={() => runSchedule(schedule)}
                        onDelete={() => deleteSchedule(schedule)}
                      />
                    </td>
                  </tr>
                )}
              />
            )}
          </div>
        )}

        {activeTab === 'alerts' && (
          <DataTable
            headers={alertHeaders}
            data={alerts}
            title={t('ops.taskQueue.failureAlerts')}
            emptyText={t('ops.taskQueue.emptyAlerts')}
            renderCard={(alert) => (
              <AlertCard key={alert.id} alert={alert} onAck={() => ackAlert(alert)} />
            )}
            renderRow={(alert) => (
              <tr key={alert.id} className="hover:bg-slate-50/50">
                <td className="px-6 py-4">
                  <AlertSeverity alert={alert} />
                </td>
                <td className="px-6 py-4 text-xs font-bold text-slate-700">{alert.title}</td>
                <td className="max-w-[360px] px-6 py-4 text-xs font-medium text-slate-500">{alert.message}</td>
                <td className="px-6 py-4 font-mono text-[11px] text-slate-400">{alert.source || '-'}</td>
                <td className="px-6 py-4 text-xs font-medium text-slate-400">{alert.created_at}</td>
                <td className="px-6 py-4 text-center">
                  <button
                    type="button"
                    onClick={() => ackAlert(alert)}
                    disabled={alert.status === 'acked'}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-[10px] font-bold text-slate-500 hover:bg-slate-50 disabled:opacity-40"
                  >
                    <Check size={12} />
                    {t('ops.taskQueue.acknowledge')}
                  </button>
                </td>
              </tr>
            )}
          />
        )}
      </section>
    </div>
  );
};

const scheduleRule = (t: Translate, schedule: Schedule) => {
  if (schedule.interval_minutes) return t('ops.taskQueue.interval', { interval_minutes: schedule.interval_minutes });
  if (schedule.time_of_day) return t('ops.taskQueue.daily', { time_of_day: schedule.time_of_day, timezone: schedule.timezone || 'UTC' });
  return '-';
};

const ScheduleForm: React.FC<{
  draft: {
    type: ScheduleType;
    mode: 'interval' | 'daily';
    interval_minutes: number;
    time_of_day: string;
    timezone: string;
    waittime: number;
    message: string | undefined;
  };
  setDraft: React.Dispatch<
    React.SetStateAction<{
      type: ScheduleType;
      mode: 'interval' | 'daily';
      interval_minutes: number;
      time_of_day: string;
      timezone: string;
      waittime: number;
      message: string | undefined;
    }>
  >;
  onSubmit: () => void;
}> = ({ draft, setDraft, onSubmit }) => {
  const { t } = useI18n();
  return (
    <div className="rounded-2xl border border-slate-100 bg-slate-50 p-4">
      <p className="mb-4 text-[11px] font-semibold leading-5 text-slate-500">
        {t('ops.taskQueue.scheduleInstructions')}
      </p>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-6">
        <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-500">
          {t('ops.taskQueue.type')}
          <select
            value={draft.type}
            onChange={(event) => setDraft((prev) => ({ ...prev, type: event.target.value as ScheduleType }))}
            className="rounded-xl border border-slate-200 bg-white p-2.5 text-xs font-semibold text-slate-700 focus:border-sky-500 focus:outline-none"
          >
            {scheduleTypes.map((item) => (
              <option key={item.value} value={item.value}>
                {t(item.label)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-500">
          {t('ops.taskQueue.rule')}
          <select
            value={draft.mode}
            onChange={(event) => setDraft((prev) => ({ ...prev, mode: event.target.value as 'interval' | 'daily' }))}
            className="rounded-xl border border-slate-200 bg-white p-2.5 text-xs font-semibold text-slate-700 focus:border-sky-500 focus:outline-none"
          >
            <option value="interval">{t('ops.taskQueue.intervalOption')}</option>
            <option value="daily">{t('ops.taskQueue.dailyOption')}</option>
          </select>
        </label>
        {draft.mode === 'interval' ? (
          <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-500">
            {t('ops.taskQueue.intervalMinutes')}
            <input
              type="number"
              min={1}
              value={draft.interval_minutes}
              onChange={(event) => setDraft((prev) => ({ ...prev, interval_minutes: Number(event.target.value) }))}
              className="rounded-xl border border-slate-200 bg-white p-2.5 text-xs font-semibold text-slate-700 focus:border-sky-500 focus:outline-none"
            />
          </label>
        ) : (
          <>
            <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-500">
              {t('ops.taskQueue.dailyTime')}
              <input
                type="time"
                value={draft.time_of_day}
                onChange={(event) => setDraft((prev) => ({ ...prev, time_of_day: event.target.value }))}
                className="rounded-xl border border-slate-200 bg-white p-2.5 text-xs font-semibold text-slate-700 focus:border-sky-500 focus:outline-none"
              />
            </label>
            <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-500">
              {t('ops.taskQueue.timezone')}
              <input
                type="text"
                value={draft.timezone}
                onChange={(event) => setDraft((prev) => ({ ...prev, timezone: event.target.value }))}
                className="rounded-xl border border-slate-200 bg-white p-2.5 text-xs font-semibold text-slate-700 focus:border-sky-500 focus:outline-none"
              />
            </label>
          </>
        )}
        <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-500">
          {t('ops.taskQueue.restartCountdown')}
          <input
            type="number"
            min={5}
            value={draft.waittime}
            disabled={draft.type !== 'safe_restart'}
            onChange={(event) => setDraft((prev) => ({ ...prev, waittime: Number(event.target.value) }))}
            className="rounded-xl border border-slate-200 bg-white p-2.5 text-xs font-semibold text-slate-700 focus:border-sky-500 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
          />
        </label>
        <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-500 xl:col-span-2">
          {t('ops.taskQueue.message')}
          <input
            type="text"
            value={draft.message ?? t('ops.taskQueue.defaultRestartMessage')}
            disabled={draft.type !== 'safe_restart'}
            onChange={(event) => setDraft((prev) => ({ ...prev, message: event.target.value }))}
            className="rounded-xl border border-slate-200 bg-white p-2.5 text-xs font-semibold text-slate-700 focus:border-sky-500 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
          />
        </label>
      </div>
      <button type="button" onClick={onSubmit} className="mt-4 rounded-xl bg-sky-600 px-4 py-2 text-xs font-bold text-white hover:bg-sky-700">
        {t('ops.taskQueue.addSchedule')}
      </button>
    </div>
  );
};

const ScheduleActions: React.FC<{ enabled: boolean; onToggle: () => void; onRun: () => void; onDelete: () => void }> = ({
  enabled,
  onToggle,
  onRun,
  onDelete,
}) => {
  const { t } = useI18n();
  return (
    <div className="flex justify-center gap-2">
      <button type="button" onClick={onToggle} className="rounded-lg border border-slate-200 px-3 py-2 text-[10px] font-bold text-slate-500 hover:bg-slate-50">
        {enabled ? t('ops.taskQueue.disable') : t('ops.taskQueue.enable')}
      </button>
      <button type="button" onClick={onRun} className="rounded-lg border border-sky-200 p-2 text-sky-600 hover:bg-sky-50" title={t('ops.taskQueue.runNow')}>
        <Play size={14} />
      </button>
      <button type="button" onClick={onDelete} className="rounded-lg border border-rose-200 p-2 text-rose-500 hover:bg-rose-50" title={t('ops.taskQueue.delete')}>
        <Trash2 size={14} />
      </button>
    </div>
  );
};

const ScheduleCard: React.FC<{ schedule: Schedule; onToggle: () => void; onRun: () => void; onDelete: () => void }> = ({
  schedule,
  onToggle,
  onRun,
  onDelete,
}) => {
  const { t } = useI18n();
  return (
    <div className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-bold text-slate-800">{scheduleTypeLabel(t, schedule.type)}</p>
          <p className="mt-1 text-[11px] font-semibold text-slate-400">{scheduleRule(t, schedule)}</p>
        </div>
        <StatusBadge status={schedule.enabled ? 'enabled' : 'disabled'} />
      </div>
      <p className="mt-3 text-[11px] font-medium text-slate-500">{t('ops.taskQueue.nextRunValue', { time: schedule.next_run_at || '-' })}</p>
      <div className="mt-4">
        <ScheduleActions enabled={schedule.enabled} onToggle={onToggle} onRun={onRun} onDelete={onDelete} />
      </div>
    </div>
  );
};

const AlertSeverity: React.FC<{ alert: Alert }> = ({ alert }) => {
  const { t } = useI18n();
  const status = alert.status === 'acked' ? 'disabled' : alert.severity === 'error' ? 'failed' : alert.severity === 'warning' ? 'Warning' : 'success';
  return <StatusBadge status={status} customText={alert.status === 'acked' ? t('ops.taskQueue.acknowledged') : alert.severity} />;
};

const AlertCard: React.FC<{ alert: Alert; onAck: () => void }> = ({ alert, onAck }) => {
  const { t } = useI18n();
  return (
    <div className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-1.5 text-sm font-bold text-slate-800">
            <AlertTriangle size={14} className={alert.severity === 'error' ? 'text-rose-500' : 'text-amber-500'} />
            {alert.title}
          </p>
          <p className="mt-2 text-[11px] font-medium text-slate-500">{alert.message}</p>
        </div>
        <AlertSeverity alert={alert} />
      </div>
      <div className="mt-4 flex items-center justify-between gap-3">
        <span className="font-mono text-[10px] text-slate-400">{alert.created_at}</span>
        <button type="button" onClick={onAck} disabled={alert.status === 'acked'} className="rounded-lg border border-slate-200 px-3 py-2 text-[10px] font-bold text-slate-500 hover:bg-slate-50 disabled:opacity-40">
          {t('ops.taskQueue.acknowledge')}
        </button>
      </div>
    </div>
  );
};

const progressText = (t: Translate, status: Job['status']) => {
  if (status === 'running') return t('ops.taskQueue.stageProgress');
  if (status === 'success') return t('ops.taskQueue.completed');
  if (status === 'failed') return t('ops.taskQueue.interruptedAt');
  return t('ops.taskQueue.waiting');
};

const isSteamCMDInstallStage = (job: Job) => (
  job.status === 'running'
  && job.progress === 60
  && ['bootstrap', 'install', 'update', 'smart_update'].includes(job.type)
);

const formatJobTime = (locale: Locale, value?: string) => {
  if (!value) return '-';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString(locale, { hour12: false });
};

const jobActivityText = (t: Translate, locale: Locale, value?: string) => {
  if (!value) return '-';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  const seconds = Math.max(0, Math.floor((Date.now() - parsed.getTime()) / 1000));
  if (seconds < 60) return t('ops.taskQueue.secondsAgo', { seconds });
  if (seconds < 3600) return t('ops.taskQueue.minutesAgo', { minutes: Math.floor(seconds / 60) });
  return formatJobTime(locale, value);
};

const Progress: React.FC<{ job: Job }> = ({ job }) => {
  const { t } = useI18n();
  return (
    <div className="flex w-36 max-w-full flex-col gap-1.5">
      <div className="flex justify-between text-[10px] font-bold text-slate-400">
        <span>{progressText(t, job.status)}</span>
        <span>{job.progress || 0}%</span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
        <div
          style={{ width: `${job.progress || 0}%` }}
          className={`h-full rounded-full transition-all duration-300 ${
            job.status === 'failed' ? 'bg-rose-500' : job.status === 'success' ? 'bg-emerald-500' : 'animate-pulse bg-sky-500'
          }`}
        />
      </div>
    </div>
  );
};

const JobCard: React.FC<{ job: Job }> = ({ job }) => {
  const { locale, t } = useI18n();
  return (
    <div className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-bold text-slate-800">{jobTypeLabel(t, job.type)}</p>
          <p className="mt-1 truncate font-mono text-[10px] text-slate-400">#{job.id}</p>
        </div>
        <StatusBadge status={job.status === 'running' ? 'running_job' : job.status} />
      </div>
      <div className="mt-4">
        <Progress job={job} />
      </div>
      <p className="mt-3 text-[11px] font-medium text-slate-500">{job.error || job.message || t('ops.taskQueue.noMessage')}</p>
      {isSteamCMDInstallStage(job) && (
        <p className="mt-2 text-[10px] font-semibold leading-4 text-sky-700">{t('ops.taskQueue.steamcmdProgressCompact')}</p>
      )}
      <p className="mt-2 text-[10px] text-slate-400">{t('ops.taskQueue.lastActivityValue', { time: jobActivityText(t, locale, job.updated_at || job.created_at) })}</p>
    </div>
  );
};
