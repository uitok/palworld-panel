import { useI18n } from '../../i18n';
import { useEffect, useState } from 'react';
import { getErrorMessage } from '../../api/client';
import { setupApi } from '../../api/setup';
import type { useSetupServer } from './useSetupServer';

export type WindowsServerSource = 'existing' | 'install' | null;


export function useWindowsImport({
  host, status, setRuntime, setMessage, refresh,
}: Pick<ReturnType<typeof useSetupServer>, 'host' | 'status' | 'setRuntime' | 'setMessage' | 'refresh'>) {
  const { t } = useI18n();
  const [windowsServerSource, setWindowsServerSource] = useState<WindowsServerSource>(null);
  const [existingServerPath, setExistingServerPath] = useState('');
  const [importingServer, setImportingServer] = useState(false);

  useEffect(() => {
    if (host?.os !== 'windows' || status?.installed) return;
    if (status?.server_imported) {
      setWindowsServerSource('existing');
      setExistingServerPath((current) => current || status.paths.server || '');
    }
  }, [host, status]);

  const importExistingServer = async () => {
    const path = existingServerPath.trim();
    if (!path) {
      setMessage(t('setupComponents.enterExistingDirectory'));
      return;
    }
    setImportingServer(true);
    try {
      const imported = await setupApi.importServerDirectory(path);
      setRuntime('windows_steamcmd');
      setExistingServerPath(imported.path);
      await refresh();
      setMessage(
        imported.config_exists
          ? t('setupComponents.serverImported', { path: imported.path })
          : t('setupComponents.serverImportedNext', { path: imported.path }),
      );
    } catch (error) {
      setMessage(getErrorMessage(error));
    } finally {
      setImportingServer(false);
    }
  };


  return {
    source: windowsServerSource,
    path: existingServerPath,
    importing: importingServer,
    onSourceChange: setWindowsServerSource,
    onPathChange: setExistingServerPath,
    onImport: importExistingServer,
  };
}
