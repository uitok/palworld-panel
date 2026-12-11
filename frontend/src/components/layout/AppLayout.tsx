import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle, Info, Megaphone, Save, Send, ServerCrash } from 'lucide-react';
import { getErrorMessage } from '../../api/client';
import { serverApi } from '../../api/server';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Dialog } from '../ui/Dialog';
import { ModalPortal } from '../ui/ModalPortal';
import { useModalFocus } from '../ui/useModalFocus';
import { Header } from './Header';
import { Sidebar } from './Sidebar';
import { useI18n } from '../../i18n';

interface AppLayoutProps {
  children: React.ReactNode;
}

type Toast = { text: string; type: 'success' | 'error' | 'info' };

export const AppLayout: React.FC<AppLayoutProps> = ({ children }) => {
  const { t } = useI18n();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const mobileNav = useModalFocus<HTMLDivElement>(() => setMobileNavOpen(false), mobileNavOpen);
  const [announceOpen, setAnnounceOpen] = useState(false);
  const [restartOpen, setRestartOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [announceMsg, setAnnounceMsg] = useState('');
  const [restartDelay, setRestartDelay] = useState(10);
  const [customRestartReason, setCustomRestartReason] = useState<string>();
  const restartReason = customRestartReason ?? t('ops.defaultRestartReason');
  const [toast, setToast] = useState<Toast | null>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(timer);
  }, [toast]);

  const showToast = (text: string, type: Toast['type'] = 'success') => {
    setToast({ text, type });
  };

  const handleAnnounce = async () => {
    if (!announceMsg.trim()) return;
    try {
      await serverApi.announce(announceMsg);
      showToast(t('ops.announcementSent'));
      setAnnounceOpen(false);
      setAnnounceMsg('');
    } catch (error) {
      showToast(getErrorMessage(error), 'error');
    }
  };

  const handleSave = async () => {
    try {
      showToast(t('ops.savingWorld'), 'info');
      await serverApi.save();
      showToast(t('ops.worldSaveSent'));
      setSaveOpen(false);
    } catch (error) {
      showToast(getErrorMessage(error), 'error');
    }
  };

  const handleRestart = async () => {
    try {
      showToast(t('ops.submittingRestart'), 'info');
      await serverApi.safeRestart(restartDelay, restartReason);
      showToast(t('ops.restartSubmitted', { seconds: restartDelay }));
      setRestartOpen(false);
    } catch (error) {
      showToast(getErrorMessage(error), 'error');
    }
  };

  return (
    <div className="min-h-dvh w-full font-sans text-slate-800">
      <div className="pp-shell relative overflow-hidden">
        <div className="pp-shell__sidebar">
          <Sidebar />
        </div>

        <div className="pp-shell__content">
          <Header
            onMenuClick={() => setMobileNavOpen(true)}
            onAnnounceClick={() => setAnnounceOpen(true)}
            onSaveClick={() => setSaveOpen(true)}
            onRestartClick={() => setRestartOpen(true)}
          />

          <main id="app-main">{children}</main>

          <div className="pp-mobile-actions shrink-0 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3">
            <div className="mx-auto grid max-w-md grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setSaveOpen(true)}
                className="flex min-h-12 flex-col items-center justify-center gap-1 rounded-xl border border-slate-200 bg-white py-2 text-[11px] font-bold text-slate-600 transition-colors hover:bg-slate-50"
              >
                <Save size={16} />
                {t('common.save')}
              </button>
              <button
                type="button"
                onClick={() => setAnnounceOpen(true)}
                className="flex min-h-12 flex-col items-center justify-center gap-1 rounded-xl bg-sky-500 py-2 text-[11px] font-bold text-white shadow-sm shadow-sky-500/20 transition-colors hover:bg-sky-600"
              >
                <Megaphone size={16} />
                {t('header.broadcast')}
              </button>
              <button
                type="button"
                onClick={() => setRestartOpen(true)}
                className="flex min-h-12 flex-col items-center justify-center gap-1 rounded-xl border border-rose-200 bg-white py-2 text-[11px] font-bold text-rose-600 transition-colors hover:bg-rose-50"
              >
                <ServerCrash size={16} />
                {t('header.restart')}
              </button>
            </div>
          </div>
        </div>
      </div>

      {mobileNavOpen && (
        <ModalPortal>
          <div ref={mobileNav} role="dialog" aria-modal="true" aria-label={t('nav.main')} tabIndex={-1} className="pp-mobile-nav fixed inset-0 z-50">
            <button
              type="button"
              aria-label={t('ops.closeNavigation')}
              className="pp-dialog-backdrop absolute inset-0"
              onClick={() => setMobileNavOpen(false)}
            />
            <div className="absolute bottom-0 left-0 top-0 w-[86vw] max-w-[300px] shadow-2xl">
              <Sidebar mobile onNavigate={() => setMobileNavOpen(false)} />
            </div>
          </div>
        </ModalPortal>
      )}

      {toast && (
        <div role="status" className="animate-slide-in fixed left-1/2 top-5 z-[130] flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-2.5 rounded-xl border border-slate-200/80 bg-white/96 px-4 py-3 shadow-[0_18px_50px_-24px_rgba(8,17,31,0.55)] backdrop-blur-xl">
          {toast.type === 'success' && <CheckCircle className="shrink-0 text-emerald-500" size={18} />}
          {toast.type === 'error' && <AlertTriangle className="shrink-0 text-rose-500" size={18} />}
          {toast.type === 'info' && <Info className="shrink-0 text-sky-500" size={18} />}
          <span className="text-sm font-semibold text-slate-700">{toast.text}</span>
        </div>
      )}

      {announceOpen && (
        <Dialog onClose={() => setAnnounceOpen(false)} title={t('ops.announcementTitle')} description={t('ops.announcementDescription')} showCloseButton mobileSheet>
          <textarea
            value={announceMsg}
            onChange={(event) => setAnnounceMsg(event.target.value)}
            placeholder={t('ops.announcementPlaceholder')}
            aria-label={t('ops.announcementTitle')}
            data-dialog-initial-focus
            rows={4}
            className="mt-4 w-full resize-none rounded-xl border border-slate-200 p-3.5 text-xs font-medium text-slate-700 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
          />
          <div className="mt-4 flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setAnnounceOpen(false)}
              className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-500 hover:bg-slate-50"
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              onClick={handleAnnounce}
              className="flex items-center gap-2 rounded-xl bg-sky-500 px-5 py-2 text-xs font-semibold text-white hover:bg-sky-600"
            >
              <Send size={14} />
              {t('common.send')}
            </button>
          </div>
        </Dialog>
      )}

      {saveOpen && (
        <ConfirmDialog
          title={t('ops.saveTitle')}
          message={t('ops.saveDescription')}
          confirmText={t('ops.confirmSave')}
          mobileSheet
          onCancel={() => setSaveOpen(false)}
          onConfirm={handleSave}
        />
      )}

      {restartOpen && (
        <Dialog onClose={() => setRestartOpen(false)} title={t('ops.restartTitle')} description={t('ops.restartDescription')} showCloseButton mobileSheet>
          <div className="mt-4 flex flex-col gap-4">
            <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-500">
              {t('ops.countdown')}
              <input
                type="number"
                value={restartDelay}
                onChange={(event) => setRestartDelay(Number(event.target.value))}
                min={5}
                max={300}
                className="rounded-xl border border-slate-200 p-3 text-xs font-medium text-slate-700 focus:border-sky-500 focus:outline-none"
              />
            </label>
            <label className="flex flex-col gap-1.5 text-xs font-semibold text-slate-500">
              {t('ops.reason')}
              <input
                type="text"
                value={restartReason}
                onChange={(event) => setCustomRestartReason(event.target.value)}
                className="rounded-xl border border-slate-200 p-3 text-xs font-medium text-slate-700 focus:border-sky-500 focus:outline-none"
              />
            </label>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setRestartOpen(false)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-500 hover:bg-slate-50"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                onClick={handleRestart}
                className="rounded-xl bg-rose-500 px-5 py-2 text-xs font-semibold text-white hover:bg-rose-600"
              >
                {t('ops.safeRestart')}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
};
