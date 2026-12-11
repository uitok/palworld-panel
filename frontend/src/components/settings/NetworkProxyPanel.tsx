import { useEffect, useId, useState } from 'react';
import { AlertTriangle, ChevronDown, Network, RefreshCw, Save } from 'lucide-react';
import { getErrorMessage } from '../../api/client';
import { networkProxyApi, type NetworkProxyScope, type NetworkProxySettings, type NetworkProxyUpdate } from '../../api/networkProxy';
import { useI18n } from '../../i18n';
import { useServerStore } from '../../store/useServerStore';

const splitScopes = ['install', 'community'] as const;
const scopeChips = ['Steam', 'Community', 'GitHub', 'Docker'] as const;
const titles = { install: 'settings.proxyInstallTitle', community: 'settings.proxyCommunityTitle' } as const;
const descriptions = {
  install: 'settings.proxyInstallDescription',
  community: 'settings.proxyCommunityDescription',
} as const;

type SplitScope = (typeof splitScopes)[number];
type ProxyDraft = { enabled: boolean; url: string; clear: boolean };
type InlineTestResult = { ok: boolean; message: string; details?: string[] };

const needsSplit = (config: NetworkProxySettings) => config.split_required ?? (
  config.install.enabled !== config.community.enabled ||
  config.install.url !== config.community.url ||
  config.install.authentication_configured ||
  config.community.authentication_configured
);

const draftFor = (enabled: boolean): ProxyDraft => ({ enabled, url: '', clear: false });
const draftsFor = (config?: NetworkProxySettings): Record<NetworkProxyScope, ProxyDraft> => ({
  install: draftFor(config?.install.enabled ?? false),
  community: draftFor(config?.community.enabled ?? false),
  all: draftFor(config ? !needsSplit(config) && config.install.enabled : false),
});
const isDirty = (draft: ProxyDraft, enabled = false) => draft.clear || draft.url.trim() !== '' || draft.enabled !== enabled;

