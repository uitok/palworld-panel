/// <reference types="node" />

import { act, fireEvent, render, screen } from '@testing-library/react';
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/client';
import { modsApi, type SteamWorkshopAuthStatus } from '../../api/mods';
import { encodeQR } from './QrCodeSvg';
import { WorkshopAuthModal } from './WorkshopAuthModal';

vi.mock('../../i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock('../ui/useDialogs', () => ({ useDialogs: () => ({ confirm: async () => true }) }));

const status: SteamWorkshopAuthStatus = {
  supported: true, steamcmd_installed: true, qr_supported: true, credentials_secure: true,
  login_in_progress: false, logged_in: false, verification_required: true, password_configured: false, steam_guard_required: false,
};
const existingUrl = window.location.href;
const challenge = 'https://s.team/q/1/12345678901234567890';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  jsdom.reconfigure({ url: existingUrl });
});

const showModal = (canAuthenticate = true) => {
  const onVerified = vi.fn(async () => {});
  render(<WorkshopAuthModal status={status} initialError={null} canAuthenticate={canAuthenticate}
    onClose={vi.fn()} onStatusChange={vi.fn()} onVerified={onVerified} />);
  return onVerified;
};

describe('WorkshopAuthModal', () => {
  it('generates a local QR on a remote HTTP origin and verifies after polling', async () => {
    vi.useFakeTimers();
    jsdom.reconfigure({ url: 'http://panel.example:8210/' });
    const pending = { state: 'pending_scan', session_id: 'fixture', challenge_url: challenge } as const;
    const authorized = { ...status, auth_method: 'qr', account_name: 'fixture_user', logged_in: true } as const;
    vi.spyOn(modsApi, 'startWorkshopQR').mockResolvedValue(pending);
    const poll = vi.spyOn(modsApi, 'workshopQRStatus')
      .mockResolvedValueOnce({ ...pending, challenge_url: 'https://s.team/q/1/updated' })
      .mockResolvedValueOnce({ state: 'authorized', session_id: 'fixture' });
    vi.spyOn(modsApi, 'workshopAuthStatus').mockResolvedValue(authorized);
    const onVerified = showModal();

    expect(screen.getByText('modsComponents.steamInsecureOrigin')).toBeVisible();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'modsComponents.steamQRGenerate' })); });
    const svg = screen.getByRole('img', { name: 'modsComponents.steamQRImage' });
    expect(svg.tagName.toLowerCase()).toBe('svg');
    expect(svg.querySelector('path')?.getAttribute('d')).toBeTruthy();
    const originalPath = svg.querySelector('path')?.getAttribute('d');
    await act(async () => { await vi.advanceTimersByTimeAsync(1999); });
    expect(poll).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(poll).toHaveBeenCalledTimes(1);
    expect(svg.querySelector('path')?.getAttribute('d')).not.toBe(originalPath);
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(onVerified).toHaveBeenCalledExactlyOnceWith(authorized);
  });

  it('removes expired challenges, refreshes, and cancels without logging out', async () => {
    vi.useFakeTimers();
    const start = vi.spyOn(modsApi, 'startWorkshopQR')
      .mockResolvedValueOnce({ state: 'pending_scan', session_id: 'first', challenge_url: challenge })
      .mockResolvedValueOnce({ state: 'starting', session_id: 'second' });
    vi.spyOn(modsApi, 'workshopQRStatus').mockResolvedValue({ state: 'expired', session_id: 'first' });
    const cancel = vi.spyOn(modsApi, 'cancelWorkshopQR').mockResolvedValue({ state: 'idle' });
    showModal();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'modsComponents.steamQRGenerate' })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(screen.queryByRole('img', { name: 'modsComponents.steamQRImage' })).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'modsComponents.steamQRRefresh' })); });
    expect(start).toHaveBeenCalledTimes(2);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'modsComponents.steamQRCancel' })); });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'modsComponents.steamQRGenerate' })).toBeEnabled();
  });

  it('keeps the password sign-in form and localizes rate limits', async () => {
    const login = vi.spyOn(modsApi, 'startWorkshopAuth').mockRejectedValue(new ApiError('limited', 429, 'steam_rate_limited'));
    showModal();
    fireEvent.click(screen.getByRole('button', { name: 'modsComponents.steamPasswordTab' }));
    expect(screen.getByText('modsComponents.steamEmailGuardHelp')).toBeVisible();
    fireEvent.change(screen.getByLabelText('modsComponents.steamAccount'), { target: { value: 'legacy@example.com' } });
    fireEvent.change(screen.getByLabelText('modsComponents.steamPassword'), { target: { value: 'fixture-password' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'modsComponents.saveAndVerifyLogin' })); });
    expect(login).toHaveBeenCalledWith({ accountName: 'legacy@example.com', password: 'fixture-password', steamGuardCode: '' });
    expect(screen.getByText('modsComponents.authRateLimited')).toBeVisible();
  });

  it('matches independent byte-mode QR matrices and bounds payload size', () => {
    const digest = (value: string) => createHash('sha256')
      .update(encodeQR(value)?.flat().map(Number).join('') ?? '').digest('hex');
    expect(digest(challenge)).toBe('a2ebc74cf5f9311f6703da3f6bbea5c9ed07f3f665978be0cdcfac0f83f7e543');
    expect(digest('https://s.team/q/' + 'a'.repeat(89))).toBe('fe825b3f1ac58638f63ce5675f5a0de4a9d119ad116ccb2fad66e8e4df68fd35');
    expect(encodeQR('a'.repeat(107))).toBeNull();
  });
});
