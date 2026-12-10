import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NetworkProxyConfig } from '../../types';
import { NetworkProxyPanel } from './NetworkProxyPanel';

const api = vi.hoisted(() => ({ getConfig: vi.fn(), updateConfig: vi.fn(), test: vi.fn() }));
vi.mock('../../api/networkProxy', () => ({ networkProxyApi: api }));
vi.mock('../../store/useServerStore', () => ({
  useServerStore: () => ({ session: { permissions: ['config:write'] } }),
}));

const endpoint = {
  authentication_configured: false,
  configured: true,
  effective_for_next_task: true,
  enabled: true,
  requires_restart: false,
  source: 'managed',
  url: 'http://localhost:8080',
} as const;
const config: NetworkProxyConfig = { install: endpoint, community: endpoint };

describe('NetworkProxyPanel', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    api.getConfig.mockResolvedValue(config);
  });

  it('saves and tests only the selected scope, then shows latency and status in that card', async () => {
    let finishSave!: (saved: NetworkProxyConfig) => void;
    api.updateConfig.mockImplementation(() => new Promise<NetworkProxyConfig>((resolve) => { finishSave = resolve; }));
    api.test.mockResolvedValue({ ok: true, latency_ms: 24, http_status: 206 });
    const setMessage = vi.fn();
    render(<NetworkProxyPanel setMessage={setMessage} />);

    const [installURL, communityURL] = await screen.findAllByPlaceholderText(/留空/);
    fireEvent.change(installURL, { target: { value: 'http://localhost:9001' } });
    fireEvent.change(communityURL, { target: { value: 'http://localhost:9002' } });
    const installCard = within(screen.getByRole('article', { name: '公共下载与服务器更新' }));
    const communityCard = within(screen.getByRole('article', { name: '社区服务器查询' }));
    expect(communityCard.getByRole('button', { name: '保存并测试' })).toBeEnabled();
    fireEvent.click(installCard.getByRole('button', { name: '保存并测试' }));
    expect(api.updateConfig).toHaveBeenCalledWith({ install_enabled: true, install_proxy_url: 'http://localhost:9001' });
    expect(api.test).not.toHaveBeenCalled();
    finishSave(config);

    const result = await installCard.findByRole('status');
    expect(result).toHaveTextContent('代理测试通过：HTTP 206，延迟 24 ms');
    expect(setMessage).toHaveBeenLastCalledWith(result.textContent);
    expect(api.test).toHaveBeenCalledWith('install');
    expect(communityCard.queryByRole('status')).not.toBeInTheDocument();
    expect(communityURL).toHaveValue('http://localhost:9002');
  });

  it('shows failed probes and request errors in the selected card', async () => {
    api.test.mockResolvedValueOnce({ ok: false, message: 'upstream rejected probe', failure_stage: 'host_target_http' });
    api.test.mockRejectedValueOnce(new Error('request unavailable'));
    const setMessage = vi.fn();
    render(<NetworkProxyPanel setMessage={setMessage} />);

    const installCard = within(await screen.findByRole('article', { name: '公共下载与服务器更新' }));
    const communityCard = within(screen.getByRole('article', { name: '社区服务器查询' }));
    fireEvent.click(installCard.getByRole('button', { name: '测试已保存代理' }));
    const result = await installCard.findByRole('alert');
    expect(result).toHaveTextContent('host_target_http');
    expect(result).toHaveTextContent('upstream rejected probe');
    const communityButton = communityCard.getByRole('button', { name: '测试已保存代理' });
    await waitFor(() => expect(communityButton).toBeEnabled());
    fireEvent.click(communityButton);
    expect(await communityCard.findByRole('alert')).toHaveTextContent('request unavailable');
    expect(setMessage).toHaveBeenLastCalledWith(expect.stringContaining('request unavailable'));
    expect(installCard.getByRole('alert')).toHaveTextContent('host_target_http');
  });
});
