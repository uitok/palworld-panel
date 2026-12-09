import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { AppLayout } from './AppLayout';

vi.mock('./Header', () => ({
  Header: ({ onAnnounceClick, onMenuClick }: { onAnnounceClick: () => void; onMenuClick: () => void }) => (
    <><button type="button" onClick={onAnnounceClick}>打开公告</button><button type="button" onClick={onMenuClick}>打开导航</button></>
  ),
}));
vi.mock('./Sidebar', () => ({ Sidebar: ({ mobile }: { mobile?: boolean }) => mobile ? <a href="/dashboard">服务器概览</a> : null }));

it('traps focus and restores it when the announcement dialog closes from the keyboard', () => {
  render(<AppLayout><p>工作区</p></AppLayout>);
  const trigger = screen.getByRole('button', { name: '打开公告' });
  trigger.focus();
  fireEvent.click(trigger);

  const dialog = screen.getByRole('dialog');
  const close = within(dialog).getByRole('button', { name: '关闭' });
  const send = within(dialog).getByRole('button', { name: '发送' });
  expect(within(dialog).getByRole('textbox')).toHaveFocus();
  send.focus();
  fireEvent.keyDown(send, { key: 'Tab' });
  expect(close).toHaveFocus();
  fireEvent.keyDown(close, { key: 'Escape' });

  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
});

it('keeps keyboard focus in the mobile navigation and restores it on Escape', () => {
  render(<AppLayout><p>工作区</p></AppLayout>);
  const trigger = screen.getByRole('button', { name: '打开导航' });
  trigger.focus();
  fireEvent.click(trigger);

  const navigation = screen.getByRole('dialog', { name: '主导航' });
  const close = within(navigation).getByRole('button', { name: '关闭导航' });
  const link = within(navigation).getByRole('link', { name: '服务器概览' });
  expect(close).toHaveFocus();
  fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
  expect(link).toHaveFocus();
  fireEvent.keyDown(link, { key: 'Escape' });
  expect(navigation).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
});
