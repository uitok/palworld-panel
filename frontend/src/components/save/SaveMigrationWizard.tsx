import React, { useId, useMemo, useState } from 'react';
import { AlertTriangle, ArrowRightLeft, CheckCircle2, LoaderCircle, Play, ShieldCheck, Users, X } from 'lucide-react';
import { getErrorMessage } from '../../api/client';
import { saveSourcesApi, type SaveMigrationPlayer, type SaveMigrationPreview } from '../../api/saveSources';
import type { SaveSource } from '../../types';
import { ConfirmationPhraseInput } from '../ui/ConfirmDialog';
import { useI18n } from '../../i18n';

interface MappingDraft {
  player: SaveMigrationPlayer;
  steamID: string;
}

export const SaveMigrationWizard: React.FC<{ sources: SaveSource[]; activeSourceID?: string; onClose: () => void }> = ({ sources, activeSourceID, onClose }) => {
  const { t } = useI18n();
  const manualModeGroup = useId();
  const migrationSources = sources.filter((source) => source.kind === 'import' || source.kind === 'server');
  const [sourceID, setSourceID] = useState(activeSourceID || migrationSources[0]?.id || '');
  const [players, setPlayers] = useState<SaveMigrationPlayer[]>([]);
  const [fingerprint, setFingerprint] = useState('');
  const [selected, setSelected] = useState<Record<string, MappingDraft>>({});
  const [preview, setPreview] = useState<SaveMigrationPreview | null>(null);
  const [manualMode, setManualMode] = useState<'steam' | 'nosteam' | ''>('');
  const [riskConfirmation, setRiskConfirmation] = useState('');
  const [pending, setPending] = useState<'players' | 'preview' | 'start' | ''>('');
  const [error, setError] = useState('');
  const [jobID, setJobID] = useState('');

  const drafts = useMemo(() => Object.values(selected), [selected]);
  const effectiveMode = preview?.target_mode === 'steam' || preview?.target_mode === 'nosteam' ? preview.target_mode : manualMode;
  const expectedRisk = effectiveMode === 'steam' ? 'USE STEAM UID' : 'USE NOSTEAM UID';
  const manualConfirmed = !preview?.requires_manual_confirmation || (Boolean(effectiveMode) && riskConfirmation === expectedRisk);
  const readyToStart = Boolean(preview?.ready && effectiveMode && manualConfirmed && preview.conflicts.length === 0 && !pending && !jobID);

  const loadPlayers = async () => {
    setPending('players'); setError(''); setPreview(null); setSelected({}); setJobID('');
    try {
      const response = await saveSourcesApi.migrationPlayers(sourceID);
      setPlayers(response.players); setFingerprint(response.source_fingerprint);
    } catch (nextError) { setError(getErrorMessage(nextError)); }
    finally { setPending(''); }
  };

  const togglePlayer = (player: SaveMigrationPlayer) => {
    setPreview(null); setJobID('');
    setSelected((current) => {
      const next = { ...current };
      if (next[player.player_uid]) delete next[player.player_uid];
      else next[player.player_uid] = { player, steamID: player.steam_id || '' };
      return next;
    });
  };

  const migrationRequest = (targetMode: 'auto' | 'steam' | 'nosteam') => ({
    source_id: sourceID, target_mode: targetMode, expected_fingerprint: fingerprint,
    mappings: drafts.map((draft) => ({ source_uid: draft.player.player_uid, steam_id: draft.steamID.trim() })),
  });

  const runPreview = async () => {
    setPending('preview'); setError(''); setJobID(''); setManualMode(''); setRiskConfirmation('');
    try { setPreview(await saveSourcesApi.previewMigration(migrationRequest('auto'))); }
    catch (nextError) { setError(getErrorMessage(nextError)); }
    finally { setPending(''); }
  };

  const startMigration = async () => {
    if (!readyToStart || !effectiveMode) return;
    setPending('start'); setError('');
    try {
      const job = await saveSourcesApi.startMigration({
        ...migrationRequest(effectiveMode), confirmation: 'MIGRATE PLAYERS',
        ...(preview?.requires_manual_confirmation ? { manual_mode_confirmation: riskConfirmation } : {}),
      });
      setJobID(job.id);
    } catch (nextError) { setError(getErrorMessage(nextError)); }
    finally { setPending(''); }
  };

  return (
    <section className="pp-card border-sky-200" aria-label={t('saveMigration.playerMigrationWizard')}>
      <div className="pp-card-head">
        <div><p className="eyebrow">Player migration</p><h2>{t('saveMigration.migratePlayersFromAnOld')}</h2><p>{t('saveMigration.calculateTargetUidsOfflineThen')}</p></div>
        <button type="button" className="icon-button" aria-label={t('saveMigration.closeMigrationWizard')} onClick={onClose}><X size={16} /></button>
      </div>

      <div className="mt-4 grid gap-3 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
        <div className="space-y-3">
          <label className="field-label">{t('saveMigration.1SourceSave')}
            <select value={sourceID} onChange={(event) => { setSourceID(event.target.value); setPlayers([]); setSelected({}); setPreview(null); }}>
              {migrationSources.map((source) => <option key={source.id} value={source.id}>{source.name} · {source.kind === 'server' ? t('saveMigration.currentServer') : t('saveMigration.importedSave')}</option>)}
            </select>
          </label>
          <button type="button" className="pp-button wide" disabled={!sourceID || Boolean(pending)} onClick={() => void loadPlayers()}>
            {pending === 'players' ? <LoaderCircle size={15} className="animate-spin" /> : <Users size={15} />}{t('saveMigration.loadOldPlayers')}
          </button>
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-[11px] font-semibold leading-5 text-slate-600">
            <strong className="block text-slate-800">{t('saveMigration.migrationAutomaticallyStopsAndRestarts')}</strong>
            {t('saveMigration.playersDoNotNeedTo')}
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between gap-3"><div><h3 className="text-sm font-black text-slate-800">{t('saveMigration.2SelectOldPlayersAnd')}</h3><p className="mt-1 text-[11px] font-semibold text-slate-500">{t('saveMigration.youCanMigrateMultiplePlayers')}</p></div><span className="state-pill">{t('saveMigration.selectedCount', { count: drafts.length })}</span></div>
          <div className="mt-3 max-h-64 space-y-2 overflow-auto pr-1">
            {players.length === 0 && <div className="rounded-lg border border-dashed border-slate-200 px-4 py-8 text-center text-xs font-semibold text-slate-400">{t('saveMigration.loadThePlayerIndexFor')}</div>}
            {players.map((player) => {
              const draft = selected[player.player_uid];
              return <div key={player.player_uid} className={`rounded-lg border p-3 ${draft ? 'border-sky-300 bg-sky-50/70' : 'border-slate-200 bg-white'}`}>
                <label className="flex cursor-pointer items-center gap-3">
                  <input type="checkbox" aria-label={t('saveMigration.selectOldPlayer', { name: player.nickname })} checked={Boolean(draft)} onChange={() => togglePlayer(player)} />
                  <span className="min-w-0 flex-1"><strong className="block truncate text-xs text-slate-800">{player.nickname}</strong><span className="block truncate font-mono text-[10px] text-slate-400">{player.player_uid}</span></span>
                  <span className="text-[10px] font-bold text-slate-500">Lv.{player.level}</span>
                </label>
                {draft && <label className="mt-3 block text-[11px] font-bold text-slate-600">{t('saveMigration.newSteamIdLabel', { name: player.nickname })}
                  <input aria-label={t('saveMigration.newSteamIdAriaLabel', { name: player.nickname })} inputMode="numeric" maxLength={17} value={draft.steamID} onChange={(event) => { const value = event.target.value.replace(/\D/g, ''); setSelected((current) => ({ ...current, [player.player_uid]: { ...current[player.player_uid], steamID: value } })); setPreview(null); }} className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs" placeholder="7656119xxxxxxxxxx" />
                </label>}
              </div>;
            })}
          </div>
        </div>
      </div>

      <div className="mt-4 border-t border-slate-100 pt-4">
        <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="text-sm font-black text-slate-800">{t('saveMigration.3CheckModeConflictsAnd')}</h3><p className="mt-1 text-[11px] font-semibold text-slate-500">{t('saveMigration.theTargetServerModeIs')}</p></div><button type="button" className="pp-button accent" disabled={drafts.length === 0 || drafts.some((draft) => !/^\d{17}$/.test(draft.steamID)) || Boolean(pending)} onClick={() => void runPreview()}>{pending === 'preview' ? <LoaderCircle size={15} className="animate-spin" /> : <ShieldCheck size={15} />}{t('saveMigration.runMigrationPreflight')}</button></div>

        {preview && <div className="mt-3 grid gap-3 lg:grid-cols-2">
          <div className={`rounded-lg border p-3 ${preview.requires_manual_confirmation ? 'border-amber-200 bg-amber-50' : 'border-emerald-200 bg-emerald-50'}`}>
            <strong className="flex items-center gap-2 text-xs text-slate-800">{preview.requires_manual_confirmation ? <AlertTriangle size={15} className="text-amber-700" /> : <CheckCircle2 size={15} className="text-emerald-700" />}{preview.requires_manual_confirmation ? t('saveMigration.unableToDetectTheTarget') : t('saveMigration.confirmedUidMode', { mode: preview.target_mode === 'steam' ? 'Steam' : 'NoSteam' })}</strong>
            <p className="mt-2 text-[11px] font-semibold leading-5 text-slate-600">{preview.requires_manual_confirmation ? t('saveMigration.theCurrentServerIndexDoes') : t('saveMigration.modeMatches', { matched: preview.mode_matched, total: preview.mode_total })}</p>
            {preview.requires_manual_confirmation && <fieldset className="mt-3 space-y-2">
              <legend className="sr-only">{t('saveMigration.targetUidMode')}</legend>
              <label className="flex items-center gap-2 text-xs font-bold text-slate-700"><input type="radio" name={manualModeGroup} value="steam" aria-label={t('saveMigration.selectSteamUidManually')} checked={manualMode === 'steam'} onChange={() => { setManualMode('steam'); setRiskConfirmation(''); }} />Steam UID</label>
              <label className="flex items-center gap-2 text-xs font-bold text-slate-700"><input type="radio" name={manualModeGroup} value="nosteam" aria-label={t('saveMigration.selectNosteamUidManually')} checked={manualMode === 'nosteam'} onChange={() => { setManualMode('nosteam'); setRiskConfirmation(''); }} />NoSteam UID</label>
              <ConfirmationPhraseInput phrase={effectiveMode ? expectedRisk : t('saveMigration.selectAUidModeFirst')} value={riskConfirmation} onChange={setRiskConfirmation} label={t('saveMigration.highRiskConfirmation')} disabled={!effectiveMode} />
            </fieldset>}
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <strong className="text-xs text-slate-800">{t('saveMigration.mappingPreview')}</strong>
            <div className="mt-2 space-y-2">{preview.mappings.map((mapping) => <div key={mapping.source_uid} className="text-[10px] font-semibold text-slate-600"><span className="block text-xs font-bold text-slate-800">{mapping.nickname} · Lv.{mapping.level}</span><span className="block font-mono">{mapping.source_uid}</span><span className="block font-mono text-sky-700">→ {effectiveMode === 'steam' ? mapping.steam_uid : effectiveMode === 'nosteam' ? mapping.nosteam_uid : t('saveMigration.selectATargetMode')}</span></div>)}</div>
            {preview.conflicts.map((conflict) => <p key={conflict} className="mt-2 text-[11px] font-bold text-rose-700">{conflict}</p>)}
          </div>
        </div>}
      </div>

      {error && <div role="alert" className="pp-notice mt-3">{error}</div>}
      {jobID && <div role="status" className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-3 text-xs font-bold text-emerald-800">{t('saveMigration.migrationTaskStarted', { id: jobID })}</div>}
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <button type="button" className="pp-button" onClick={onClose}>{t('saveMigration.doThisLater')}</button>
        <button type="button" className="pp-button accent" disabled={!readyToStart} onClick={() => void startMigration()}>{pending === 'start' ? <LoaderCircle size={15} className="animate-spin" /> : <Play size={15} />}{t('saveMigration.startAutomaticMigration')}</button>
      </div>
    </section>
  );
};

export const MigrationWizardButton: React.FC<{ onClick: () => void }> = ({ onClick }) => {
  const { t } = useI18n();
  return (
    <button type="button" className="pp-button accent" onClick={onClick}><ArrowRightLeft size={15} />{t('saveMigration.playerMigrationWizard')}</button>
  );
};
