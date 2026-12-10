import { useI18n } from '../../i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getErrorMessage } from '../../api/client';
import { modsApi } from '../../api/mods';
import { securityApi } from '../../api/security';
import { serverApi } from '../../api/server';
import type { ModItem, PalDefenderStatus } from '../../types';
import { useDialogs } from '../ui/useDialogs';

export function useInstalledMods(setMessage: (message: string) => void) {
  const { t } = useI18n();
  const { confirm } = useDialogs();
  const [mods, setMods] = useState<ModItem[]>([]);
  const [securityStatus, setSecurityStatus] = useState<PalDefenderStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [pendingRestart, setPendingRestart] = useState(false);
  const initialLoadRequested = useRef(false);

  const loadInstalled = useCallback(async () => {
    setLoading(true);
    try {
      const [list, status, nextSecurityStatus] = await Promise.all([
        modsApi.list(),
        serverApi.getStatus(),
        securityApi.status(),
      ]);
      setMods(Array.isArray(list) ? list : []);
      setPendingRestart(status.pending_restart);
      setSecurityStatus(nextSecurityStatus);
    } catch (error) {
      setMessage(getErrorMessage(error));
    } finally {
      setLoading(false);
    }
  }, [setMessage]);

  useEffect(() => {
    if (initialLoadRequested.current) return;
    initialLoadRequested.current = true;
    void loadInstalled();
  }, [loadInstalled]);

  const toggleMod = async (mod: ModItem) => {
    try {
      await modsApi.setEnabled(mod.id, !mod.enabled);
      setMessage(t('modsComponents.toggleApplied', { name: mod.name, value2: !mod.enabled ? t('modsComponents.toggleEnabled') : t('modsComponents.toggleDisabled') }));
      await loadInstalled();
    } catch (error) {
      setMessage(getErrorMessage(error));
    }
  };

  const deleteMod = async (mod: ModItem, refreshStore: () => Promise<void>) => {
    if (!await confirm({ message: t('modsComponents.deleteConfirmation', { name: mod.name }) })) return;
    try {
      await modsApi.delete(mod.id);
      setMessage(t('modsComponents.deletedRestartRequired'));
      await loadInstalled();
      await refreshStore();
    } catch (error) {
      setMessage(getErrorMessage(error));
    }
  };

  return { mods, securityStatus, loading, pendingRestart, loadInstalled, toggleMod, deleteMod };
}
