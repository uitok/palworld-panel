import { useState } from 'react';
import { Info, RefreshCw } from 'lucide-react';
import { useServerStore } from '../store/useServerStore';
import { useI18n } from '../i18n';
import { LanguageSwitcher } from '../components/ui/LanguageSwitcher';
import { AITranslationPanel } from '../components/settings/AITranslationPanel';
import { CatalogSyncPanel } from '../components/settings/CatalogSyncPanel';
import { DevApiKeysPanel } from '../components/settings/DevApiKeysPanel';
import { NetworkProxyPanel } from '../components/settings/NetworkProxyPanel';
import { PalworldIniPanel } from '../components/settings/PalworldIniPanel';
import { PasswordPanel } from '../components/settings/PasswordPanel';
import { SystemUpdatePanel } from '../components/settings/SystemUpdatePanel';
import { usePalworldIni } from '../components/settings/usePalworldIni';

export const Settings = () => {
  const { t } = useI18n();
  const { session } = useServerStore();
  const [message, setMessage] = useState<string | null>(null);
  const config = usePalworldIni(setMessage);
  const canConfigureAI = session?.permissions.includes('ai:config');

  if (config.loading) {
    return (
      <div className="flex h-full items-center justify-center p-12 text-xs font-semibold text-slate-400">
        <RefreshCw className="mr-2 animate-spin text-sky-500" size={16} />
        正在读取服务器配置...
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 p-4 sm:p-6 lg:p-8">
      <section className="flex flex-col gap-4 rounded-2xl border border-slate-100 bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm font-bold text-slate-800">{t('settings.languageTitle')}</h2>
          <p className="mt-1 text-xs font-medium text-slate-400">{t('settings.languageDescription')}</p>
        </div>
        <LanguageSwitcher buttons />
      </section>

      <NetworkProxyPanel setMessage={setMessage} />
      {session?.role === 'admin' && session.permissions.includes('server:control') && <SystemUpdatePanel />}
      {session?.permissions.includes('config:write') && <CatalogSyncPanel setMessage={setMessage} />}

      {message && (
        <div className="flex items-center gap-2.5 rounded-2xl border border-sky-100 bg-sky-50 px-5 py-3.5 text-xs font-semibold text-sky-700">
          <Info size={16} />
          {message}
        </div>
      )}

      <PalworldIniPanel config={config} />
      {session && session.name !== 'local' && <PasswordPanel setMessage={setMessage} />}
      {session?.permissions.includes('security:write') && <DevApiKeysPanel key={session.name} setMessage={setMessage} />}
      {canConfigureAI && <AITranslationPanel setMessage={setMessage} />}
    </div>
  );
};
