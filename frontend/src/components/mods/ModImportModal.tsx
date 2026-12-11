import { useI18n } from '../../i18n';
import { AlertTriangle, RefreshCw, UploadCloud, X } from 'lucide-react';
import React, { useState } from 'react';
import { getErrorMessage } from '../../api/client';
import { modsApi } from '../../api/mods';
import type { ImportInspection, Job } from '../../types';
import { ModalPortal } from '../ui/ModalPortal';
import { useModalFocus } from '../ui/useModalFocus';
import { formatWorkshopBytes } from './workshopFormat';

const isWorkshopImportSource = (source: string) => {
  const value = source.trim();
  return /^\d+$/.test(value) || /^https?:\/\/(?:www\.)?steamcommunity\.com\/sharedfiles\/filedetails\//i.test(value);
};

export const ModImportModal: React.FC<{
	onClose: () => void;
	onImport: (job: Job) => Promise<void>;
	workshopAuthenticated: boolean;
	onWorkshopAuthRequired: () => void;
}> = ({ onClose, onImport, workshopAuthenticated, onWorkshopAuthRequired }) => {
	const { locale, t } = useI18n();
	const [source, setSource] = useState('');
	const [file, setFile] = useState<File | null>(null);
	const [inspection, setInspection] = useState<ImportInspection | null>(null);
	const [candidateID, setCandidateID] = useState('');
	const [busy, setBusy] = useState(false);
	const dialog = useModalFocus<HTMLDivElement>(() => { if (!busy) onClose(); });
	const [error, setError] = useState('');
	const selectedCandidate = inspection?.candidates.find((candidate) => candidate.id === candidateID);

	const inspect = async () => {
		if (!file && !source.trim()) {
			setError(t('modsComponents.selectImportSource'));
			return;
		}
		if (!file && isWorkshopImportSource(source) && !workshopAuthenticated) {
			setError(t('modsComponents.importNeedsSteam'));
			onWorkshopAuthRequired();
			return;
		}
		setBusy(true);
		setError('');
		try {
			const next = await modsApi.inspectImport({ source: source.trim(), file: file || undefined });
			setInspection(next);
			setCandidateID(next.selected_candidate_id || (next.candidates.length === 1 ? next.candidates[0].id : ''));
		} catch (inspectError) {
			setError(getErrorMessage(inspectError));
		} finally {
			setBusy(false);
		}
	};

	const chooseCandidate = async (nextID: string) => {
		if (!inspection) return;
		setCandidateID(nextID);
		const candidate = inspection.candidates.find((item) => item.id === nextID);
		if (!candidate || candidate.ready) return;
		setBusy(true);
		setError('');
		try {
			const next = await modsApi.selectImportCandidate(inspection.id, nextID);
			setInspection(next);
			setCandidateID(next.selected_candidate_id || nextID);
		} catch (selectionError) {
			setError(getErrorMessage(selectionError));
		} finally {
			setBusy(false);
		}
	};

	const startImport = async () => {
		if (!inspection || !selectedCandidate?.ready) return;
		setBusy(true);
		setError('');
		try {
			const job = await modsApi.importInspected(inspection.id, selectedCandidate.id);
			await onImport(job);
		} catch (importError) {
			setError(getErrorMessage(importError));
			setBusy(false);
		}
	};

	return (
		<ModalPortal>
		<div ref={dialog} className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-3 sm:p-6" role="dialog" aria-modal="true" aria-labelledby="mod-import-title" tabIndex={-1}>
			<div className="flex max-h-[min(760px,95dvh)] w-full max-w-2xl flex-col overflow-hidden rounded-lg bg-white shadow-xl">
				<div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
					<div>
						<h2 id="mod-import-title" className="text-base font-bold text-slate-900">{t('modsComponents.importMod')}</h2>
						<p className="mt-0.5 text-[11px] font-semibold text-slate-400">{t('modsComponents.importSources')}</p>
					</div>
					<button type="button" onClick={onClose} disabled={busy} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-40" aria-label={t('modsComponents.closeImport')}>
						<X size={17} />
					</button>
				</div>

				<div className="flex flex-1 flex-col gap-5 overflow-y-auto p-5">
					{error && <div role="alert" className="rounded-lg border border-rose-100 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700">{error}</div>}
					{!inspection && (
						<div className="grid gap-4">
							<label className="grid gap-1.5 text-xs font-bold text-slate-700">
								{t('modsComponents.importSource')}
								<input
									type="text"
									value={source}
									disabled={Boolean(file) || busy}
									onChange={(event) => setSource(event.target.value)}
									placeholder={t('modsComponents.importSourcePlaceholder')}
									className="rounded-lg border border-slate-200 px-3 py-2.5 text-xs font-semibold text-slate-700 focus:border-sky-500 focus:outline-none disabled:bg-slate-50"
								/>
							</label>
							<div className="flex items-center gap-3 text-[10px] font-bold text-slate-300"><span className="h-px flex-1 bg-slate-100" />{t('modsComponents.or')}<span className="h-px flex-1 bg-slate-100" /></div>
							<label className="grid gap-1.5 text-xs font-bold text-slate-700">
								{t('modsComponents.localZIP')}
								<span className="flex items-center gap-2 rounded-lg border border-slate-200 p-2.5">
									<UploadCloud size={16} className="shrink-0 text-sky-500" />
									<input
										type="file"
										accept=".zip,application/zip"
										disabled={Boolean(source.trim()) || busy}
										onChange={(event) => setFile(event.target.files?.[0] || null)}
										className="min-w-0 flex-1 text-xs font-semibold text-slate-500 file:mr-3 file:rounded-md file:border-0 file:bg-slate-900 file:px-3 file:py-1.5 file:text-[11px] file:font-bold file:text-white"
									/>
								</span>
							</label>
						</div>
					)}

					{inspection && (
						<>
							{inspection.candidates.length > 1 && (
								<label className="grid gap-1.5 text-xs font-bold text-slate-700">
									{t('modsComponents.candidateZIP')}
									<select value={candidateID} disabled={busy} onChange={(event) => void chooseCandidate(event.target.value)} className="rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs font-semibold text-slate-700 focus:border-sky-500 focus:outline-none">
										<option value="">{t('modsComponents.selectOption')}</option>
										{inspection.candidates.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.file_name || candidate.id}{candidate.file_size ? ` (${formatWorkshopBytes(candidate.file_size)})` : ''}</option>)}
									</select>
								</label>
							)}

							{selectedCandidate && (
								<div className="grid gap-4 border-y border-slate-100 py-4 sm:grid-cols-2">
									<div>
										<p className="text-[10px] font-bold text-slate-400">Mod</p>
										<p className="mt-1 text-sm font-bold text-slate-800">{selectedCandidate.name || selectedCandidate.file_name || t('modsComponents.waitingMetadata')}</p>
										<p className="mt-1 break-all font-mono text-[10px] font-semibold text-slate-400">{selectedCandidate.package_name || '-'}</p>
									</div>
									<div>
										<p className="text-[10px] font-bold text-slate-400">{t('modsComponents.installAction')}</p>
										<p className="mt-1 text-sm font-bold text-slate-800">{selectedCandidate.action === 'update' ? t('modsComponents.updateExisting') : selectedCandidate.action === 'new' ? t('modsComponents.addDisabled') : t('modsComponents.confirmPackageName')}</p>
										{selectedCandidate.version && <p className="mt-1 text-[10px] font-semibold text-slate-400">{t('modsComponents.versionDisplay', { version: selectedCandidate.version })}</p>}
									</div>
								</div>
							)}

							{selectedCandidate?.warnings && selectedCandidate.warnings.length > 0 && (
								<div className="grid gap-2 rounded-lg border border-amber-100 bg-amber-50 px-4 py-3 text-xs font-semibold text-amber-800">
									{selectedCandidate.warnings.map((warning) => <p key={warning} className="flex items-start gap-2"><AlertTriangle size={14} className="mt-0.5 shrink-0" />{warning}</p>)}
								</div>
							)}
							<p className="text-right text-[10px] font-semibold text-slate-400">{t('modsComponents.inspectExpiry', { expiry: new Date(inspection.expires_at).toLocaleString(locale) })}</p>
						</>
					)}
				</div>

				<div className="flex items-center justify-between gap-3 border-t border-slate-100 px-5 py-4">
					<button type="button" onClick={inspection ? () => { setInspection(null); setCandidateID(''); setError(''); } : onClose} disabled={busy} className="rounded-lg border border-slate-200 px-4 py-2.5 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-40">
						{inspection ? t('modsComponents.chooseAgain') : t('modsComponents.cancel')}
					</button>
					{inspection ? (
						<button type="button" onClick={() => void startImport()} disabled={busy || !selectedCandidate?.ready} className="inline-flex items-center gap-2 rounded-lg bg-sky-500 px-4 py-2.5 text-xs font-bold text-white hover:bg-sky-600 disabled:opacity-40">
							{busy && <RefreshCw size={14} className="animate-spin" />}{t('modsComponents.confirmImport')}
						</button>
					) : (
						<button type="button" onClick={() => void inspect()} disabled={busy || (!file && !source.trim())} className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-40">
							{busy && <RefreshCw size={14} className="animate-spin" />}{t('modsComponents.inspect')}
						</button>
					)}
				</div>
			</div>
		</div>
		</ModalPortal>
	);
};
