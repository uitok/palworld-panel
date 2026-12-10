import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { I18nProvider, localeStorageKey } from '../../i18n';
import { LanguageSwitcher } from '../ui/LanguageSwitcher';
import { AppLayout } from './AppLayout';

vi.mock('./Header', () => ({ Header: () => null }));
vi.mock('./Sidebar', () => ({ Sidebar: () => null }));

it('translates the default restart reason and preserves a reason entered by the user', () => {
  localStorage.setItem(localeStorageKey, 'zh-CN');
  render(<I18nProvider><LanguageSwitcher /><AppLayout>Content</AppLayout></I18nProvider>);

  fireEvent.click(screen.getByRole('button', { name: '重启' }));
  expect(screen.getByLabelText('停机原因')).toHaveValue('服务器例行维护重启');

  fireEvent.change(screen.getByLabelText('界面语言'), { target: { value: 'en-US' } });
  expect(screen.getByLabelText('Shutdown reason')).toHaveValue('Routine server maintenance restart');

  fireEvent.change(screen.getByLabelText('Shutdown reason'), { target: { value: 'Scheduled patch' } });
  fireEvent.change(screen.getByLabelText('Interface language'), { target: { value: 'zh-CN' } });
  expect(screen.getByLabelText('停机原因')).toHaveValue('Scheduled patch');
});
