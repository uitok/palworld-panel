import type { AxiosError } from 'axios';
import { ApiError, apiClient, handleRequest } from './client';
import { mapJob } from './tasks';
import type { BreedingCatalog, BreedingSolveResult, Job } from '../types';

export interface BreedSessionPrincipal {
  subject: string;
  qq_id: string;
  player_uid: string;
  nickname?: string;
  balance?: number;
}

export interface BreedingSubmitInput {
  owner_player_uid?: string;
  custom_container_ids?: string[];
  target: {
    pal_id: string;
    gender: string;
    required_passives: string[];
    optional_passives: string[];
    iv_hp: number;
    iv_attack: number;
    iv_defense: number;
  };
  settings: {
    max_breeding_steps: number;
    max_solver_iterations: number;
    max_wild_pals: number;
    max_input_irrelevant_passives: number;
    max_bred_irrelevant_passives: number;
    max_threads: number;
    max_gold_cost: number;
    use_gender_reversers: boolean;
    allowed_wild_pals?: string[];
    banned_wild_pals?: string[];
    banned_bred_pals?: string[];
    allowed_surgery_passives?: string[];
    banned_surgery_passives?: string[];
  };
  game_settings: {
    breeding_time_seconds: number;
    massive_egg_incubation_minutes: number;
    multiple_breeding_farms: boolean;
    multiple_incubators: boolean;
  };
  result_limit: number;
}

export interface BreedingResultResponse {
  job_id: string;
  status: string;
  fingerprint?: string;
  stale?: boolean;
  result?: { save_fingerprint: string; results: BreedingSolveResult[] };
}

export interface BreedingServiceStatus {
  configured: boolean;
  available: boolean;
  upstream_version?: string;
  database_version?: string;
  latency_ms: number;
  last_error?: string;
  checked_at?: string;
}

export interface BreedSessionSubmitResponse {
  job: Job;
  balance: number;
}

export type BreedingAccess = 'admin' | 'session';

const handleBreedingRequest = <Result>(
  access: BreedingAccess,
  request: () => Promise<unknown>,
  fallback: Result,
  options: Parameters<typeof handleRequest<unknown, Result>>[2],
) => handleRequest<unknown, Result>(async () => {
  try {
    return await request();
  } catch (error) {
    if (access === 'session') {
      const response = (error as AxiosError<{ error?: { code?: string; message?: string } | string }> | undefined)?.response;
      // QQ uses a different cookie. Its expiration must not sign out the panel.
      if (response?.status === 401) {
        const detail = response.data?.error;
        const message = typeof detail === 'string' ? detail : detail?.message;
        const code = typeof detail === 'object' && detail !== null ? detail.code : undefined;
        throw new ApiError(message || 'QQ 配种会话已失效，请从 QQ 获取新链接。', 401, code || 'breed_auth_required');
      }
    }
    throw error;
  }
}, fallback, options);

/** Thrown when a caller aborts a job wait; not a real failure and never surfaced as an error. */
export class BreedingWaitAbortedError extends Error {
  constructor() {
    super('配种任务等待已取消');
    this.name = 'BreedingWaitAbortedError';
  }
}

export const isBreedingWaitAborted = (error: unknown) => error instanceof BreedingWaitAbortedError;

export interface CustomPalContainerSummary {
  id: string;
  name: string;
  pals: Array<Record<string, unknown>>;
}

export interface BreedingPresetSummary {
  id: string;
  name: string;
  config: Record<string, unknown>;
}

const mapCatalog = (raw: unknown): BreedingCatalog => {
  const data = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const items = (value: unknown) => (Array.isArray(value) ? value : []).map((entry) => {
    const item = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
    return { id: String(item.id || ''), name: String(item.name || item.id || ''), raw_name: item.raw_name ? String(item.raw_name) : undefined };
  });
  return {
    version: String(data.version || ''),
    pals: items(data.pals),
    passives: (Array.isArray(data.passives) ? data.passives : []).map((entry) => {
      const item = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
      return { id: String(item.id || ''), name: String(item.name || item.id || ''), raw_name: item.raw_name ? String(item.raw_name) : undefined, supports_surgery: Boolean(item.supports_surgery), surgery_cost: Number(item.surgery_cost || 0) };
    }),
    active_skills: items(data.active_skills),
  };
};

