import { useI18n } from '../../i18n';
import { QrCode, RefreshCw, ShieldCheck, Trash2, X } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { ApiError, getErrorMessage } from '../../api/client';
import { modsApi, type SteamWorkshopAuthStatus, type SteamWorkshopQRStatus } from '../../api/mods';
import { ModalPortal } from '../ui/ModalPortal';
import { useDialogs } from '../ui/useDialogs';
import { useModalFocus } from '../ui/useModalFocus';

import { localizeSteamAuthMessage } from './steamAuthMessage';
import { QrCodeSvg } from './QrCodeSvg';

const qrIsActive = (state: SteamWorkshopQRStatus['state']) => state === 'starting' || state === 'pending_scan';
const qrPollDelay = 2000;

export const WorkshopAuthModal: React.FC<{
  status: SteamWorkshopAuthStatus | null;
  initialError: string | null;
  canAuthenticate: boolean;
  onClose: () => void;
  onStatusChange: (status: SteamWorkshopAuthStatus) => void;
  onVerified: (status: SteamWorkshopAuthStatus) => Promise<void>;
}> = ({ status, initialError, canAuthenticate, onClose, onStatusChange, onVerified }) => {
  const { t } = useI18n();
  const { confirm } = useDialogs();
  const [accountName, setAccountName] = useState(status?.account_name || '');
  const [password, setPassword] = useState('');
  const [steamGuardCode, setSteamGuardCode] = useState('');
  const [tab, setTab] = useState<'qr' | 'password'>('qr');
  const [qr, setQr] = useState<SteamWorkshopQRStatus>({ state: 'idle' });
  const [busy, setBusy] = useState<'login' | 'clear' | 'qr-start' | 'qr-cancel' | null>(null);
  const dialog = useModalFocus<HTMLDivElement>(() => { if (busy === null) onClose(); });
  const [error, setError] = useState(localizeSteamAuthMessage(initialError, t));
  const [notice, setNotice] = useState(initialError ? '' : localizeSteamAuthMessage(status?.message, t));
  const accountAvailable = Boolean(accountName.trim() || status?.account_name);
  const canUseSteamCMD = Boolean(canAuthenticate && status?.supported && (status.steamcmd_installed || status.auth_method === 'qr'));
  const verifyQR = useRef(onVerified);
  useEffect(() => { verifyQR.current = onVerified; }, [onVerified]);
  const insecureOrigin = window.location.protocol !== 'https:'
    && !['localhost', '127.0.0.1', '::1'].includes(window.location.hostname.replace(/^\[|\]$/g, ''));

  useEffect(() => {
    if (!accountName && status?.account_name) setAccountName(status.account_name);
  }, [accountName, status?.account_name]);

  useEffect(() => {
    if (!canAuthenticate || tab !== 'qr' || busy !== null || (!qrIsActive(qr.state) && qr.state !== 'authorized')) return;
    let disposed = false;
    const sync = async () => {
      try {
        if (qr.state === 'authorized') {
          const next = await modsApi.workshopAuthStatus();
          if (disposed) return;
          if (!next.logged_in || next.auth_method !== 'qr') {
            setQr({ state: 'expired' });
            return;
          }
          setPassword('');
          setSteamGuardCode('');
          await verifyQR.current(next);
          if (!disposed) setQr({ state: 'idle' });
          return;
        }
        const next = await modsApi.workshopQRStatus();
        if (disposed) return;
        setError('');
        setQr(next);
        if (next.state !== qr.state || next.session_id !== qr.session_id) return;
      } catch (pollError) {
        if (disposed) return;
        setError(getErrorMessage(pollError));
      }
      timer = window.setTimeout(() => void sync(), qrPollDelay);
    };
    let timer = window.setTimeout(() => void sync(), qr.state === 'authorized' ? 0 : qrPollDelay);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [busy, canAuthenticate, qr.session_id, qr.state, tab]);

  const startQR = async () => {
    setBusy('qr-start');
    setError('');
    setNotice('');
    try {
      setQr(await modsApi.startWorkshopQR());
    } catch (startError) {
      setError(localizeSteamAuthMessage(getErrorMessage(startError), t, startError instanceof ApiError ? startError.code : undefined));
    } finally {
      setBusy(null);
    }
  };

  const cancelQR = async () => {
    setBusy('qr-cancel');
    setError('');
    try {
      setQr(await modsApi.cancelWorkshopQR());
    } catch (cancelError) {
      setError(getErrorMessage(cancelError));
    } finally {
      setBusy(null);
    }
  };

  const selectTab = (next: typeof tab) => {
    setTab(next);
    setError('');
    setNotice('');
    if (next === 'qr') setPassword('');
  };

  const startLogin = async () => {
    if (!accountAvailable) {
      setError(t('modsComponents.steamAccountRequired'));
      return;
    }
    if (!password && !status?.password_configured) {
      setError(t('modsComponents.steamPasswordRequired'));
      return;
    }
    setBusy('login');
    setError('');
    setNotice(t('modsComponents.steamMobilePrompt'));
    try {
      const next = password
        ? await modsApi.startWorkshopAuth({ accountName: accountName.trim(), password, steamGuardCode })
        : await modsApi.verifyWorkshopAuth(accountName.trim(), steamGuardCode);
      onStatusChange(next);
      if (next.logged_in) {
        setPassword('');
        setSteamGuardCode('');
        await onVerified(next);
        return;
      }
      setNotice(localizeSteamAuthMessage(next.message, t));
    } catch (startError) {
      if (startError instanceof ApiError && startError.code === 'steam_guard_required') {
        onStatusChange({
          ...(status || {
            supported: true,
            steamcmd_installed: true,
            credentials_secure: false,
            login_in_progress: false,
            logged_in: false,
            verification_required: true,
            password_configured: false,
            steam_guard_required: true,
          }),
          steam_guard_required: true,
          logged_in: false,
          verification_required: true,
        });
      }
      setError(localizeSteamAuthMessage(getErrorMessage(startError), t, startError instanceof ApiError ? startError.code : undefined));
    } finally {
      setBusy(null);
    }
  };

  const clearLogin = async () => {
    if (!await confirm({ message: t('modsComponents.clearSteamConfirmation') })) return;
    setBusy('clear');
    setError('');
    try {
      const next = await modsApi.clearWorkshopAuth();
      setAccountName('');
      setPassword('');
      setSteamGuardCode('');
      setQr({ state: 'idle' });
      onStatusChange(next);
      setNotice(t('modsComponents.steamCredentialsCleared'));
    } catch (clearError) {
      setError(localizeSteamAuthMessage(getErrorMessage(clearError), t));
    } finally {
      setBusy(null);
    }
  };

  return (
    <ModalPortal>
    <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby="steam-login-title" tabIndex={-1} className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/45 p-3 sm:p-6">
      <div className="flex max-h-[min(720px,95dvh)] w-full max-w-lg flex-col overflow-hidden rounded-lg bg-white shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0">
            <h2 id="steam-login-title" className="text-base font-bold text-slate-900">{t('modsComponents.steamSignInTitle')}</h2>
          </div>
          <button type="button" onClick={onClose} disabled={busy !== null} className="shrink-0 rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-40" aria-label={t('modsComponents.closeSteamSignIn')}>
            <X size={17} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-5">
          {insecureOrigin && <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900">{t('modsComponents.steamInsecureOrigin')}</p>}
          <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label={t('modsComponents.steamSignInTitle')}>
            <button type="button" aria-pressed={tab === 'qr'} disabled={busy !== null} onClick={() => selectTab('qr')}
              className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 aria-pressed:border-sky-300 aria-pressed:bg-sky-50">
              {t('modsComponents.steamQRTab')}
            </button>
            <button type="button" aria-pressed={tab === 'password'} disabled={busy !== null} onClick={() => selectTab('password')}
              className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 aria-pressed:border-sky-300 aria-pressed:bg-sky-50">
              {t('modsComponents.steamPasswordTab')}
            </button>
          </div>
          {tab === 'qr' ? (
            <div className="grid justify-items-center gap-3 rounded-lg border border-slate-100 px-4 py-5 text-center">
              <p className="text-xs leading-5 text-slate-600">{t('modsComponents.steamQRHelp')}</p>
              {qr.state === 'pending_scan' && qr.challenge_url && <QrCodeSvg value={qr.challenge_url} label={t('modsComponents.steamQRImage')} />}
              {(busy === 'qr-start' || qr.state === 'starting') && <p role="status" className="text-xs text-slate-600">{t('modsComponents.steamQRPreparing')}</p>}
              {qr.state === 'expired' && <p role="status" className="text-xs text-slate-600">{t('modsComponents.steamQRExpired')}</p>}
              {qr.state === 'failed' && <p role="alert" className="text-xs text-rose-700">{localizeSteamAuthMessage(qr.message, t, qr.error) || t('modsComponents.steamQRFailed')}</p>}
              {status?.qr_supported === false && <p className="text-xs text-slate-600">{t('modsComponents.steamQRUnsupported')}</p>}
              {qrIsActive(qr.state) ? (
                <button type="button" disabled={busy !== null || !canAuthenticate} onClick={() => void cancelQR()}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-bold text-slate-700 disabled:opacity-40">
                  {t('modsComponents.steamQRCancel')}
                </button>
              ) : (
                <button type="button" disabled={busy !== null || !canAuthenticate || status?.qr_supported === false || qr.state === 'authorized'}
                  onClick={() => void startQR()}
                  className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-40">
                  {busy === 'qr-start' ? <RefreshCw size={14} className="animate-spin" /> : <QrCode size={14} />}
                  {qr.state === 'expired' || qr.state === 'failed' ? t('modsComponents.steamQRRefresh') : t('modsComponents.steamQRGenerate')}
                </button>
              )}
            </div>
          ) : (
          <>
          <div className="flex items-start gap-3 border-b border-slate-100 pb-4">
            <ShieldCheck className="mt-0.5 shrink-0 text-emerald-600" size={17} />
            <p className="text-xs font-semibold leading-5 text-slate-600">
              {t('modsComponents.steamStorageWarning')}
            </p>
          </div>

          <div className="divide-y divide-slate-100">
            <div className="py-4">
              <label className="grid min-w-0 gap-1.5 text-xs font-bold text-slate-700">
                {t('modsComponents.steamAccount')}
                <input
                  type="text"
                  autoComplete="username"
                  spellCheck={false}
                  value={accountName}
                  onChange={(event) => setAccountName(event.target.value)}
                  disabled={busy !== null}
                  placeholder={t('modsComponents.steamAccountPlaceholder')}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-xs font-semibold text-slate-700 focus:border-sky-500 focus:outline-none disabled:bg-slate-50"
                />
              </label>
            </div>
            <div className="py-4">
              <div className="grid min-w-0 gap-3">
                <label className="grid gap-1.5 text-xs font-bold text-slate-700">
                  {t('modsComponents.steamPassword')}
                  <input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} disabled={busy !== null} placeholder={status?.password_configured ? t('modsComponents.steamKeepPassword') : t('modsComponents.steamEnterPassword')} className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-xs font-semibold text-slate-700 focus:border-sky-500 focus:outline-none disabled:bg-slate-50" />
                </label>
                <label className="grid gap-1.5 text-xs font-bold text-slate-700">
                  {t('modsComponents.steamGuard')}
                  <input type="text" inputMode="numeric" autoComplete="one-time-code" value={steamGuardCode} onChange={(event) => setSteamGuardCode(event.target.value)} disabled={busy !== null} placeholder={status?.steam_guard_required ? t('modsComponents.steamGuardChallenge') : t('modsComponents.optional')} className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-xs font-semibold text-slate-700 focus:border-sky-500 focus:outline-none disabled:bg-slate-50" />
                </label>
                <p className="text-xs leading-5 text-slate-500">{t('modsComponents.steamEmailGuardHelp')}</p>
              </div>
            </div>
            <div className="py-4">
              <div className="min-w-0">
                <p className="mt-1 text-[11px] font-semibold leading-5 text-slate-500">
                  {t('modsComponents.steamAuthorizationHelp')}
                </p>
                <button
                  type="button"
                  onClick={() => void startLogin()}
                  disabled={busy !== null || !canUseSteamCMD || !accountAvailable}
                  className="mt-3 inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-40"
                >
                  {busy === 'login' ? <RefreshCw size={14} className="animate-spin" /> : <ShieldCheck size={14} />}
                  {status?.password_configured && !password ? t('modsComponents.verifySavedPassword') : t('modsComponents.saveAndVerifyLogin')}
                </button>
              </div>
            </div>
          </div>

          {status?.supported === false && (
            <div role="alert" className="rounded-lg border border-rose-100 bg-rose-50 px-4 py-3 text-xs font-semibold leading-5 text-rose-700">{t('modsComponents.steamUnsupported')}</div>
          )}
          {status?.supported && !status.steamcmd_installed && status.auth_method !== 'qr' && (
            <div role="alert" className="rounded-lg border border-amber-100 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-800">{t('modsComponents.steamcmdMissing')}</div>
          )}
          </>
          )}
          {canAuthenticate && (status?.password_configured || status?.auth_method === 'qr') && (
            <button type="button" onClick={() => void clearLogin()} disabled={busy !== null} className="my-3 inline-flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-40">
              {busy === 'clear' ? <RefreshCw size={14} className="animate-spin" /> : <Trash2 size={14} />}
              {t('modsComponents.clearSteamCredentials')}
            </button>
          )}
          {!canAuthenticate && (
            <div role="alert" className="rounded-lg border border-amber-100 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-800">{t('modsComponents.steamAdminRequired')}</div>
          )}
          {notice && <div role="status" className="rounded-lg border border-sky-100 bg-sky-50 px-4 py-3 text-xs font-semibold leading-5 text-sky-700">{notice}</div>}
          {error && <div role="alert" className="mt-3 rounded-lg border border-rose-100 bg-rose-50 px-4 py-3 text-xs font-semibold leading-5 text-rose-700">{error}</div>}
        </div>
      </div>
    </div>
    </ModalPortal>
  );
};
