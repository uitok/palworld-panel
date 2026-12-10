import { useEffect, useState } from 'react';
import { AlertTriangle, Network, RefreshCw, Save } from 'lucide-react';
import { getErrorMessage } from '../../api/client';
import { networkProxyApi } from '../../api/networkProxy';
import { useI18n } from '../../i18n';
import { useServerStore } from '../../store/useServerStore';
import type { NetworkProxyConfig, NetworkProxyConfigUpdate } from '../../types';

export const NetworkProxyPanel = ({ setMessage }: { setMessage: (message: string) => void }) => {
  const { t } = useI18n();
  const { session } = useServerStore();
  const [networkConfig, setNetworkConfig] = useState<NetworkProxyConfig | null>(null);
  const [networkConfigLoading, setNetworkConfigLoading] = useState(true);
  const [installProxyEnabled, setInstallProxyEnabled] = useState(false);
  const [installProxyURL, setInstallProxyURL] = useState('');
  const [clearInstallProxy, setClearInstallProxy] = useState(false);
  const [communityProxyEnabled, setCommunityProxyEnabled] = useState(false);
  const [communityProxyURL, setCommunityProxyURL] = useState('');
  const [clearCommunityProxy, setClearCommunityProxy] = useState(false);
  const [networkBusy, setNetworkBusy] = useState(false);
  const canConfigureNetwork = Boolean(session?.permissions.includes('config:write'));

  useEffect(() => {
    let active = true;
    setNetworkConfigLoading(true);
    void networkProxyApi.getConfig()
      .then((config) => {
        if (!active) return;
        setNetworkConfig(config);
        setInstallProxyEnabled(config.install.enabled);
        setInstallProxyURL('');
        setClearInstallProxy(false);
        setCommunityProxyEnabled(config.community.enabled);
        setCommunityProxyURL('');
        setClearCommunityProxy(false);
      })
      .catch((error) => {
        if (active) setMessage(getErrorMessage(error));
      })
      .finally(() => {
        if (active) setNetworkConfigLoading(false);
      });
    return () => {
      active = false;
    };
  }, [setMessage]);
  const saveNetworkConfig = async () => {
    setNetworkBusy(true);
    try {
      const update: NetworkProxyConfigUpdate = {
        install_enabled: clearInstallProxy ? false : installProxyEnabled,
        community_enabled: clearCommunityProxy ? false : communityProxyEnabled,
        ...(installProxyURL.trim() ? { install_proxy_url: installProxyURL.trim() } : {}),
        ...(clearInstallProxy ? { clear_install_proxy: true } : {}),
        ...(communityProxyURL.trim() ? { community_proxy_url: communityProxyURL.trim() } : {}),
        ...(clearCommunityProxy ? { clear_community_proxy: true } : {}),
      };
      const saved = await networkProxyApi.updateConfig(update);
      setNetworkConfig(saved);
      setInstallProxyEnabled(saved.install.enabled);
      setInstallProxyURL('');
      setClearInstallProxy(false);
      setCommunityProxyEnabled(saved.community.enabled);
      setCommunityProxyURL('');
      setClearCommunityProxy(false);
      setMessage(t('settings.proxySaved'));
    } catch (error) {
      setMessage(getErrorMessage(error));
    } finally {
      setNetworkBusy(false);
    }
  };

  const testNetworkProxy = async (scope: 'install' | 'community') => {
    setNetworkBusy(true);
    try {
      const result = await networkProxyApi.test(scope);
      setMessage(result.ok
        ? t('settings.proxyTestPassed', { latency: result.latency_ms, status: result.http_status })
        : `${result.message || t('settingsComponents.proxyTestFailed')}${result.failure_stage ? ` (${result.failure_stage})` : ''}`);
    } catch (error) {
      setMessage(getErrorMessage(error));
    } finally {
      setNetworkBusy(false);
    }
  };

  return (
    <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-[0_2px_12px_-3px_rgba(15,23,42,0.02)] sm:p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-sky-50 p-2.5 text-sky-600"><Network size={19} /></div>
          <div>
            <h2 className="text-sm font-bold text-slate-800">{t('settings.proxyTitle')}</h2>
            <p className="mt-1 max-w-3xl text-xs font-medium leading-relaxed text-slate-400">{t('settings.proxyDescription')}</p>
          </div>
        </div>
        {canConfigureNetwork && (
          <button type="button" onClick={() => void saveNetworkConfig()} disabled={networkBusy || networkConfigLoading} className="inline-flex items-center justify-center gap-2 rounded-lg bg-sky-600 px-4 py-2 text-xs font-bold text-white hover:bg-sky-700 disabled:opacity-40">
            <Save size={14} />{t('settings.proxySave')}
          </button>
        )}
      </div>

      {networkConfigLoading ? (
        <div className="mt-5 flex items-center gap-2 text-xs font-semibold text-slate-400"><RefreshCw className="animate-spin" size={14} />{t('settings.proxyLoading')}</div>
      ) : (
        <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
          {([
            {
              scope: 'install' as const,
              title: t('settings.proxyInstallTitle'),
              description: t('settings.proxyInstallDescription'),
              endpoint: networkConfig?.install,
              enabled: installProxyEnabled,
              setEnabled: setInstallProxyEnabled,
              value: installProxyURL,
              setValue: setInstallProxyURL,
              clear: clearInstallProxy,
              setClear: setClearInstallProxy,
            },
            {
              scope: 'community' as const,
              title: t('settings.proxyCommunityTitle'),
              description: t('settings.proxyCommunityDescription'),
              endpoint: networkConfig?.community,
              enabled: communityProxyEnabled,
              setEnabled: setCommunityProxyEnabled,
              value: communityProxyURL,
              setValue: setCommunityProxyURL,
              clear: clearCommunityProxy,
              setClear: setClearCommunityProxy,
            },
          ]).map((item) => (
            <div key={item.scope} className="rounded-2xl border border-slate-100 bg-slate-50/60 p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-xs font-bold text-slate-700">{item.title}</h3>
                  <p className="mt-1 text-[11px] font-medium leading-relaxed text-slate-400">{item.description}</p>
                </div>
                <label className="inline-flex shrink-0 items-center gap-2 text-[11px] font-bold text-slate-600">
                  <input type="checkbox" checked={item.enabled} disabled={!canConfigureNetwork || item.clear} onChange={(event) => item.setEnabled(event.target.checked)} className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500" />
                  {t('settings.proxyEnabled')}
                </label>
              </div>
              <div className="mt-4 rounded-xl border border-slate-100 bg-white px-3 py-2.5 text-[10px] font-semibold text-slate-500">
                {item.endpoint?.configured
                  ? t('settings.proxyConfiguredAs', { url: item.endpoint.url || item.endpoint.scheme || '' })
                  : t('settings.proxyNotConfigured')}
                {item.endpoint?.authentication_configured ? ` · ${t('settings.proxyAuthStored')}` : ''}
                {item.endpoint?.source === 'environment' ? ` · ${t('settings.proxyEnvironmentSource')}` : ''}
              </div>
              <label className="mt-4 flex flex-col gap-2 text-[11px] font-bold text-slate-600">
                {t('settings.proxyURL')}
                <input
                  type="password"
                  value={item.value}
                  disabled={!canConfigureNetwork || item.clear}
                  onChange={(event) => { item.setValue(event.target.value); if (event.target.value) item.setClear(false); }}
                  placeholder={item.endpoint?.configured ? t('settings.proxyKeepExisting') : 'socks5://127.0.0.1:10808'}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2.5 font-mono text-xs font-semibold text-slate-700 focus:border-sky-500 focus:outline-none disabled:bg-slate-100"
                />
              </label>
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                <label className="inline-flex items-center gap-2 text-[11px] font-semibold text-rose-600">
                  <input type="checkbox" checked={item.clear} disabled={!canConfigureNetwork || !item.endpoint?.configured} onChange={(event) => { item.setClear(event.target.checked); if (event.target.checked) item.setValue(''); }} className="h-4 w-4 rounded border-slate-300 text-rose-500 focus:ring-rose-500" />
                  {t('settings.proxyClear')}
                </label>
                {canConfigureNetwork && item.endpoint?.enabled && (
                  <button type="button" onClick={() => void testNetworkProxy(item.scope)} disabled={networkBusy} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-bold text-slate-600 hover:bg-slate-100 disabled:opacity-40">
                    <RefreshCw className={networkBusy ? 'animate-spin' : ''} size={12} />{t('settings.proxyTest')}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="mt-4 flex items-start gap-2 rounded-xl border border-amber-100 bg-amber-50 px-4 py-3 text-[11px] font-medium leading-relaxed text-amber-700">
        <AlertTriangle className="mt-0.5 shrink-0" size={14} />
        <span>{t('settings.proxySecurityNote')}</span>
      </div>
    </section>
  );
};