export const breedingApi = {
  status: ({ signal }: { signal?: AbortSignal } = {}) => handleRequest<unknown, BreedingServiceStatus>(
    () => apiClient.get('/breeding/status', { signal }),
    { configured: false, available: false, latency_ms: 0 },
    {
      fallbackOnError: false,
      map: (raw) => {
        const data = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
        return {
          configured: Boolean(data.configured),
          available: Boolean(data.available),
          upstream_version: data.upstream_version ? String(data.upstream_version) : undefined,
          database_version: data.database_version ? String(data.database_version) : undefined,
          latency_ms: Number(data.latency_ms || 0),
          last_error: data.last_error ? String(data.last_error) : undefined,
          checked_at: data.checked_at ? String(data.checked_at) : undefined,
        };
      },
    },
  ),
  catalog: (access: BreedingAccess = 'admin', signal?: AbortSignal) => handleBreedingRequest<BreedingCatalog>(
    access,
    () => apiClient.get(access === 'session' ? '/breed/catalog' : '/breeding/catalog', { signal }),
    { version: '', pals: [], passives: [], active_skills: [] },
    { map: mapCatalog, fallbackOnError: false },
  ),
  customContainers: (access: BreedingAccess = 'admin', signal?: AbortSignal) => handleBreedingRequest<CustomPalContainerSummary[]>(
    access,
    () => apiClient.get(access === 'session' ? '/breed/custom-containers' : '/breeding/custom-containers', { signal }),
    [],
    { fallbackOnError: false, map: (raw) => (Array.isArray(raw) ? raw : []).map((entry) => { const item = entry as Record<string, unknown>; return { id: String(item.id || ''), name: String(item.name || item.id || ''), pals: Array.isArray(item.pals) ? item.pals as Array<Record<string, unknown>> : [] }; }) },
  ),
  presets: (access: BreedingAccess = 'admin', signal?: AbortSignal) => handleBreedingRequest<BreedingPresetSummary[]>(
    access,
    () => apiClient.get(access === 'session' ? '/breed/presets' : '/breeding/presets', { signal }),
    [],
    { fallbackOnError: false, map: (raw) => (Array.isArray(raw) ? raw : []).map((entry) => { const item = entry as Record<string, unknown>; return { id: String(item.id || ''), name: String(item.name || item.id || ''), config: item.config && typeof item.config === 'object' ? item.config as Record<string, unknown> : {} }; }) },
  ),
  savePreset: (access: BreedingAccess, name: string, config: Record<string, unknown>) => handleBreedingRequest(
    access,
    () => apiClient.post(access === 'session' ? '/breed/presets' : '/breeding/presets', { name, config }),
    {},
    { fallbackOnError: false },
  ),
  submit: (input: BreedingSubmitInput, access: BreedingAccess = 'admin', signal?: AbortSignal) => handleBreedingRequest<BreedSessionSubmitResponse>(
    access,
    () => apiClient.post(access === 'session' ? '/breed/jobs' : '/breeding/jobs', input, { signal }),
    { job: mapJob({}), balance: 0 },
    {
      map: (raw) => {
        const data = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
        return access === 'session'
          ? { job: mapJob(data.job), balance: Number(data.balance || 0) }
          : { job: mapJob(data), balance: 0 };
      },
      fallbackOnError: false,
    },
  ),
  job: (jobId: string, access: BreedingAccess = 'admin', signal?: AbortSignal) => handleBreedingRequest<Job>(
    access,
    () => apiClient.get(access === 'session' ? `/breed/jobs/${encodeURIComponent(jobId)}` : `/jobs/${encodeURIComponent(jobId)}`, { signal }),
    mapJob({ id: jobId }),
    { map: mapJob, fallbackOnError: false },
  ),
  result: (jobId: string, access: BreedingAccess = 'admin', signal?: AbortSignal) => handleBreedingRequest<BreedingResultResponse>(
    access,
    () => apiClient.get(`${access === 'session' ? '/breed' : '/breeding'}/jobs/${encodeURIComponent(jobId)}/result`, { signal }),
    { job_id: jobId, status: 'waiting' },
    { fallbackOnError: false },
  ),
  pause: (jobId: string, access: BreedingAccess = 'admin', signal?: AbortSignal) => handleBreedingRequest(
    access,
    () => apiClient.post(`${access === 'session' ? '/breed' : '/breeding'}/jobs/${encodeURIComponent(jobId)}/pause`, undefined, { signal }),
    {},
    { fallbackOnError: false },
  ),
  resume: (jobId: string, access: BreedingAccess = 'admin', signal?: AbortSignal) => handleBreedingRequest(
    access,
    () => apiClient.post(`${access === 'session' ? '/breed' : '/breeding'}/jobs/${encodeURIComponent(jobId)}/resume`, undefined, { signal }),
    {},
    { fallbackOnError: false },
  ),
  cancel: (jobId: string, access: BreedingAccess = 'admin', signal?: AbortSignal) => handleBreedingRequest(
    access,
    () => apiClient.post(`${access === 'session' ? '/breed' : '/breeding'}/jobs/${encodeURIComponent(jobId)}/cancel`, undefined, { signal }),
    {},
    { fallbackOnError: false },
  ),
};

export const breedSessionApi = {
  exchange: (ticket: string) => handleBreedingRequest<BreedSessionPrincipal>(
    'session',
    () => apiClient.post('/breed/session/exchange', { ticket }),
    { subject: '', qq_id: '', player_uid: '' },
    { fallbackOnError: false },
  ),
  me: () => handleBreedingRequest<BreedSessionPrincipal>(
    'session',
    () => apiClient.get('/breed/me'),
    { subject: '', qq_id: '', player_uid: '' },
    { fallbackOnError: false },
  ),
};
