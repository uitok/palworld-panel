import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { breedSessionApi, breedingApi } from './breeding';
import { apiClient } from './client';
import { appEvents } from '../config/defaults';

describe('breeding authentication failures', () => {
  const authError = vi.fn();

  beforeEach(() => {
    authError.mockClear();
    window.addEventListener(appEvents.authError, authError);

    const response = {
      status: 401,
      data: { error: { code: 'breed_session_expired', message: 'The QQ session expired' } },
    };
    vi.spyOn(apiClient, 'get').mockRejectedValue({ response });
    vi.spyOn(apiClient, 'post').mockRejectedValue({ response });
  });

  afterEach(() => {
    window.removeEventListener(appEvents.authError, authError);
    vi.restoreAllMocks();
  });

  it.each([
    ['ticket exchange', () => breedSessionApi.exchange('test-ticket')],
    ['session revalidation', () => breedSessionApi.me()],
    ['restricted job status', () => breedingApi.job('job-id', 'session')],
  ])('contains 401 errors from %s inside the QQ portal', async (_operation, request) => {
    await expect(request()).rejects.toMatchObject({
      status: 401,
      code: 'breed_session_expired',
      message: 'The QQ session expired',
    });
    expect(authError).not.toHaveBeenCalled();
  });

  it('reports a 401 from the administrator lab to the panel', async () => {
    await expect(breedingApi.job('job-id')).rejects.toMatchObject({ status: 401 });
    expect(authError).toHaveBeenCalledTimes(1);
  });
});
