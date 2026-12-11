import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DialogProvider } from '../ui/DialogProvider';
import { BatchGrantWorkspace } from './BatchGrantWorkspace';

const mocks = vi.hoisted(() => ({
  players: vi.fn(),
  items: vi.fn(),
  batchItems: vi.fn(),
  batchPals: vi.fn(),
  batchProgression: vi.fn(),
  palCatalog: vi.fn(),
  templates: vi.fn(),
  itemBundles: vi.fn(),
  createItemBundle: vi.fn(),
  updateItemBundle: vi.fn(),
  deleteItemBundle: vi.fn(),
  sendItemBundle: vi.fn(),
  grantHistory: vi.fn(),
  resendGrant: vi.fn(),
  requestKey: vi.fn(),
}));

vi.mock('../../api/paldefenderGM', () => ({
  palDefenderGMApi: mocks,
  createBatchGrantKey: mocks.requestKey,
}));

const receipt = {
  id: 'history-1', kind: 'items', bundle_name: '新手包', created_at: '2026-01-01T00:00:00Z',
  total: 2, succeeded: 1, failed: 0, unknown: 1,
  receipts: [{ player_id: 'steam_1', status: 'succeeded' }, { player_id: 'steam_2', status: 'unknown', error: 'timeout' }],
};
const bundle = {
  id: 'bundle-1', name: '新手包', description: '', items: [{ ItemID: 'Money', Count: 100 }],
};

function renderWorkspace() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><DialogProvider><BatchGrantWorkspace canWrite /></DialogProvider></QueryClientProvider>);
}

function approve() {
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '确认' }));
}

