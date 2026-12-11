import type { ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { schedulesApi } from '../api/schedules';
import { tasksApi } from '../api/tasks';
import { DialogProvider } from '../components/ui/DialogProvider';
import { I18nProvider, localeStorageKey } from '../i18n';
import { ServerStoreProvider } from '../store/ServerStoreProvider';
import { TaskQueue } from './TaskQueue';

vi.mock('../api/tasks', () => ({
  tasksApi: {
    getJobs: vi.fn().mockResolvedValue(null),
    createBackupJob: vi.fn(),
    createUpdateJob: vi.fn(),
  },
}));

vi.mock('../api/schedules', () => ({
  schedulesApi: {
    list: vi.fn().mockResolvedValue([]),
    alerts: vi.fn().mockResolvedValue([]),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    run: vi.fn(),
    ackAlert: vi.fn(),
  },
}));

const renderTaskQueue = (url = '/tasks', localized = false) => {
  const content: ReactNode = (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[url]}>
        <DialogProvider>
          <ServerStoreProvider>
            <TaskQueue />
          </ServerStoreProvider>
        </DialogProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return render(localized ? <I18nProvider>{content}</I18nProvider> : content);
};

describe('TaskQueue', () => {
  afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

  it('renders the empty state when the jobs endpoint returns null', async () => {
    renderTaskQueue();

    await waitFor(() => expect(screen.getByText('最近任务运行记录')).toBeInTheDocument());
    expect(screen.getAllByText('暂无任务').length).toBeGreaterThan(0);
  });

  it('opens the schedule editor directly for the backup policy link', async () => {
    renderTaskQueue('/tasks?tab=schedules');

    expect(await screen.findByText(/选择“定时安全重启”/)).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '定时安全重启' })).toBeInTheDocument();
  });

  it.each([
    ['zh-CN', '检测到新版自动更新'],
    ['en-US', 'Auto-update on new build'],
  ])('localizes the smart update option and saved schedule in %s', async (locale, label) => {
    localStorage.setItem(localeStorageKey, locale);
    vi.mocked(schedulesApi.list).mockResolvedValueOnce([{
      id: 'smart-update-1', type: 'smart_update', enabled: true, timezone: 'UTC',
      created_at: '', updated_at: '', interval_minutes: 60,
    }]);
    try {
      renderTaskQueue('/tasks?tab=schedules', true);

      expect(await screen.findByRole('option', { name: label })).toHaveValue('smart_update');
      expect(await screen.findByRole('cell', { name: label })).toBeInTheDocument();
    } finally {
      localStorage.removeItem(localeStorageKey);
    }
  });

  it('deletes a schedule only after confirmation', async () => {
    vi.mocked(schedulesApi.list).mockResolvedValueOnce([{
      id: 'backup-1', type: 'backup', enabled: true, timezone: 'UTC', created_at: '', updated_at: '', interval_minutes: 60,
    }]);
    renderTaskQueue('/tasks?tab=schedules');
    await screen.findAllByText('每 60 分钟');
    fireEvent.click(screen.getAllByTitle('删除')[0]);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(schedulesApi.delete).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByTitle('删除')[0]);
    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    await waitFor(() => expect(schedulesApi.delete).toHaveBeenCalledExactlyOnceWith('backup-1'));
  });

  it('refreshes only the jobs query on a jobs event and aborts it on exit', async () => {
    const stream = Object.assign(new EventTarget(), { close: vi.fn() });
    vi.stubGlobal('EventSource', function () { return stream; });
    const jobs = vi.mocked(tasksApi.getJobs);
    const { unmount } = renderTaskQueue();
    await screen.findAllByText('暂无任务');
    expect(jobs).toHaveBeenCalledOnce();
    jobs.mockReturnValueOnce(new Promise(() => {}));
    await act(async () => {
      stream.dispatchEvent(new Event('open'));
      stream.dispatchEvent(new MessageEvent('jobs', { lastEventId: '7' }));
    });
    expect(jobs).toHaveBeenCalledTimes(2);
    expect(schedulesApi.list).toHaveBeenCalledOnce();
    expect(schedulesApi.alerts).toHaveBeenCalledOnce();
    const pendingSignal = jobs.mock.calls[1][0];
    expect(pendingSignal?.aborted).toBe(false);
    unmount();
    expect(pendingSignal?.aborted).toBe(true);
    expect(stream.close).toHaveBeenCalledOnce();
  });
});
