import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorldOperations } from './WorldOperations';

const mocks = vi.hoisted(() => ({
  summonNPC: vi.fn(),
  deleteBase: vi.fn(),
  unusedBases: vi.fn(),
  confirm: vi.fn(),
}));

vi.mock('../../store/useServerStore', () => ({
  useServerStore: () => ({ session: { permissions: ['players:write', 'security:write'] } }),
}));
vi.mock('../ui/useDialogs', () => ({ useDialogs: () => ({ confirm: mocks.confirm }) }));
vi.mock('../../api/paldefenderGMWorld', () => ({
  palDefenderGMWorldApi: { summonNPC: mocks.summonNPC, deleteBase: mocks.deleteBase, unusedBases: mocks.unusedBases },
}));

describe('WorldOperations', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });
  afterEach(cleanup);

  it('sends exact coordinates, including zero, to the selected summon transport', async () => {
    mocks.summonNPC.mockResolvedValue({ Success: true });
    render(<WorldOperations />);
    fireEvent.change(screen.getByLabelText('角色类型'), { target: { value: 'npc' } });
    fireEvent.change(screen.getByLabelText('NPC ID'), { target: { value: 'PIDF_Soldier_AssaultRifle' } });
    for (const [axis, value] of [['X', '0'], ['Y', '-1.5'], ['Z', '200']]) {
      fireEvent.change(screen.getByLabelText(axis), { target: { value } });
    }
    fireEvent.change(screen.getByLabelText('召唤连接方式'), { target: { value: 'rcon' } });
    fireEvent.click(screen.getByRole('button', { name: '召唤' }));
    await waitFor(() => expect(mocks.summonNPC).toHaveBeenCalledWith(
      { NPCID: 'PIDF_Soldier_AssaultRifle', X: 0, Y: -1.5, Z: 200 }, 'rcon',
    ));
    await screen.findByText(/"Success": true/);
  });

  it('displays the scan and requires confirmation of the exact base UUID before deletion', async () => {
    const id = '13b9e8d7-4f2c-42a1-b79e-fc2a9186e4d5';
    mocks.unusedBases.mockResolvedValue({ output: `Unused base ${id}` });
    mocks.deleteBase.mockResolvedValue({ Success: true });
    mocks.confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    render(<WorldOperations />);
    fireEvent.click(screen.getByRole('button', { name: '扫描废弃基地' }));
    await screen.findByText(`Unused base ${id}`, { exact: true });
    fireEvent.change(screen.getByLabelText('基地 UUID'), { target: { value: id } });
    const deleteButton = screen.getByRole('button', { name: '按 UUID 删除基地' });
    fireEvent.click(deleteButton);
    await waitFor(() => expect(deleteButton).toBeEnabled());
    expect(mocks.deleteBase).not.toHaveBeenCalled();
    fireEvent.click(deleteButton);
    await waitFor(() => expect(mocks.deleteBase).toHaveBeenCalledWith(id, 'rest'));
    await screen.findByText(/"Success": true/);
    expect(mocks.confirm).toHaveBeenCalledWith(expect.objectContaining({ confirmationPhrase: id }));
  });
});