export const NetworkProxyPanel = ({ setMessage }: { setMessage: (message: string) => void }) => {
  const { t } = useI18n();
  const { session } = useServerStore();
  const splitPanelId = useId();
  const [config, setConfig] = useState<NetworkProxySettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [splitOpen, setSplitOpen] = useState(false);
  const [drafts, setDrafts] = useState(() => draftsFor());
  const [saving, setSaving] = useState(false);
  const [testingScope, setTestingScope] = useState<NetworkProxyScope | null>(null);
  const [testResults, setTestResults] = useState<Partial<Record<NetworkProxyScope, InlineTestResult>>>({});
  const busy = saving || testingScope !== null;
  const canConfigure = Boolean(session?.permissions.includes('config:write'));
  const splitRequired = config !== null && needsSplit(config);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void networkProxyApi.getConfig()
      .then((loadedConfig) => {
        if (!active) return;
        setConfig(loadedConfig);
        setDrafts(draftsFor(loadedConfig));
        setSplitOpen(needsSplit(loadedConfig));
      })
      .catch((error) => {
        if (active) setMessage(getErrorMessage(error));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [setMessage]);

  const changeDraft = (scope: NetworkProxyScope, change: Partial<ProxyDraft>) => {
    setDrafts((previous) => ({ ...previous, [scope]: { ...previous[scope], ...change } }));
    setTestResults((previous) => ({ ...previous, all: undefined, [scope]: undefined }));
  };

  const persistConfig = async (scopes: readonly SplitScope[], unified: boolean) => {
    const update: NetworkProxyUpdate = unified && !splitRequired ? { require_matching_proxies: true } : {};
    for (const scope of scopes) {
      const draft = drafts[unified ? 'all' : scope];
      update[`${scope}_enabled`] = !draft.clear && draft.enabled;
      if (draft.clear) update[`clear_${scope}_proxy`] = true;
      else if (draft.url.trim()) update[`${scope}_proxy_url`] = draft.url.trim();
    }
    const saved = await networkProxyApi.updateConfig(update);
    setConfig(saved);
    const savedDrafts = draftsFor(saved);
    setDrafts((previous) => {
      const next = { ...previous, all: savedDrafts.all };
      for (const scope of scopes) next[scope] = savedDrafts[scope];
      return next;
    });
    setTestResults((previous) => {
      const next = { ...previous, all: undefined };
      for (const scope of scopes) next[scope] = undefined;
      return next;
    });
  };

  const saveConfig = async (unified: boolean) => {
    setSaving(true);
    try {
      await persistConfig(splitScopes, unified);
      setMessage(t('settings.proxySaved'));
    } catch (error) {
      setMessage(getErrorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const testProxy = async (scope: NetworkProxyScope, saveFirst: boolean) => {
    setTestingScope(scope);
    setTestResults((previous) => ({ ...previous, [scope]: undefined }));
    const report = (result: InlineTestResult) => {
      setTestResults((previous) => ({ ...previous, [scope]: result }));
      setMessage(result.message);
    };
    let stage = t('settingsComponents.proxyTestSaveStage');
    try {
      if (saveFirst) await persistConfig(scope === 'all' ? splitScopes : [scope], scope === 'all');
      stage = t('settingsComponents.proxyTestRequestStage');
      const result = await networkProxyApi.test(scope);
      const metrics = { latency: result.latency_ms, status: result.http_status };
      const message = result.ok
        ? t(scope === 'all' ? 'settingsComponents.proxyGlobalTestPassed' : 'settings.proxyTestPassed', metrics)
        : t('settingsComponents.proxyTestFailureDetails', {
          message: result.message || t('settingsComponents.proxyTestFailed'),
          stage: result.failure_stage || stage,
        });
      const details = result.checks?.flatMap((check) => {
        const detail = t(check.http_status ? 'settingsComponents.proxyCheckWithStatus' : 'settingsComponents.proxyCheckWithoutStatus', {
          scope: t(titles[check.scope]),
          status: check.http_status,
          latency: check.host_latency_ms ?? check.latency_ms,
        });
        if (!check.ok) return [t('settingsComponents.proxyCheckFailed', { details: detail, stage: check.failure_stage || stage })];
        if (check.docker_ok) return [detail, t('settingsComponents.proxyDockerCheckPassed', { latency: check.docker_latency_ms ?? 0 })];
        return [detail];
      });
      report({ ok: result.ok, message, details });
    } catch (error) {
      report({ ok: false, message: t('settingsComponents.proxyTestFailureDetails', { message: getErrorMessage(error), stage }) });
    } finally {
      setTestingScope(null);
    }
  };

  const renderCard = (scope: NetworkProxyScope) => {
    if (!config) return null;
    const unified = scope === 'all';
    const title = t(unified ? 'settings.proxyGlobalTitle' : titles[scope]);
    const description = t(unified ? 'settings.proxyGlobalDescription' : descriptions[scope]);
    const endpoint = unified ? (splitRequired ? undefined : config.install) : config[scope];
    const draft = drafts[scope];
    const dirty = isDirty(draft, endpoint?.enabled);
    const hasURL = Boolean(draft.url.trim() || endpoint?.configured);
    const canClear = endpoint?.configured || (unified && (config.install.configured || config.community.configured));
    const canSave = dirty && (draft.clear || (
      (!unified || !splitRequired || draft.url.trim() !== '') && (!draft.enabled || hasURL)
    ));
    const canTest = unified ? draft.enabled && !draft.clear && hasURL : dirty || endpoint?.enabled;
    const disabled = !canConfigure || busy;
    const result = testResults[scope];

    return (
      <article key={scope} aria-label={title} className="rounded-2xl border border-slate-100 bg-slate-50/60 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            {unified && <div className="rounded-xl bg-sky-50 p-2.5 text-sky-600"><Network size={19} /></div>}
            <div>
              <h3 className={unified ? 'text-sm font-bold text-slate-800' : 'text-xs font-bold text-slate-700'}>{title}</h3>
              <p className="mt-1 text-[11px] font-medium leading-relaxed text-slate-500">{description}</p>
            </div>
          </div>
          <label className="inline-flex items-center gap-2 text-[11px] font-bold text-slate-600">
            <input type="checkbox" checked={draft.enabled && !draft.clear} disabled={disabled || draft.clear} onChange={(event) => changeDraft(scope, { enabled: event.target.checked })} className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500" />
            {t(unified ? 'settings.proxyGlobalEnabled' : 'settings.proxyEnabled')}
          </label>
        </div>
        {unified && (
          <ul className="mt-3 flex flex-wrap gap-2">
            {scopeChips.map((chip) => (
              <li key={chip} className="rounded-full bg-sky-50 px-2.5 py-1 text-[11px] font-semibold text-sky-700">
                {t(`settings.proxyScope${chip}`)}
              </li>
            ))}
          </ul>
        )}
        <div className="mt-4 rounded-xl border border-slate-100 bg-white px-3 py-2.5 text-[11px] font-semibold text-slate-500">
          {unified && splitRequired
            ? t('settings.proxySplitNotice')
            : endpoint?.configured
              ? t('settings.proxyConfiguredAs', { url: endpoint.url || endpoint.scheme || '' })
              : t('settings.proxyNotConfigured')}
          {endpoint?.authentication_configured ? ` · ${t('settings.proxyAuthStored')}` : ''}
          {endpoint?.source === 'environment' ? ` · ${t('settings.proxyEnvironmentSource')}` : ''}
        </div>
        <label className="mt-4 flex flex-col gap-2 text-[11px] font-bold text-slate-600">
          {t('settings.proxyURL')}
          <input
            type="password"
            autoComplete="new-password"
            value={draft.url}
            disabled={disabled || draft.clear}
            onChange={(event) => changeDraft(scope, { url: event.target.value })}
            placeholder={endpoint?.configured ? t('settings.proxyKeepExisting') : 'socks5://127.0.0.1:10808'}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2.5 font-mono text-xs font-semibold text-slate-700 focus:border-sky-500 focus:outline-none disabled:bg-slate-100"
          />
        </label>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <label className="inline-flex items-center gap-2 text-[11px] font-semibold text-rose-600">
            <input type="checkbox" checked={draft.clear} disabled={disabled || !canClear} onChange={(event) => changeDraft(scope, event.target.checked ? { clear: true, url: '' } : { clear: false })} className="h-4 w-4 rounded border-slate-300 text-rose-500 focus:ring-rose-500" />
            {t(unified ? 'settings.proxyGlobalClear' : 'settings.proxyClear')}
          </label>
          {canConfigure && (
            <div className="flex flex-wrap gap-2">
              {unified && (
                <button type="button" onClick={() => void saveConfig(true)} disabled={busy || !canSave} className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-sky-700 disabled:opacity-40">
                  <Save size={12} />{t('settings.proxyGlobalSave')}
                </button>
              )}
              {(unified || canTest || testingScope === scope) && (
                <button type="button" onClick={() => void testProxy(scope, dirty)} disabled={busy || !canTest} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-bold text-slate-600 hover:bg-slate-100 disabled:opacity-40">
                  <RefreshCw className={testingScope === scope ? 'animate-spin' : ''} size={12} />
                  {t(dirty ? 'settings.proxySaveAndTest' : unified ? 'settings.proxyGlobalTest' : 'settings.proxyTest')}
                </button>
              )}
            </div>
          )}
        </div>
        {result && (
          <div role={result.ok ? 'status' : 'alert'} className={`mt-3 break-words rounded-lg border px-3 py-2 text-[11px] font-semibold ${result.ok ? 'border-emerald-100 bg-emerald-50 text-emerald-800' : 'border-rose-100 bg-rose-50 text-rose-800'}`}>
            <p>{result.message}</p>
            {result.details && <ul className="mt-1">{result.details.map((detail) => <li key={detail}>{detail}</li>)}</ul>}
          </div>
        )}
      </article>
    );
  };

  return (
    <section aria-label={t('settings.proxyTitle')} className="rounded-2xl border border-slate-100 bg-white p-5 shadow-[0_2px_12px_-3px_rgba(15,23,42,0.02)] sm:p-6">
      {loading && (
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-500"><RefreshCw className="animate-spin" size={14} />{t('settings.proxyLoading')}</div>
      )}
      {config && !loading && (
        <>
          {!splitOpen && renderCard('all')}
          <div className={`flex flex-wrap items-center justify-between gap-3 ${splitOpen ? '' : 'mt-3'}`}>
            <button type="button" aria-expanded={splitOpen} aria-controls={splitPanelId} disabled={busy} onClick={() => setSplitOpen(!splitOpen)} className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-sky-700 disabled:opacity-40">
              <ChevronDown size={14} className={splitOpen ? 'rotate-180' : ''} />
              {t('settings.proxyAdvanced')}
            </button>
            {splitOpen && canConfigure && (
              <button type="button" onClick={() => void saveConfig(false)} disabled={busy || !splitScopes.some((scope) => isDirty(drafts[scope], config[scope].enabled))} className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-sky-700 disabled:opacity-40">
                <Save size={12} />{t('settings.proxySave')}
              </button>
            )}
          </div>
          <div id={splitPanelId} hidden={!splitOpen}>
            {splitOpen && <div className="mt-3 grid grid-cols-1 gap-4 lg:grid-cols-2">{splitScopes.map(renderCard)}</div>}
          </div>
        </>
      )}
      <div className="mt-4 flex items-start gap-2 rounded-xl border border-amber-100 bg-amber-50 px-4 py-3 text-[11px] font-medium leading-relaxed text-amber-700">
        <AlertTriangle className="mt-0.5 shrink-0" size={14} />
        <span>{t('settings.proxySecurityNote')}</span>
      </div>
    </section>
  );
};
