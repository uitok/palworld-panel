import { apiClient, currentApiBaseUrl, handleRequest } from './client';
import type { components } from './generated/contracts';

export type SystemUpdateCheck = components['schemas']['SystemUpdateCheck'];
export type SystemUpdateRequest = components['schemas']['SystemUpdateApply'];
export type SystemUpdateResult = components['schemas']['SystemUpdateApplyResult'];

export const systemUpdateApi = {
  localStatus: (signal?: AbortSignal) => handleRequest<SystemUpdateCheck | null>(
    () => apiClient.get('/system/update/check', { params: { local_only: true }, signal, timeout: 4000 }),
    null,
    { fallbackOnError: false },
  ),
  check: (mirror: string) => handleRequest<SystemUpdateCheck | null>(
    () => apiClient.get('/system/update/check', { params: mirror ? { mirror } : undefined, timeout: 15000 }),
    null,
    { fallbackOnError: false },
  ),
  apply: (request: SystemUpdateRequest) => handleRequest<SystemUpdateResult | null>(
    () => apiClient.post('/system/update/apply', request, { timeout: 20000 }),
    null,
    { fallbackOnError: false },
  ),
  healthVersion: async (signal?: AbortSignal): Promise<string> => {
    const response = await fetch(`${currentApiBaseUrl()}/health`, { cache: 'no-store', signal });
    if (!response.ok) throw new Error('PalPanel health request failed');
    const result = await response.json() as { data?: { status?: string; version?: string } };
    if (result.data?.status !== 'ok' || !result.data.version) throw new Error('Invalid PalPanel health response');
    return result.data.version;
  },
};
