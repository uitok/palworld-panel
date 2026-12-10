import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BreedingLab } from './BreedingLab';
import { DialogProvider } from '../components/ui/DialogProvider';
import { I18nProvider, localeStorageKey, useI18n } from '../i18n';

const mocks = vi.hoisted(() => ({
  catalog: vi.fn(), customContainers: vi.fn(), presets: vi.fn(), status: vi.fn(),
  submit: vi.fn(), job: vi.fn(), result: vi.fn(), savePreset: vi.fn(),
  pause: vi.fn(), resume: vi.fn(), cancel: vi.fn(), getSaveStatus: vi.fn(),
}));

vi.mock('../api/breeding', async (importOriginal) => {
  const original = await importOriginal<typeof import('../api/breeding')>();
  return {
    ...original,
    breedingApi: {
      catalog: mocks.catalog,
      customContainers: mocks.customContainers,
      presets: mocks.presets,
      status: mocks.status,
      submit: mocks.submit,
      job: mocks.job,
      result: mocks.result,
      savePreset: mocks.savePreset,
      pause: mocks.pause,
      resume: mocks.resume,
      cancel: mocks.cancel,
    },
  };
});

vi.mock('../api/saveIndex', () => ({
  saveIndexApi: { getStatus: mocks.getSaveStatus },
}));

const LocaleSwitch = () => {
  const { setLocale } = useI18n();
  return <button type="button" onClick={() => setLocale('en-US')}>Switch to English</button>;
};

const renderLab = (withLocaleSwitch = false) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const lab = (
    <QueryClientProvider client={client}>
      <DialogProvider><BreedingLab access="session" principal={{ subject: 'qq:1', qq_id: '1', player_uid: 'uid-1', nickname: '测试玩家', balance: 5 }} /></DialogProvider>
    </QueryClientProvider>
  );
  if (withLocaleSwitch) {
    localStorage.setItem(localeStorageKey, 'zh-CN');
    return render(<I18nProvider><LocaleSwitch />{lab}</I18nProvider>);
  }
  return render(lab);
};

