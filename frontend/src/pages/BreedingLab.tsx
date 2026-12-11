import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Activity, Dna, Egg, FlaskConical, GitBranch, LoaderCircle, Pause, Play, RotateCcw, Search, Sparkles, Square, Timer, Trees } from 'lucide-react';
import { breedingApi, isBreedingWaitAborted, type BreedSessionPrincipal, type BreedingAccess, type BreedingSubmitInput } from '../api/breeding';
import { getErrorMessage } from '../api/client';
import { isJobDone } from '../api/tasks';
import { saveIndexApi } from '../api/saveIndex';
import { JobProgress } from '../components/ui/JobProgress';
import { useDialogs } from '../components/ui/useDialogs';
import { useEventStream } from '../hooks/useEventStream';
import { watchBreedingJob } from '../hooks/watchBreedingJob';
import type { BreedingSolveResult, BreedingTreeNode, Job } from '../types';
import { useI18n, type Translator } from '../i18n';

const defaultSettings: BreedingSubmitInput['settings'] = {
  max_breeding_steps: 6, max_solver_iterations: 20, max_wild_pals: 1,
  max_input_irrelevant_passives: 2, max_bred_irrelevant_passives: 1,
  max_threads: 0, max_gold_cost: 0, use_gender_reversers: false,
};

const defaultGameSettings: BreedingSubmitInput['game_settings'] = {
  breeding_time_seconds: 300, massive_egg_incubation_minutes: 120,
  multiple_breeding_farms: true, multiple_incubators: true,
};

interface BreedingLabProps {
  access?: BreedingAccess;
  principal?: BreedSessionPrincipal | null;
  quickQuery?: string;
  onBalanceChange?: (balance: number) => void;
}

interface QueuedTarget {
  id: string;
  palId: string;
  gender: string;
  required: string[];
  optional: string[];
  ivs: { hp: number; attack: number; defense: number };
}

