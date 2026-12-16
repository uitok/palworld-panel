import React, { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Braces,
  Clock3,
  FileCode2,
  FolderCog,
  ExternalLink,
  LoaderCircle,
  MapPinned,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { ApiError, apiClient, getErrorMessage, handleRequest } from '../../api/client';
import { modConfigurationsApi } from '../../api/modConfigurations';
import { securityApi } from '../../api/security';
import type {
  LocalModFinding,
  ModConfigBackup,
  ModConfigDocument,
  ModConfigFile,
  ModConfigurationAdapter,
  ModConfigurationField,
  ModItem,
} from '../../types';
import { useI18n, type TranslationKey } from '../../i18n';
import { formatBytes } from '../../utils/format';
import { useDialogs } from '../ui/useDialogs';

const PalZonesEditorWorkspace = lazy(() => import('./palzones/PalZonesEditorWorkspace'));

interface Props {
  mods: ModItem[];
  localFindings: LocalModFinding[];
  canWrite: boolean;
  canReloadPalDefender: boolean;
}

type Selection =
  | { kind: 'adapter'; id: string; name: string }
  | { kind: 'mod'; id: string; name: string };

type AdapterCategory = 'all' | 'discovered' | 'specialized';
type EditorMode = 'form' | 'raw';
type ValueField = ModConfigurationField & { start: number; end: number };
type FormEdit = { value: string | boolean; literal: string | null };
type FormDraft = { source: string; fields: ValueField[]; edits: Record<number, FormEdit> };

const adapterCategories: Record<AdapterCategory, TranslationKey> = {
  all: 'modConfig.categoryAll',
  discovered: 'modConfig.categoryDiscovered',
  specialized: 'modConfig.categorySpecialized',
};
const isDiscoveredAdapter = (id: string) => id.startsWith('mod:');
const assetStatus = 'Pure Pak asset mod; no external config files';
const formFormats = new Set(['json', 'jsonc', 'ini', 'cfg', 'toml', 'yaml', 'yml', 'lua']);

const adapterTranslations: Record<string, { name: TranslationKey; description: TranslationKey }> = {
  paldefender: { name: 'modAdapter.paldefender.name', description: 'modAdapter.paldefender.description' },
  ue4ss: { name: 'modAdapter.ue4ss.name', description: 'modAdapter.ue4ss.description' },
  palschema: { name: 'modAdapter.palschema.name', description: 'modAdapter.palschema.description' },
  'extended-base-range': { name: 'modAdapter.extended-base-range.name', description: 'modAdapter.extended-base-range.description' },
  'quality-of-life': { name: 'modAdapter.quality-of-life.name', description: 'modAdapter.quality-of-life.description' },
};

export const ModConfigWorkspace: React.FC<Props> = ({ mods, localFindings, canWrite, canReloadPalDefender }) => {
  const { locale, t } = useI18n();
  const { confirm } = useDialogs();
  const [adapters, setAdapters] = useState<ModConfigurationAdapter[]>([]);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [files, setFiles] = useState<ModConfigFile[]>([]);
  const [fileSelection, setFileSelection] = useState<{ owner: Selection; file: ModConfigFile } | null>(null);
  const selectedFile = fileSelection?.owner === selection ? fileSelection.file : null;
  const [document, setDocument] = useState<ModConfigDocument | null>(null);
  const [content, setContent] = useState('');
  const [backups, setBackups] = useState<ModConfigBackup[]>([]);
  const [search, setSearch] = useState('');
  const [modSearch, setModSearch] = useState('');
  const [category, setCategory] = useState<AdapterCategory>('all');
  const [mode, setMode] = useState<EditorMode>('raw');
  const [formDraft, setFormDraft] = useState<FormDraft | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const modOptions = useMemo(() => {
    const seen = new Set<string>();
    const hasAdapter = (name: string, workshopID?: string) => adapters.some((item) => item.installed
      && ((workshopID && item.workshop_id === workshopID) || item.name.toLowerCase() === name.toLowerCase()));
    const values: Array<{ id: string; name: string; detail: string }> = [];
    for (const mod of mods) {
      seen.add(mod.id);
      if (hasAdapter(mod.name, mod.workshop_id)) continue;
      values.push({ id: mod.id, name: mod.name, detail: mod.workshop_id || mod.package_name || mod.id });
    }
    for (const finding of localFindings) {
      if (seen.has(finding.id) || hasAdapter(finding.name)) continue;
      values.push({ id: finding.id, name: finding.name, detail: `${finding.source} · ${t('modConfig.localDetected')}` });
    }
    return values.sort((left, right) => left.name.localeCompare(right.name, locale));
  }, [adapters, localFindings, locale, mods, t]);

  const filteredAdapters = useMemo(() => {
    const keyword = modSearch.trim().toLowerCase();
    return adapters.filter((adapter) => {
      const discovered = isDiscoveredAdapter(adapter.id);
      if (category !== 'all' && discovered !== (category === 'discovered')) return false;
      const translation = adapterTranslations[adapter.id];
      return [adapter.name, translation && t(translation.name), adapter.id, adapter.workshop_id]
        .some((part) => part?.toLowerCase().includes(keyword));
    });
  }, [adapters, category, modSearch, t]);

  const selectedAdapter = selection?.kind === 'adapter'
    ? adapters.find((item) => item.id === selection.id)
    : undefined;

  // Read inside effects without making `adapters` a dependency. Actions like as
  // initialize/enable replace the adapter list; if the selection effect below
  // depended on it, that update would re-run the effect and wipe the notice or
  // error the action had just displayed.
  const adaptersRef = React.useRef(adapters);
  useEffect(() => { adaptersRef.current = adapters; }, [adapters]);

  // Monotonic request sequence: a response may only write state if no newer
  // selection request has been issued since, so a slow response for a previous
  // selection can never overwrite the files of the current one.
  const filesRequestRef = React.useRef(0);
  const openedByAction = React.useRef<{ adapter: string; file: string } | null>(null);
  useEffect(() => () => { filesRequestRef.current += 1; }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    modConfigurationsApi.listAdapters()
      .then((items) => {
        if (!active) return;
        setAdapters(items);
        const first = items.find((item) => item.available && (item.files.length > 0 || item.actions?.some((action) => action.available)))
          || items.find((item) => item.available || item.installed);
        const translation = first && adapterTranslations[first.id];
        if (first) setSelection({ kind: 'adapter', id: first.id, name: translation ? t(translation.name) : first.name });
      })
      .catch((reason) => active && setError(getErrorMessage(reason)))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  // The adapter inventory is loaded once per workspace mount.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const requestId = filesRequestRef.current += 1;
    if (!selection) {
      setFiles([]);
      setFileSelection(null);
      setDocument(null);
      return;
    }
    setError(null);
    setNotice(null);
    setDocument(null);
    setContent('');
    setFormDraft(null);
    setBackups([]);
    setSearch('');
    openedByAction.current = null;
    if (selection.kind === 'adapter') {
      const adapter = adaptersRef.current.find((item) => item.id === selection.id);
      const nextFiles = adapter?.files || [];
      setLoading(false);
      setFiles(nextFiles);
      setFileSelection(nextFiles[0] ? { owner: selection, file: nextFiles[0] } : null);
      return;
    }
    setLoading(true);
    setFiles([]);
    setFileSelection(null);
    modConfigurationsApi.listFiles(selection.id)
      .then((items) => {
        if (filesRequestRef.current !== requestId) return;
        setFiles(items);
        setFileSelection(items[0] ? { owner: selection, file: items[0] } : null);
      })
      .catch((reason) => {
        if (filesRequestRef.current !== requestId) return;
        setError(getErrorMessage(reason));
      })
      .finally(() => {
        if (filesRequestRef.current !== requestId) return;
        setLoading(false);
      });
    // `selection` is the only trigger by design; adapters are read via ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection]);

  useEffect(() => {
    if (!selection || !selectedFile) return;
    const action = openedByAction.current;
    if (selection.kind === 'adapter' && action?.adapter === selection.id && action.file === selectedFile.id) {
      openedByAction.current = null;
      return;
    }
    let active = true;
    setLoading(true);
    setDocument(null);
    setFormDraft(null);
    setBackups([]);
    setError(null);
    const request = selection.kind === 'adapter'
      ? modConfigurationsApi.getAdapter(selection.id, selectedFile.id)
      : modConfigurationsApi.getFile(selection.id, selectedFile.id);
    request.then((next) => {
      if (!active) return;
      setDocument(next);
      setContent(next.content);
      setFormDraft(null);
      setBackups([]);
      setMode(canWrite && next.fields?.length ? 'form' : 'raw');
      return (selection.kind === 'adapter'
        ? modConfigurationsApi.listAdapterBackups(selection.id, selectedFile.id)
        : modConfigurationsApi.listFileBackups(selection.id, selectedFile.id));
    }).then((items) => {
      if (active && items) setBackups(items);
    }).catch((reason) => active && setError(getErrorMessage(reason)))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [canWrite, selectedFile, selection]);

  const canShowForm = Boolean(document?.fields?.length || (document && canWrite && !document.file.executable
    && formFormats.has(document.format) && content !== document.content));

  useEffect(() => {
    if (mode !== 'form' || !canWrite || formDraft || !document || !canShowForm || selectedAdapter?.id === 'palzones') return;
    let active = true;
    handleRequest<ValueField[]>(
      () => apiClient.post('/mods/configurations/preview', { format: document.format, content }),
      [],
      { quiet: true, fallbackOnError: false },
    ).then((fields) => {
      if (!active) return;
      if (fields.length === 0) {
        setMode('raw');
        setError(t('modConfig.formUnavailable'));
        return;
      }
      setFormDraft({ source: content, fields, edits: {} });
    }).catch((reason) => {
      if (!active) return;
      setMode('raw');
      setError(getErrorMessage(reason));
    });
    return () => { active = false; };
  }, [canShowForm, canWrite, content, document, formDraft, mode, selectedAdapter?.id, t]);

  const filteredFiles = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    if (!keyword) return files;
    return files.filter((file) => file.path.toLowerCase().includes(keyword));
  }, [files, search]);

  const diff = useMemo(() => document && content !== document.content
    ? buildLineDiff(document.content, content)
    : [], [content, document]);

  const invalidField = Boolean(formDraft && Object.values(formDraft.edits).some((edit) => edit.literal === null));
  const visibleFields = formDraft?.fields ?? (canWrite ? undefined : document?.fields);
  const changeRawContent = (text: string) => {
    setFormDraft(null);
    setContent(text);
  };

  const runAdapterAction = async (action: 'initialize' | 'enable') => {
    if (!selection || !selectedAdapter || !canWrite) return;
    setSaving(true);
    setError(null);
    try {
      const result = await modConfigurationsApi.runAction(selectedAdapter.id, action);
      setAdapters((current) => current.map((item) => item.id === result.adapter.id ? result.adapter : item));
      if (result.document) {
        openedByAction.current = { adapter: result.adapter.id, file: result.document.file.id };
        setFiles(result.adapter.files);
        setFileSelection({ owner: selection, file: result.document.file });
        setDocument(result.document);
        setContent(result.document.content);
        setFormDraft(null);
        setBackups([]);
        setMode(result.document.fields?.length ? 'form' : 'raw');
      }
      setNotice(result.restart_required ? t('modsComponents.configRestartRequired') : t('modsComponents.configUnchanged'));
    } catch (reason) {
      setError(getErrorMessage(reason));
    } finally {
      setSaving(false);
    }
  };

  const saveContent = async (nextContent: string) => {
    if (!selection || !document || !canWrite || (mode === 'form' && invalidField)) return;
    const requestSave = (executable: boolean) => selection.kind === 'adapter'
      ? modConfigurationsApi.saveAdapter(selection.id, document.file.id, nextContent, document.file.revision, executable)
      : modConfigurationsApi.saveFile(selection.id, document.file.id, nextContent, document.file.revision, executable);

    const executable = document.file.executable;
    if (executable && !await confirm({ message: t('modConfig.luaConfirm') })) return;
    setSaving(true);
    setError(null);
    try {
      let next: ModConfigDocument;
      try {
        next = await requestSave(executable);
      } catch (reason) {
        if (executable || !(reason instanceof ApiError) || reason.code !== 'executable_confirmation_required') throw reason;
        if (!await confirm({ message: t('modConfig.luaConfirm') })) return;
        next = await requestSave(true);
      }
      setDocument(next);
      setContent(next.content);
      setFormDraft(null);
      if (!next.fields?.length) setMode('raw');
      const adapter = selection.kind === 'adapter' ? adapters.find((item) => item.id === selection.id) : undefined;
      setNotice(adapter?.reload_behavior === 'online_reload' ? t('modConfig.savedReload') : t('modConfig.savedRestart'));
      setBackups(selection.kind === 'adapter'
        ? await modConfigurationsApi.listAdapterBackups(selection.id, next.file.id)
        : await modConfigurationsApi.listFileBackups(selection.id, next.file.id));
    } catch (reason) {
      setError(getErrorMessage(reason));
    } finally {
      setSaving(false);
    }
  };

  const restore = async (backup: ModConfigBackup) => {
    if (!selection || !document || !canWrite || !await confirm({ message: t('modConfig.restoreConfirm') })) return;
    setSaving(true);
    setError(null);
    try {
      const next = selection.kind === 'adapter'
        ? await modConfigurationsApi.restoreAdapter(selection.id, document.file.id, backup.id, document.file.revision)
        : await modConfigurationsApi.restoreFile(selection.id, document.file.id, backup.id, document.file.revision);
      setDocument(next);
      setContent(next.content);
      setFormDraft(null);
      if (!next.fields?.length) setMode('raw');
      setNotice(t('modConfig.restored'));
    } catch (reason) {
      setError(getErrorMessage(reason));
    } finally {
      setSaving(false);
    }
  };

  const reloadPalDefender = async () => {
    setSaving(true);
    setError(null);
    try {
      const result = await securityApi.reloadConfig();
      setNotice(result.reloaded ? t('modConfig.reloadSuccess') : t('modConfig.reloadUnknown'));
    } catch (reason) {
      setError(getErrorMessage(reason));
    } finally {
      setSaving(false);
    }
  };

  const updateField = (field: ValueField, index: number, value: string | boolean) => {
    if (!document || !formDraft) return;
    const edits = { ...formDraft.edits };
    const originalValue = field.type === 'boolean' ? Boolean(field.value) : String(field.value ?? '');
    if (originalValue === value) {
      delete edits[index];
    } else {
      const original = formDraft.source.slice(field.start, field.end);
      edits[index] = { value, literal: encodeFieldValue(document.format, field, original, value) };
    }
    const draft = { ...formDraft, edits };
    setFormDraft(draft);
    setContent(applyFieldUpdates(draft));
  };

  const selectedDetail = selectedAdapter?.status_detail === assetStatus
    ? t('modConfig.assetOnly')
    : selectedAdapter?.status_detail;

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="border-b border-slate-100 bg-gradient-to-r from-slate-950 via-slate-900 to-sky-950 px-5 py-5 text-white sm:px-7">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-sm font-black"><FolderCog size={18} className="text-sky-300" />{t('modConfig.title')}</div>
            <p className="mt-1 text-xs text-slate-300">{t('modConfig.description')}</p>
          </div>
          <div className="flex items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 text-[11px] font-bold text-slate-200">
            <ShieldCheck size={13} className="text-emerald-300" />{t('modConfig.safety')}
          </div>
        </div>
      </div>

      <div className="grid min-h-[620px] lg:grid-cols-[280px_1fr]">
        <aside className="border-b border-slate-200 bg-slate-50/80 p-4 lg:border-b-0 lg:border-r">
          <label className="relative block">
            <Search size={13} className="absolute left-3 top-2.5 text-slate-400" />
            <input type="search" aria-label={t('modConfig.searchMods')} value={modSearch} onChange={(event) => setModSearch(event.target.value)} placeholder={t('modConfig.searchMods')} className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-8 pr-3 text-xs outline-none focus:border-sky-400" />
          </label>
          <div role="group" aria-label={t('modConfig.categoryLabel')} className="my-3 flex flex-wrap gap-1">
            {(Object.entries(adapterCategories) as Array<[AdapterCategory, TranslationKey]>).map(([id, label]) => (
              <button key={id} type="button" aria-pressed={category === id} onClick={() => setCategory(id)}
                className={`rounded-md px-2 py-1.5 text-[10px] font-bold ${category === id ? 'bg-sky-100 text-sky-800' : 'text-slate-500 hover:bg-slate-200'}`}>
                {t(label)}
              </button>
            ))}
          </div>
          <div className="max-h-[360px] space-y-2 overflow-y-auto pr-0.5">
            {filteredAdapters.map((adapter) => {
              const translated = adapterTranslations[adapter.id];
              const adapterName = translated ? t(translated.name) : adapter.name;
              const adapterDescription = translated ? t(translated.description) : adapter.description;
              const installed = adapter.available || adapter.installed;
              const active = selection?.kind === 'adapter' && selection.id === adapter.id;
              return (
                <button
                  key={adapter.id}
                  type="button"
                  aria-pressed={active}
                  disabled={saving || !installed}
                  onClick={() => setSelection({ kind: 'adapter', id: adapter.id, name: adapterName })}
                  className={`w-full rounded-xl border p-3 text-left transition ${active ? 'border-sky-300 bg-sky-50 shadow-sm' : 'border-slate-200 bg-white hover:border-slate-300'} disabled:cursor-not-allowed disabled:opacity-45`}
                >
                  <div className="flex items-center justify-between gap-2"><span className="text-xs font-black text-slate-800">{adapterName}</span><Braces size={14} className="shrink-0 text-sky-500" /></div>
                  {adapterDescription && <p className="mt-1 line-clamp-2 text-[10px] leading-4 text-slate-500">{adapterDescription}</p>}
                  <p className="mt-2 text-[10px] font-bold text-slate-500">{installed ? t('modConfig.files', { count: adapter.files.length }) : t('modConfig.notDetected')}</p>
                </button>
              );
            })}
            {!loading && filteredAdapters.length === 0 && <p className="px-1 py-2 text-xs text-slate-500">{t('modConfig.noMatchingMods')}</p>}
          </div>

          {category === 'all' && modOptions.length > 0 && (
            <div className="mt-4">
              <label htmlFor="mod-config-legacy-select" className="mb-2 block text-[10px] font-bold text-slate-500">{t('modConfig.otherMods')}</label>
              <select
                id="mod-config-legacy-select"
                aria-label={t('modConfig.selectMod')}
                disabled={saving}
                value={selection?.kind === 'mod' ? selection.id : ''}
                onChange={(event) => {
                  const target = modOptions.find((item) => item.id === event.target.value);
                  if (target) setSelection({ kind: 'mod', id: target.id, name: target.name });
                }}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-bold text-slate-700 outline-none focus:border-sky-400"
              >
                <option value="">{t('modConfig.selectModPlaceholder')}</option>
                {modOptions.map((mod) => <option key={mod.id} value={mod.id}>{mod.name} · {mod.detail}</option>)}
              </select>
            </div>
          )}

          {files.length > 0 && (
            <div className="mt-4">
              <label className="relative block">
                <Search size={13} className="absolute left-3 top-2.5 text-slate-400" />
                <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t('modConfig.searchFiles')} className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-8 pr-3 text-xs outline-none focus:border-sky-400" />
              </label>
              <div className="mt-2 max-h-64 space-y-1 overflow-y-auto">
                {filteredFiles.map((file) => (
                  <button key={file.id} type="button" disabled={saving} onClick={() => { if (selection) setFileSelection({ owner: selection, file }); }} className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[11px] font-bold ${selectedFile?.id === file.id ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
                    <FileCode2 size={13} className={file.executable ? 'text-amber-400' : 'text-sky-500'} />
                    <span className="min-w-0 truncate">{file.path}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </aside>

        <main className="min-w-0 p-4 sm:p-6">
          {error && <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700">{error}</div>}
          {notice && <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-700">{notice}</div>}
          {loading && <div className="flex h-64 items-center justify-center gap-2 text-xs font-bold text-slate-400"><LoaderCircle size={16} className="animate-spin" />{t('modConfig.reading')}</div>}
          {!loading && selection && files.length === 0 && selectedAdapter?.id === 'palzones' && (
            <PalZonesSetup adapter={selectedAdapter} canWrite={canWrite} saving={saving} onInitialize={() => runAdapterAction('initialize')} />
          )}
          {!loading && selection && files.length === 0 && selectedAdapter?.id !== 'palzones' && (
            <EmptyConfig name={selection.name} detail={selectedDetail}>
              {selectedAdapter?.actions?.map((action) => action.available && (
                <button key={action.id} type="button" disabled={!canWrite || saving}
                  onClick={() => void runAdapterAction(action.id)}
                  className="mt-4 rounded-lg bg-sky-600 px-4 py-2.5 text-xs font-black text-white hover:bg-sky-700 disabled:opacity-40">
                  {t(action.id === 'initialize' ? 'modConfig.initializeTemplate' : 'modConfig.enableAdapter')}
                </button>
              ))}
            </EmptyConfig>
          )}
          {!loading && document && selection?.kind === 'adapter' && selection.id === 'palzones' && (
            <Suspense fallback={<p role="status">{t('modConfig.reading')}</p>}>
              <PalZonesEditorWorkspace document={document} canWrite={canWrite} saving={saving} onSave={saveContent} />
            </Suspense>
          )}
          {!loading && document && !(selection?.kind === 'adapter' && selection.id === 'palzones') && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-black text-slate-900">{selection?.name}</h2>
                  <p className="mt-1 font-mono text-[11px] text-slate-500">{document.file.path}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {selection?.kind === 'adapter' && selection.id === 'paldefender' && (
                    <>
                      <button type="button" disabled={!canWrite || saving} onClick={() => changeRawContent(applyPalDefenderPreset(content))} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-black text-slate-600 hover:bg-slate-50 disabled:opacity-40">{t('modConfig.balancePreset')}</button>
                      {canReloadPalDefender && <button type="button" disabled={saving || content !== document.content} onClick={reloadPalDefender} className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs font-black text-emerald-700 hover:bg-emerald-100 disabled:opacity-40">{t('modConfig.reloadOnline')}</button>}
                    </>
                  )}
                  <button type="button" disabled={!canWrite || saving || (mode === 'form' && invalidField) || content === document.content} onClick={() => void saveContent(content)} className="inline-flex items-center gap-2 rounded-xl bg-sky-500 px-4 py-2.5 text-xs font-black text-white hover:bg-sky-600 disabled:cursor-not-allowed disabled:opacity-40">
                    {saving ? <LoaderCircle size={14} className="animate-spin" /> : <Save size={14} />}{t('modConfig.saveChanges')}
                  </button>
                </div>
              </div>

              {document.file.executable && <div className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-800"><AlertTriangle size={18} className="shrink-0" /><div><p className="font-black">{t('modConfig.luaTitle')}</p><p className="mt-1 leading-5">{document.file.risk}</p></div></div>}

              {canShowForm && (
                <div role="group" aria-label={t('modConfig.editorMode')} className="flex gap-1 rounded-lg bg-slate-100 p-1">
                  {(['form', 'raw'] as const).map((item) => (
                    <button key={item} type="button" aria-pressed={mode === item} disabled={saving} onClick={() => {
                      setMode(item);
                      setError(null);
                    }} className={`rounded-md px-3 py-2 text-xs font-bold ${mode === item ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`}>
                      {t(item === 'form' ? 'modConfig.visualFields' : 'modConfig.rawFile')}
                    </button>
                  ))}
                </div>
              )}
              {canShowForm && mode === 'form' ? (
                visibleFields?.length ? (
                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                    {visibleFields.map((field, index) => (
                      <FieldEditor key={`${field.path}:${index}`} field={field} value={formDraft?.edits[index]?.value ?? field.value}
                        disabled={!canWrite || saving} invalid={formDraft?.edits[index]?.literal === null}
                        onChange={(value) => { if (formDraft) updateField(formDraft.fields[index], index, value); }} />
                    ))}
                  </div>
                ) : <p role="status" className="text-xs text-slate-500">{t('modConfig.reading')}</p>
              ) : (
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    {!canShowForm && <h3 className="text-xs font-black text-slate-700">{t('modConfig.rawFile')}</h3>}
                    <span className="ml-auto text-[10px] font-bold text-slate-400">1 MiB · {document.format.toUpperCase()}</span>
                  </div>
                  <textarea aria-label={t('modConfig.rawFileLabel')} value={content} readOnly={!canWrite || saving} onChange={(event) => {
                    const text = event.target.value;
                    const usesCRLF = content.includes('\r\n') && !content.replaceAll('\r\n', '').includes('\n');
                    changeRawContent(usesCRLF ? text.replaceAll('\n', '\r\n') : text);
                  }} spellCheck={false} className="min-h-[320px] w-full resize-y rounded-xl border border-slate-800 bg-slate-950 p-4 font-mono text-xs leading-6 text-slate-100 outline-none focus:border-sky-500 read-only:opacity-75" />
                </div>
              )}

              {mode === 'form' && invalidField && <p role="alert" className="text-xs text-rose-700">{t('modConfig.invalidField')}</p>}

              {diff.length > 0 && (
                <div>
                  <h3 className="mb-2 text-xs font-black text-slate-700">{t('modConfig.diff')}</h3>
                  <div className="max-h-56 overflow-auto rounded-xl border border-slate-800 bg-slate-950 p-3 font-mono text-[11px] leading-5">
                    {diff.map((line, index) => <div key={`${line.kind}-${index}`} className={line.kind === '+' ? 'text-emerald-300' : 'text-rose-300'}>{line.kind} {line.text || ' '}</div>)}
                  </div>
                </div>
              )}

              <div>
                <h3 className="mb-3 flex items-center gap-2 text-xs font-black text-slate-700"><Clock3 size={14} />{t('modConfig.backups')}</h3>
                {backups.length === 0 ? <p className="text-xs text-slate-400">{t('modConfig.firstBackup')}</p> : (
                  <div className="space-y-2">{backups.slice(0, 12).map((backup) => (
                    <div key={backup.id} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 px-3 py-2.5">
                      <div><p className="text-[11px] font-bold text-slate-700">{new Date(backup.created_at).toLocaleString(locale)}</p><p className="mt-0.5 font-mono text-[9px] text-slate-400">{backup.revision.slice(0, 12)} · {formatBytes(backup.size, { binary: true, maxUnit: 'KiB' })}</p></div>
                      <button type="button" disabled={!canWrite || saving} onClick={() => restore(backup)} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[10px] font-black text-slate-600 hover:bg-slate-50 disabled:opacity-40"><RotateCcw size={12} />{t('modConfig.restore')}</button>
                    </div>
                  ))}</div>
                )}
              </div>
            </div>
          )}
        </main>
      </div>
    </section>
  );
};

const EmptyConfig: React.FC<{ name: string; detail?: string; children?: React.ReactNode }> = ({ name, detail, children }) => {
  const { t } = useI18n();
  return (
  <div className="flex h-72 flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 bg-slate-50 text-center">
    <FileCode2 size={28} className="text-slate-300" />
    <p className="mt-3 text-sm font-black text-slate-700">{t('modConfig.noConfig')}</p>
    <p className="mt-1 max-w-sm text-xs leading-5 text-slate-500">{detail || t('modConfig.noConfigDescription', { name })}</p>
    {children}
  </div>
  );
};

const PalZonesSetup: React.FC<{
  adapter: ModConfigurationAdapter;
  canWrite: boolean;
  saving: boolean;
  onInitialize: () => void;
}> = ({ adapter, canWrite, saving, onInitialize }) => {
  const { t } = useI18n();
  const action = adapter.actions.find((item) => item.id === 'initialize');
  return (
    <div className={'flex min-h-72 flex-col items-center justify-center border border-dashed border-slate-200 bg-slate-50 px-6 text-center'}>
      <span className={'grid h-11 w-11 place-items-center rounded-lg bg-sky-100 text-sky-700'}><MapPinned size={22} /></span>
      <h2 className={'mt-4 text-sm font-black text-slate-800'}>{t('modsComponents.zonesConfigMissing')}</h2>
      <p className={'mt-2 max-w-md text-xs leading-5 text-slate-500'}>{t('modsComponents.zonesCreateHelp')}</p>
      <div className={'mt-4 flex flex-wrap items-center justify-center gap-2'}>
        <button type={'button'} disabled={!canWrite || saving || !action?.available} onClick={onInitialize} className={'rounded-lg bg-sky-600 px-4 py-2.5 text-xs font-black text-white hover:bg-sky-700 disabled:cursor-not-allowed disabled:opacity-40'}>{t('modsComponents.zonesCreateDefault')}</button>
        {adapter.reference_urls?.editor && <a href={adapter.reference_urls.editor} target={'_blank'} rel={'noreferrer'} className={'inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-slate-600'}>{t('modsComponents.zonesReferenceEditor') + ' '}<ExternalLink size={13} /></a>}
      </div>
    </div>
  );
};

const FieldEditor: React.FC<{
  field: ModConfigurationField;
  value: unknown;
  disabled: boolean;
  invalid: boolean;
  onChange: (value: string | boolean) => void;
}> = ({ field, value, disabled, invalid, onChange }) => {
  const descriptionId = React.useId();
  const inputId = React.useId();
  const textValue = String(value ?? '');
  const fallbackDescriptions: Record<string, string> = {
    blockTowerBossCapture: 'Palworld v1.1 起支持正常招募高塔 Boss，如使用该玩法请按需关闭。',
    logAllDamage: '高负载服务器慎开，日志量极大（输出到 Logs/Damage）。',
    logSummonDamage: '记录召唤帕鲁受击、造成伤害与击杀榜单（输出到 Logs/SummonDamage）。',
    logFleaMarket: '记录跳蚤市场上架、改价、下架与交易行为。',
    staminaCheatDetectionThresholdSeconds: '无耐力持续冲刺/滑翔触发告警的秒数阈值（默认 5 秒，最小 1.0）。',
    damageCheatDetectionTolerancePercent: '伤害反作弊允许超出理论最大伤害的容差百分比（v1.9.4+ 默认 25%）。',
    damageCheatDetectionWeaponBasePowerMultiplier: '允许的最大武器基础威力倍率（v1.9.4+ 默认 3.0）。',
  };
  const description = field.description || fallbackDescriptions[field.path];
  const describedBy = description ? descriptionId : undefined;
  const controlClass = 'mt-2 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-sky-400';
  return (
    <div className="min-w-0 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
      <label htmlFor={inputId} className="block truncate text-[10px] font-black text-slate-600" title={field.path}>{field.label}</label>
      <span className="mt-0.5 block truncate font-mono text-[9px] text-slate-500" title={field.path}>{field.path}</span>
      {field.type === 'boolean' ? (
        <input id={inputId} aria-describedby={describedBy} type="checkbox" checked={Boolean(value)} disabled={disabled}
          onChange={(event) => onChange(event.target.checked)} className="mt-2 h-4 w-4 accent-sky-500" />
      ) : field.type === 'string' && String(field.value ?? '').includes('\n') ? (
        <textarea id={inputId} aria-describedby={describedBy} value={textValue} disabled={disabled}
          onChange={(event) => onChange(event.target.value)} className={controlClass} />
      ) : (
        <input id={inputId} aria-describedby={describedBy} aria-invalid={invalid || undefined}
          type={field.type === 'string' ? 'text' : 'number'} value={textValue} min={field.min} max={field.max}
          step={field.type === 'integer' ? 1 : 'any'} disabled={disabled}
          onChange={(event) => onChange(event.target.value)} className={controlClass} />
      )}
      {description && <p id={descriptionId} className="mt-2 whitespace-pre-line break-words text-[11px] leading-4 text-slate-500">{description}</p>}
    </div>
  );
};

const decimalLiteral = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const iniBareNumber = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const iniCommentMarker = /(?:^|[\t ])(?:[#;]|\/\/|--)/;

const encodeFieldValue = (format: string, field: ModConfigurationField, original: string, value: string | boolean): string | null => {
  if (typeof value === 'boolean') return String(value);
  if (field.type === 'integer' || field.type === 'number') {
    const valid = field.type === 'integer' ? /^-?(?:0|[1-9]\d*)$/.test(value) : decimalLiteral.test(value);
    if (!valid) return null;
    return format === 'toml' && field.type === 'number' && !/[.eE]/.test(value) ? value + '.0' : value;
  }
  if (format === 'ini' || format === 'cfg') {
    const quote = original[0];
    if (quote === '"' || quote === "'") {
      return quote + value.replaceAll('\\', '\\\\').replaceAll(quote, '\\' + quote) + quote;
    }
    const needsQuotes = iniCommentMarker.test(value) || /^["']/.test(value) || value !== value.trim()
      || /^(?:true|false)$/i.test(value) || iniBareNumber.test(value);
    return needsQuotes ? '"' + value.replace(/[\\"]/g, '\\$&') + '"' : value;
  }
  if (format === 'lua') {
    // Lua short strings use decimal escapes for control bytes.
    return '"' + value.replace(/[\u0000-\u001f\u007f"\\]/g, (char) => (
      char === '"' || char === '\\' ? '\\' + char : '\\' + String(char.charCodeAt(0)).padStart(3, '0')
    )) + '"';
  }
  // JSON-style quoted strings are valid in JSONC, YAML and TOML as well.
  const quoted = JSON.stringify(value);
  return format === 'toml' ? quoted.replace(/\u007f/g, '\\u007f') : quoted;
};

const applyFieldUpdates = ({ source, fields, edits }: FormDraft) => {
  let offset = 0;
  const chunks: string[] = [];
  fields.forEach((field, index) => {
    const edit = edits[index];
    if (edit?.literal == null) return;
    chunks.push(source.slice(offset, field.start), edit.literal);
    offset = field.end;
  });
  chunks.push(source.slice(offset));
  return chunks.join('');
};

const palDefenderBalancedPreset = {
  version: '1.0.0',
  MOTD: ['Welcome to {ServerName}', 'PvP: {IsPvP} | Death penalty: {DeathPenalty}'],
  exitServerOnStartupFailure: false,
  preventAdminPasswordInChat: true,
  shouldWarnCheaters: true,
  shouldWarnCheatersReason: true,
  shouldKickCheaters: true,
  shouldBanCheaters: false,
  shouldIPBanCheaters: false,
  logChat: true,
  logRCON: true,
  logPlayerUID: true,
  logPlayerIP: true,
  logPlayerDeaths: true,
  logPlayerLogins: true,
  logPlayerBuildings: true,
  logPlayerSummons: true,
  logPlayerCaptures: true,
  logCraftings: true,
  logTechUnlocks: true,
  logFleaMarket: true,
  logSummonDamage: true,
  logAllDamage: false,
  useAdminWhitelist: false,
  adminAutoLogin: false,
  adminIPs: [],
  bannedChatWords: [],
  bannedNames: [],
  announceConnections: true,
  dontAnnounceAdminConnections: true,
  announcePunishments: true,
  useWhitelist: false,
  whitelistMessage: 'This server uses a whitelist.',
  steamidProtection: true,
  blockTowerBossCapture: true,
  disableIllegalItemProtection: false,
  disableButchering: false,
  disableRenaming: false,
  disablePalRenaming: false,
  doActionUponIllegalPalStats: true,
  palStatsMaxRank: -1,
  bannedTechnologies: [],
  staminaCheatDetectionEnabled: true,
  staminaCheatDetectionThresholdSeconds: 5,
  damageCheatDetectionEnabled: true,
  damageCheatDetectionTolerancePercent: 25,
  damageCheatDetectionWeaponBasePowerMultiplier: 3.0,
  itemSpawnDetectionEnabled: true,
  flyDetectionEnabled: true,
  interactionDistanceDetectionEnabled: true,
  lockedRecipeDetectionEnabled: true,
  techPointDetectionEnabled: true,
  palSphereDetectionEnabled: true,
  palStatsDetectionEnabled: true,
  debugFunctionDetectionEnabled: true,
  forgedDamageDetectionEnabled: true,
  pvpDetectionEnabled: true,
  liftDetectionEnabled: true,
  dismantleDetectionEnabled: true,
  renameDetectionEnabled: true,
  containerAccessDetectionEnabled: true,
  itemDupeDetectionEnabled: true,
  inventoryProtectionEnabled: true,
  fleaMarketDetectionEnabled: true,
};

const applyPalDefenderPreset = (content: string) => {
  try {
    const current = JSON.parse(content) as Record<string, unknown>;
    return `${JSON.stringify({ ...current, ...palDefenderBalancedPreset }, null, 2)}\n`;
  } catch {
    return `${JSON.stringify(palDefenderBalancedPreset, null, 2)}\n`;
  }
};

const buildLineDiff = (before: string, after: string) => {
  const left = before.split('\n');
  const right = after.split('\n');
  const output: Array<{ kind: '-' | '+'; text: string }> = [];
  const count = Math.max(left.length, right.length);
  for (let index = 0; index < count && output.length < 120; index += 1) {
    if (left[index] === right[index]) continue;
    if (left[index] !== undefined) output.push({ kind: '-', text: left[index] });
    if (right[index] !== undefined) output.push({ kind: '+', text: right[index] });
  }
  return output;
};
