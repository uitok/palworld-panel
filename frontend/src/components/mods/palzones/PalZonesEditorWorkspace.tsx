import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Download, FileJson, Redo2, Save, Trash2, Undo2, Upload } from 'lucide-react';
import { saveIndexApi } from '../../../api/saveIndex';
import { useEventStream } from '../../../hooks/useEventStream';
import { useI18n } from '../../../i18n';
import type { MapEntity, ModConfigDocument } from '../../../types';
import { PermissionEditor } from './PermissionEditor';
import {
  MAP_DEFINITIONS,
  createEmptyPalZonesDraft,
  createPalZonesZone,
  mapContainsPoint,
  mapForZone,
  parsePalZones,
  serializePalZones,
  validatePalZonesDraft,
  zoneText,
  type PalZonesDraft,
  type PalZonesMapID,
  type PalZonesPoint,
  type PalZonesZone,
} from './model';

const PalZonesMapCanvas = lazy(() => import('./PalZonesMapCanvas').then(({ PalZonesMapCanvas }) => ({ default: PalZonesMapCanvas })));

interface Props {
  document: ModConfigDocument;
  canWrite: boolean;
  saving: boolean;
  onSave: (content: string) => Promise<void>;
}

interface VertexEdit {
  zoneID: string;
  index: number;
  before: PalZonesPoint;
  after: PalZonesPoint;
}

interface EditorState {
  draft: PalZonesDraft;
  undo: VertexEdit[];
  redo: VertexEdit[];
}

const historyLimit = 64;
const emptyEntities: MapEntity[] = [];
const buttonClass = 'inline-flex items-center gap-1.5 border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 disabled:opacity-40';
const fieldClass = 'mt-1 w-full border border-slate-200 bg-white px-2 py-2 text-xs';
const makeEditorState = (draft: PalZonesDraft): EditorState => ({ draft, undo: [], redo: [] });

function readDraft(content: string) {
  try {
    const draft = parsePalZones(content);
    return { draft, baseline: serializePalZones(draft), invalid: false };
  } catch {
    const draft = createEmptyPalZonesDraft();
    return { draft, baseline: serializePalZones(draft), invalid: true };
  }
}

function editZone(draft: PalZonesDraft, id: string, update: (zone: PalZonesZone) => PalZonesZone): PalZonesDraft {
  return { ...draft, zones: draft.zones.map((zone) => zone.id === id ? update(zone) : zone) };
}

function applyVertex(draft: PalZonesDraft, { zoneID, index }: VertexEdit, point: PalZonesPoint) {
  return editZone(draft, zoneID, (zone) => ({ ...zone, points: zone.points.map((current, i) => i === index ? point : current) }));
}

function useWorldReference(enabled: boolean) {
  const [points, setPoints] = useState<MapEntity[]>(emptyEntities);
  const [failed, setFailed] = useState(false);
  const activeRequest = useRef<AbortController | null>(null);
  const refresh = useCallback(async () => {
    if (!enabled) return;
    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;
    try {
      const snapshot = await saveIndexApi.getMapEntities('server', controller.signal);
      if (controller.signal.aborted) return;
      setPoints(snapshot.entities.filter((entity) =>
        (entity.type === 'base' || (entity.type === 'player' && entity.is_online)) &&
        Number.isFinite(entity.x) && Number.isFinite(entity.y) &&
        (entity.x !== 0 || entity.y !== 0 || entity.z !== 0)));
      setFailed(false);
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    }
  }, [enabled]);

  useEffect(() => {
    void refresh();
    return () => activeRequest.current?.abort();
  }, [refresh]);
  useEventStream({ enabled, topics: ['save.index', 'server.status'], onRefresh: refresh });
  return { points: enabled ? points : emptyEntities, failed: enabled && failed };
}

