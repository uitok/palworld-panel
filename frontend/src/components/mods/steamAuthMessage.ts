import { type Translator } from '../../i18n';
export const localizeSteamAuthMessage = (message: string | null | undefined, t: Translator, code?: string) => {
  if (code === 'steam_rate_limited' || message?.includes('Steam rate limit exceeded')) return t('modsComponents.authRateLimited');
  if (code === 'steam_ownership_required' || message?.includes('This Steam account must own Palworld')) return t('modsComponents.authOwnershipRequired');
  if (code === 'steam_qr_setup_failed') return t('modsComponents.steamQRSetupFailed');
  if (code === 'steam_qr_failed') return t('modsComponents.steamQRFailed');
  if (code === 'steam_qr_unsupported') return t('modsComponents.steamQRUnsupported');
  if (!message) return '';
  if (message === 'Install or update the server before configuring Workshop credentials.') {
    return t('modsComponents.authInstallServerFirst');
  }
  if (message === 'Enter the Steam account name and password used for Workshop downloads.') {
    return t('modsComponents.authEnterCredentials');
  }
  if (message === 'Steam credentials are configured. Workshop downloads will log in explicitly before use.') {
    return t('modsComponents.authCredentialsConfigured');
  }
  if (message === 'Steam credentials are configured and the local SteamCMD session is authorized for Workshop downloads.') {
    return t('modsComponents.authAuthorized');
  }
  if (message === 'Verify the saved Steam credentials before downloading Workshop Mods.') {
    return t('modsComponents.authVerifyBeforeDownload');
  }
  if (message === 'Steam Guard verification code is required') {
    return t('modsComponents.authGuardRequired');
  }
  if (message === 'Steam Mobile login confirmation is required') {
    return t('modsComponents.authMobileRequired');
  }
  if (message === 'invalid Steam credentials') {
    return t('modsComponents.authInvalidCredentials');
  }
  if (message === 'Enter the Steam account name used for the local SteamCMD session.') {
    return t('modsComponents.authLocalAccountName');
  }
  if (message.startsWith('Steam login is required')) {
    return t('modsComponents.authRequired');
  }
  if (message === 'Steam login operation was cancelled') return t('modsComponents.authCancelled');
  if (message === 'Steam login verification timed out') return t('modsComponents.authTimedOut');
  if (message === 'Steam login operation failed') return t('modsComponents.authFailed');
  if (message === 'Complete login in the SteamCMD window, enter quit, then verify the session.') {
    return t('modsComponents.authWindowRunning');
  }
  if (message === 'Verify the cached SteamCMD session before downloading Workshop Mods.') {
    return t('modsComponents.authVerifyCache');
  }
  if (message === 'Cached SteamCMD credentials are missing or expired. Open the login window and sign in again.') {
    return t('modsComponents.authCacheExpired');
  }
  if (message === 'SteamCMD login window is still open; complete login, enter quit, and wait for the window to close') {
    return t('modsComponents.authWindowStillOpen');
  }
  return message;
};
