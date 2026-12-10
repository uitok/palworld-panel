import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NetworkProxySettings } from '../../api/networkProxy';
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

  it('shows one card and saves both scopes in a single request before testing all', async () => {
    let finishSave!: (saved: NetworkProxySettings) => void;
    api.updateConfig.mockImplementation(() => new Promise<NetworkProxySettings>((resolve) => { finishSave = resolve; }));
    api.test.mockResolvedValue({ ok: true, latency_ms: 31, http_status: 200, checks: [
      { scope: 'install', latency_ms: 24, host_latency_ms: 19, http_status: 206, docker_ok: true, docker_latency_ms: 5, ok: true },
      { scope: 'community', latency_ms: 7, http_status: 200, ok: true },
    ] });
    render(<NetworkProxyPanel setMessage={vi.fn()} />);

    const card = within(await screen.findByRole('article', { name: '全局出站网络代理' }));
    expect(screen.getAllByRole('article')).toHaveLength(1);
    expect(card.getByRole('checkbox', { name: '启用全局代理' })).toBeChecked();
    expect(card.getByRole('button', { name: '保存配置' })).toBeInTheDocument();
    expect(card.getByText('Docker 源探测')).toBeInTheDocument();
    const url = 'socks5://user:secret@localhost:10808';
    fireEvent.change(card.getByLabelText('代理 URL'), { target: { value: url } });
    fireEvent.click(card.getByRole('button', { name: '保存并测试' }));
    expect(api.updateConfig).toHaveBeenCalledExactlyOnceWith({
      require_matching_proxies: true,
      install_enabled: true, install_proxy_url: url,
      community_enabled: true, community_proxy_url: url,
    });
    expect(api.test).not.toHaveBeenCalled();
    const saved = { ...endpoint, url: 'socks5://localhost:10808', authentication_configured: true };
    finishSave({ install: saved, community: saved, split_required: false });

    const result = await card.findByRole('status');
    expect(result).toHaveTextContent('31 ms');
    expect(result).toHaveTextContent('HTTP 206');
    expect(result).toHaveTextContent('HTTP 200');
    expect(result).toHaveTextContent('Docker 容器链路通过，耗时 5 ms');
    expect(card.getByText(/已保存：socks5:\/\/localhost:10808/)).toBeInTheDocument();
    expect(card.getByLabelText('代理 URL')).toHaveValue('');
    expect(api.test).toHaveBeenCalledExactlyOnceWith('all');
  });

  it('opens split mode for differing saved URLs and protects them when collapsed', async () => {
    api.getConfig.mockResolvedValue({ ...config, community: { ...endpoint, url: 'http://localhost:9002' } });
    render(<NetworkProxyPanel setMessage={vi.fn()} />);

    await screen.findByRole('article', { name: '公共下载与服务器更新' });
    expect(screen.getByRole('article', { name: '社区服务器查询' })).toBeInTheDocument();
    const advanced = screen.getByRole('button', { name: '高级：按用途分别配置代理' });
    expect(advanced).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(advanced);
    const card = within(screen.getByRole('article', { name: '全局出站网络代理' }));
    expect(card.getByRole('button', { name: '保存配置' })).toBeDisabled();
    expect(card.getByRole('button', { name: '测试代理' })).toBeDisabled();
    expect(api.updateConfig).not.toHaveBeenCalled();
  });

  it('clears both proxies together from the global card', async () => {
    const cleared = { ...endpoint, enabled: false, configured: false, url: '' };
    api.updateConfig.mockResolvedValue({ install: cleared, community: cleared });
    render(<NetworkProxyPanel setMessage={vi.fn()} />);
    const card = within(await screen.findByRole('article', { name: '全局出站网络代理' }));
    fireEvent.click(card.getByRole('checkbox', { name: '清除代理' }));
    fireEvent.click(card.getByRole('button', { name: '保存配置' }));
    expect(api.updateConfig).toHaveBeenCalledExactlyOnceWith({
      require_matching_proxies: true,
      install_enabled: false, clear_install_proxy: true,
      community_enabled: false, clear_community_proxy: true,
    });
    await card.findByText('尚未保存代理地址');
    expect(api.test).not.toHaveBeenCalled();
  });

  it('shows an aggregate failure and both scope diagnostics inline', async () => {
    api.test.mockResolvedValue({
      ok: false, message: 'community: proxy target returned HTTP 502', failure_stage: 'community.host_target_http',
      checks: [
        { scope: 'install', latency_ms: 24, http_status: 206, ok: true },
        { scope: 'community', latency_ms: 7, http_status: 502, ok: false, failure_stage: 'host_target_http' },
      ],
    });
    render(<NetworkProxyPanel setMessage={vi.fn()} />);
    const card = within(await screen.findByRole('article', { name: '全局出站网络代理' }));
    fireEvent.click(card.getByRole('button', { name: '测试代理' }));
    const result = await card.findByRole('alert');
    expect(result).toHaveClass('bg-rose-50');
    expect(result).toHaveTextContent('community.host_target_http');
    expect(result).toHaveTextContent('HTTP 206');
    expect(result).toHaveTextContent('HTTP 502');
    expect(api.updateConfig).not.toHaveBeenCalled();
    expect(api.test).toHaveBeenCalledExactlyOnceWith('all');
  });

  it('honors the split marker when saved credentials are masked', async () => {
    const authenticated = { ...endpoint, authentication_configured: true };
    api.getConfig.mockResolvedValue({ install: authenticated, community: authenticated, split_required: true });
    render(<NetworkProxyPanel setMessage={vi.fn()} />);
    await screen.findByRole('article', { name: '公共下载与服务器更新' });
    expect(screen.getByRole('button', { name: '高级：按用途分别配置代理' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('saves and tests only the selected scope, then shows latency and status in that card', async () => {
    let finishSave!: (saved: NetworkProxyConfig) => void;
    api.updateConfig.mockImplementation(() => new Promise<NetworkProxyConfig>((resolve) => { finishSave = resolve; }));
    api.test.mockResolvedValue({ ok: true, latency_ms: 24, http_status: 206 });
    const setMessage = vi.fn();
    render(<NetworkProxyPanel setMessage={setMessage} />);

    fireEvent.click(await screen.findByRole('button', { name: '高级：按用途分别配置代理' }));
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

    fireEvent.click(await screen.findByRole('button', { name: '高级：按用途分别配置代理' }));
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