export const PalZonesEditorWorkspace: React.FC<Props> = ({ document, canWrite, saving, onSave }) => {
  const { locale } = useI18n();
  const language = locale === 'en-US' ? 'en' : 'zh';
  const t = (zh: string, en: string) => zoneText(language, zh, en);
  const initial = useMemo(() => readDraft(document.content), [document.content]);
  const [state, setState] = useState<EditorState>(() => makeEditorState(initial.draft));
  const [mapID, setMapID] = useState<PalZonesMapID>('world');
  const [selectedZoneID, setSelectedZoneID] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [notice, setNotice] = useState<'created' | 'imported' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showReference, setShowReference] = useState(false);
  const [showGlobal, setShowGlobal] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);
  const { draft } = state;
  const reference = useWorldReference(showReference);
  const referenceEntities = useMemo(() => reference.points.filter((point) => mapContainsPoint(mapID, point)), [mapID, reference.points]);
  const editable = canWrite && !saving;

  useEffect(() => {
    setState(makeEditorState(initial.draft));
    setSelectedZoneID(null);
    setNotice(null);
    setError(null);
  }, [initial, document.file.revision]);

  const serialized = useMemo(() => serializePalZones(draft), [draft]);
  const dirty = serialized !== initial.baseline || (initial.invalid && notice === 'imported');
  const issues = useMemo(() => validatePalZonesDraft(draft, language), [draft, language]);
  const invalidZoneIDs = useMemo(() => {
    const result = new Set<string>();
    for (const { zoneIndex, relatedZoneIndex } of issues) {
      result.add(draft.zones[zoneIndex].id);
      if (relatedZoneIndex != null) result.add(draft.zones[relatedZoneIndex].id);
    }
    return result;
  }, [draft.zones, issues]);
  const conflictPoints = useMemo(() => issues.flatMap((issue) => issue.conflictPoints ?? []).filter((point) => mapContainsPoint(mapID, point)), [issues, mapID]);
  const selectedZone = draft.zones.find((zone) => zone.id === selectedZoneID);
  const matchingZones = draft.zones.filter((zone) => zone.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  const visibleZones = matchingZones.filter((zone) => {
    const zoneMap = mapForZone(zone);
    return zoneMap === mapID || zoneMap == null;
  });
  const selectZone = (zone: PalZonesZone) => {
    setSelectedZoneID(zone.id);
    const targetMap = mapForZone(zone);
    if (targetMap) setMapID(targetMap);
  };

  const updateZone = (id: string, update: (zone: PalZonesZone) => PalZonesZone) => {
    if (editable) setState((current) => ({ ...current, draft: editZone(current.draft, id, update) }));
  };

  const movePoint = (zoneID: string, index: number, after: PalZonesPoint) => {
    if (!editable || !Number.isFinite(after.x) || !Number.isFinite(after.y)) return;
    setState((current) => {
      const before = current.draft.zones.find((zone) => zone.id === zoneID)?.points[index];
      if (!before || (before.x === after.x && before.y === after.y)) return current;
      const edit = { zoneID, index, before, after };
      return { draft: applyVertex(current.draft, edit, after), undo: [...current.undo.slice(-(historyLimit - 1)), edit], redo: [] };
    });
  };

  const editHistory = (direction: 'undo' | 'redo') => {
    if (!editable) return;
    setState((current) => {
      const edit = current[direction].at(-1);
      if (!edit) return current;
      const undoing = direction === 'undo';
      return {
        draft: applyVertex(current.draft, edit, undoing ? edit.before : edit.after),
        undo: undoing ? current.undo.slice(0, -1) : [...current.undo, edit],
        redo: undoing ? [...current.redo, edit] : current.redo.slice(0, -1),
      };
    });
  };

  const createZone = (points: PalZonesPoint[]) => {
    if (!editable) return;
    const zone = createPalZonesZone(draft.globalPermissions, points, draft.zones.length);
    if (language === 'en') zone.name = `Zone ${draft.zones.length + 1}`;
    setState((current) => ({ ...current, draft: { ...current.draft, zones: [...current.draft.zones, zone] } }));
    setSelectedZoneID(zone.id);
    setNotice('created');
  };

  const removeZone = (zoneID: string) => {
    if (!editable) return;
    setState((current) => ({
      draft: { ...current.draft, zones: current.draft.zones.filter((zone) => zone.id !== zoneID) },
      undo: current.undo.filter((edit) => edit.zoneID !== zoneID),
      redo: current.redo.filter((edit) => edit.zoneID !== zoneID),
    }));
    setSelectedZoneID(null);
  };

  const save = async () => {
    if (!editable || issues.length || !dirty) return;
    setError(null);
    try {
      await onSave(serialized);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('保存失败', 'Save failed'));
    }
  };

  const exportDraft = () => {
    const url = URL.createObjectURL(new Blob([serialized], { type: 'application/json' }));
    const link = window.document.createElement('a');
    link.href = url;
    link.download = 'zones.json';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  const importDraft = async (file?: File) => {
    if (!file || !editable) return;
    try {
      const next = parsePalZones(await file.text(), language);
      setState(makeEditorState(next));
      setSearch('');
      setSelectedZoneID(null);
      if (next.zones[0]) selectZone(next.zones[0]);
      setNotice('imported');
      setError(null);
    } catch (reason) {
      setNotice(null);
      setError(reason instanceof Error ? reason.message : t('无法读取文件', 'Could not read the file'));
    } finally {
      if (importRef.current) importRef.current.value = '';
    }
  };

  const nameOf = (zone: PalZonesZone) => zone.name || t('未命名区域', 'Unnamed zone');
  const importLabel = t('导入区域 JSON', 'Import zones JSON');
  const undoLabel = t('撤销顶点编辑', 'Undo vertex edit');
  const redoLabel = t('重做顶点编辑', 'Redo vertex edit');
  const initialError = initial.invalid && !dirty
    ? t('当前配置无法解析。导入有效的 zones.json 开始修复。', 'The configuration could not be parsed. Import a valid zones.json to repair it.')
    : null;
  const notices = {
    created: t('区域已创建。请设置名称、等级与权限。', 'Zone created. Set its name, level, and permissions.'),
    imported: t(`已导入 ${draft.zones.length} 个区域。请检查警告后保存。`, `Imported ${draft.zones.length} zones. Check any warnings before saving.`),
  };

  return (
    <div className="space-y-4" onKeyDown={(event) => {
      const target = event.target;
      if (!editable || !(event.ctrlKey || event.metaKey) || event.altKey || !(target instanceof HTMLElement) || target.closest('input, textarea, [contenteditable]')) return;
      const key = event.key.toLowerCase();
      if (key !== 'z' && key !== 'y') return;
      event.preventDefault();
      editHistory(key === 'y' || event.shiftKey ? 'redo' : 'undo');
    }}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-black text-slate-900"><FileJson size={18} className="text-sky-600" />{t('PalZones 区域编辑器', 'PalZones editor')}</h2>
          <p className="mt-1 text-xs text-slate-500">
            {t(`${draft.zones.length} 个区域`, `${draft.zones.length} zones`)} · {issues.length
              ? t(`${issues.length} 个问题待修复`, `${issues.length} issues to resolve`)
              : t('几何与权限检查通过', 'Geometry and permissions checks passed')}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <input ref={importRef} type="file" accept=".json,application/json" aria-label={importLabel} className="hidden" disabled={!editable} onChange={(event) => void importDraft(event.target.files?.[0])} />
          <button type="button" onClick={() => importRef.current?.click()} className={buttonClass} disabled={!editable}><Upload size={14} />{importLabel}</button>
          <button type="button" onClick={exportDraft} className={buttonClass}><Download size={14} />{t('导出区域 JSON', 'Export zones JSON')}</button>
          <button type="button" disabled={!editable || issues.length > 0 || !dirty} onClick={() => void save()} className="inline-flex items-center gap-1.5 bg-sky-600 px-4 py-2 text-xs font-black text-white disabled:cursor-not-allowed disabled:opacity-40"><Save size={14} />{t('保存区域配置', 'Save zone configuration')}</button>
        </div>
      </div>

      {(error || initialError) && <div role="alert" className="border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700">{error || initialError}</div>}
      {notice && <div role="status" className="border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-700">{notices[notice]}</div>}
      {issues.length > 0 && <ul aria-label={t('区域检查结果', 'Zone validation results')} className="max-h-40 space-y-1 overflow-auto border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
        {issues.map((issue) => {
          const zone = draft.zones[issue.zoneIndex];
          return <li key={`${issue.path}-${issue.code}-${issue.relatedZoneIndex ?? ''}`}>
            <button type="button" onClick={() => { setSearch(''); selectZone(zone); }} className="inline-flex items-center gap-1.5 text-left hover:underline">
              <AlertTriangle size={14} className="shrink-0" aria-hidden="true" />{nameOf(zone)} · {issue.message}
            </button>
          </li>;
        })}
      </ul>}

      <div className="flex flex-wrap items-center justify-between gap-3 border-y border-slate-200 py-3">
        <div className="flex items-center border border-slate-200 bg-slate-100 p-1">
          {MAP_DEFINITIONS.map((map) => <button key={map.id} type="button" aria-pressed={mapID === map.id} onClick={() => setMapID(map.id)} className={'px-3 py-1.5 text-xs font-bold ' + (mapID === map.id ? 'bg-white text-sky-700 shadow-sm' : 'text-slate-500')}>
            {map.id === 'world' ? t('主世界', 'Main world') : t('世界树', 'World Tree')}
          </button>)}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" disabled={!editable || !state.undo.length} onClick={() => editHistory('undo')} className={buttonClass}><Undo2 size={14} />{undoLabel}</button>
          <button type="button" disabled={!editable || !state.redo.length} onClick={() => editHistory('redo')} className={buttonClass}><Redo2 size={14} />{redoLabel}</button>
          <label className="inline-flex items-center gap-2 p-2 text-xs font-bold text-slate-600">
            <input type="checkbox" checked={showReference} onChange={(event) => setShowReference(event.target.checked)} />{t('世界参考图层', 'Reference world layer')}
          </label>
        </div>
      </div>
      {reference.failed && <p role="status" className="text-xs text-amber-800">{t('无法加载世界参考点。', 'World reference points could not be loaded.')}</p>}
      {showReference && <p className="flex flex-wrap gap-3 text-xs text-slate-700">
        <span><span aria-hidden="true" className="text-amber-700">●</span> {t('基地', 'Bases')}</span>
        <span><span aria-hidden="true" className="text-sky-700">●</span> {t('在线玩家', 'Online players')}</span>
      </p>}

      <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_310px]">
        <Suspense fallback={<p role="status" className="bg-slate-900 p-5 text-sm text-white">{t('正在加载地图…', 'Loading map…')}</p>}>
          <PalZonesMapCanvas
            key={mapID}
            mapID={mapID}
            zones={visibleZones}
            language={language}
            editable={editable}
            selectedZoneID={selectedZoneID}
            invalidZoneIDs={invalidZoneIDs}
            conflictPoints={conflictPoints}
            referenceEntities={referenceEntities}
            onCreateZone={createZone}
            onSelectZone={setSelectedZoneID}
            onMovePoint={movePoint}
          />
        </Suspense>
        <aside className="min-w-0 border border-slate-200 bg-slate-50 p-3">
          <input value={search} onChange={(event) => setSearch(event.target.value)} aria-label={t('搜索区域', 'Search zones')} placeholder={t('搜索区域', 'Search zones')} className={fieldClass} />
          <div className="mt-3 max-h-48 space-y-1 overflow-y-auto">{matchingZones.map((zone) => (
            <button key={zone.id} type="button" aria-pressed={selectedZoneID === zone.id} onClick={() => selectZone(zone)} className={'flex w-full items-center justify-between px-2.5 py-2 text-left text-xs font-bold ' + (selectedZoneID === zone.id ? 'bg-slate-900 text-white' : 'bg-white text-slate-700')}>
              <span className="truncate">{nameOf(zone)}</span>{invalidZoneIDs.has(zone.id) && <AlertTriangle size={13} aria-hidden="true" className="text-amber-500" />}
            </button>
          ))}</div>
          {selectedZone ? <div className="mt-4 space-y-3 border-t border-slate-200 pt-4">
            <label className="block text-[11px] font-bold text-slate-600">{t('区域名称', 'Zone name')}<input value={selectedZone.name} disabled={!editable} onChange={(event) => updateZone(selectedZone.id, (zone) => ({ ...zone, name: event.target.value }))} className={fieldClass} /></label>
            <label className="block text-[11px] font-bold text-slate-600">{t('进入等级', 'Entry level')}<input type="number" min={1} max={100} value={Number.isFinite(selectedZone.levelRequirement) ? selectedZone.levelRequirement : ''} disabled={!editable} onChange={(event) => updateZone(selectedZone.id, (zone) => ({ ...zone, levelRequirement: event.target.valueAsNumber }))} className={fieldClass} /></label>
            <details>
              <summary className="cursor-pointer text-xs font-bold text-slate-700">{t('编辑 UE 顶点坐标', 'Edit UE vertex coordinates')}</summary>
              <div className="mt-2 max-h-52 space-y-2 overflow-y-auto">{selectedZone.points.map((point, index) => (
                <fieldset key={index} className="grid grid-cols-2 gap-2">
                  <legend className="text-[11px] text-slate-500">{t(`顶点 ${index + 1}`, `Vertex ${index + 1}`)}</legend>
                  {(['x', 'y'] as const).map((axis) => (
                    <label key={axis} className="text-[11px] font-bold text-slate-600">{axis.toUpperCase()}
                      <input
                        key={`${selectedZone.id}-${point[axis]}`}
                        type="number"
                        step="any"
                        defaultValue={Number.isFinite(point[axis]) ? point[axis] : ''}
                        disabled={!editable}
                        aria-label={t(`顶点 ${index + 1} ${axis.toUpperCase()}`, `Vertex ${index + 1} ${axis.toUpperCase()}`)}
                        onBlur={(event) => {
                          const value = event.currentTarget.valueAsNumber;
                          if (Number.isFinite(value)) movePoint(selectedZone.id, index, { ...point, [axis]: value });
                          else event.currentTarget.value = Number.isFinite(point[axis]) ? String(point[axis]) : '';
                        }}
                        onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
                        className={fieldClass}
                      />
                    </label>
                  ))}
                </fieldset>
              ))}</div>
            </details>
            <PermissionEditor language={language} permissions={selectedZone.permissions} disabled={!editable} onChange={(permissions) => updateZone(selectedZone.id, (zone) => ({ ...zone, permissions }))} />
            <button type="button" disabled={!editable} onClick={() => removeZone(selectedZone.id)} className="inline-flex items-center gap-1.5 text-xs font-bold text-rose-700 disabled:opacity-40"><Trash2 size={14} />{t('删除区域', 'Delete zone')}</button>
          </div> : <p className="mt-6 text-center text-xs text-slate-500">{t('选择区域后编辑属性与权限', 'Select a zone to edit its properties and permissions.')}</p>}
        </aside>
      </div>

      <details className="border-t border-slate-200 pt-3" onToggle={(event) => setShowGlobal(event.currentTarget.open)}>
        <summary className="cursor-pointer text-xs font-bold text-slate-600">{t('全局权限', 'Global permissions')}</summary>
        {showGlobal && <PermissionEditor language={language} permissions={draft.globalPermissions} disabled={!editable} onChange={(globalPermissions) => setState((current) => ({ ...current, draft: { ...current.draft, globalPermissions } }))} />}
      </details>
      <details className="border-t border-slate-200 pt-3">
        <summary className="cursor-pointer text-xs font-bold text-slate-600">{t('预览 zones.json', 'Preview zones.json')}</summary>
        <textarea aria-label={t('PalZones 原始 JSON', 'PalZones raw JSON')} readOnly value={serialized} className="mt-2 min-h-64 w-full border border-slate-800 bg-slate-950 p-3 font-mono text-xs text-slate-100" />
      </details>
    </div>
  );
};

export default PalZonesEditorWorkspace;
