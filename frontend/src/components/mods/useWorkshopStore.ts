import { useI18n } from '../../i18n';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, getErrorMessage } from '../../api/client';
import { modsApi, type SteamWorkshopAuthStatus } from '../../api/mods';
import { tasksApi } from '../../api/tasks';
import type { Job, WorkshopItem } from '../../types';
import { localizeSteamAuthMessage } from './steamAuthMessage';

export const isSteamLoginRequired = (error: unknown) => error instanceof ApiError && [
  'steam_login_required',
  'steam_guard_required',
  'steam_mobile_confirmation_required',
  'invalid_steam_credentials',
].includes(error.code || '');

export function useWorkshopStore(
  setMessage: (message: string) => void,
  setActiveJob: (job: Job) => void,
  loadInstalled: () => Promise<void>,
) {
  const { t } = useI18n();
  const [storeQuery, setStoreQuery] = useState('');
  const [storeSort, setStoreSort] = useState('popular');
  const [tagText, setTagText] = useState('');
  const [storeItems, setStoreItems] = useState<WorkshopItem[]>([]);
  const [storeTotal, setStoreTotal] = useState(0);
  const [storeNextCursor, setStoreNextCursor] = useState<string | undefined>();
  const [storeLoading, setStoreLoading] = useState(false);
  const [storeError, setStoreError] = useState<string | null>(null);
  const [workshopAuth, setWorkshopAuth] = useState<SteamWorkshopAuthStatus | null>(null);
  const [workshopAuthLoading, setWorkshopAuthLoading] = useState(true);
  const [workshopAuthError, setWorkshopAuthError] = useState<string | null>(null);
  const [workshopLoginOpen, setWorkshopLoginOpen] = useState(false);
  const [selectedWorkshop, setSelectedWorkshop] = useState<WorkshopItem | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [translationLoading, setTranslationLoading] = useState(false);
  const [translationError, setTranslationError] = useState<string | null>(null);
  const initialLoadRef = useRef(false);

  const loadWorkshopAuthStatus = useCallback(async () => {
    setWorkshopAuthLoading(true);
    setWorkshopAuthError(null);
    try {
      const status = await modsApi.workshopAuthStatus();
      setWorkshopAuth(status);
      return status;
    } catch (error) {
      setWorkshopAuthError(getErrorMessage(error));
      return null;
    } finally {
      setWorkshopAuthLoading(false);
    }
  }, []);

  const handleWorkshopAuthFailure = useCallback((error: unknown) => {
    if (!isSteamLoginRequired(error)) return false;
    const errorMessage = getErrorMessage(error);
    setWorkshopAuth((current) => current
      ? { ...current, logged_in: false, login_in_progress: false, verification_required: true, message: errorMessage }
      : {
          supported: true,
          steamcmd_installed: true,
          credentials_secure: false,
          login_in_progress: false,
          logged_in: false,
          verification_required: true,
          password_configured: false,
          steam_guard_required: error instanceof ApiError && error.code === 'steam_guard_required',
          message: errorMessage,
        });
    setWorkshopAuthError(errorMessage);
    setWorkshopLoginOpen(true);
    return true;
  }, []);

  const storeRequestIdRef = useRef(0);

  const loadStore = useCallback(async (
    reset = true,
    overrides: { sort?: string } = {},
  ) => {
    const requestId = ++storeRequestIdRef.current;
    setStoreLoading(true);
    setStoreError(null);
    try {
      const response = await modsApi.searchWorkshop({
        q: storeQuery.trim(),
        sort: overrides.sort || storeSort,
        cursor: reset ? undefined : storeNextCursor,
        page_size: 24,
        tags: tagText
          .split(',')
          .map((tag) => tag.trim())
          .filter(Boolean),
      });
      if (storeRequestIdRef.current !== requestId) return;
      setStoreItems((current) => (reset ? response.items : [...current, ...response.items]));
      setStoreNextCursor(response.next_cursor);
      setStoreTotal(response.total);
    } catch (error) {
      if (storeRequestIdRef.current !== requestId) return;
      if (!handleWorkshopAuthFailure(error)) {
        setStoreError(getErrorMessage(error));
      }
      if (reset) {
        setStoreItems([]);
        setStoreNextCursor(undefined);
        setStoreTotal(0);
      }
    } finally {
      if (storeRequestIdRef.current === requestId) {
        setStoreLoading(false);
      }
    }
  }, [handleWorkshopAuthFailure, storeNextCursor, storeQuery, storeSort, tagText]);

  useEffect(() => {
    if (initialLoadRef.current) return;
    initialLoadRef.current = true;
    void loadWorkshopAuthStatus();
    void loadStore(true);
  }, [loadStore, loadWorkshopAuthStatus]);

  const storeStatusByWorkshopID = useMemo(() => {
    const map = new Map<string, WorkshopItem>();
    for (const item of storeItems) {
      map.set(item.id, item);
    }
    return map;
  }, [storeItems]);

  const trackJob = async (job: Job) => {
    setActiveJob(job);
    const done = await tasksApi.waitForJob(job.id, setActiveJob);
    setMessage(done.status === 'success'
      ? t('modsComponents.jobRestartRequired')
      : localizeSteamAuthMessage(done.error, t, done.error_code) || t('modsComponents.jobFailed'));
    if (done.error_code && ['steam_login_required', 'steam_guard_required', 'steam_mobile_confirmation_required', 'invalid_steam_credentials'].includes(done.error_code)) {
      setWorkshopAuth((current) => current ? {
        ...current,
        logged_in: false,
        verification_required: true,
        steam_guard_required: done.error_code === 'steam_guard_required',
        message: done.error || done.message,
      } : current);
      setWorkshopAuthError(done.error || done.message || t('modsComponents.steamLoginFailed'));
      setWorkshopLoginOpen(true);
    }
    await loadInstalled();
    return done;
  };

  const installWorkshop = async (itemID: string, enable: boolean) => {
    if (!workshopAuth?.logged_in && !workshopAuth?.password_configured) {
      setWorkshopLoginOpen(true);
      return;
    }
    if (!itemID.trim()) {
      setMessage(t('modsComponents.enterWorkshopId'));
      return;
    }
    try {
      const job = await modsApi.downloadWorkshop(itemID.trim(), enable);
      const done = await trackJob(job);
      if (done.status === 'success' && !storeError) {
        await loadStore(true);
      }
    } catch (error) {
      if (!handleWorkshopAuthFailure(error)) {
        setMessage(localizeSteamAuthMessage(getErrorMessage(error), t, error instanceof ApiError ? error.code : undefined));
      }
    }
  };

  const openWorkshopDetail = async (item: WorkshopItem) => {
    setSelectedWorkshop(item);
    setTranslationError(null);
    setDetailLoading(true);
    try {
      setSelectedWorkshop(await modsApi.getWorkshopItem(item.id));
    } catch (error) {
      if (!handleWorkshopAuthFailure(error)) setMessage(getErrorMessage(error));
    } finally {
      setDetailLoading(false);
    }
  };

  const translateSelectedWorkshop = async (force: boolean) => {
    if (!selectedWorkshop) return;
    const workshopID = selectedWorkshop.id;
    setTranslationLoading(true);
    setTranslationError(null);
    try {
      const translation = await modsApi.translateWorkshop(workshopID, force);
      setSelectedWorkshop((current) => current?.id === workshopID ? { ...current, translation } : current);
    } catch (error) {
      if (handleWorkshopAuthFailure(error)) return;
      const errorMessage = getErrorMessage(error);
      setTranslationError(errorMessage);
      setMessage(errorMessage);
    } finally {
      setTranslationLoading(false);
    }
  };

  const workshopAuthVerified = async (status: SteamWorkshopAuthStatus) => {
    setWorkshopAuth(status);
    setWorkshopAuthError(null);
    setWorkshopLoginOpen(false);
  };

  const refreshStore = async () => {
    if (!storeError) await loadStore(true);
  };

  return {
    storeQuery, setStoreQuery, tagText, setTagText, storeSort, setStoreSort,
    storeItems, storeTotal, storeNextCursor, storeLoading, storeError, loadStore, refreshStore,
    workshopAuth, workshopAuthLoading, workshopAuthError, setWorkshopAuth, setWorkshopAuthError,
    workshopLoginOpen, setWorkshopLoginOpen, selectedWorkshop, setSelectedWorkshop,
    translationError, detailLoading, translationLoading, translateSelectedWorkshop,
    storeStatusByWorkshopID, workshopAuthVerified, openWorkshopDetail, installWorkshop, trackJob,
  };
}