describe('Batch grant workspace', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.players.mockResolvedValue({
      Players: [
        { UserId: 'steam_1', Name: 'Builder', Status: 'Online' },
        { UserId: 'steam_2', Name: 'Smith', Status: 'Online' },
        { UserId: 'steam_3', Name: 'Offline', Status: 'Offline' },
      ],
    });
    mocks.items.mockResolvedValue({ items: [{ id: 'Money', name: '金币' }] });
    mocks.itemBundles.mockResolvedValue({ bundles: [bundle] });
    mocks.grantHistory.mockResolvedValue({ grants: [receipt] });
    mocks.batchItems.mockResolvedValue(receipt);
    mocks.batchPals.mockResolvedValue(receipt);
    mocks.batchProgression.mockResolvedValue(receipt);
    mocks.palCatalog.mockResolvedValue({ items: [] });
    mocks.templates.mockResolvedValue({ templates: [{ name: 'starter.json' }] });
    mocks.sendItemBundle.mockResolvedValue(receipt);
    mocks.resendGrant.mockResolvedValue(receipt);
    mocks.createItemBundle.mockResolvedValue(bundle);
    mocks.updateItemBundle.mockResolvedValue(bundle);
    mocks.deleteItemBundle.mockResolvedValue({ deleted: true });
    mocks.requestKey.mockReturnValue('gm-batch-test');
  });

  it('grants items to selected online players and displays each receipt', async () => {
    renderWorkspace();
    fireEvent.click(await screen.findByRole('checkbox', { name: /Builder/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Smith/ }));
    expect(screen.queryByRole('checkbox', { name: /Offline/ })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: '物品 ID' }), { target: { value: 'Money' } });
    fireEvent.click(screen.getByRole('button', { name: '加入物品' }));
    fireEvent.click(screen.getByRole('button', { name: '批量发放物品' }));
    approve();
    await waitFor(() => expect(mocks.batchItems).toHaveBeenCalledWith(
      { player_ids: ['steam_1', 'steam_2'] }, [{ ItemID: 'Money', Count: 1 }], 'gm-batch-test',
    ));
    expect(await screen.findByText('timeout')).toBeInTheDocument();
  });

  it('sends a saved bundle to all online and resends a grant to its original recipients', async () => {
    renderWorkspace();
    fireEvent.click(screen.getByRole('checkbox', { name: '全服在线' }));
    fireEvent.click(screen.getByRole('button', { name: '物品礼包' }));
    fireEvent.click(await screen.findByRole('button', { name: '发放 新手包' }));
    approve();
    await waitFor(() => expect(mocks.sendItemBundle).toHaveBeenCalledWith('bundle-1', { all_online: true }, 'gm-batch-test'));
    fireEvent.click(screen.getByRole('button', { name: '发放历史' }));
    fireEvent.click(await screen.findByText(/^新手包 ·/));
    fireEvent.click(await screen.findByRole('button', { name: '向原收件人重发' }));
    approve();
    await waitFor(() => expect(mocks.resendGrant).toHaveBeenCalledWith('history-1', undefined, 'gm-batch-test'));
  });

  it('creates, edits and deletes item bundles in the same workspace', async () => {
    renderWorkspace();
    fireEvent.click(screen.getByRole('button', { name: '物品礼包' }));
    fireEvent.click(await screen.findByRole('button', { name: '新建物品礼包' }));
    fireEvent.change(screen.getByRole('textbox', { name: '礼包名称' }), { target: { value: '补偿包' } });
    fireEvent.change(screen.getByRole('textbox', { name: '物品 ID' }), { target: { value: 'Money' } });
    fireEvent.click(screen.getByRole('button', { name: '加入物品' }));
    fireEvent.click(screen.getByRole('button', { name: '保存礼包' }));
    await waitFor(() => expect(mocks.createItemBundle).toHaveBeenCalledWith({
      name: '补偿包', description: '', items: [{ ItemID: 'Money', Count: 1 }],
    }));
    await waitFor(() => expect(screen.getByRole('button', { name: '编辑 新手包' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: '编辑 新手包' }));
    fireEvent.change(screen.getByRole('textbox', { name: '描述' }), { target: { value: '启动奖励' } });
    fireEvent.click(screen.getByRole('button', { name: '保存礼包' }));
    await waitFor(() => expect(mocks.updateItemBundle).toHaveBeenCalledWith('bundle-1', {
      name: '新手包', description: '启动奖励', items: [{ ItemID: 'Money', Count: 100 }],
    }));
    await waitFor(() => expect(screen.getByRole('button', { name: '删除 新手包' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: '删除 新手包' }));
    approve();
    await waitFor(() => expect(mocks.deleteItemBundle).toHaveBeenCalledWith('bundle-1', expect.anything()));
  });

  it('sends custom Pal templates and progression to all online', async () => {
    renderWorkspace();
    fireEvent.click(screen.getByRole('checkbox', { name: '全服在线' }));
    fireEvent.click(screen.getByRole('button', { name: '帕鲁' }));
    fireEvent.change(screen.getByRole('combobox', { name: '帕鲁发放来源' }), { target: { value: 'custom' } });
    fireEvent.change(screen.getByRole('textbox', { name: '帕鲁模板 JSON' }), { target: { value: '{"PalID":"Anubis","Level":8}' } });
    fireEvent.click(screen.getByRole('button', { name: '批量发放帕鲁' }));
    approve();
    await waitFor(() => expect(mocks.batchPals).toHaveBeenCalledWith(
      { all_online: true }, { Template: { PalID: 'Anubis', Level: 8 }, Count: 1 }, 'gm-batch-test',
    ));
    fireEvent.click(screen.getByRole('button', { name: '成长数值' }));
    fireEvent.change(screen.getByRole('spinbutton', { name: '经验值' }), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: '批量发放成长数值' }));
    approve();
    await waitFor(() => expect(mocks.batchProgression).toHaveBeenCalledWith({ all_online: true }, { EXP: 100 }, 'gm-batch-test'));
  });

  it('keeps the idempotency key when retrying a batch after a network failure', async () => {
    mocks.batchItems.mockRejectedValueOnce(new Error('network timeout'));
    mocks.requestKey.mockReturnValueOnce('gm-attempt-1').mockReturnValueOnce('gm-attempt-2');
    renderWorkspace();
    fireEvent.click(screen.getByRole('checkbox', { name: '全服在线' }));
    fireEvent.change(screen.getByRole('textbox', { name: '物品 ID' }), { target: { value: 'Money' } });
    fireEvent.click(screen.getByRole('button', { name: '加入物品' }));
    const submit = () => {
      fireEvent.click(screen.getByRole('button', { name: '批量发放物品' }));
      approve();
    };
    submit();
    expect(await screen.findByText('network timeout')).toBeInTheDocument();
    submit();
    await waitFor(() => expect(mocks.batchItems).toHaveBeenCalledTimes(2));
    expect(mocks.batchItems.mock.calls.map(([, , key]) => key)).toEqual(['gm-attempt-1', 'gm-attempt-1']);
  });
});
