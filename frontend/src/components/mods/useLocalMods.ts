import { useI18n } from '../../i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getErrorMessage } from '../../api/client';
import { modsApi } from '../../api/mods';
import type { LocalModAction, LocalModFinding, LocalScanResult } from '../../types';
import { useDialogs } from '../ui/useDialogs';

export function useLocalMods(active: boolean, setMessage: (message: string) => void, loadInstalled: () => Promise<void>) {
  const { t } = useI18n();
  const { confirm } = useDialogs();
  const [localScan, setLocalScan] = useState<LocalScanResult | null>(null);
  const [localScanLoading, setLocalScanLoading] = useState(false);
  const [localScanError, setLocalScanError] = useState<string | null>(null);
  const [localActionBusy, setLocalActionBusy] = useState<string | null>(null);
  const localScanRequestedRef = useRef(false);

  const runLocalScan = useCallback(async () => {
    setLocalScanLoading(true);
    setLocalScanError(null);
    try {
      setLocalScan(await modsApi.scanLocal());
    } catch (error) {
      setLocalScanError(getErrorMessage(error));
    } finally {
      setLocalScanLoading(false);
    }
  }, []);

  const actOnLocalFinding = async (finding: LocalModFinding, action: LocalModAction) => {
    const capability = finding.actions.find((item) => item.action === action);
    if (!capability?.available) return;
    const confirmed = action !== 'delete' || await confirm({ message: t('modsComponents.localDeleteConfirmation', { name: finding.name }) });
    if (!confirmed) return;
    setLocalActionBusy(`${finding.id}:${action}`);
    setLocalScanError(null);
    try {
      const result = await modsApi.actOnLocalFinding(finding, action, action === 'delete');
      setLocalScan(result.scan);
      setMessage(result.message);
      if (action === 'import' || action === 'repair' || action === 'delete') {
        await loadInstalled();
      }
    } catch (error) {
      setLocalScanError(getErrorMessage(error));
    } finally {
      setLocalActionBusy(null);
    }
  };

  useEffect(() => {
    if (!active || localScanRequestedRef.current) return;
    localScanRequestedRef.current = true;
    void runLocalScan();
  }, [active, runLocalScan]);

  return { localScan, localScanLoading, localScanError, localActionBusy, runLocalScan, actOnLocalFinding };
}
