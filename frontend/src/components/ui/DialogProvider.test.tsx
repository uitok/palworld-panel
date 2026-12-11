import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DialogProvider } from './DialogProvider';
import { useDialogs } from './useDialogs';

function TestActions({ onConfirm, onPrompt }: { onConfirm: (value: boolean) => void; onPrompt: (value: string | null) => void }) {
  const { confirm, prompt } = useDialogs();
  return (
    <>
      <button type="button" onClick={async () => onConfirm(await confirm({ title: '普通确认', message: '继续吗？' }))}>继续</button>
      <button type="button" onClick={async () => onConfirm(await confirm({ title: '危险操作', message: '确定删除存档？', confirmationPhrase: 'DELETE SAVE' }))}>删除存档</button>
      <button type="button" onClick={async () => onPrompt(await prompt({ title: '命名', message: '请输入名称', defaultValue: '未命名' }))}>设置名称</button>
    </>
  );
}

function renderActions() {
  const onConfirm = vi.fn();
  const onPrompt = vi.fn();
  render(<DialogProvider><TestActions onConfirm={onConfirm} onPrompt={onPrompt} /></DialogProvider>);
  return { onConfirm, onPrompt };
}

describe('DialogProvider', () => {
  it('traps focus in both directions, closes on Escape and restores the opening button', async () => {
    const { onConfirm } = renderActions();
    const trigger = screen.getByRole('button', { name: '继续' });
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = screen.getByRole('dialog', { name: '普通确认' });
    const cancel = within(dialog).getByRole('button', { name: '取消' });
    const confirm = within(dialog).getByRole('button', { name: '确认' });
    expect(dialog).toHaveAccessibleDescription('继续吗？');
    expect(cancel).toHaveFocus();
    fireEvent.keyDown(cancel, { key: 'Tab', shiftKey: true });
    expect(confirm).toHaveFocus();
    fireEvent.keyDown(confirm, { key: 'Tab' });
    expect(cancel).toHaveFocus();
    trigger.focus();
    expect(cancel).toHaveFocus();
    fireEvent.keyDown(cancel, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    await Promise.resolve();
    expect(onConfirm).toHaveBeenCalledWith(false);
  });

  it('allows confirmation only after the typed phrase matches exactly', async () => {
    const { onConfirm } = renderActions();
    fireEvent.click(screen.getByRole('button', { name: '删除存档' }));

    const dialog = screen.getByRole('dialog', { name: '危险操作' });
    const field = within(dialog).getByRole('textbox', { name: /DELETE SAVE/ });
    const confirm = within(dialog).getByRole('button', { name: '确认' });
    expect(field).toHaveFocus();
    expect(confirm).toBeDisabled();
    fireEvent.change(field, { target: { value: 'delete save' } });
    expect(confirm).toBeDisabled();
    fireEvent.change(field, { target: { value: 'DELETE SAVE ' } });
    expect(confirm).toBeDisabled();
    fireEvent.change(field, { target: { value: 'DELETE SAVE' } });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    await Promise.resolve();
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('prefills the prompt and preserves empty submissions and cancellation as distinct values', async () => {
    const { onPrompt } = renderActions();
    const trigger = screen.getByRole('button', { name: '设置名称' });
    fireEvent.click(trigger);
    const field = screen.getByRole('textbox', { name: '请输入名称' });
    expect(field).toHaveFocus();
    expect(field).toHaveValue('未命名');
    fireEvent.change(field, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    await Promise.resolve();
    expect(onPrompt).toHaveBeenNthCalledWith(1, '');

    fireEvent.click(trigger);
    expect(screen.getByRole('textbox', { name: '请输入名称' })).toHaveValue('未命名');
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    await Promise.resolve();
    expect(onPrompt).toHaveBeenNthCalledWith(2, null);
  });
});
