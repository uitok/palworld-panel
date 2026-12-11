import { lazy, Suspense, useState } from 'react';
import { DownloadCloud } from 'lucide-react';
import type { Job } from '../types';
import { useServerStore } from '../store/useServerStore';
import { useI18n, type TranslationKey } from '../i18n';
import { JobProgress } from '../components/ui/JobProgress';
import { InstalledModsTab } from '../components/mods/InstalledModsTab';
import { LocalModScannerTab } from '../components/mods/LocalModScannerTab';
import { ModImportModal } from '../components/mods/ModImportModal';
import { WorkshopStoreTab } from '../components/mods/WorkshopStoreTab';
import { useInstalledMods } from '../components/mods/useInstalledMods';
import { useLocalMods } from '../components/mods/useLocalMods';
import { useWorkshopStore } from '../components/mods/useWorkshopStore';

const ModConfigWorkspace = lazy(() => import('../components/mods/ModConfigWorkspace')
  .then(({ ModConfigWorkspace }) => ({ default: ModConfigWorkspace })));

type ModsTab = 'store' | 'installed' | 'local' | 'config';

const tabs: Array<{ id: ModsTab; labelKey: TranslationKey }> = [
  { id: 'store', labelKey: 'mods.store' },
  { id: 'installed', labelKey: 'mods.installed' },
  { id: 'local', labelKey: 'mods.local' },
  { id: 'config', labelKey: 'mods.config' },
];

export const Mods = () => {
  const { t } = useI18n();
  const { session } = useServerStore();
  const canWrite = Boolean(session?.permissions.includes('mods:write'));
  const canAuthenticateSteam = Boolean(session?.permissions.includes('security:write'));
  const [activeTab, setActiveTab] = useState<ModsTab>('store');
  const [importOpen, setImportOpen] = useState(false);
  const [activeJob, setActiveJob] = useState<Job | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const installed = useInstalledMods(setMessage);
  const { mods, pendingRestart, securityStatus, loading, loadInstalled, toggleMod, deleteMod } = installed;
  const workshop = useWorkshopStore(setMessage, setActiveJob, loadInstalled);
  const scan = useLocalMods(activeTab === 'local' || activeTab === 'config', setMessage, loadInstalled);

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5 p-4 sm:p-6 lg:p-8">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex max-w-full items-center overflow-x-auto rounded-lg border border-slate-200 bg-white p-1">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`shrink-0 rounded-md px-4 py-2 text-xs font-bold transition-all ${
                  active ? 'bg-sky-100 text-sky-800 ring-1 ring-sky-200' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-800'
                }`}
              >
                {t(tab.labelKey)}
              </button>
            );
          })}
        </div>
        <button type="button" onClick={() => setImportOpen(true)} className="inline-flex items-center justify-center gap-2 rounded-lg bg-sky-500 px-4 py-2.5 text-xs font-bold text-white hover:bg-sky-600">
          <DownloadCloud size={15} />{t('mods.import')}
        </button>
      </div>

      {pendingRestart && (
        <div className="rounded-lg border border-amber-100 bg-amber-50 px-5 py-4">
          <p className="text-xs font-bold text-amber-800">{t('mods.pendingRestart')}</p>
        </div>
      )}
      {message && <div className="rounded-lg border border-sky-100 bg-sky-50 px-5 py-3 text-xs font-semibold text-sky-700">{message}</div>}
      {activeJob && <JobProgress job={activeJob} />}

      <WorkshopStoreTab active={activeTab === 'store'} canAuthenticateSteam={canAuthenticateSteam} canTranslate={canWrite} store={workshop} />
      <LocalModScannerTab active={activeTab === 'local'} canWrite={canWrite} scan={scan} />
      <InstalledModsTab
        active={activeTab === 'installed'}
        mods={mods}
        securityStatus={securityStatus}
        loading={loading}
        storeStatusByWorkshopID={workshop.storeStatusByWorkshopID}
        installWorkshop={workshop.installWorkshop}
        toggleMod={toggleMod}
        deleteMod={(mod) => deleteMod(mod, workshop.refreshStore)}
      />

      {activeTab === 'config' && (
        <Suspense fallback={<p role="status">{t('modConfig.reading')}</p>}>
          <ModConfigWorkspace
            mods={mods}
            localFindings={scan.localScan?.findings || []}
            canWrite={canWrite}
            canReloadPalDefender={canAuthenticateSteam}
          />
        </Suspense>
      )}

      {importOpen && (
        <ModImportModal
          onClose={() => setImportOpen(false)}
          workshopAuthenticated={workshop.workshopAuth?.logged_in === true || workshop.workshopAuth?.password_configured === true}
          onWorkshopAuthRequired={() => {
            setImportOpen(false);
            workshop.setWorkshopLoginOpen(true);
          }}
          onImport={async (job) => {
            setImportOpen(false);
            const done = await workshop.trackJob(job);
            if (done.status === 'success') await workshop.refreshStore();
          }}
        />
      )}
    </div>
  );
};
