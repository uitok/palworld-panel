import { RefreshCw, ShieldCheck, Trash2, X } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { ApiError, getErrorMessage } from '../../api/client';
import { modsApi } from '../../api/mods';
import type { SteamWorkshopAuthStatus } from '../../types';
import { ModalPortal } from '../ui/ModalPortal';
import { useDialogs } from '../ui/useDialogs';
import { useModalFocus } from '../ui/useModalFocus';

import { localizeSteamAuthMessage } from './steamAuthMessage';

export const WorkshopAuthModal: React.FC<{
  status: SteamWorkshopAuthStatus | null;
  initialError: string | null;
  canAuthenticate: boolean;
  onClose: () => void;
  onStatusChange: (status: SteamWorkshopAuthStatus) => void;
  onVerified: (status: SteamWorkshopAuthStatus) => Promise<void>;
}> = ({ status, initialError, canAuthenticate, onClose, onStatusChange, onVerified }) => {
  const { confirm } = useDialogs();
  const [accountName, setAccountName] = useState(status?.account_name || '');
  const [password, setPassword] = useState('');
  const [steamGuardCode, setSteamGuardCode] = useState('');
  const [busy, setBusy] = useState<'login' | 'clear' | null>(null);
  const dialog = useModalFocus<HTMLDivElement>(() => { if (busy === null) onClose(); });
  const [error, setError] = useState(localizeSteamAuthMessage(initialError));
  const [notice, setNotice] = useState(initialError ? '' : localizeSteamAuthMessage(status?.message));
  const accountAvailable = Boolean(accountName.trim() || status?.account_name);
  const canUseSteamCMD = Boolean(status?.supported && status.steamcmd_installed && canAuthenticate);

  useEffect(() => {
    if (!accountName && status?.account_name) setAccountName(status.account_name);
  }, [accountName, status?.account_name]);

  const startLogin = async () => {
    if (!accountAvailable) {
      setError('请输入 Steam 账户名。');
      return;
    }
    if (!password && !status?.password_configured) {
      setError('请输入 Steam 密码。');
      return;
    }
    setBusy('login');
    setError('');
    setNotice('提交后请留意 Steam 手机 App；如果出现新登录确认，请在 90 秒内批准。');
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
      setNotice(localizeSteamAuthMessage(next.message));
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
      setError(localizeSteamAuthMessage(getErrorMessage(startError)));
    } finally {
      setBusy(null);
    }
  };

  const clearLogin = async () => {
    if (!await confirm({ message: '删除 PalPanel 本机保存的 Steam 账号和密码？' })) return;
    setBusy('clear');
    setError('');
    try {
      const next = await modsApi.clearWorkshopAuth();
      setAccountName('');
      setPassword('');
      setSteamGuardCode('');
      onStatusChange(next);
      setNotice('已删除本机保存的 Steam 凭据。');
    } catch (clearError) {
      setError(localizeSteamAuthMessage(getErrorMessage(clearError)));
    } finally {
      setBusy(null);
    }
  };

  return (
    <ModalPortal>
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/45 p-3 sm:p-6">
      <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby="steam-login-title" tabIndex={-1} className="flex max-h-[min(720px,95dvh)] w-full max-w-lg flex-col overflow-hidden rounded-lg bg-white shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0">
            <h2 id="steam-login-title" className="text-base font-bold text-slate-900">登录 Steam 以使用 Workshop</h2>
            <p className="mt-1 text-[11px] font-semibold leading-5 text-slate-500">
              Windows 与 Linux/Docker 均会保存账号和密码，并通过 Steam Guard 或手机批准建立本机授权。
            </p>
          </div>
          <button type="button" onClick={onClose} disabled={busy !== null} className="shrink-0 rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-40" aria-label="关闭 Steam 登录">
            <X size={17} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-5">
          <div className="flex items-start gap-3 border-b border-slate-100 pb-4">
            <ShieldCheck className="mt-0.5 shrink-0 text-emerald-600" size={17} />
            <p className="text-xs font-semibold leading-5 text-slate-600">
              安全提示：Steam 密码会以明文保存在 PalPanel 本机受限 secrets 文件中；Steam Guard 验证码仅用于本次验证，不会保存。
            </p>
          </div>

          <ol className="divide-y divide-slate-100">
            <li className="grid grid-cols-[24px_minmax(0,1fr)] gap-3 py-4">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 text-[11px] font-bold text-slate-600">1</span>
              <label className="grid min-w-0 gap-1.5 text-xs font-bold text-slate-700">
                Steam 账户名
                <input
                  type="text"
                  autoComplete="username"
                  spellCheck={false}
                  value={accountName}
                  onChange={(event) => setAccountName(event.target.value)}
                  disabled={busy !== null}
                  placeholder="不是个人资料昵称"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-xs font-semibold text-slate-700 focus:border-sky-500 focus:outline-none disabled:bg-slate-50"
                />
              </label>
            </li>
            <li className="grid grid-cols-[24px_minmax(0,1fr)] gap-3 py-4">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 text-[11px] font-bold text-slate-600">2</span>
              <div className="grid min-w-0 gap-3">
                <label className="grid gap-1.5 text-xs font-bold text-slate-700">
                  Steam 密码
                  <input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} disabled={busy !== null} placeholder={status?.password_configured ? '已保存；留空则使用已保存密码' : '输入 Steam 密码'} className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-xs font-semibold text-slate-700 focus:border-sky-500 focus:outline-none disabled:bg-slate-50" />
                </label>
                <label className="grid gap-1.5 text-xs font-bold text-slate-700">
                  Steam Guard 验证码（需要时填写）
                  <input type="text" inputMode="numeric" autoComplete="one-time-code" value={steamGuardCode} onChange={(event) => setSteamGuardCode(event.target.value)} disabled={busy !== null} placeholder={status?.steam_guard_required ? 'Steam 当前要求验证码' : '可留空'} className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-xs font-semibold text-slate-700 focus:border-sky-500 focus:outline-none disabled:bg-slate-50" />
                </label>
              </div>
            </li>
            <li className="grid grid-cols-[24px_minmax(0,1fr)] gap-3 py-4">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 text-[11px] font-bold text-slate-600">3</span>
              <div className="min-w-0">
                <p className="text-xs font-bold text-slate-700">保存凭据并授权本机 SteamCMD</p>
                <p className="mt-1 text-[11px] font-semibold leading-5 text-slate-500">
                  验证成功后保存账号和密码，并复用已批准的本机 SteamCMD 会话下载；授权过期时会要求重新批准。
                </p>
                <button
                  type="button"
                  onClick={() => void startLogin()}
                  disabled={busy !== null || !canUseSteamCMD || !accountAvailable}
                  className="mt-3 inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-40"
                >
                  {busy === 'login' ? <RefreshCw size={14} className="animate-spin" /> : <ShieldCheck size={14} />}
                  {status?.password_configured && !password ? '使用已保存密码验证' : '保存并验证登录'}
                </button>
                {status?.password_configured && (
                  <button type="button" onClick={() => void clearLogin()} disabled={busy !== null} className="ml-2 mt-3 inline-flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-40">
                    {busy === 'clear' ? <RefreshCw size={14} className="animate-spin" /> : <Trash2 size={14} />}
                    删除已保存凭据
                  </button>
                )}
              </div>
            </li>
          </ol>

          {status?.supported === false && (
            <div role="alert" className="rounded-lg border border-rose-100 bg-rose-50 px-4 py-3 text-xs font-semibold leading-5 text-rose-700">当前运行平台不支持本机 SteamCMD 登录。</div>
          )}
          {status?.supported && !status.steamcmd_installed && (
            <div role="alert" className="rounded-lg border border-amber-100 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-800">尚未安装 SteamCMD。请先在服务器安装流程中完成 SteamCMD 初始化。</div>
          )}
          {!canAuthenticate && (
            <div role="alert" className="rounded-lg border border-amber-100 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-800">Steam 登录需由具备安全管理权限的本机管理员在面板主机上完成。</div>
          )}
          {notice && <div role="status" className="rounded-lg border border-sky-100 bg-sky-50 px-4 py-3 text-xs font-semibold leading-5 text-sky-700">{notice}</div>}
          {error && <div role="alert" className="mt-3 rounded-lg border border-rose-100 bg-rose-50 px-4 py-3 text-xs font-semibold leading-5 text-rose-700">{error}</div>}
        </div>
      </div>
    </div>
    </ModalPortal>
  );
};
