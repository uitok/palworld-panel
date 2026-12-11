import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from './client';
import { securityApi } from './security';

describe('PalDefender security API', () => {
  afterEach(() => vi.restoreAllMocks());

  it('sends the native multipart archive without a preconfigured JSON Content-Type', async () => {
    const adapter = vi.fn(async (config) => ({ config, status: 200, statusText: 'OK', headers: {}, data: { ok: true, data: { installed: true } } }));
    const post = apiClient.post.bind(apiClient);
    vi.spyOn(apiClient, 'post').mockImplementation((path, data, config) => post(path, data, { ...config, adapter }));
    const archive = new File(['test fixture'], 'PalDefender.zip');

    const status = await securityApi.installArchive(archive);

    expect(status.installed).toBe(true);
    const [request] = adapter.mock.calls[0];
    expect(request.url).toBe('/security/paldefender/install-archive');
    expect(request.headers.getContentType()).not.toBe('application/json');
    expect(request.data).toBeInstanceOf(FormData);
    expect(request.data.get('file')).toBe(archive);
  });

  it('sends a named revocation and exposes whether the runtime still needs to reload', async () => {
    const result = { name: 'AdminPanel', revoked: true, reload_required: true };
    const remove = vi.spyOn(apiClient, 'delete').mockResolvedValue({ status: 200, data: { ok: true, data: result } });

    await expect(securityApi.revokeToken('AdminPanel')).resolves.toEqual(result);
    expect(remove).toHaveBeenCalledWith('/security/paldefender/rest-token', { data: { name: 'AdminPanel' } });
  });
});
