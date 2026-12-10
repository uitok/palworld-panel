import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider, useI18n } from '../../i18n';
import { PasswordPanel } from './PasswordPanel';

vi.mock('../../store/useServerStore', () => ({
  useServerStore: () => ({ logout: vi.fn() }),
}));

function LocaleToggle() {
  const { setLocale } = useI18n();
  return <button type="button" onClick={() => setLocale('en-US')}>English</button>;
}

describe('PasswordPanel localization', () => {
  it('updates password field labels when switching to English', () => {
    localStorage.setItem('palpanel.locale', 'zh-CN');
    render(<I18nProvider><LocaleToggle /><PasswordPanel setMessage={vi.fn()} /></I18nProvider>);
    expect(screen.getByLabelText('当前管理员密码')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'English' }));
    expect(screen.getByLabelText('Current administrator password')).toBeVisible();
    expect(screen.queryByLabelText('当前管理员密码')).not.toBeInTheDocument();
  });
});
