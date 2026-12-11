import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DialogProvider } from '../components/ui/DialogProvider';
import { Backups } from './Backups';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  getWebDAVConfig: vi.fn(),
  testWebDAVConfig: vi.fn(),
  updateWebDAVConfig: vi.fn(),
  restore: vi.fn(),
  delete: vi.fn(),
  waitForJob: vi.fn(),
}));

vi.mock('../api/backups', () => ({
  backupsApi: {
    list: mocks.list,
    getWebDAVConfig: mocks.getWebDAVConfig,
    testWebDAVConfig: mocks.testWebDAVConfig,
    updateWebDAVConfig: mocks.updateWebDAVConfig,
    create: vi.fn(),
    restore: mocks.restore,
    verify: vi.fn(),
    delete: mocks.delete,
    downloadUrl: () => '/test-backup',
    uploadWebDAV: vi.fn(),
  },
}));

vi.mock('../api/tasks', () => ({
  tasksApi: { waitForJob: mocks.waitForJob },
}));

describe('Backups WebDAV policy', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.list.mockResolvedValue([]);
    mocks.getWebDAVConfig.mockResolvedValue({
      enabled: false,
      base_url: 'https://dav.example.com/root',
      username: 'panel',
      remote_path: 'PalPanel/server-01',
      upload_after_backup: false,
      password_configured: true,
    });
    mocks.testWebDAVConfig.mockResolvedValue({ connected: true });
  });

  it('renders WebDAV settings and links directly to scheduled tasks', async () => {
    render(
      <MemoryRouter>
        <DialogProvider><Backups /></DialogProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByDisplayValue('https://dav.example.com/root')).toBeInTheDocument();
    expect(screen.getByDisplayValue('PalPanel/server-01')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '设置定时备份与重启' })).toHaveAttribute('href', '/tasks?tab=schedules');
    fireEvent.click(screen.getByRole('button', { name: '连接测试' }));
    expect(mocks.testWebDAVConfig).toHaveBeenCalledWith(expect.objectContaining({ base_url: 'https://dav.example.com/root' }));
  });

  it.each([
    ['恢复', '恢复备份', 'RESTORE BACKUP', mocks.restore],
    ['删除', '删除备份', 'DELETE BACKUP', mocks.delete],
  ])('requires the typed phrase before %s submits', async (action, title, phrase, mutation) => {
    mocks.list.mockResolvedValue([{ name: 'world.zip', size_bytes: 64, created_at: '2026-07-10T00:00:00Z', path: '/backup/world.zip' }]);
    const job = { id: 'restore-job', type: 'backup_restore', status: 'success', progress: 100 };
    mocks.restore.mockResolvedValue(job);
    mocks.waitForJob.mockResolvedValue(job);
    render(<MemoryRouter><DialogProvider><Backups /></DialogProvider></MemoryRouter>);

    await screen.findAllByText('world.zip');
    const trigger = screen.getAllByTitle(action)[0];
    trigger.focus();
    fireEvent.click(trigger);
    let dialog = screen.getByRole('dialog', { name: title });
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(trigger).toHaveFocus();
    expect(mutation).not.toHaveBeenCalled();

    fireEvent.click(trigger);
    dialog = screen.getByRole('dialog', { name: title });
    const confirm = within(dialog).getByRole('button', { name: '确认' });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: phrase } });
    fireEvent.click(confirm);
    await waitFor(() => expect(mutation).toHaveBeenCalledExactlyOnceWith('world.zip'));
  });
});
