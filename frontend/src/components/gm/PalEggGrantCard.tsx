import React, { useMemo, useState } from 'react';
import { Egg, LoaderCircle, Minus, Plus, Search, Send, Sparkles } from 'lucide-react';
import { palDefenderGMApi } from '../../api/paldefenderGM';
import type {
  PalDefenderItemCatalogEntry,
  PalDefenderPalCatalogEntry,
  PalDefenderPalTemplate,
} from '../../types';
import { useDialogs } from '../ui/useDialogs';
import { PalIcon } from './PalIcon';

type ActionRunner = (key: string, action: () => Promise<unknown>, success: string) => Promise<boolean>;

type EggFilter = 'all' | 'special' | 'huge' | 'standard';

export const PalEggGrantCard: React.FC<{
  locale?: string;
  identifier: string;
  playerName: string;
  canWrite: boolean;
  available: boolean;
  busy: boolean;
  pending: string;
  itemCatalog: PalDefenderItemCatalogEntry[];
  palCatalog: PalDefenderPalCatalogEntry[];
  selectedPalID: string;
  selectedPalLevel: number;
  customTemplate: PalDefenderPalTemplate;
  maxEggGrant?: number;
  safeMaxLevel?: number;
  overlimitEnabled?: boolean;
  riskWarnings?: string[];
  onRun: ActionRunner;
  onStatusMessage?: (message: string) => void;
}> = ({
  locale = 'zh-CN',
  identifier,
  playerName,
  canWrite,
  available,
  busy,
  pending,
  itemCatalog,
  palCatalog,
  selectedPalID,
  selectedPalLevel,
  customTemplate,
  maxEggGrant = 20,
  safeMaxLevel = 80,
  overlimitEnabled = false,
  riskWarnings = [],
  onRun,
  onStatusMessage,
}) => {
  const en = locale === 'en-US';
  const { confirm } = useDialogs();
  const [eggSearch, setEggSearch] = useState('');
  const [eggFilter, setEggFilter] = useState<EggFilter>('all');
  const [selectedEggID, setSelectedEggID] = useState('PalEgg_Dragon_05');
  const [mode, setMode] = useState<'quick' | 'custom'>('quick');
  const [quickPalOverride, setQuickPalOverride] = useState('');
  const [quickLevelOverride, setQuickLevelOverride] = useState('');
  const [count, setCount] = useState(1);

  const eggItems = useMemo(
    () => itemCatalog.filter((item) => item.id.toLowerCase().startsWith('palegg_')),
    [itemCatalog],
  );

  const filteredEggs = useMemo(() => {
    const needle = eggSearch.trim().toLowerCase();
    return eggItems.filter((egg) => {
      const lower = egg.id.toLowerCase();
      const isSpecial = lower.includes('mutation') || lower.includes('worldtree');
      const isHuge = lower.endsWith('_05') || lower === 'palegg_mutationpal';
      if (eggFilter === 'special' && !isSpecial) return false;
      if (eggFilter === 'huge' && !isHuge) return false;
      if (eggFilter === 'standard' && (isSpecial || isHuge)) return false;
      if (!needle) return true;
      return lower.includes(needle) || egg.name.toLowerCase().includes(needle);
    });
  }, [eggItems, eggSearch, eggFilter]);

  const activeEgg = useMemo(
    () => eggItems.find((egg) => egg.id.toLowerCase() === selectedEggID.toLowerCase()) ?? eggItems[0],
    [eggItems, selectedEggID],
  );

  const palByID = useMemo(
    () => new Map(palCatalog.map((pal) => [pal.id.toLowerCase(), pal])),
    [palCatalog],
  );

  const effectiveQuickPalID = (quickPalOverride.trim() || selectedPalID.trim() || customTemplate.PalID.trim());
  const levelCap = overlimitEnabled ? 255 : safeMaxLevel;
  const effectiveQuickLevel = (() => {
    const raw = quickLevelOverride.trim() ? Number(quickLevelOverride) : selectedPalLevel;
    if (!Number.isFinite(raw) || raw < 1) return 1;
    return Math.min(Math.trunc(raw), levelCap);
  })();

  const quickPalEntry = effectiveQuickPalID ? palByID.get(effectiveQuickPalID.toLowerCase()) : undefined;
  const customPalEntry = customTemplate.PalID ? palByID.get(customTemplate.PalID.toLowerCase()) : undefined;

  const activeTargetPalID = mode === 'quick' ? effectiveQuickPalID : customTemplate.PalID.trim();
  const canSubmit = canWrite && available && !busy && Boolean(activeEgg?.id) && Boolean(activeTargetPalID) && count >= 1 && count <= maxEggGrant;

  const clampCount = (next: number) => {
    if (!Number.isFinite(next)) return;
    setCount(Math.max(1, Math.min(maxEggGrant, Math.trunc(next))));
  };

  const handleGrantEggs = async () => {
    if (!activeEgg || !activeTargetPalID) return;
    const eggLabel = `${activeEgg.name} (${activeEgg.id})`;
    if (mode === 'quick') {
      const palLabel = quickPalEntry ? `${quickPalEntry.name} (${effectiveQuickPalID})` : effectiveQuickPalID;
      if (!await confirm({
        message: `向 ${playerName} 发放 ${count} 枚 ${eggLabel}（孵化内容：${palLabel} Lv.${effectiveQuickLevel}）？`,
      })) return;
      await onRun('give-pal-eggs', async () => {
        const result = await palDefenderGMApi.givePalEggs(identifier, {
          PalEggs: Array.from({ length: count }, () => ({
            EggID: activeEgg.id,
            PalID: effectiveQuickPalID,
            Level: effectiveQuickLevel,
          })),
        });
        onStatusMessage?.(`帕鲁蛋发放：请求 ${count} 枚，实际发放 ${result.Granted.PalEggs} 枚（${palLabel}）。`);
      }, `已向 ${playerName} 发放 ${count} 枚 ${activeEgg.name}`);
      return;
    }

    const customPalLabel = customPalEntry ? `${customPalEntry.name} (${customTemplate.PalID})` : customTemplate.PalID;
    if (!await confirm({
      message: `向 ${playerName} 发放 ${count} 枚封装自定义配置的 ${eggLabel}（孵化内容：${customPalLabel} Lv.${customTemplate.Level ?? 1}）？`,
    })) return;
    await onRun('give-custom-pal-eggs', async () => {
      const result = await palDefenderGMApi.giveCustomPalEggs(identifier, {
        EggID: activeEgg.id,
        Template: customTemplate,
        Count: count,
      });
      onStatusMessage?.(`定制帕鲁蛋发放：请求 ${count} 枚，实际发放 ${result.Granted.PalEggs} 枚（${customPalLabel}）。`);
    }, `已向 ${playerName} 发放 ${count} 枚定制 ${activeEgg.name}`);
  };

  return (
    <section className="rounded-2xl border border-amber-100 bg-white p-4 shadow-sm">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-bold text-slate-800">
            <Egg size={16} className="text-amber-500" />
            {en ? 'Pal Egg & Special Egg Granting' : '帕鲁蛋 & 特种帕鲁蛋发放'}
          </h3>
          <p className="mt-0.5 text-[11px] font-semibold text-slate-400">
            {en
              ? 'Click any egg shell visual below and hatch either a quick Pal or your full custom build.'
              : '点选任意普通/巨大/突变/不祥帕鲁蛋外壳，支持快速指定帕鲁或一键将下方配好的满词条自定义帕鲁封装进蛋中。'}
          </p>
        </div>

        {/* Dual-mode Segmented Toggle */}
        <div className="inline-flex rounded-xl border border-amber-200/80 bg-amber-50/70 p-1" role="tablist" aria-label={en ? 'Pal egg content mode' : '帕鲁蛋封装模式'}>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'quick'}
            onClick={() => setMode('quick')}
            className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-all ${
              mode === 'quick' ? 'bg-white text-amber-900 shadow-xs' : 'text-amber-700/80 hover:text-amber-900'
            }`}
          >
            {en ? 'Quick Pal + Level' : '快速指定帕鲁'}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'custom'}
            onClick={() => setMode('custom')}
            className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-bold transition-all ${
              mode === 'custom' ? 'bg-white text-violet-800 shadow-xs' : 'text-amber-700/80 hover:text-amber-900'
            }`}
          >
            <Sparkles size={12} />
            {en ? 'Pack Current Custom Pal' : '封装当前自定义帕鲁'}
          </button>
        </div>
      </div>

      {/* Egg Search & Filter Capsules */}
      <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
        <label className="relative flex-1">
          <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            aria-label={en ? 'Search Pal eggs' : '搜索帕鲁蛋'}
            value={eggSearch}
            onChange={(event) => setEggSearch(event.target.value)}
            placeholder={en ? 'Search egg name or PalEgg_* ID' : '搜索蛋种名称（如 巨大龙蛋、突变帕鲁蛋、不祥帕鲁蛋）或 EggID'}
            className="w-full rounded-xl border border-slate-200 py-2 pl-9 pr-3 text-xs font-semibold text-slate-700 focus:border-amber-400 focus:outline-none"
          />
        </label>
        <div className="flex flex-wrap gap-1.5">
          {([
            ['all', en ? `All Eggs (${eggItems.length})` : `全部蛋种 (${eggItems.length})`],
            ['special', en ? 'Special / Mutated' : '特种 / 突变 / 不祥'],
            ['huge', en ? 'Huge Eggs' : '巨大蛋'],
            ['standard', en ? 'Regular & Large' : '普通 / 大蛋'],
          ] as const).map(([key, label]) => (
            <button
              type="button"
              key={key}
              aria-pressed={eggFilter === key}
              onClick={() => setEggFilter(key)}
              className={`rounded-lg border px-2.5 py-1.5 text-[10px] font-bold transition-colors ${
                eggFilter === key
                  ? 'border-amber-300 bg-amber-50 text-amber-800'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Visual Egg Grid */}
      {filteredEggs.length === 0 ? (
        <div className="mt-3 rounded-xl border border-dashed border-slate-200 px-4 py-6 text-center text-xs font-semibold text-slate-400">
          {en ? 'No matching PalEgg_* items in catalog.' : '当前筛选下没有匹配的帕鲁蛋'}
        </div>
      ) : (
        <div className="mt-3 grid max-h-48 grid-cols-2 gap-2 overflow-y-auto pr-1 sm:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7">
          {filteredEggs.map((egg) => {
            const selected = activeEgg?.id.toLowerCase() === egg.id.toLowerCase();
            const isSpecial = egg.id.toLowerCase().includes('mutation') || egg.id.toLowerCase().includes('worldtree');
            return (
              <button
                type="button"
                key={egg.id}
                aria-pressed={selected}
                onClick={() => setSelectedEggID(egg.id)}
                className={`flex min-w-0 flex-col items-center rounded-xl border p-2 text-center transition-all ${
                  selected
                    ? 'border-amber-400 bg-amber-50/80 ring-2 ring-amber-200'
                    : isSpecial
                      ? 'border-violet-100 bg-violet-50/30 hover:border-violet-300'
                      : 'border-slate-100 bg-slate-50/60 hover:border-amber-200 hover:bg-white'
                }`}
              >
                {egg.icon ? (
                  <img
                    src={`/assets/items/${encodeURIComponent(egg.icon)}.webp`}
                    alt={`${egg.name}图标`}
                    className="h-10 w-10 object-contain"
                  />
                ) : (
                  <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-100 text-amber-600">
                    <Egg size={18} />
                  </span>
                )}
                <span className="mt-1 w-full truncate text-[11px] font-bold text-slate-700">{egg.name}</span>
                <span className="w-full truncate font-mono text-[9px] text-slate-400">{egg.id}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Mode Content Summary & Controls */}
      <div className="mt-3 rounded-xl border border-slate-100 bg-slate-50/80 p-3">
        {mode === 'quick' ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-center gap-2.5">
              <PalIcon characterID={effectiveQuickPalID || undefined} name={quickPalEntry?.name || effectiveQuickPalID || '未选帕鲁'} className="h-10 w-10 shrink-0 rounded-xl" />
              <div className="min-w-0">
                <p className="text-xs font-bold text-slate-800">
                  {effectiveQuickPalID
                    ? `${quickPalEntry?.name || effectiveQuickPalID} (${effectiveQuickPalID})`
                    : (en ? 'Click a Pal card in the catalog above first' : '请在上方帕鲁网格点击选择一只孵化目标帕鲁')}
                </p>
                <p className="mt-0.5 text-[10px] font-semibold text-slate-500">
                  {en
                    ? `Egg shell: ${activeEgg?.name || '-'} · Hatch Lv.${effectiveQuickLevel}`
                    : `当前蛋壳：${activeEgg?.name || '未选'} · 孵化等级 Lv.${effectiveQuickLevel}（自动同步上方所选帕鲁）`}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                aria-label={en ? 'Egg target PalID' : '蛋内帕鲁 ID'}
                value={quickPalOverride}
                onChange={(event) => setQuickPalOverride(event.target.value)}
                placeholder={effectiveQuickPalID || '如 WorldTreeDragon'}
                className="w-36 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-700 focus:border-amber-400 focus:outline-none"
              />
              <label className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600">
                <span>Lv.</span>
                <input
                  aria-label={en ? 'Egg hatch level' : '蛋孵化等级'}
                  type="number"
                  min={1}
                  max={levelCap}
                  value={quickLevelOverride || String(effectiveQuickLevel)}
                  onChange={(event) => setQuickLevelOverride(event.target.value)}
                  className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold text-slate-700"
                />
              </label>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-center gap-2.5">
              <PalIcon characterID={customTemplate.PalID || undefined} name={customPalEntry?.name || customTemplate.PalID || '未配置'} className="h-10 w-10 shrink-0 rounded-xl" />
              <div className="min-w-0">
                <p className="text-xs font-bold text-violet-900">
                  {customTemplate.PalID
                    ? `${customPalEntry?.name || customTemplate.PalID} (${customTemplate.PalID}) · Lv.${customTemplate.Level ?? 1}`
                    : (en ? 'Select a Pal in the Custom Editor below first' : '请先在下方自定义编辑器中选择帕鲁或点击预设')}
                </p>
                <p className="mt-0.5 flex flex-wrap gap-2 text-[10px] font-semibold text-slate-600">
                  <span>{en ? `Shell: ${activeEgg?.name || '-'}` : `蛋壳：${activeEgg?.name || '未选'}`}</span>
                  <span>{en ? `Passives: ${customTemplate.Passives?.length ?? 0}` : `词条 ${customTemplate.Passives?.length ?? 0} 个`}</span>
                  <span>{en ? `Skills: ${customTemplate.ActiveSkills?.length ?? 0}` : `主动技能 ${customTemplate.ActiveSkills?.length ?? 0} 个`}</span>
                  {customTemplate.SkinId && <span className="text-pink-700">{en ? `Skin: ${customTemplate.SkinId}` : `装扮：${customTemplate.SkinId}`}</span>}
                  {customTemplate.IVs && <span className="text-emerald-700">IV {customTemplate.IVs.Health ?? 0}/{customTemplate.IVs.AttackShot ?? 0}/{customTemplate.IVs.Defense ?? 0}</span>}
                </p>
              </div>
            </div>
          </div>
        )}
      </div>

      {riskWarnings.length > 0 && (
        <div role="status" className="mt-3 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-900">
          {riskWarnings[0]}
        </div>
      )}

      {/* Bottom Stepper & One-Click Submit */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-bold text-slate-600">{en ? 'Quantity' : '发放数量'}</span>
          <div className="inline-flex items-center rounded-xl border border-slate-200 bg-white">
            <button
              type="button"
              aria-label={en ? 'Decrease egg count' : '减少帕鲁蛋数量'}
              onClick={() => clampCount(count - 1)}
              disabled={count <= 1}
              className="px-2.5 py-2 text-slate-600 hover:bg-slate-50 disabled:opacity-35"
            >
              <Minus size={12} />
            </button>
            <input
              aria-label={en ? 'Pal egg count' : '帕鲁蛋发放数量'}
              type="number"
              min={1}
              max={maxEggGrant}
              value={count}
              onChange={(event) => clampCount(Number(event.target.value))}
              className="w-12 border-x border-slate-100 py-1.5 text-center text-xs font-black text-slate-800 focus:outline-none"
            />
            <button
              type="button"
              aria-label={en ? 'Increase egg count' : '增加帕鲁蛋数量'}
              onClick={() => clampCount(count + 1)}
              disabled={count >= maxEggGrant}
              className="px-2.5 py-2 text-slate-600 hover:bg-slate-50 disabled:opacity-35"
            >
              <Plus size={12} />
            </button>
          </div>
          {([1, 5, 10, maxEggGrant] as const).map((presetQty) => (
            <button
              type="button"
              key={presetQty}
              onClick={() => clampCount(presetQty)}
              className={`rounded-lg border px-2 py-1 text-[10px] font-bold ${
                count === presetQty ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-slate-200 bg-white text-slate-500'
              }`}
            >
              ×{presetQty}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => void handleGrantEggs()}
          disabled={!canSubmit}
          className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-xs font-black text-white shadow-xs hover:bg-amber-600 disabled:opacity-40"
        >
          {(pending === 'give-pal-eggs' || pending === 'give-custom-pal-eggs') ? (
            <LoaderCircle size={14} className="animate-spin" />
          ) : (
            <Send size={14} />
          )}
          {en ? 'Grant Pal Eggs' : '发放帕鲁蛋'}
        </button>
      </div>
    </section>
  );
};
