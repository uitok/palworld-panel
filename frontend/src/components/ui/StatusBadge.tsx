import React from 'react';
import { useI18n, type TranslationKey } from '../../i18n';

export type BadgeStatus =
  | 'Online'
  | 'Offline'
  | 'Warning'
  | 'Error'
  | 'Syncing'
  | 'Backup'
  | 'running'
  | 'stopped'
  | 'starting'
  | 'stopping'
  | 'updating'
  | 'error'
  | 'waiting'
  | 'running_job'
  | 'success'
  | 'failed'
  | 'Safe'
  | 'Raid'
  | 'Healthy'
  | 'Injured'
  | 'Working'
  | 'Battling'
  | 'Dead'
  | 'installed'
  | 'missing'
  | 'enabled'
  | 'disabled';

interface StatusBadgeProps {
  status: BadgeStatus | string;
  customText?: string;
}

const statusText: Record<BadgeStatus, TranslationKey> = {
  Online: 'statusBadge.Online',
  Offline: 'statusBadge.Offline',
  Warning: 'statusBadge.Warning',
  Error: 'statusBadge.Error',
  Syncing: 'statusBadge.Syncing',
  Backup: 'statusBadge.Backup',
  running: 'statusBadge.running',
  stopped: 'statusBadge.stopped',
  starting: 'statusBadge.starting',
  stopping: 'statusBadge.stopping',
  updating: 'statusBadge.updating',
  error: 'statusBadge.error',
  waiting: 'statusBadge.waiting',
  running_job: 'statusBadge.running_job',
  success: 'statusBadge.success',
  failed: 'statusBadge.failed',
  Safe: 'statusBadge.Safe',
  Raid: 'statusBadge.Raid',
  Healthy: 'statusBadge.Healthy',
  Injured: 'statusBadge.Injured',
  Working: 'statusBadge.Working',
  Battling: 'statusBadge.Battling',
  Dead: 'statusBadge.Dead',
  installed: 'statusBadge.installed',
  missing: 'statusBadge.missing',
  enabled: 'statusBadge.enabled',
  disabled: 'statusBadge.disabled',
};

const toneForStatus = (status: string) => {
  if (['Online', 'running', 'success', 'Healthy', 'Safe', 'installed', 'enabled'].includes(status)) {
    return { shell: 'border-emerald-100 bg-emerald-50 text-emerald-700', dot: 'bg-emerald-500' };
  }
  if (['Warning', 'starting', 'stopping', 'waiting', 'Injured'].includes(status)) {
    return { shell: 'border-amber-100 bg-amber-50 text-amber-700', dot: 'bg-amber-500' };
  }
  if (['Error', 'error', 'failed', 'Dead', 'Raid'].includes(status)) {
    return { shell: 'border-rose-100 bg-rose-50 text-rose-700', dot: 'bg-rose-500' };
  }
  if (['Syncing', 'running_job', 'Working'].includes(status)) {
    return { shell: 'border-sky-100 bg-sky-50 text-sky-700', dot: 'bg-sky-500' };
  }
  if (['Backup', 'updating', 'Battling'].includes(status)) {
    return { shell: 'border-indigo-100 bg-indigo-50 text-indigo-700', dot: 'bg-indigo-500' };
  }
  return { shell: 'border-slate-200 bg-slate-50 text-slate-600', dot: 'bg-slate-400' };
};

export const StatusBadge: React.FC<StatusBadgeProps> = ({ status, customText }) => {
  const { t } = useI18n();
  const tone = toneForStatus(String(status));
  const label = Object.hasOwn(statusText, status) ? t(statusText[status as BadgeStatus]) : String(status);
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold leading-none ${tone.shell}`}>
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${tone.dot}`} />
      {customText || label}
    </span>
  );
};