export const BreedingLab: React.FC<BreedingLabProps> = ({ access = 'admin', principal, quickQuery = '', onBalanceChange }) => {
  const { t, locale } = useI18n();
  const restricted = access === 'session';
  const { prompt } = useDialogs();
  const subject = restricted ? principal?.subject : undefined;
  const catalog = useQuery({ queryKey: ['breeding-catalog', access, subject], queryFn: ({ signal }) => breedingApi.catalog(access, signal), retry: false });
  const { pals, passives: catalogPassives } = useMemo(() => {
    const localizeName = <T extends { name: string; raw_name?: string }>(item: T): T =>
      locale === 'en-US' && item.raw_name ? { ...item, name: item.raw_name } : item;
    return {
      pals: (catalog.data?.pals ?? []).map(localizeName),
      passives: (catalog.data?.passives ?? []).map(localizeName),
    };
  }, [catalog.data, locale]);
  const customContainers = useQuery({ queryKey: ['breeding-custom-containers', access, subject], queryFn: ({ signal }) => breedingApi.customContainers(access, signal), retry: false });
  const presets = useQuery({ queryKey: ['breeding-presets', access, subject], queryFn: ({ signal }) => breedingApi.presets(access, signal), retry: false });
  const saveStatus = useQuery({ queryKey: ['save-index-status'], queryFn: ({ signal }) => saveIndexApi.getStatus(signal), enabled: !restricted });
  const serviceStatus = useQuery({ queryKey: ['breeding-service-status'], queryFn: breedingApi.status, enabled: !restricted, retry: false, refetchInterval: 30_000 });
  const [target, setTarget] = useState('');
  const [targetQueue, setTargetQueue] = useState<QueuedTarget[]>([]);
  const [gender, setGender] = useState('wildcard');
  const [owner, setOwner] = useState('');
  const [selectedContainers, setSelectedContainers] = useState<string[]>([]);
  const [required, setRequired] = useState<string[]>([]);
  const [optional, setOptional] = useState<string[]>([]);
  const [ivs, setIvs] = useState({ hp: 0, attack: 0, defense: 0 });
  const [settings, setSettings] = useState(defaultSettings);
  const [allowSurgery, setAllowSurgery] = useState(false);
  const [gameSettings, setGameSettings] = useState(defaultGameSettings);
  const [job, setJob] = useState<Job | null>(null);
  const [result, setResult] = useState<BreedingSolveResult[]>([]);
  const [resultStale, setResultStale] = useState(false);
  const [selected, setSelected] = useState(0);
  const [error, setError] = useState('');
  const [passiveQuery, setPassiveQuery] = useState('');
  // Aborts the in-flight solve when the lab unmounts, so a late job response
  // can never write state on an unmounted component.
  const solveAbortRef = React.useRef<AbortController | null>(null);
  const controlAbortRef = React.useRef<AbortController | null>(null);
  const jobWatch = React.useRef<ReturnType<typeof watchBreedingJob> | null>(null);

  useEffect(() => () => {
    solveAbortRef.current?.abort();
    solveAbortRef.current = null;
    controlAbortRef.current?.abort();
    controlAbortRef.current = null;
    jobWatch.current = null;
  }, [access, subject]);

  useEffect(() => {
    if (!quickQuery.trim() || target || !catalog.data) return;
    const parts = quickQuery.trim().split(/\s+/);
    const requestedTarget = parts.shift()?.toLowerCase() || '';
    const pal = catalog.data.pals.find((item) => item.id.toLowerCase() === requestedTarget || item.name.toLowerCase() === requestedTarget || item.raw_name?.toLowerCase() === requestedTarget);
    if (!pal) return;
    setTarget(pal.id);
    const requestedPassives = parts
      .map((value) => catalog.data?.passives.find((item) => item.id.toLowerCase() === value.toLowerCase() || item.name.toLowerCase() === value.toLowerCase() || item.raw_name?.toLowerCase() === value.toLowerCase())?.id)
      .filter((value): value is string => Boolean(value))
      .slice(0, 4);
    setRequired(requestedPassives);
  }, [catalog.data, quickQuery, target]);

  const passives = useMemo(() => catalogPassives.filter((passive) => `${passive.name} ${passive.id}`.toLowerCase().includes(passiveQuery.toLowerCase())).slice(0, 80), [catalogPassives, passiveQuery]);
  const mutation = useMutation({
    mutationFn: async () => {
      solveAbortRef.current?.abort();
      const controller = new AbortController();
      solveAbortRef.current = controller;
      const targets = targetQueue.length ? targetQueue : [{ id: 'current', palId: target, gender, required, optional, ivs }];
      const combined: BreedingSolveResult[] = [];
      setResult([]); setResultStale(false); setError('');
      try {
        for (const queued of targets) {
          const submitted = await breedingApi.submit({
            owner_player_uid: restricted ? undefined : owner.trim() || undefined,
            custom_container_ids: selectedContainers,
            target: { pal_id: queued.palId, gender: queued.gender, required_passives: queued.required, optional_passives: queued.optional, iv_hp: queued.ivs.hp, iv_attack: queued.ivs.attack, iv_defense: queued.ivs.defense },
            settings: { ...settings, allowed_surgery_passives: allowSurgery ? queued.required : [] },
            game_settings: gameSettings,
            result_limit: 20,
          }, access, controller.signal);
          const created = submitted.job;
          if (controller.signal.aborted) return null;
          if (restricted) onBalanceChange?.(submitted.balance);
          setJob(created);
          const watch = watchBreedingJob(created, access, controller.signal, setJob);
          jobWatch.current = watch;
          const completed = await watch.promise;
          if (jobWatch.current === watch) jobWatch.current = null;
          if (controller.signal.aborted) return null;
          if (completed.status !== 'success') throw new Error(completed.error || t('breedingLab.breedingSolverFailed'));
          const response = await breedingApi.result(created.id, access, controller.signal);
          if (controller.signal.aborted) return null;
          setResultStale((current) => current || Boolean(response.stale));
          combined.push(...(response.result?.results || []));
          setResult([...combined]);
        }
        return combined;
      } catch (solveError) {
        // An abort means the lab went away, not that the solve failed: keep the
        // error banner clean so it doesn't flash on the way out.
        if (controller.signal.aborted || isBreedingWaitAborted(solveError)) return null;
        throw solveError;
      } finally {
        if (solveAbortRef.current === controller) {
          solveAbortRef.current = null;
          jobWatch.current = null;
        }
      }
    },
    onSuccess: (items) => {
      if (!items) return;
      setResult(items);
      setSelected(0);
    },
    onError: (submitError) => setError(getErrorMessage(submitError)),
  });
  useEventStream({
    access: restricted ? 'breed' : 'admin',
    topics: restricted ? ['breeding'] : ['breeding', 'jobs'],
    enabled: mutation.isPending,
    onRefresh: () => jobWatch.current?.refresh(),
  });

  const togglePassive = (id: string, mode: 'required' | 'optional') => {
    const setter = mode === 'required' ? setRequired : setOptional;
    const current = mode === 'required' ? required : optional;
    setter(current.includes(id) ? current.filter((value) => value !== id) : current.length < 4 ? [...current, id] : current);
  };
  const queueTarget = () => {
    if (!target) return;
    setTargetQueue((current) => [...current, { id: `${target}-${Date.now()}`, palId: target, gender, required: [...required], optional: [...optional], ivs: { ...ivs } }]);
    setTarget(''); setRequired([]); setOptional([]); setIvs({ hp: 0, attack: 0, defense: 0 });
  };
  const applyPreset = (presetId: string) => {
    const config = presets.data?.find((item) => item.id === presetId)?.config;
    if (!config) return;
    if (config.settings && typeof config.settings === 'object') setSettings({ ...defaultSettings, ...(config.settings as Partial<BreedingSubmitInput['settings']>) });
    if (config.game_settings && typeof config.game_settings === 'object') setGameSettings({ ...defaultGameSettings, ...(config.game_settings as Partial<BreedingSubmitInput['game_settings']>) });
    if (Array.isArray(config.custom_container_ids)) setSelectedContainers(config.custom_container_ids.map(String));
    if (typeof config.allow_surgery === 'boolean') setAllowSurgery(config.allow_surgery);
  };
  const savePreset = async () => {
    const name = await prompt({ message: t('breedingLab.presetName') });
    if (!name?.trim()) return;
    try {
      await breedingApi.savePreset(access, name.trim(), { settings, game_settings: gameSettings, custom_container_ids: selectedContainers, allow_surgery: allowSurgery });
      await presets.refetch();
    } catch (reason) {
      setError(getErrorMessage(reason));
    }
  };
  const activeResult = result[selected];
  // `isJobDone` is the single source of truth for terminal states (success and
  // failed, which is where canceled/completed are normalised by mapJobStatus),
  // so a finished or cancelled job never shows as still running.
  const running = Boolean(job && !isJobDone(job));

  const controlJob = async (action: 'pause' | 'resume' | 'cancel') => {
    if (!job || controlAbortRef.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    const watch = jobWatch.current;
    controlAbortRef.current = controller;
    setError('');
    try {
      await breedingApi[action](job.id, access, signal);
      if (signal.aborted) return;
      if (watch) {
        await watch.refresh();
      } else {
        const updated = await breedingApi.job(job.id, access, signal);
        if (!signal.aborted) setJob((current) => current?.id === updated.id ? updated : current);
      }
    } catch (controlError) {
      if (!signal.aborted) setError(getErrorMessage(controlError));
    } finally {
      if (controlAbortRef.current === controller) controlAbortRef.current = null;
    }
  };

  return (
    <div className="page-shell breeding-page">
      <div className="page-titlebar"><div><p className="eyebrow">PalCalc {serviceStatus.data?.upstream_version || 'v1.17.6'}</p><h1>{t('breedingLab.title')}</h1><p>{restricted ? t('breedingLab.onlyPalsOwnedByYour') : t('breedingLab.findTheBestBreedingRoutes')}</p></div><span className={`state-pill ${restricted || (saveStatus.data?.state === 'ready' && serviceStatus.data?.available) ? 'ok' : 'warn'}`}>{restricted ? t('breedingLab.linkedTo', { name: principal?.nickname || principal?.player_uid || '-' }) : serviceStatus.data?.available ? t('breedingLab.palcalcAvailable') : t('breedingLab.palcalcUnavailable')}</span></div>
      <section className="status-strip breeding-status"><Metric icon={<DatabaseIcon />} label={restricted ? t('breedingLab.linkedCharacter') : t('breedingLab.availablePals')} value={restricted ? (principal?.nickname || '-') : (saveStatus.data?.counts.pals || 0)} /><Metric icon={<Dna size={16} />} label={t('breedingLab.database')} value={catalog.data?.version || serviceStatus.data?.database_version || '-'} /><Metric icon={<Activity size={16} />} label={t('breedingLab.solverService')} value={restricted ? t('breedingLab.restrictedSession') : serviceStatus.data?.available ? t('breedingLab.latency', { latency: serviceStatus.data.latency_ms }) : t('breedingLab.offline')} /><Metric icon={<Timer size={16} />} label={t('breedingLab.job')} value={jobStatusLabel(t, job?.status)} /><Metric icon={<Sparkles size={16} />} label={restricted ? t('breedingLab.points') : t('breedingLab.results')} value={restricted ? (principal?.balance ?? '-') : result.length} /></section>
      {!restricted && serviceStatus.data && !serviceStatus.data.available && <div className="pp-notice warn">{t('breedingLab.unavailablePrefix', { reason: serviceStatus.data.last_error || t('breedingLab.checkService') })}</div>}
      {error && <div className="pp-notice danger">{error}</div>}

      <div className="breeding-workspace">
        <section className="pp-card target-panel">
          <div className="pp-card-head"><div><h2>{t('breedingLab.targetsAndSources')}</h2><p>{t('breedingLab.createASolverTarget')}</p></div><FlaskConical size={18} /></div>
          <div className="target-queue"><div><strong>{t('breedingLab.targetQueue')}</strong><span>{t('breedingLab.targetCount', { count: targetQueue.length || 1 })}</span></div>{targetQueue.length > 0 ? targetQueue.map((queued, index) => <article key={queued.id}><span>{index + 1}</span><div><strong>{pals.find((pal) => pal.id === queued.palId)?.name || queued.palId}</strong><small>{queued.required.length ? queued.required.map((id) => catalogPassives.find((passive) => passive.id === id)?.name || id).join(' · ') : t('breedingLab.noRequiredTraits')}</small></div><button type="button" aria-label={t('breedingLab.removeTarget', { number: index + 1 })} onClick={() => setTargetQueue((current) => current.filter((item) => item.id !== queued.id))}>×</button></article>) : <p>{t('breedingLab.theCurrentSettingsDefineOne')}</p>}</div>
          <label className="field-label">{t('breedingLab.targetPal')}<select value={target} onChange={(event) => setTarget(event.target.value)}><option value="">{t('breedingLab.selectAPal')}</option>{pals.map((pal) => <option key={pal.id} value={pal.id}>{pal.name} · {pal.id}</option>)}</select></label>
          <label className="field-label">{t('breedingLab.targetGender')}<select value={gender} onChange={(event) => setGender(event.target.value)}><option value="wildcard">{t('breedingLab.any')}</option><option value="male">{t('breedingLab.male')}</option><option value="female">{t('breedingLab.female')}</option></select></label>
          {!restricted && <label className="field-label">{t('breedingLab.restrictToPlayerUid')}<input value={owner} onChange={(event) => setOwner(event.target.value)} placeholder={t('breedingLab.leaveEmptyToUseAll')} /></label>}
          {(customContainers.data?.length || 0) > 0 && <fieldset className="custom-container-picker"><legend>{t('breedingLab.customPalContainers')}</legend>{customContainers.data?.map((container) => <label key={container.id}><input type="checkbox" checked={selectedContainers.includes(container.id)} onChange={() => setSelectedContainers((current) => current.includes(container.id) ? current.filter((id) => id !== container.id) : [...current, container.id])} /><span>{container.name}</span><small>{t('breedingLab.palCount', { count: container.pals.length })}</small></label>)}</fieldset>}
          <div className="iv-grid">{(['hp', 'attack', 'defense'] as const).map((key) => <label key={key}><span>{key === 'hp' ? t('breedingLab.hpIv') : key === 'attack' ? t('breedingLab.attackIv') : t('breedingLab.defenseIv')}</span><input type="number" min={0} max={100} value={ivs[key]} onChange={(event) => setIvs({ ...ivs, [key]: Number(event.target.value) })} /></label>)}</div>
          <button type="button" className="pp-button wide" disabled={!target} onClick={queueTarget}>{t('breedingLab.addToTargetQueue')}</button>
        </section>

        <section className="pp-card passives-panel">
          <div className="pp-card-head"><div><h2>{t('breedingLab.targetTraits')}</h2><p>{t('breedingLab.requiredTraitsMustAllBe')}</p></div><Search size={18} /></div>
          <input className="panel-search" value={passiveQuery} onChange={(event) => setPassiveQuery(event.target.value)} placeholder={t('breedingLab.searchPassiveTraits')} />
          <div className="selected-passives"><PassiveGroup title={t('breedingLab.required')} ids={required} catalog={catalogPassives} onRemove={(id) => togglePassive(id, 'required')} /><PassiveGroup title={t('breedingLab.optional')} ids={optional} catalog={catalogPassives} onRemove={(id) => togglePassive(id, 'optional')} /></div>
          <div className="passive-list">{passives.map((passive) => <div key={passive.id} className="passive-row"><span><strong>{passive.name}</strong><small>{passive.id}</small></span><button type="button" className={required.includes(passive.id) ? 'on' : ''} onClick={() => togglePassive(passive.id, 'required')}>{t('breedingLab.required')}</button><button type="button" className={optional.includes(passive.id) ? 'on optional' : ''} onClick={() => togglePassive(passive.id, 'optional')}>{t('breedingLab.optional')}</button></div>)}</div>
        </section>

        <section className="pp-card settings-panel">
          <div className="pp-card-head"><div><h2>{t('breedingLab.advancedSettings')}</h2><p>{t('breedingLab.adjustSearchLimitsAndGame')}</p></div><Trees size={18} /></div>
          <div className="preset-controls"><select aria-label={t('breedingLab.breedingSettingsPreset')} defaultValue="" onChange={(event) => applyPreset(event.target.value)}><option value="">{t('breedingLab.selectASettingsPreset')}</option>{presets.data?.map((preset) => <option key={preset.id} value={preset.id}>{preset.name}</option>)}</select><button type="button" className="pp-button" onClick={() => void savePreset()}>{t('breedingLab.savePreset')}</button></div>
          <NumberSetting label={t('breedingLab.maximumBreedingSteps')} value={settings.max_breeding_steps} onChange={(value) => setSettings({ ...settings, max_breeding_steps: value })} />
          <NumberSetting label={t('breedingLab.maximumSolverIterations')} value={settings.max_solver_iterations} onChange={(value) => setSettings({ ...settings, max_solver_iterations: value })} />
          <NumberSetting label={t('breedingLab.maximumWildPals')} value={settings.max_wild_pals} onChange={(value) => setSettings({ ...settings, max_wild_pals: value })} />
          <NumberSetting label={t('breedingLab.unrelatedStartingTraits')} value={settings.max_input_irrelevant_passives} onChange={(value) => setSettings({ ...settings, max_input_irrelevant_passives: value })} />
          <NumberSetting label={t('breedingLab.unrelatedOffspringTraits')} value={settings.max_bred_irrelevant_passives} onChange={(value) => setSettings({ ...settings, max_bred_irrelevant_passives: value })} />
          <NumberSetting label={t('breedingLab.solverThreads0ForAutomatic')} value={settings.max_threads} onChange={(value) => setSettings({ ...settings, max_threads: value })} />
          <NumberSetting label={t('breedingLab.maximumSurgeryCostGold')} value={settings.max_gold_cost} onChange={(value) => setSettings({ ...settings, max_gold_cost: value })} />
          <label className="toggle-setting"><span><strong>{t('breedingLab.allowSurgeryForRequiredTraits')}</strong><small>{t('breedingLab.surgeryCanOnlyBeUsed')}</small></span><input type="checkbox" checked={allowSurgery} onChange={(event) => setAllowSurgery(event.target.checked)} /></label>
          <label className="toggle-setting"><span><strong>{t('breedingLab.allowGenderReversal')}</strong><small>{t('breedingLab.useThePalcalcGenderReversal')}</small></span><input type="checkbox" checked={settings.use_gender_reversers} onChange={(event) => setSettings({ ...settings, use_gender_reversers: event.target.checked })} /></label>
          <NumberSetting label={t('breedingLab.breedingTimeSeconds')} value={gameSettings.breeding_time_seconds} onChange={(value) => setGameSettings({ ...gameSettings, breeding_time_seconds: value })} />
          <NumberSetting label={t('breedingLab.hugeEggIncubationMinutes')} value={gameSettings.massive_egg_incubation_minutes} onChange={(value) => setGameSettings({ ...gameSettings, massive_egg_incubation_minutes: value })} />
          <label className="toggle-setting"><span><strong>{t('breedingLab.multipleBreedingFarms')}</strong><small>{t('breedingLab.allowRouteStagesToBreed')}</small></span><input type="checkbox" checked={gameSettings.multiple_breeding_farms} onChange={(event) => setGameSettings({ ...gameSettings, multiple_breeding_farms: event.target.checked })} /></label>
          <label className="toggle-setting"><span><strong>{t('breedingLab.multipleIncubators')}</strong><small>{t('breedingLab.allowMultipleEggsToIncubate')}</small></span><input type="checkbox" checked={gameSettings.multiple_incubators} onChange={(event) => setGameSettings({ ...gameSettings, multiple_incubators: event.target.checked })} /></label>
          <button type="button" className="pp-button accent wide solve-button" disabled={(!target && !targetQueue.length) || mutation.isPending || (!restricted && (saveStatus.data?.state !== 'ready' || serviceStatus.data?.available === false))} onClick={() => mutation.mutate()}>{mutation.isPending ? <LoaderCircle className="animate-spin" size={16} /> : <Play size={16} />}{t('breedingLab.startCalculation')}{targetQueue.length > 1 ? t('breedingLab.multiTargetSuffix', { count: targetQueue.length, cost: restricted ? t('breedingLab.pointsCost', { count: targetQueue.length }) : '' }) : restricted ? t('breedingLab.onePointSuffix') : ''}</button>
          {job && <JobProgress job={job} variant="compact" message={job.message?.trim() || jobStatusLabel(t, job.status)}>{running && <div className="job-actions"><button type="button" onClick={() => void controlJob('pause')}><Pause size={14} />{t('breedingLab.pause')}</button><button type="button" onClick={() => void controlJob('resume')}><RotateCcw size={14} />{t('breedingLab.resume')}</button><button type="button" onClick={() => void controlJob('cancel')}><Square size={14} />{t('breedingLab.cancel')}</button></div>}</JobProgress>}
        </section>
      </div>

      <section className="pp-card result-card">
        <div className="pp-card-head"><div><h2>{t('breedingLab.candidateRoutes')}</h2><p>{result.length ? t('breedingLab.resultsSummary', { count: result.length }) : t('breedingLab.breedingTreesAppearHereAfter')}</p></div><GitBranch size={18} /></div>
        {resultStale && <div className="pp-notice warn">{t('breedingLab.theCurrentSaveHasChanged')}</div>}
        {result.length > 0 ? <div className="result-layout"><div className="result-list">{result.map((item, index) => <button type="button" key={`${item.pal_id}-${index}`} className={selected === index ? 'active' : ''} onClick={() => setSelected(index)}><strong>{item.pal_name}</strong><span><Egg size={13} />{t('breedingLab.eggs', { eggs: item.eggs, steps: item.breeding_steps })}</span><small>{formatDuration(t, item.effort_seconds)}</small></button>)}</div><div className="tree-scroll">{activeResult && <TreeNode node={activeResult.tree} depth={0} />}</div></div> : <div className="empty-panel"><Dna size={30} /><strong>{t('breedingLab.noBreedingResultsYet')}</strong><span>{t('breedingLab.selectATargetPalAnd')}</span></div>}
      </section>
    </div>
  );
};

const DatabaseIcon = () => <Dna size={16} />;
const Metric: React.FC<{ icon: React.ReactNode; label: string; value: React.ReactNode }> = ({ icon, label, value }) => <div className="metric"><span className="metric-label">{icon}{label}</span><strong>{value}</strong></div>;
const NumberSetting: React.FC<{ label: string; value: number; onChange: (value: number) => void }> = ({ label, value, onChange }) => <label className="number-setting"><span>{label}</span><input type="number" min={0} max={999999} value={value} onChange={(event) => onChange(Number(event.target.value))} /></label>;
const PassiveGroup: React.FC<{ title: string; ids: string[]; catalog: Array<{ id: string; name: string }>; onRemove: (id: string) => void }> = ({ title, ids, catalog, onRemove }) => {
  const { t } = useI18n();
  return (
    <div><span>{title}</span><div>{ids.length ? ids.map((id) => <button type="button" key={id} onClick={() => onRemove(id)}>{catalog.find((item) => item.id === id)?.name || id} ×</button>) : <small>{t('breedingLab.noneSelected')}</small>}</div></div>
  );
};
const formatDuration = (t: Translator, seconds: number) => { const hours = Math.floor(seconds / 3600); const minutes = Math.ceil((seconds % 3600) / 60); return hours ? t('breedingLab.hoursAndMinutes', { hours, minutes }) : t('breedingLab.minutes', { minutes }); };

const TreeNode: React.FC<{ node: BreedingTreeNode; depth: number }> = ({ node, depth }) => {
  const { t } = useI18n();
  return (
    <div className={`tree-branch depth-${Math.min(depth, 4)}`}><article className={`tree-node ${node.type}`}><div><span className="node-type">{node.type === 'owned' ? t('breedingLab.owned') : node.type === 'wild' ? t('breedingLab.wild') : node.type === 'surgery' ? t('breedingLab.surgery') : node.type === 'bred' ? t('breedingLab.bred') : t('breedingLab.combination')}</span><strong>{node.pal_name || node.pal_id}</strong><small>{genderLabel(t, node.gender)} · {locationTypeLabel(t, node.location_type)}</small></div><div className="node-meta"><span>{node.passives.length ? node.passives.join(' · ') : t('breedingLab.noTargetTraits')}</span>{node.eggs != null && <span>{t('breedingLab.eggs2', { count: node.eggs })}</span>}{node.probability != null && <span>{(node.probability * 100).toFixed(1)}%</span>}</div></article>{node.children && <div className="tree-children">{node.children.map((child, index) => <TreeNode key={`${child.type}-${child.pal_id}-${index}`} node={child} depth={depth + 1} />)}</div>}</div>
  );
};

const jobStatusLabel = (t: Translator, status?: string) => ({
  queued: t('breedingLab.queued'), running: t('breedingLab.calculating'), paused: t('breedingLab.paused'), completed: t('breedingLab.completed'), success: t('breedingLab.completed'), failed: t('breedingLab.failed'), canceled: t('breedingLab.canceled'), idle: t('breedingLab.idle'),
}[String(status || 'idle').toLowerCase()] || status || t('breedingLab.idle'));

const genderLabel = (t: Translator, gender?: string) => ({ male: t('breedingLab.male'), female: t('breedingLab.female'), wildcard: t('breedingLab.any'), unknown: t('breedingLab.unknown') }[String(gender || '').toLowerCase()] || gender || t('breedingLab.unknown'));

const locationTypeLabel = (t: Translator, location?: string) => ({
  palbox: t('breedingLab.palbox'), party: t('breedingLab.party'), base: t('breedingLab.base'), worker: t('breedingLab.baseWorker'), custom: t('breedingLab.customContainer'), wild: t('breedingLab.caughtInTheWild'), route: t('breedingLab.routeNode'),
}[String(location || '').toLowerCase()] || location || t('breedingLab.routeNode'));
