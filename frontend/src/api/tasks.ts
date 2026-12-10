import { apiClient, handleRequest } from './client';
import type { components } from './generated/contracts';
import type { Job } from '../types';

type JobWire = components['schemas']['Job'];
type JobListWire = components['schemas']['JobListEnvelope']['data'];
type JobInput = Partial<JobWire> & {
  job_id?: string;
  kind?: string;
  createdAt?: string;
  updatedAt?: string;
  finishedAt?: string;
};

const jobStatusFromWire = {
  queued: 'waiting',
  waiting: 'waiting',
  running: 'running',
  paused: 'running',
  completed: 'success',
  failed: 'failed',
  canceled: 'failed',
} as const satisfies Record<JobWire['status'], Job['status']>;

export const mapJobStatus = (status: unknown): Job['status'] => {
  const value = String(status || '').toLowerCase();
  if (Object.hasOwn(jobStatusFromWire, value)) {
    return jobStatusFromWire[value as JobWire['status']];
  }
  switch (value) {
    case 'complete':
    case 'success':
    case 'succeeded':
      return 'success';
    case 'processing':
      return 'running';
    case 'cancelled':
    case 'error':
      return 'failed';
    default:
      return 'waiting';
  }
};

export const mapJob = (raw: unknown): Job => {
  const data = (raw && typeof raw === 'object' ? raw : {}) as JobInput;
  const status = mapJobStatus(data.status);
  const progress = Number(data.progress);
  const updatedAt = data.updated_at || data.updatedAt;
  const finishedAt = data.finished_at || data.finishedAt
    || (status === 'success' || status === 'failed' ? updatedAt : undefined);

  return {
    id: String(data.id || data.job_id || ''),
    type: String(data.type || data.kind || 'job'),
    status,
    progress: Number.isFinite(progress) ? progress : status === 'success' ? 100 : 0,
    message: data.message ? String(data.message) : undefined,
    error: data.error ? String(data.error) : undefined,
    error_code: data.error_code ? String(data.error_code) : undefined,
    created_at: String(data.created_at || data.createdAt || ''),
    updated_at: updatedAt ? String(updatedAt) : undefined,
    finished_at: finishedAt ? String(finishedAt) : undefined,
  };
};

export const mapJobs = (raw: unknown): Job[] => {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.map(mapJob);
};

export const isJobDone = (job: Job) => job.status === 'success' || job.status === 'failed';

const jobPollIntervalMs = 1000;
const maxJobPollAttempts = 60 * 30;

export const createFallbackJob = (type: string, message?: string, id = `local_${Date.now()}`): Job => ({
  id,
  type,
  status: 'waiting',
  progress: 0,
  message,
  created_at: new Date().toISOString(),
});

export const tasksApi = {
  getJobs: (signal?: AbortSignal) =>
    handleRequest<JobListWire, Job[]>(() => apiClient.get('/jobs', { signal }), [], {
      map: mapJobs,
      quiet: true,
    }),

  getJobById: (id: string) =>
    handleRequest<JobWire, Job>(
      () => apiClient.get(`/jobs/${id}`),
      createFallbackJob('job', undefined, id),
      { map: mapJob, quiet: true },
    ),

  waitForJob: async (id: string, onUpdate?: (job: Job) => void, shouldContinue: () => boolean = () => true) => {
    let current = await tasksApi.getJobById(id);
    if (!shouldContinue()) {
      return current;
    }
    if (id.startsWith('local_') && current.status === 'waiting') {
      current = {
        ...current,
        status: 'failed',
        error: current.error || '后端暂不可用或接口未返回任务状态',
        updated_at: new Date().toISOString(),
      };
    }
    onUpdate?.(current);

    for (let attempt = 0; attempt < maxJobPollAttempts && shouldContinue() && !isJobDone(current); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, jobPollIntervalMs));
      if (!shouldContinue()) {
        break;
      }
      current = await tasksApi.getJobById(id);
      if (!shouldContinue()) {
        break;
      }
      onUpdate?.(current);
    }
    return current;
  },

  createBackupJob: () =>
    handleRequest<unknown, Job>(
      () => apiClient.post('/server/backup'),
      createFallbackJob('backup', '已提交备份任务'),
      { map: mapJob, quiet: true, fallbackOnError: false },
    ),

  createUpdateJob: () =>
    handleRequest<unknown, Job>(
      () => apiClient.post('/server/update'),
      createFallbackJob('update', '已提交更新任务'),
      { map: mapJob, quiet: true, fallbackOnError: false },
    ),
};
