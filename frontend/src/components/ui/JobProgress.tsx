import type { ReactNode } from 'react';
import type { Job } from '../../types';
import { StatusBadge } from './StatusBadge';

interface JobProgressProps {
  job: Job;
  variant?: 'default' | 'detailed' | 'compact';
  message?: ReactNode;
  children?: ReactNode;
}

export const JobProgress = ({ job, variant = 'default', message, children }: JobProgressProps) => {
  const label = message ?? (job.message || job.type);
  const width = `${job.progress}%`;
  const progressProps = {
    role: 'progressbar',
    'aria-label': job.type,
    'aria-valuenow': job.progress,
  };
  if (variant === 'compact') {
    return (
      <div className="job-progress">
        <span><strong>{label}</strong><small>{width}</small></span>
        <div {...progressProps}><i style={{ width }} /></div>
        {children}
      </div>
    );
  }

  const detailed = variant === 'detailed';
  return (
    <div className={detailed ? 'mt-5 rounded-2xl border border-slate-100 bg-slate-50 p-4' : 'rounded-lg border border-slate-100 bg-white p-3'}>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-xs font-bold text-slate-700">{label}</p>
          {detailed && job.error && <p className="mt-1 text-[11px] font-medium text-rose-600">{job.error}</p>}
        </div>
        <StatusBadge status={job.status === 'running' ? 'running_job' : job.status} />
      </div>
      <div {...progressProps} className={detailed ? 'mt-3 h-2 overflow-hidden rounded-full bg-white' : 'mt-3 h-2 rounded-full bg-slate-100'}>
        <div className={detailed ? 'h-full rounded-full bg-sky-500 transition-all' : 'h-full rounded-full bg-indigo-500'} style={{ width }} />
      </div>
      {children}
    </div>
  );
};