describe('BreedingLab localization', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.catalog.mockResolvedValue({
      version: '2026.7',
      pals: [{ id: 'Anubis', name: '阿努比斯', raw_name: 'Anubis' }, { id: 'PinkCat', name: '捣蛋猫', raw_name: 'Cattiva' }],
      passives: [{ id: 'CraftSpeed_up3', name: '卓绝技艺', raw_name: 'Artisan', supports_surgery: true, surgery_cost: 100 }],
      active_skills: [],
    });
    mocks.customContainers.mockResolvedValue([]);
    mocks.presets.mockResolvedValue([]);
    mocks.submit.mockResolvedValue({ job: { id: 'job-1', status: 'queued', progress: 0 }, balance: 4 });
    mocks.job.mockResolvedValue({ id: 'job-1', status: 'success', progress: 100, message: 'completed' });
    mocks.result.mockResolvedValue({
      job_id: 'job-1', status: 'completed', stale: false,
      result: {
        save_fingerprint: 'save-1',
        results: [{
          pal_id: 'Anubis', pal_name: '阿努比斯', gender: 'male', passives: ['卓绝技艺'], effort_seconds: 600,
          breeding_steps: 0, eggs: 0, wild_pals: 0, gold_cost: 0,
          tree: { type: 'owned', pal_id: 'Anubis', pal_name: '阿努比斯', gender: 'male', passives: ['卓绝技艺'], effort_seconds: 0, self_effort_seconds: 0, cost: 0, location_type: 'palbox' },
        }],
      },
    });
  });

  afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.removeItem(localeStorageKey); });

  it('switches the lab controls and catalog names to English', async () => {
    renderLab(true);
    expect(await screen.findByRole('option', { name: '捣蛋猫 · PinkCat' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Switch to English' }));
    expect(screen.getByRole('heading', { name: 'Breeding Lab' })).toBeInTheDocument();
    expect(screen.getByLabelText('Target Pal')).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Cattiva · PinkCat' })).toBeInTheDocument();
    expect(screen.getByText('Artisan')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start calculation (1 point)' })).toBeInTheDocument();
  });

  it('shows localized pals, passives, statuses, genders, and locations', async () => {
    renderLab();

    expect(await screen.findByRole('option', { name: '阿努比斯 · Anubis' })).toBeInTheDocument();
    const palSelect = screen.getByLabelText('目标帕鲁');
    expect(await screen.findByText('卓绝技艺')).toBeInTheDocument();
    expect(screen.getByText('空闲')).toBeInTheDocument();

    fireEvent.change(palSelect, { target: { value: 'Anubis' } });
    fireEvent.click(screen.getByRole('button', { name: '必需' }));
    fireEvent.click(screen.getByRole('button', { name: '开始计算（1 积分）' }));

    await waitFor(() => expect(mocks.submit).toHaveBeenCalled());
    expect((await screen.findAllByText('阿努比斯')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('卓绝技艺').length).toBeGreaterThan(0);
    expect(screen.getByText('雄性 · 帕鲁终端')).toBeInTheDocument();
    expect(screen.getAllByText('已完成').length).toBeGreaterThan(0);
  });

  it('loads completion on the scoped breeding event and closes the completed stream', async () => {
    const stream = Object.assign(new EventTarget(), { close: vi.fn() });
    const open = vi.fn<(url: string, options: EventSourceInit) => typeof stream>().mockReturnValue(stream);
    vi.stubGlobal('EventSource', function (url: string, options: EventSourceInit) { return open(url, options); });
    mocks.job.mockResolvedValueOnce({ id: 'job-1', type: 'breeding', status: 'running', progress: 10, message: 'Evaluating candidate routes' });
    renderLab();
    await screen.findByRole('option', { name: '阿努比斯 · Anubis' });
    fireEvent.change(screen.getByLabelText('目标帕鲁'), { target: { value: 'Anubis' } });
    fireEvent.click(screen.getByRole('button', { name: '开始计算（1 积分）' }));
    await screen.findByText('10%');
    expect(screen.getByText('Evaluating candidate routes')).toBeInTheDocument();
    expect(open).toHaveBeenCalledExactlyOnceWith('/api/breed/events', { withCredentials: true });
    expect(mocks.result).not.toHaveBeenCalled();
    await act(async () => {
      stream.dispatchEvent(new Event('open'));
      stream.dispatchEvent(new MessageEvent('breeding', { lastEventId: '1' }));
    });
    expect(await screen.findByText('雄性 · 帕鲁终端')).toBeInTheDocument();
    expect(mocks.job).toHaveBeenCalledTimes(2);
    expect(mocks.result).toHaveBeenCalledWith('job-1', 'session', expect.any(AbortSignal));
    await waitFor(() => expect(stream.close).toHaveBeenCalledOnce());
  });

  it('aborts the active status request when the lab unmounts', async () => {
    const stream = Object.assign(new EventTarget(), { close: vi.fn() });
    vi.stubGlobal('EventSource', function () { return stream; });
    mocks.job.mockReturnValueOnce(new Promise(() => {}));
    const { unmount } = renderLab();
    await screen.findByRole('option', { name: '阿努比斯 · Anubis' });
    fireEvent.change(screen.getByLabelText('目标帕鲁'), { target: { value: 'Anubis' } });
    fireEvent.click(screen.getByRole('button', { name: '开始计算（1 积分）' }));
    await waitFor(() => expect(mocks.job).toHaveBeenCalledOnce());
    const signal = mocks.job.mock.calls[0][2] as AbortSignal;
    expect(signal.aborted).toBe(false);
    unmount();
    expect(signal.aborted).toBe(true);
    expect(stream.close).toHaveBeenCalledOnce();
    expect(mocks.result).not.toHaveBeenCalled();
  });

  it('allows cancelling a submitted job if the first status request failed', async () => {
    mocks.job.mockRejectedValueOnce(new Error('状态读取失败'));
    mocks.job.mockResolvedValueOnce({ id: 'job-1', status: 'failed', progress: 0, message: 'canceled' });
    renderLab();
    await screen.findByRole('option', { name: '阿努比斯 · Anubis' });
    fireEvent.change(screen.getByLabelText('目标帕鲁'), { target: { value: 'Anubis' } });
    fireEvent.click(screen.getByRole('button', { name: '开始计算（1 积分）' }));
    await screen.findByText('状态读取失败');
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    await waitFor(() => expect(mocks.cancel).toHaveBeenCalledExactlyOnceWith('job-1', 'session', expect.any(AbortSignal)));
    expect(screen.queryByRole('button', { name: '取消' })).not.toBeInTheDocument();
  });

  it('saves a preset only after entering and confirming a name', async () => {
    renderLab();
    fireEvent.click(screen.getByRole('button', { name: '保存预设' }));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(mocks.savePreset).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '保存预设' }));
    fireEvent.change(screen.getByRole('textbox', { name: '预设名称' }), { target: { value: ' 常用 ' } });
    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    await waitFor(() => expect(mocks.savePreset).toHaveBeenCalledExactlyOnceWith('session', '常用', expect.any(Object)));
  });
});
