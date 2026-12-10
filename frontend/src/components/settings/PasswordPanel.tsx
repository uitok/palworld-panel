import { useI18n } from '../../i18n';
import { useState, type FormEvent } from 'react';
import { AlertTriangle, KeyRound } from 'lucide-react';
import { getErrorMessage } from '../../api/client';
import { authApi } from '../../api/auth';
import { useServerStore } from '../../store/useServerStore';

export const PasswordPanel = ({ setMessage }: { setMessage: (message: string) => void }) => {
  const { t } = useI18n();
  const { refreshAuthentication } = useServerStore();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);

  const changePassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!currentPassword) {
      setMessage(t('settingsComponents.currentPasswordRequired'));
      return;
    }
    if (newPassword.length < 12 || newPassword.length > 128) {
      setMessage(t('settingsComponents.newPasswordLength'));
      return;
    }
    if (newPassword !== confirmPassword) {
      setMessage(t('settingsComponents.passwordMismatch'));
      return;
    }
    setPasswordBusy(true);
    try {
      await authApi.changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      await refreshAuthentication();
    } catch (error) {
      setMessage(getErrorMessage(error));
    } finally {
      setPasswordBusy(false);
    }
  };

  return (
    <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-[0_2px_12px_-3px_rgba(15,23,42,0.02)] sm:p-6">
      <div className="flex items-start gap-3">
        <div className="rounded-xl bg-violet-50 p-2.5 text-violet-600"><KeyRound size={19} /></div>
        <div>
          <h2 className="text-sm font-bold text-slate-800">{t('settingsComponents.changeAdminPassword')}</h2>
          <p className="mt-1 text-xs font-medium leading-relaxed text-slate-400">{t('settingsComponents.changeAdminPasswordHelp')}</p>
        </div>
      </div>
      <form onSubmit={(event) => void changePassword(event)} className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-3">
        <label className="flex flex-col gap-2 text-xs font-bold text-slate-600">
          {t('settingsComponents.currentPassword')}
          <input type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} autoComplete="current-password" aria-label={t('settingsComponents.currentAdminPassword')} className="rounded-lg border border-slate-200 px-3 py-2.5 text-xs font-semibold text-slate-700 focus:border-violet-500 focus:outline-none" />
        </label>
        <label className="flex flex-col gap-2 text-xs font-bold text-slate-600">
          {t('settingsComponents.newPassword')}
          <input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} minLength={12} maxLength={128} autoComplete="new-password" aria-label={t('settingsComponents.newAdminPassword')} className="rounded-lg border border-slate-200 px-3 py-2.5 text-xs font-semibold text-slate-700 focus:border-violet-500 focus:outline-none" />
        </label>
        <label className="flex flex-col gap-2 text-xs font-bold text-slate-600">
          {t('settingsComponents.confirmNewPassword')}
          <input type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} minLength={12} maxLength={128} autoComplete="new-password" aria-label={t('settingsComponents.confirmNewAdminPassword')} className="rounded-lg border border-slate-200 px-3 py-2.5 text-xs font-semibold text-slate-700 focus:border-violet-500 focus:outline-none" />
        </label>
        <div className="flex flex-col gap-3 md:col-span-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2 text-[11px] font-semibold leading-relaxed text-amber-700"><AlertTriangle className="mt-0.5 shrink-0" size={14} />{t('settingsComponents.saveDevKeyConfigs')}</div>
          <button type="submit" disabled={passwordBusy || !currentPassword || !newPassword || !confirmPassword} className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-violet-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-violet-700 disabled:opacity-40">
            <KeyRound size={14} />{passwordBusy ? t('settingsComponents.changingPassword') : t('settingsComponents.changeAndSignIn')}
          </button>
        </div>
      </form>
    </section>
  );
};
