import { useI18n } from '../../i18n';
import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, KeyRound, Languages, RefreshCw, Save } from 'lucide-react';
import { getErrorMessage } from '../../api/client';
import { aiTranslationApi } from '../../api/aiTranslation';
import type { AITranslationConfig, AITranslationConfigUpdate } from '../../types';

export const AITranslationPanel = ({ setMessage: _setMessage }: { setMessage?: (message: string) => void }) => {
  const { t } = useI18n();
  const [aiConfig, setAIConfig] = useState<AITranslationConfig | null>(null);
  const [aiConfigLoading, setAIConfigLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [aiBaseURL, setAIBaseURL] = useState('');
  const [aiModel, setAIModel] = useState('');
  const [aiAPIKey, setAIAPIKey] = useState('');
  const [clearAIAPIKey, setClearAIAPIKey] = useState(false);
  const [aiTimeoutSeconds, setAITimeoutSeconds] = useState(90);
  const [aiProxyURL, setAIProxyURL] = useState('');
  const [clearAIProxy, setClearAIProxy] = useState(false);
  const [aiCustomHeaders, setAICustomHeaders] = useState('');
  const [clearAICustomHeaders, setClearAICustomHeaders] = useState(false);
  const [aiBusy, setAIBusy] = useState(false);

  useEffect(() => {
    let active = true;
    setAIConfigLoading(true);
    void aiTranslationApi.getConfig()
      .then((config) => {
        if (!active) return;
        setAIConfig(config);
        setAIBaseURL(config.base_url);
        setAIModel(config.model);
        setAIAPIKey('');
        setClearAIAPIKey(false);
        setAITimeoutSeconds(config.timeout_seconds || 90);
        setAIProxyURL('');
        setClearAIProxy(false);
        setAICustomHeaders('');
        setClearAICustomHeaders(false);
      })
      .catch((error) => {
        if (active) setFeedback({ kind: 'error', text: getErrorMessage(error) });
      })
      .finally(() => {
        if (active) setAIConfigLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const aiUpdate = (): AITranslationConfigUpdate => {
    let customHeaders: Record<string, string> | undefined;
    if (aiCustomHeaders.trim()) {
      const decoded: unknown = JSON.parse(aiCustomHeaders);
      if (!decoded || Array.isArray(decoded) || typeof decoded !== 'object') {
        throw new Error(t('settingsComponents.headersMustBeObject'));
      }
      customHeaders = {};
      for (const [name, value] of Object.entries(decoded)) {
        if (typeof value !== 'string') {
          throw new Error(t('settingsComponents.headerMustBeString', { name }));
        }
        customHeaders[name] = value;
      }
    }
    return {
      base_url: aiBaseURL.trim(),
      model: aiModel.trim(),
      timeout_seconds: aiTimeoutSeconds,
      ...(aiAPIKey.trim() ? { api_key: aiAPIKey.trim() } : {}),
      ...(clearAIAPIKey ? { clear_api_key: true } : {}),
      ...(aiProxyURL.trim() ? { proxy_url: aiProxyURL.trim() } : {}),
      ...(clearAIProxy ? { clear_proxy: true } : {}),
      ...(customHeaders ? { custom_headers: customHeaders } : {}),
      ...(clearAICustomHeaders ? { clear_custom_headers: true } : {}),
    };
  };

  const saveAIConfig = async () => {
    setAIBusy(true);
    setFeedback(null);
    try {
      const saved = await aiTranslationApi.updateConfig(aiUpdate());
      setAIConfig(saved);
      setAIBaseURL(saved.base_url);
      setAIModel(saved.model);
      setAIAPIKey('');
      setClearAIAPIKey(false);
      setAITimeoutSeconds(saved.timeout_seconds || 90);
      setAIProxyURL('');
      setClearAIProxy(false);
      setAICustomHeaders('');
      setClearAICustomHeaders(false);
      setFeedback({
        kind: 'success',
        text: saved.configured ? t('settingsComponents.aiConfigSaved') : t('settingsComponents.aiConfigPartiallySaved'),
      });
    } catch (error) {
      setFeedback({ kind: 'error', text: getErrorMessage(error) });
    } finally {
      setAIBusy(false);
    }
  };

  const testAIConfig = async () => {
    setAIBusy(true);
    setFeedback(null);
    try {
      const result = await aiTranslationApi.testConfig(aiUpdate());
      const detail = result?.model ? ` (${result.model})` : '';
      setFeedback({ kind: 'success', text: `${t('settingsComponents.aiConnectionPassed')}${detail}` });
    } catch (error) {
      setFeedback({ kind: 'error', text: getErrorMessage(error) });
    } finally {
      setAIBusy(false);
    }
  };

  if (aiConfigLoading) {
    return (
      <section className="flex min-h-32 items-center justify-center rounded-xl border border-slate-200 bg-white p-5 text-sm font-semibold text-slate-500 sm:p-6">
        <RefreshCw className="mr-2 animate-spin text-sky-500" size={15} />
        {t('settingsComponents.aiConfigLoading')}
      </section>
    );
  }

  return (
    <section className="rounded-lg border border-slate-100 bg-white p-5 sm:p-6">
      <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="rounded-lg bg-emerald-50 p-2 text-emerald-600"><Languages size={18} /></div>
          <div>
            <h3 className="text-[15px] font-bold text-slate-800">{t('settingsComponents.aiTranslation')}</h3>
            <p className="mt-0.5 text-[11px] font-semibold text-slate-400">{aiConfig?.configured ? t('settingsComponents.aiConfigured') : t('settingsComponents.aiNotConfigured')}</p>
          </div>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => void testAIConfig()} disabled={aiBusy} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-40">
            <RefreshCw className={aiBusy ? 'animate-spin' : ''} size={14} />{t('settingsComponents.aiConnectionTest')}
          </button>
          <button type="button" onClick={() => void saveAIConfig()} disabled={aiBusy} className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-40">
            <Save size={14} />{t('settingsComponents.saveAIConfig')}
          </button>
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className={`mt-4 flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-semibold ${
            feedback.kind === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
              : 'border-rose-200 bg-rose-50 text-rose-700'
          }`}
        >
          {feedback.kind === 'success' ? <CheckCircle2 size={15} className="shrink-0" /> : <AlertCircle size={15} className="shrink-0" />}
          <span>{feedback.text}</span>
        </div>
      )}

      <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
        <label className="flex flex-col gap-2 text-xs font-bold text-slate-600 md:col-span-2">
          OpenAI-compatible Base URL
          <input type="url" value={aiBaseURL} onChange={(event) => setAIBaseURL(event.target.value)} placeholder="https://api.example.com/v1" className="rounded-lg border border-slate-200 px-3 py-2.5 font-mono text-xs font-semibold text-slate-700 focus:border-emerald-500 focus:outline-none" />
        </label>
        <label className="flex flex-col gap-2 text-xs font-bold text-slate-600">
          Model
          <input type="text" value={aiModel} onChange={(event) => setAIModel(event.target.value)} placeholder="model-name" className="rounded-lg border border-slate-200 px-3 py-2.5 font-mono text-xs font-semibold text-slate-700 focus:border-emerald-500 focus:outline-none" />
        </label>
        <label className="flex flex-col gap-2 text-xs font-bold text-slate-600">
          <span className="flex items-center gap-2"><KeyRound size={13} />API Key {aiConfig?.api_key_present ? t('settingsComponents.secretSaved') : ''}</span>
          <input type="password" value={aiAPIKey} onChange={(event) => { setAIAPIKey(event.target.value); if (event.target.value) setClearAIAPIKey(false); }} placeholder={aiConfig?.api_key_present ? t('settingsComponents.keepAPIKey') : t('settingsComponents.enterAPIKey')} className="rounded-lg border border-slate-200 px-3 py-2.5 font-mono text-xs font-semibold text-slate-700 focus:border-emerald-500 focus:outline-none" />
        </label>
        <label className="flex flex-col gap-2 text-xs font-bold text-slate-600">
          {t('settingsComponents.requestTimeout')}
          <input type="number" min={1} max={600} value={aiTimeoutSeconds} onChange={(event) => setAITimeoutSeconds(Number(event.target.value))} className="rounded-lg border border-slate-200 px-3 py-2.5 font-mono text-xs font-semibold text-slate-700 focus:border-emerald-500 focus:outline-none" />
        </label>
        <label className="flex flex-col gap-2 text-xs font-bold text-slate-600">
          Proxy URL {aiConfig?.proxy_configured ? t('settingsComponents.secretSavedDetail', { value1: aiConfig.proxy_url || t('settingsComponents.privateProxy') }) : ''}
          <input type="password" value={aiProxyURL} onChange={(event) => { setAIProxyURL(event.target.value); if (event.target.value) setClearAIProxy(false); }} placeholder={aiConfig?.proxy_configured ? t('settingsComponents.keepAIProxy') : 'socks5://127.0.0.1:10808'} className="rounded-lg border border-slate-200 px-3 py-2.5 font-mono text-xs font-semibold text-slate-700 focus:border-emerald-500 focus:outline-none" />
        </label>
        <label className="flex flex-col gap-2 text-xs font-bold text-slate-600 md:col-span-2">
          {t('settingsComponents.customHeaders') + ' '}{aiConfig?.custom_header_names.length ? t('settingsComponents.secretSavedDetail', { value1: aiConfig.custom_header_names.join(', ') }) : ''}
          <textarea rows={3} value={aiCustomHeaders} onChange={(event) => { setAICustomHeaders(event.target.value); if (event.target.value) setClearAICustomHeaders(false); }} placeholder={'{"X-Tenant-ID":"tenant-a"}'} spellCheck={false} className="resize-y rounded-lg border border-slate-200 px-3 py-2.5 font-mono text-xs font-semibold text-slate-700 focus:border-emerald-500 focus:outline-none" />
        </label>
      </div>
      <div className="mt-4 flex flex-wrap gap-x-6 gap-y-3">
        <label className="inline-flex items-center gap-2 text-xs font-semibold text-rose-600">
          <input type="checkbox" checked={clearAIAPIKey} onChange={(event) => { setClearAIAPIKey(event.target.checked); if (event.target.checked) setAIAPIKey(''); }} className="h-4 w-4 rounded border-slate-300 text-rose-500 focus:ring-rose-500" />
          {t('settingsComponents.removeSavedKey')}
        </label>
        <label className="inline-flex items-center gap-2 text-xs font-semibold text-rose-600">
          <input type="checkbox" checked={clearAIProxy} onChange={(event) => { setClearAIProxy(event.target.checked); if (event.target.checked) setAIProxyURL(''); }} className="h-4 w-4 rounded border-slate-300 text-rose-500 focus:ring-rose-500" />
          {t('settingsComponents.removeSavedProxy')}
        </label>
        <label className="inline-flex items-center gap-2 text-xs font-semibold text-rose-600">
          <input type="checkbox" checked={clearAICustomHeaders} onChange={(event) => { setClearAICustomHeaders(event.target.checked); if (event.target.checked) setAICustomHeaders(''); }} className="h-4 w-4 rounded border-slate-300 text-rose-500 focus:ring-rose-500" />
          {t('settingsComponents.removeSavedHeaders')}
        </label>
      </div>
    </section>
  );
};
