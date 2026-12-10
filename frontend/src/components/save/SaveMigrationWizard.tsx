import React, { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowRightLeft, LoaderCircle, Play, ShieldCheck, Users, X } from 'lucide-react';
import { getErrorMessage } from '../../api/client';
import { saveSourcesApi, type SaveMigrationMode, type SaveMigrationPlayer, type SaveMigrationPreview, type SaveMigrationRequest, type SaveMigrationUIDPair } from '../../api/saveSources';
import type { SaveSource } from '../../types';
import { ConfirmationPhraseInput } from '../ui/ConfirmDialog';
import { useI18n } from '../../i18n';

const steamIDPattern = /^\d{17}$/;
const localHostUID = '00000000-0000-0000-0000-000000000001';
type SteamIDs = Record<string, string>;

function matchBatchPlayer(key: string, players: SaveMigrationPlayer[]): SaveMigrationPlayer | undefined {
  const uid = key.trim().toLowerCase().replaceAll('-', '');
  const match = players.find((player) => player.player_uid.toLowerCase().replaceAll('-', '') === uid);
  if (match) return match;

  const name = key.trim().toLowerCase();
  const byName = players.filter((player) => player.nickname.trim().toLowerCase() === name);
  return byName.length === 1 ? byName[0] : undefined;
}

function batchSteamIDs(text: string, players: SaveMigrationPlayer[], currentIDs: SteamIDs) {
  const entries = text.split(/[\n,，;；]+|(?<=\d{17})\s+(?=\S)/).map((entry) => entry.trim()).filter(Boolean);
  const assignments: SteamIDs = {};
  const unlabeled: string[] = [];
  let skipped = 0;
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (steamIDPattern.test(entry)) {
      unlabeled.push(entry);
      continue;
    }
    const keyed = entry.match(/^(.+?)(?:\s*=\s*|\s+)(\d{17})$/);
    const steamID = keyed?.[2] || entries[i + 1] || '';
    const key = keyed?.[1] || entry;
    const player = matchBatchPlayer(key, players);
    if (!keyed && steamIDPattern.test(steamID)) i++;
    if (player && steamIDPattern.test(steamID) && !Object.hasOwn(assignments, player.player_uid)) {
      assignments[player.player_uid] = steamID;
    } else {
      skipped++;
    }
  }
  const available = players.filter((player) =>
    !Object.hasOwn(assignments, player.player_uid) && !steamIDPattern.test(currentIDs[player.player_uid]));
  unlabeled.forEach((steamID, index) => {
    if (available[index]) assignments[available[index].player_uid] = steamID;
    else skipped++;
  });
  return { assignments, skipped };
}

