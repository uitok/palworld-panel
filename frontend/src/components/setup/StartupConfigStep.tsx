import { useI18n } from '../../i18n';
import { Save } from 'lucide-react';
import type React from 'react';
import type { StartupConfig, StartupResponse } from '../../types';

interface StartupConfigStepProps {
  startup: StartupResponse | null;
  saveStartup: () => Promise<void>;
  updateStartup: (key: keyof StartupConfig, value: string | number | boolean) => void;
}

export function StartupConfigStep({ startup, saveStartup, updateStartup }: StartupConfigStepProps) {
  const { t } = useI18n();
  return (
    <section className="rounded-3xl border border-slate-100 bg-white p-5 shadow-[0_2px_12px_-3px_rgba(15,23,42,0.02)]">
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h4 className="text-sm font-bold text-slate-800">{t('setupComponents.startupArguments')}</h4>
          <p className="mt-1 text-xs font-medium text-slate-400">
            {t('setupComponents.startupArgumentsHelp')}
          </p>
        </div>
        <button
          type="button"
          onClick={saveStartup}
          className="flex items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2 text-xs font-bold text-white hover:bg-sky-700"
        >
          <Save size={14} />
          {t('setupComponents.saveStartupArguments')}
        </button>
      </div>

      {startup && (
        <>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
            <NumberField label={t('setupComponents.listenPort')} value={startup.startup.port} onChange={(value) => updateStartup('port', value)} />
            <NumberField label={t('setupComponents.maxPlayers')} value={startup.startup.players} onChange={(value) => updateStartup('players', value)} />
            <NumberField label={t('setupComponents.publicPort')} value={startup.startup.public_port || 8211} onChange={(value) => updateStartup('public_port', value)} />
            <NumberField label={t('setupComponents.workerThreads')} value={startup.startup.number_of_worker_threads_server || 0} onChange={(value) => updateStartup('number_of_worker_threads_server', value)} />
            <TextField label={t('setupComponents.publicIP')} value={startup.startup.public_ip || ''} onChange={(value) => updateStartup('public_ip', value)} />
            <TextField label={t('setupComponents.workshopDirectory')} value={startup.startup.workshop_dir || ''} onChange={(value) => updateStartup('workshop_dir', value)} />
            <SelectField label={t('setupComponents.logFormat')} value={startup.startup.log_format} onChange={(value) => updateStartup('log_format', value)} />
            <div className="grid grid-cols-1 gap-2 rounded-2xl border border-slate-100 bg-slate-50/70 p-3">
              {[
                ['public_lobby', t('setupComponents.publicLobby')],
                ['use_perf_threads', t('setupComponents.performanceThreads')],
                ['no_async_loading_thread', t('setupComponents.disableAsyncLoading')],
                ['use_multithread_for_ds', t('setupComponents.dsMultithreading')],
                ['no_mods', t('setupComponents.disableMods')],
              ].map(([key, label]) => (
                <label key={key} className="flex items-center gap-2 text-xs font-semibold text-slate-600">
                  <input
                    type="checkbox"
                    checked={Boolean(startup.startup[key as keyof StartupConfig])}
                    onChange={(event) => updateStartup(key as keyof StartupConfig, event.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-sky-500 focus:ring-sky-500"
                  />
                  {label}
                </label>
              ))}
            </div>
          </div>

          {startup.issues.length > 0 && (
            <div className="mt-4 rounded-2xl border border-amber-100 bg-amber-50 p-3">
              {startup.issues.map((issue, index) => (
                <p key={index} className="text-[11px] font-semibold text-amber-800">
                  {issue.field ? `${issue.field}: ` : ''}
                  {issue.message}
                </p>
              ))}
            </div>
          )}

          <div className="mt-4 rounded-2xl bg-slate-950 p-4 text-[11px] font-semibold text-emerald-300">
            <pre className="overflow-x-auto whitespace-pre-wrap">{startup.args.join(' ') || t('setupComponents.startupArgsAfterSave')}</pre>
          </div>
        </>
      )}
    </section>
  );
}

const NumberField: React.FC<{ label: string; value: number; onChange: (value: number) => void }> = ({ label, value, onChange }) => (
  <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-500">
    {label}
    <input
      type="number"
      value={value}
      onChange={(event) => onChange(Number(event.target.value))}
      className="rounded-xl border border-slate-200 p-3 text-xs font-semibold text-slate-700 focus:border-sky-500 focus:outline-none"
    />
  </label>
);

const TextField: React.FC<{ label: string; value: string; onChange: (value: string) => void }> = ({ label, value, onChange }) => (
  <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-500">
    {label}
    <input
      type="text"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className="rounded-xl border border-slate-200 p-3 text-xs font-semibold text-slate-700 focus:border-sky-500 focus:outline-none"
    />
  </label>
);

const SelectField: React.FC<{ label: string; value: string; onChange: (value: string) => void }> = ({ label, value, onChange }) => (
  <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-500">
    {label}
    <select
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className="rounded-xl border border-slate-200 bg-white p-3 text-xs font-semibold text-slate-700 focus:border-sky-500 focus:outline-none"
    >
      <option value="text">text</option>
      <option value="json">json</option>
    </select>
  </label>
);