export const SaveMigrationWizard: React.FC<{ sources: SaveSource[]; activeSourceID?: string; onClose: () => void }> = ({ sources, activeSourceID, onClose }) => {
  const { t } = useI18n();
  const manualModeGroup = useId();
  const migrationSources = sources.filter((source) => source.kind === 'import' || source.kind === 'server');
  const [sourceID, setSourceID] = useState(activeSourceID || migrationSources[0]?.id || '');
  const [steamIDs, setSteamIDs] = useState<SteamIDs>({});
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [batch, setBatch] = useState('');
  const [batchNotice, setBatchNotice] = useState('');
  const [preflight, setPreflight] = useState<{ request: SaveMigrationRequest; result: SaveMigrationPreview } | null>(null);
  const [manualMode, setManualMode] = useState<SaveMigrationMode | ''>('');
  const [riskConfirmation, setRiskConfirmation] = useState('');
  const [pending, setPending] = useState<'preview' | 'start' | ''>('');
  const [error, setError] = useState('');
  const [jobID, setJobID] = useState('');

  const candidates = useQuery({
    queryKey: ['save-migration-candidates', sourceID],
    queryFn: () => saveSourcesApi.migrationPlayers(sourceID),
    enabled: Boolean(sourceID),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const players = candidates.data?.players || [];
  const detectedMode = candidates.data?.target_mode;
  const mode = detectedMode === 'steam' || detectedMode === 'nosteam' ? detectedMode : manualMode;
  const isImport = migrationSources.some((source) => source.id === sourceID && source.kind === 'import');
  const currentIDs = Object.fromEntries(players.map((player) => [
    player.player_uid, (steamIDs[player.player_uid] ?? player.steam_id ?? '').trim(),
  ]));
  const knownPairs = new Map<string, SaveMigrationUIDPair>();
  for (const player of players) {
    if (player.steam_id && player.steam_uid && player.nosteam_uid) {
      knownPairs.set(player.steam_id, { steam_uid: player.steam_uid, nosteam_uid: player.nosteam_uid });
    }
  }
  const idsToCalculate = [...new Set(Object.values(currentIDs).filter((id) => steamIDPattern.test(id) && !knownPairs.has(id)))].sort();
  const calculation = useQuery({
    queryKey: ['save-migration-uids', idsToCalculate],
    queryFn: () => saveSourcesApi.calculateMigrationUIDs(idsToCalculate),
    enabled: idsToCalculate.length > 0,
    retry: false,
    staleTime: Infinity,
  });
  const rows = players.map((player) => {
    const steamID = currentIDs[player.player_uid];
    const pair = knownPairs.get(steamID) ?? calculation.data?.[steamID];
    const targetUID = mode === 'steam' ? pair?.steam_uid : mode === 'nosteam' ? pair?.nosteam_uid : undefined;
    const changed = Boolean(targetUID && targetUID !== player.player_uid);
    return { player, steamID, targetUID, changed, selected: changed && !excluded.has(player.player_uid) };
  });
  const mappings = rows.filter((row) => row.selected).map((row) => ({ source_uid: row.player.player_uid, steam_id: row.steamID }));
  const migrationRequest = (replace: boolean): SaveMigrationRequest => ({
    source_id: sourceID,
    target_mode: mode || 'auto',
    expected_fingerprint: candidates.data?.source_fingerprint,
    mappings,
    replace_existing_targets: replace,
  });
  const displayedPreflight = preflight &&
    JSON.stringify(preflight.request) === JSON.stringify(migrationRequest(Boolean(preflight.request.replace_existing_targets)))
    ? preflight : null;
  const preview = displayedPreflight?.result;
  const replacementApproved = displayedPreflight?.request.replace_existing_targets === true;
  const directDeploy = isImport && mappings.length === 0;
  const canPreview = candidates.isSuccess && !candidates.isFetching && !pending &&
    (directDeploy || mappings.length > 0) && (!mode || idsToCalculate.length === 0 || calculation.isSuccess);
  const hasOccupants = Boolean(preview?.mappings.some((mapping) => mapping.replaceable));
  const expectedRisk = mode === 'steam' ? 'USE STEAM UID' : 'USE NOSTEAM UID';
  const manualConfirmed = !preview?.requires_manual_confirmation || (Boolean(mode) && riskConfirmation === expectedRisk);
  const readyToStart = Boolean(preview?.ready && manualConfirmed && (!hasOccupants || replacementApproved) && canPreview && !jobID);

  const clearPreview = () => {
    setPreflight(null);
    setRiskConfirmation('');
    setJobID('');
    setError('');
  };
  const resetPlayers = () => {
    clearPreview();
    setExcluded(new Set());
    setSteamIDs({});
    setBatch('');
    setBatchNotice('');
    setManualMode('');
  };
  const updateSteamIDs = (changes: SteamIDs) => {
    clearPreview();
    setSteamIDs((current) => ({ ...current, ...changes }));
    setExcluded((current) => {
      const next = new Set(current);
      Object.keys(changes).forEach((uid) => next.delete(uid));
      return next;
    });
  };
  const applyBatch = () => {
    const { assignments, skipped } = batchSteamIDs(batch, players, currentIDs);
    const count = Object.keys(assignments).length;
    if (count) updateSteamIDs(assignments);
    setBatchNotice(t('saveMigration.batchResult', { count, skipped }));
  };
  const runPreview = async (replace: boolean, expectedTargetID?: string) => {
    setPending('preview');
    setError('');
    setPreflight(null);
    setJobID('');
    setRiskConfirmation('');
    try {
      const request = migrationRequest(replace);
      const result = await saveSourcesApi.previewMigration({ ...request, expected_target_id: expectedTargetID });
      setPreflight({ request, result });
    } catch (nextError) {
      setError(getErrorMessage(nextError));
    } finally {
      setPending('');
    }
  };
  const startMigration = async () => {
    if (!readyToStart || !displayedPreflight) return;
    setPending('start');
    setError('');
    try {
      const job = await saveSourcesApi.startMigration({
        ...displayedPreflight.request,
        expected_fingerprint: displayedPreflight.result.source_fingerprint,
        expected_target_id: displayedPreflight.result.target_id,
        confirmation: 'MIGRATE PLAYERS',
        ...(displayedPreflight.result.requires_manual_confirmation ? { manual_mode_confirmation: riskConfirmation } : {}),
      });
      setJobID(job.id);
    } catch (nextError) {
      setError(getErrorMessage(nextError));
    } finally {
      setPending('');
    }
  };

  return (
    <section className="pp-card border-sky-200" aria-label={t('saveMigration.playerMigrationWizard')}>
      <div className="pp-card-head">
        <div><h2>{t('saveMigration.deployOrMigrate')}</h2><p>{t('saveMigration.calculateTargetUidsOfflineThen')}</p></div>
        <button type="button" className="icon-button" aria-label={t('saveMigration.closeMigrationWizard')} onClick={onClose}><X size={16} /></button>
      </div>
      <div className="mt-4 grid gap-3 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
        <div className="space-y-3">
          <label className="field-label">{t('saveMigration.1SourceSave')}
            <select value={sourceID} disabled={Boolean(pending)} onChange={(event) => { setSourceID(event.target.value); resetPlayers(); }}>
              {migrationSources.map((source) => <option key={source.id} value={source.id}>{source.name} · {source.kind === 'server' ? t('saveMigration.currentServer') : t('saveMigration.importedSave')}</option>)}
            </select>
          </label>
          <button type="button" className="pp-button wide" disabled={!sourceID || candidates.isFetching || Boolean(pending)} onClick={() => { resetPlayers(); void candidates.refetch(); }}>
            {candidates.isFetching ? <LoaderCircle size={15} className="animate-spin" /> : <Users size={15} />}{t('saveMigration.loadOldPlayers')}
          </button>
          {isImport && <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs font-semibold text-amber-900">{t('saveMigration.deployReplacesWorld')}</p>}
          {candidates.isSuccess && (
            detectedMode && detectedMode !== 'unknown'
              ? <p className="text-xs font-bold text-emerald-800">{t('saveMigration.confirmedUidMode', { mode: detectedMode === 'steam' ? 'Steam' : 'NoSteam' })}</p>
              : <fieldset className="space-y-2" disabled={Boolean(pending)}>
                <legend className="text-xs font-bold text-amber-900">{t('saveMigration.unableToDetectTheTarget')}</legend>
                <p className="text-xs text-slate-600">{t('saveMigration.chooseModeToCompare')}</p>
                <label className="flex items-center gap-2 text-xs font-bold"><input type="radio" name={manualModeGroup} aria-label={t('saveMigration.selectSteamUidManually')} checked={manualMode === 'steam'} onChange={() => { setManualMode('steam'); clearPreview(); }} />Steam UID</label>
                <label className="flex items-center gap-2 text-xs font-bold"><input type="radio" name={manualModeGroup} aria-label={t('saveMigration.selectNosteamUidManually')} checked={manualMode === 'nosteam'} onChange={() => { setManualMode('nosteam'); clearPreview(); }} />NoSteam UID</label>
              </fieldset>
          )}
        </div>

        <div>
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-black text-slate-800">{t('saveMigration.2SelectOldPlayersAnd')}</h3>
            <span className="state-pill">{t('saveMigration.selectedCount', { count: mappings.length })}</span>
          </div>
          {players.length > 0 && <details className="mt-2 rounded-lg border border-slate-200 p-2">
            <summary className="cursor-pointer text-xs font-bold">{t('saveMigration.batchPaste')}</summary>
            <p className="mt-1 text-xs text-slate-600">{t('saveMigration.batchHelp')}</p>
            <textarea aria-label={t('saveMigration.batchPaste')} className="my-2 w-full rounded-md border border-slate-200 px-2 py-1 font-mono text-xs" rows={3} value={batch} disabled={Boolean(pending)} onChange={(event) => setBatch(event.target.value)} />
            <button type="button" className="pp-button" disabled={!batch.trim() || Boolean(pending)} onClick={applyBatch}>{t('saveMigration.applyBatch')}</button>
            {batchNotice && <p role="status" className="mt-1 text-xs">{batchNotice}</p>}
          </details>}
          <div className="mt-3 max-h-80 space-y-2 overflow-auto pr-1">
            {candidates.isSuccess && players.length === 0 && <p className="text-xs text-slate-500">{t('saveMigration.noMigrationPlayers')}</p>}
            {rows.map(({ player, steamID, targetUID, changed, selected }) => {
              const host = player.is_local_host || player.player_uid === localHostUID;
              const badge = !steamIDPattern.test(steamID) ? 'saveMigration.steamIDMissing'
                : !targetUID ? 'saveMigration.uidNotCalculated'
                  : changed ? 'saveMigration.uidChanged' : 'saveMigration.uidUnchanged';
              return (
                <div key={player.player_uid} className={'rounded-lg border p-2 ' + (host ? 'border-amber-300 bg-amber-50' : 'border-slate-200')}>
                  <label className="flex items-center gap-2 text-xs font-bold text-slate-800">
                    <input type="checkbox" checked={selected} disabled={!changed || Boolean(pending)} aria-label={t('saveMigration.selectOldPlayer', { name: player.nickname })} onChange={(event) => {
                      const checked = event.target.checked;
                      clearPreview();
                      setExcluded((current) => {
                        const next = new Set(current);
                        if (checked) next.delete(player.player_uid);
                        else next.add(player.player_uid);
                        return next;
                      });
                    }} />
                    {player.nickname} · Lv.{player.level}
                  </label>
                  {host && <p className="mt-1 text-xs font-bold text-amber-900">{t('saveMigration.localHostHint')}</p>}
                  <p className="mt-1 break-all font-mono text-[11px] text-slate-600">{player.player_uid}{targetUID && changed && ' → ' + targetUID}</p>
                  <span className={'mt-1 block text-xs font-semibold ' + (changed ? 'text-sky-800' : 'text-slate-600')}>{t(badge)}</span>
                  <input
                    aria-label={t('saveMigration.newSteamIdAriaLabel', { name: player.nickname })}
                    className="mt-1 w-full rounded-md border border-slate-200 px-2 py-1 font-mono text-xs"
                    inputMode="numeric"
                    value={steamIDs[player.player_uid] ?? player.steam_id ?? ''}
                    placeholder="SteamID64"
                    disabled={Boolean(pending)}
                    onChange={(event) => updateSteamIDs({ [player.player_uid]: event.target.value })}
                  />
                  {steamIDs[player.player_uid] === undefined && player.steam_id_source && <p className="mt-1 text-[11px] text-slate-600">{
                    t(player.steam_id_source === 'direct' ? 'saveMigration.steamIDFromSave' : player.steam_id_source === 'uid_match' ? 'saveMigration.steamIDFromUID' : 'saveMigration.steamIDFromNickname')
                  }</p>}
                </div>
              );
            })}
          </div>
          {calculation.isError && <button type="button" className="pp-button mt-2" onClick={() => void calculation.refetch()}>{t('saveMigration.retryUIDCalculation')}</button>}
        </div>
      </div>

      <div className="mt-4 border-t border-slate-200 pt-3">
        <button type="button" className="pp-button" disabled={!canPreview} onClick={() => void runPreview(false)}>
          {pending === 'preview' ? <LoaderCircle size={15} className="animate-spin" /> : <ShieldCheck size={15} />}
          {t(directDeploy ? 'saveMigration.previewDirectDeployment' : 'saveMigration.runMigrationPreflight')}
        </button>
        {preview && <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
          <strong className="text-xs text-slate-800">{t(preview.mappings.length ? 'saveMigration.mappingPreview' : 'saveMigration.noUIDChanges')}</strong>
          {preview.mappings.map((mapping) => <div key={mapping.source_uid} className="mt-2 text-xs text-slate-700">
            <strong>{mapping.nickname} · Lv.{mapping.level}</strong>
            <div className="break-all font-mono text-[11px]">{mapping.source_uid} → {mapping.target_uid}</div>
            {mapping.replaceable && <p className="font-semibold text-amber-900">{t('saveMigration.occupiedTarget', {
              name: mapping.conflict_player_name || mapping.target_uid || '',
              level: mapping.conflict_level ?? 0,
            })}</p>}
          </div>)}
          {preview.conflicts.map((conflict, index) => <p key={index} className="mt-2 text-xs font-bold text-rose-700">{conflict}</p>)}
          {hasOccupants && <label className="mt-2 flex items-center gap-2 text-xs font-bold text-amber-900">
            <AlertTriangle size={15} />
            <input type="checkbox" checked={replacementApproved} disabled={Boolean(pending)} onChange={(event) => void runPreview(event.target.checked, preview.target_id)} />
            {t('saveMigration.replaceExistingTargets')}
          </label>}
          {preview.requires_manual_confirmation && <div className="mt-2">
            <ConfirmationPhraseInput phrase={expectedRisk} value={riskConfirmation} onChange={setRiskConfirmation} label={t('saveMigration.highRiskConfirmation')} />
          </div>}
        </div>}
      </div>

      {(error || candidates.isError || calculation.isError) && <div role="alert" className="pp-notice mt-3">{error || getErrorMessage(candidates.error || calculation.error)}</div>}
      {jobID && <div role="status" className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-3 text-xs font-bold text-emerald-800">{t('saveMigration.migrationTaskStarted', { id: jobID })}</div>}
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <button type="button" className="pp-button" onClick={onClose}>{t('saveMigration.doThisLater')}</button>
        <button type="button" className="pp-button accent" disabled={!readyToStart} onClick={() => void startMigration()}>
          {pending === 'start' ? <LoaderCircle size={15} className="animate-spin" /> : <Play size={15} />}
          {t(directDeploy ? 'saveMigration.deployWithoutUIDChanges' : 'saveMigration.startAutomaticMigration')}
        </button>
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
