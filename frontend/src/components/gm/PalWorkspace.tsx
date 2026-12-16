import React, { useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowDownToLine,
  Download,
  ExternalLink,
  FileJson,
  LoaderCircle,
  RefreshCw,
  Save,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  Sword,
  Trash2,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import { palDefenderGMApi } from '../../api/paldefenderGM';
import type {
  Pal,
  PalDefenderItemCatalogEntry,
  PalDefenderPalCatalogEntry,
  PalDefenderPalTemplate,
} from '../../types';
import { useDialogs } from '../ui/useDialogs';
import { useModalFocus } from '../ui/useModalFocus';
import { PalIcon } from './PalIcon';
import { useI18n } from '../../i18n';
import { CatalogFilterControls } from './CatalogFilterControls';
import { matchesCatalogEntry, useCatalogFacets } from './catalogFacets';
import { PalPresetsBar } from './PalPresetsBar';
import { detectPalVariant, evaluatePalRuleRisks, palBaseIdentity, variantExplanation, type PalPresetDefinition, type PalVariantKind } from './palRulesHelpers';
import { PalPickerSelectors } from './PalPickerSelectors';
import { PalEggGrantCard } from './PalEggGrantCard';

type ActionRunner = (key: string, action: () => Promise<unknown>, success: string) => Promise<boolean>;

const VARIANT_META: Record<PalVariantKind, { zh: string; en: string; badge: string }> = {
  normal: { zh: '普通', en: 'Normal', badge: 'bg-slate-100 text-slate-600 border-slate-200' },
  subspecies: { zh: '亚种', en: 'Subspecies', badge: 'bg-teal-50 text-teal-700 border-teal-200' },
  alpha: { zh: '头目 Alpha', en: 'Alpha', badge: 'bg-amber-50 text-amber-800 border-amber-200' },
  tower: { zh: '高塔 Boss', en: 'Tower Boss', badge: 'bg-fuchsia-50 text-fuchsia-800 border-fuchsia-200' },
  predator: { zh: '捕食者', en: 'Predator', badge: 'bg-rose-50 text-rose-700 border-rose-200' },
  raid: { zh: '突袭', en: 'Raid', badge: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  collab: { zh: '联动', en: 'Collab', badge: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  human: { zh: '人类伙伴', en: 'Human', badge: 'bg-sky-50 text-sky-700 border-sky-200' },
};

const VARIANT_FILTER_PILLS: ReadonlyArray<[string, string, string]> = [
  ['all', '全部', 'All'],
  ['normal', '普通', 'Normal'],
  ['subspecies', '属性亚种', 'Subspecies'],
  ['alpha', '头目 Alpha', 'Alpha'],
  ['tower', '高塔 Boss', 'Tower Boss'],
  ['predator', '捕食者', 'Predator'],
  ['raid', '突袭', 'Raid'],
  ['collab', '联动', 'Collab'],
];

const STAR_STEPS: ReadonlyArray<{ stars: number; condensed: number; partnerSkill: number; label: string }> = [
  { stars: 0, condensed: 0, partnerSkill: 1, label: '0★ (0)' },
  { stars: 1, condensed: 4, partnerSkill: 2, label: '1★ (4)' },
  { stars: 2, condensed: 20, partnerSkill: 3, label: '2★ (20)' },
  { stars: 3, condensed: 52, partnerSkill: 4, label: '3★ (52)' },
  { stars: 4, condensed: 116, partnerSkill: 5, label: '4★ (116)' },
];

const PASSIVE_TIERS = [
  ['all', '全部稀有度', 'All Tiers'],
  ['rainbow', '🌈 彩虹', 'Rainbow'],
  ['gold', '🥇 金色', 'Gold'],
  ['common', '⚪ 普通', 'Common'],
  ['negative', '🔻 负面', 'Negative'],
] as const;

const PASSIVE_CATEGORIES = [
  ['all', '全部分类', 'All Types'],
  ['combat', '战斗', 'Combat'],
  ['work', '作业', 'Work'],
  ['move', '移速', 'Movement'],
  ['survival', '生存', 'Survival'],
] as const;

const PASSIVE_TIER_BADGE: Record<string, string> = {
  rainbow: 'border-fuchsia-200 bg-gradient-to-r from-sky-50 via-violet-50 to-pink-50 text-violet-900',
  gold: 'border-amber-200 bg-amber-50/70 text-amber-900',
  common: 'border-slate-200 bg-white text-slate-700',
  negative: 'border-rose-200 bg-rose-50/70 text-rose-800',
};

export const PalWorkspace: React.FC<{
  identifier: string;
  playerName: string;
  online: boolean;
  canWrite: boolean;
  canManageTemplates: boolean;
  available: boolean;
  busy: boolean;
  pending: string;
  savePals: Pal[];
  palCatalog: PalDefenderPalCatalogEntry[];
  passiveCatalog: PalDefenderPalCatalogEntry[];
  itemCatalog?: PalDefenderItemCatalogEntry[];
  onRun: ActionRunner;
  onRelease: (pal: Pal) => Promise<boolean>;
}> = ({
  identifier,
  playerName,
  online,
  canWrite,
  canManageTemplates,
  available,
  busy,
  pending,
  savePals,
  palCatalog,
  passiveCatalog,
  itemCatalog,
  onRun,
  onRelease,
}) => {
  const { confirm } = useDialogs();
  const { locale } = useI18n();
  const en = locale === 'en-US';
  const facets = useCatalogFacets('pals');
  const queryClient = useQueryClient();

  const [palID, setPalID] = useState('');
  const [palLevel, setPalLevel] = useState('50');
  const [palCount, setPalCount] = useState('1');

  const [selectedTemplate, setSelectedTemplate] = useState('');
  const [templateCount, setTemplateCount] = useState('1');
  const [selectedExport, setSelectedExport] = useState('');

  const [editor, setEditor] = useState<TemplateEditor>(() => emptyTemplateEditor());
  const [activePresetId, setActivePresetId] = useState('');
  const [overlimitMode, setOverlimitMode] = useState(false);

  const [templateBase, setTemplateBase] = useState<PalDefenderPalTemplate | null>(null);
  const [templateImportMessage, setTemplateImportMessage] = useState('');
  const [templateImportError, setTemplateImportError] = useState('');
  const [customCount, setCustomCount] = useState('1');
  const [grantMessage, setGrantMessage] = useState('');

  const [palSearch, setPalSearch] = useState('');
  const [variantFilter, setVariantFilter] = useState('all');
  const [category, setCategory] = useState('');
  const [rarity, setRarity] = useState('');
  const [showAdvancedPals, setShowAdvancedPals] = useState(false);

  const [passiveSearch, setPassiveSearch] = useState('');
  const [passiveTierFilter, setPassiveTierFilter] = useState<string>('all');
  const [passiveCategoryFilter, setPassiveCategoryFilter] = useState<string>('all');

  const [releaseTarget, setReleaseTarget] = useState<Pal | null>(null);
  const [releaseConfirmation, setReleaseConfirmation] = useState('');
  const releaseDialog = useModalFocus(() => {
    if (!busy) setReleaseTarget(null);
  }, Boolean(releaseTarget));
  const editorSectionRef = useRef<HTMLElement>(null);

  const showEditor = () =>
    requestAnimationFrame(() => {
      const section = editorSectionRef.current;
      if (section && typeof section.scrollIntoView === 'function') {
        section.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });

  const palsQuery = useQuery({
    queryKey: ['paldefender-gm', 'pals', identifier],
    queryFn: () => palDefenderGMApi.pals(identifier),
    enabled: Boolean(available && identifier),
  });
  const templatesQuery = useQuery({
    queryKey: ['paldefender-gm', 'templates'],
    queryFn: palDefenderGMApi.templates,
    enabled: available,
  });
  const exportedQuery = useQuery({
    queryKey: ['paldefender-gm', 'exported-templates', identifier],
    queryFn: () => palDefenderGMApi.exportedPalTemplates(identifier),
    enabled: Boolean(identifier),
  });
  const skillsQuery = useQuery({
    queryKey: ['paldefender-gm', 'catalog', 'skills'],
    queryFn: () => (typeof palDefenderGMApi.skillCatalog === 'function' ? palDefenderGMApi.skillCatalog('', '', 5000) : Promise.resolve({ items: [], returned: 0 })),
    staleTime: 30 * 60 * 1000,
  });
  const skinsQuery = useQuery({
    queryKey: ['paldefender-gm', 'catalog', 'skins'],
    queryFn: () => (typeof palDefenderGMApi.skinCatalog === 'function' ? palDefenderGMApi.skinCatalog('', 500) : Promise.resolve({ items: [], returned: 0, live_available: false, catalog: { command: '/getskinids', output: '', entries: [] }, reference_url: '' })),
    staleTime: 10 * 60 * 1000,
  });
  const palRulesQuery = useQuery({
    queryKey: ['paldefender-gm', 'pal-rules'],
    queryFn: () => (typeof palDefenderGMApi.palRules === 'function' ? palDefenderGMApi.palRules() : Promise.resolve(null)),
    staleTime: 5 * 60 * 1000,
  });
  const fallbackItemCatalogQuery = useQuery({
    queryKey: ['paldefender-gm', 'item-catalog'],
    queryFn: () => palDefenderGMApi.items('', 5000),
    enabled: !itemCatalog || itemCatalog.length === 0,
    staleTime: 30 * 60 * 1000,
  });

  const effectiveItems = itemCatalog && itemCatalog.length > 0 ? itemCatalog : (fallbackItemCatalogQuery.data?.items ?? []);
  const palRules = palRulesQuery.data ?? undefined;
  const safeMaxLevel = palRules?.safe_max_level ?? 80;
  const hardMaxLevel = palRules?.hard_max_level ?? 255;
  const maxAllowedLevel = overlimitMode ? hardMaxLevel : safeMaxLevel;
  const maxSafePassives = palRules?.max_passives ?? 4;
  const maxActiveSkills = palRules?.max_active_skills ?? 3;
  const maxNormalGrant = palRules?.max_normal_grant ?? 100;
  const maxCustomGrant = palRules?.max_custom_grant ?? 20;

  const palByID = useMemo(
    () => new Map(palCatalog.map((pal) => [pal.id.toLowerCase(), pal])),
    [palCatalog],
  );

  const handleSelectVariantPill = (nextVariant: string) => {
    setVariantFilter(nextVariant);
    if (['alpha', 'tower', 'predator', 'raid', 'collab'].includes(nextVariant)) {
      setShowAdvancedPals(true);
    }
  };

  const filteredPalCatalog = useMemo(() => {
    return palCatalog
      .filter((pal) => {
        const variant = detectPalVariant(pal);
        const isV11Normal = pal.version === '1.1' && variant === 'normal';
        if (pal.kind === 'advanced' && !showAdvancedPals && !isV11Normal) return false;
        if (variantFilter !== 'all' && variant !== variantFilter) return false;
        if (matchesCatalogEntry('pals', facets, pal, palSearch, category, rarity)) return true;
        if (!category && !rarity && pal.en_name && palSearch.trim()) {
          return pal.en_name.toLowerCase().includes(palSearch.trim().toLowerCase());
        }
        return false;
      })
      .slice(0, 96);
  }, [palCatalog, showAdvancedPals, variantFilter, facets, palSearch, category, rarity]);

  const handleSelectPalFromGrid = (pal: PalDefenderPalCatalogEntry) => {
    setPalID(pal.id);
    setEditor((current) => (current.palID.trim() ? current : { ...current, palID: pal.id }));
  };

  const loadSelectedPalIntoEditor = (targetPalID?: string) => {
    const idToLoad = (targetPalID ?? palID).trim();
    if (!idToLoad) return;
    setEditor((current) => ({
      ...current,
      palID: idToLoad,
      level: palLevel || current.level || '50',
    }));
    showEditor();
  };

  const selectedPassiveIDs = useMemo(() => textList(editor.passives), [editor.passives]);
  const passiveByID = useMemo(
    () => new Map(passiveCatalog.map((passive) => [passive.id.toLowerCase(), passive])),
    [passiveCatalog],
  );
  const passiveCapReached = !overlimitMode && selectedPassiveIDs.length >= maxSafePassives;

  const filteredPassiveCatalog = useMemo(() => {
    const needle = passiveSearch.trim().toLowerCase();
    return passiveCatalog
      .filter((passive) => {
        if (selectedPassiveIDs.some((id) => id.toLowerCase() === passive.id.toLowerCase())) return false;
        if (passiveTierFilter !== 'all' && (passive.tier || 'common') !== passiveTierFilter) return false;
        if (passiveCategoryFilter !== 'all' && (passive.category || 'other') !== passiveCategoryFilter) return false;
        if (!needle) return true;
        const fields = [
          passive.id,
          passive.name,
          passive.en_name,
          passive.description,
          ...(passive.aliases ?? []),
        ];
        return fields.some((val) => Boolean(val && val.toLowerCase().includes(needle)));
      })
      .slice(0, 72);
  }, [passiveCatalog, selectedPassiveIDs, passiveTierFilter, passiveCategoryFilter, passiveSearch]);

  const currentCustomTemplate = useMemo(
    () => templateFromEditor(editor, templateBase),
    [editor, templateBase],
  );

  const editorPalEntry = editor.palID.trim() ? palByID.get(editor.palID.trim().toLowerCase()) : undefined;
  const quickPalEntry = palID.trim() ? palByID.get(palID.trim().toLowerCase()) : undefined;

  const quickRiskWarnings = useMemo(
    () => evaluatePalRuleRisks(palRules, {
      palID: palID.trim(),
      level: Number(palLevel) || 1,
      condensedPals: 0,
      passives: [],
      ivs: {},
      souls: {},
      safeMaxLevel,
      maxSafePassives,
    }),
    [palRules, palID, palLevel, safeMaxLevel, maxSafePassives],
  );

  const customRiskWarnings = useMemo(
    () => evaluatePalRuleRisks(palRules, {
      palID: currentCustomTemplate.PalID,
      level: currentCustomTemplate.Level ?? 1,
      condensedPals: currentCustomTemplate.CondensedPals ?? 0,
      gender: currentCustomTemplate.Gender,
      passives: currentCustomTemplate.Passives ?? [],
      ivs: currentCustomTemplate.IVs ?? {},
      souls: currentCustomTemplate.PalSouls ?? {},
      safeMaxLevel,
      maxSafePassives,
    }),
    [palRules, currentCustomTemplate, safeMaxLevel, maxSafePassives],
  );

  const directGrant = async () => {
    const level = Number(palLevel);
    const count = Number(palCount);
    if (!Number.isInteger(count) || count < 1 || count > maxNormalGrant) {
      setGrantMessage(`普通帕鲁发放数量必须是 1–${maxNormalGrant} 的整数。`);
      return;
    }
    if (!palID.trim() || !Number.isInteger(level) || level < 1 || level > maxAllowedLevel) {
      setGrantMessage(`等级需在 1–${maxAllowedLevel} 范围内。`);
      return;
    }
    const label = quickPalEntry ? `${quickPalEntry.name} (${palID.trim()})` : palID.trim();
    if (!await confirm({ message: `向 ${playerName} 发放 ${label} Lv.${level}，共 ${count} 只？` })) return;
    await onRun(
      'give-pal',
      async () => {
        const result = await palDefenderGMApi.givePals(identifier, {
          Pals: Array.from({ length: count }, () => ({ PalID: palID.trim(), Level: level })),
        });
        setGrantMessage(`普通发放：请求 ${count} 只，实际发放 ${result.Granted.Pals} 只。`);
        await queryClient.invalidateQueries({ queryKey: ['paldefender-gm', 'pals', identifier] });
      },
      `已向 ${playerName} 提交 ${count} 只 ${label} Lv.${level}`,
    );
  };

  const giveTemplate = async () => {
    const count = Number(templateCount);
    if (!Number.isInteger(count) || count < 1 || count > maxCustomGrant) {
      setGrantMessage(`模板发放数量必须是 1–${maxCustomGrant} 的整数。`);
      return;
    }
    if (!selectedTemplate) return;
    if (!await confirm({ message: `向 ${playerName} 发放模板 ${selectedTemplate}，共 ${count} 只？` })) return;
    await onRun(
      'give-template',
      async () => {
        const result = await palDefenderGMApi.givePalTemplates(identifier, {
          PalTemplates: Array.from({ length: count }, () => selectedTemplate),
        });
        setGrantMessage(`模板发放：请求 ${count} 只，实际发放 ${result.Granted.PalTemplates} 只。`);
        await queryClient.invalidateQueries({ queryKey: ['paldefender-gm', 'pals', identifier] });
      },
      `已向 ${playerName} 提交模板 ${selectedTemplate} × ${count}`,
    );
  };

  const exportPals = async () => {
    await onRun(
      'export-pals',
      async () => {
        const exported = await palDefenderGMApi.exportPals(identifier);
        const latest = exported.template_info;
        queryClient.setQueryData(
          ['paldefender-gm', 'exported-templates', identifier],
          (current: { player_id: string; templates: typeof exported.templates; reference_url: string } | undefined) => ({
            player_id: exported.player_id,
            templates: [
              ...exported.templates,
              ...(current?.templates ?? []).filter(
                (item) => !exported.templates.some((fresh) => fresh.name.toLowerCase() === item.name.toLowerCase()),
              ),
            ],
            reference_url: current?.reference_url ?? '',
          }),
        );
        setSelectedExport(latest.name);
        const defaultName = latest.name.replace(/\.json$/i, '').replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 64);
        setTemplateBase(exported.template);
        setEditor(editorFromTemplate(defaultName || 'exported_pal', exported.template));
        setTemplateImportError('');
        setTemplateImportMessage(`已导出玩家帕鲁并自动载入 ${latest.name}；可直接编辑或另存模板`);
        showEditor();
      },
      `已导出 ${playerName} 的帕鲁并载入模板编辑器`,
    );
  };

  const loadManagedTemplate = async () => {
    if (!selectedTemplate) return;
    const template = await palDefenderGMApi.template(selectedTemplate);
    setTemplateBase(template);
    setEditor(editorFromTemplate(selectedTemplate, template));
    if ((template.Level ?? 1) > safeMaxLevel || (template.Passives?.length ?? 0) > maxSafePassives) {
      setOverlimitMode(true);
    }
    showEditor();
  };

  const loadExportedTemplate = async () => {
    if (!selectedExport) return;
    const template = await palDefenderGMApi.exportedPalTemplate(identifier, selectedExport);
    const defaultName = selectedExport.replace(/\.json$/i, '').replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 64);
    setTemplateBase(template);
    setEditor(editorFromTemplate(defaultName || 'exported_pal', template));
    if ((template.Level ?? 1) > safeMaxLevel || (template.Passives?.length ?? 0) > maxSafePassives) {
      setOverlimitMode(true);
    }
    showEditor();
  };

  const importTemplateFile = async (file?: File) => {
    setTemplateImportMessage('');
    setTemplateImportError('');
    if (!file) return;
    if (file.size > 1024 * 1024) {
      setTemplateImportError('模板文件不能超过 1 MB');
      return;
    }
    try {
      const raw = JSON.parse(await file.text()) as unknown;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('模板必须是单个 JSON 对象');
      const template = raw as PalDefenderPalTemplate;
      if (typeof template.PalID !== 'string' || !template.PalID.trim()) throw new Error('模板缺少 PalID');
      const defaultName = file.name.replace(/\.json$/i, '').replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 64);
      setTemplateBase(template);
      setEditor(editorFromTemplate(defaultName || 'imported_pal', template));
      if ((template.Level ?? 1) > safeMaxLevel || (template.Passives?.length ?? 0) > maxSafePassives) {
        setOverlimitMode(true);
      }
      setTemplateImportMessage(`已导入 ${file.name}，可继续编辑、直接发放或另存模板`);
    } catch (error) {
      setTemplateImportError(error instanceof Error ? error.message : '模板解析失败');
    }
  };

  const createTemplate = async () => {
    setTemplateImportMessage('');
    setTemplateImportError('');
    showEditor();
    if (!available) {
      setTemplateImportError('PalDefender 当前不可用，无法创建模板文件');
      return;
    }
    if (!canManageTemplates) {
      setTemplateImportError('当前管理员缺少 security:write 权限，无法创建模板文件');
      return;
    }
    const templatePalID = editor.palID.trim() || palID.trim();
    if (!templatePalID) {
      setTemplateImportError('新建模板前请先在上方选择帕鲁，或在编辑器中填写 PalID');
      return;
    }
    const safePalID = templatePalID.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+/, '').slice(0, 36) || 'pal';
    const name = `pal_${safePalID}_${Date.now()}`.slice(0, 64);
    const template: PalDefenderPalTemplate = { PalID: templatePalID, Level: 1 };
    await onRun(
      'create-template',
      async () => {
        const result = await palDefenderGMApi.putTemplate(name, template);
        const savedName = result.template?.name || `${name}.json`;
        setTemplateBase(template);
        setEditor(editorFromTemplate(savedName, template));
        setSelectedTemplate(savedName);
        setTemplateImportMessage(`模板文件 ${savedName} 已创建；可继续编辑并点击“保存模板”更新文件`);
        await queryClient.invalidateQueries({ queryKey: ['paldefender-gm', 'templates'] });
      },
      `模板 ${name}.json 已创建`,
    );
  };

  const saveTemplate = async () => {
    const name = editor.name.trim();
    const template = templateFromEditor(editor, templateBase);
    if (!canManageTemplates || !name || !template.PalID) return;
    await onRun(
      'save-template',
      async () => {
        await palDefenderGMApi.putTemplate(name, template);
        setSelectedTemplate(name.endsWith('.json') ? name : `${name}.json`);
        await queryClient.invalidateQueries({ queryKey: ['paldefender-gm', 'templates'] });
      },
      `模板 ${name} 已保存`,
    );
  };

  const giveCustomPal = async () => {
    const template = templateFromEditor(editor, templateBase);
    const count = Number(customCount);
    if (!Number.isInteger(count) || count < 1 || count > maxCustomGrant) {
      setGrantMessage(`自定义发放数量必须是 1–${maxCustomGrant} 的整数。`);
      return;
    }
    if (!template.PalID) return;
    const palLabel = editorPalEntry ? `${editorPalEntry.name} (${template.PalID})` : template.PalID;
    if (!await confirm({ message: `向 ${playerName} 发放 ${palLabel} Lv.${template.Level ?? 1}，完全相同配置共 ${count} 只？` })) return;
    await onRun(
      'give-custom-pal',
      async () => {
        const result = await palDefenderGMApi.giveCustomPals(identifier, { Template: template, Count: count });
        setGrantMessage(`自定义发放：请求 ${count} 只，实际发放 ${result.Granted.PalTemplates} 只。`);
        await queryClient.invalidateQueries({ queryKey: ['paldefender-gm', 'pals', identifier] });
      },
      `已向 ${playerName} 提交自定义 ${palLabel} × ${count}${template.Passives?.length ? `（${template.Passives.length} 个指定词条）` : ''}`,
    );
  };

  const handleApplyPreset = (preset: PalPresetDefinition) => {
    setActivePresetId(preset.id);
    setEditor((current) => ({
      ...current,
      palID: current.palID.trim() || palID.trim(),
      ...(preset.patch.level !== undefined ? { level: preset.patch.level } : {}),
      partnerSkillLevel: preset.patch.partnerSkillLevel,
      condensedPals: preset.patch.condensedPals,
      ivHealth: preset.patch.ivHealth,
      ivAttackMelee: preset.patch.ivAttackMelee,
      ivAttackShot: preset.patch.ivAttackShot,
      ivDefense: preset.patch.ivDefense,
      soulHealth: preset.patch.soulHealth,
      soulAttack: preset.patch.soulAttack,
      soulDefense: preset.patch.soulDefense,
      soulCraftSpeed: preset.patch.soulCraftSpeed,
      ...(preset.patch.passives !== undefined ? { passives: preset.patch.passives } : {}),
    }));
  };

  const addPassive = (id: string) => {
    if (passiveCapReached) return;
    setEditor({ ...editor, passives: [...selectedPassiveIDs, id].join(', ') });
    setPassiveSearch('');
  };

  const removePassive = (id: string) =>
    setEditor({
      ...editor,
      passives: selectedPassiveIDs.filter((entry) => entry.toLowerCase() !== id.toLowerCase()).join(', '),
    });

  const toggleWorkSuitability = (workKey: string, defaultLevel: number) => {
    const current = editor.workSuitabilities[workKey];
    if (current && current.trim() !== '') {
      const next = { ...editor.workSuitabilities };
      delete next[workKey];
      setEditor({ ...editor, workSuitabilities: next });
    } else {
      setEditor({
        ...editor,
        workSuitabilities: { ...editor.workSuitabilities, [workKey]: String(defaultLevel) },
      });
    }
  };

  const teamCount = palsQuery.data?.Meta.TeamCount ?? 0;
  const palboxCount = palsQuery.data?.Meta.PalboxCount ?? 0;
  const baseCampCount = palsQuery.data?.Meta.BaseCampCount ?? 0;
  const disabled = !canWrite || !available || busy;

  return (
    <div className="space-y-5 p-4 sm:p-5">
      <div className="grid gap-5 xl:grid-cols-2">
        {/* Top-Left: Visual Pal Catalog & Quick Grant */}
        <section className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="flex items-center gap-2 text-sm font-bold text-slate-800">
                <Sword size={16} className="text-sky-500" />
                {en ? 'Select & Grant Pals' : '点选帕鲁与快速发放'}
              </h3>
              <p className="mt-0.5 text-[11px] font-semibold text-slate-400">
                {en
                  ? 'Click any Pal card below to grant directly or load into the Custom Build Editor.'
                  : '点击卡片即可选中并识别同名不同变体 ID，支持一键快速发放或载入下方自定义流派编辑器。'}
              </p>
            </div>

          </div>

          {/* Selected Pal Banner + Safe Level & Quantity */}
          <div className="mt-3 rounded-xl border border-sky-100 bg-sky-50/50 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2.5">
                <PalIcon characterID={palID || undefined} name={quickPalEntry?.name || palID || '未选帕鲁'} className="h-10 w-10 shrink-0 rounded-xl" />
                <div className="min-w-0">
                  {palID.trim() ? (
                    <>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-xs font-black text-slate-800">{quickPalEntry?.name || palID}</span>
                        {quickPalEntry && <VariantBadge pal={quickPalEntry} en={en} />}
                      </div>
                      <p className="truncate font-mono text-[10px] text-slate-500">{palID}</p>
                    </>
                  ) : (
                    <p className="text-xs font-semibold text-slate-400">
                      {en ? 'Click a Pal card in the catalog below' : '请从下方帕鲁图鉴网格中点击选择帕鲁'}
                    </p>
                  )}
                </div>
              </div>
              {palID.trim() && (
                <button
                  type="button"
                  onClick={() => loadSelectedPalIntoEditor()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-violet-200 bg-white px-3 py-1.5 text-xs font-bold text-violet-700 shadow-2xs hover:bg-violet-50"
                >
                  <ArrowDownToLine size={13} />
                  {en ? 'Load into Custom Editor' : '载入自定义编辑器'}
                </button>
              )}
            </div>

            <div className="mt-2.5 flex items-center gap-2">
              <span className="text-[11px] font-bold text-slate-500">已选 ID</span>
              <input
                aria-label="帕鲁 ID"
                value={palID}
                onChange={(event) => setPalID(event.target.value)}
                placeholder="点击下方卡片点选，或输入如 Anubis / WorldTreeDragon"
                className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-700 focus:border-sky-500 focus:outline-none"
              />
            </div>

            {quickPalEntry && (() => {
              const baseKey = palBaseIdentity(quickPalEntry.id);
              const siblings = baseKey
                ? palCatalog.filter((entry) => palBaseIdentity(entry.id) === baseKey)
                : [];
              const currentVariant = detectPalVariant(quickPalEntry);
              return (
                <div className="mt-2.5 rounded-xl border border-slate-200/80 bg-white/90 px-3 py-2">
                  {siblings.length > 1 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] font-bold text-slate-500">{en ? 'Forms:' : '同帕鲁形态：'}</span>
                      {siblings.map((sibling) => {
                        const active = sibling.id.toLowerCase() === quickPalEntry.id.toLowerCase();
                        return (
                          <button
                            type="button"
                            key={sibling.id}
                            onClick={() => setPalID(sibling.id)}
                            aria-pressed={active}
                            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-bold transition ${
                              active
                                ? 'border-sky-400 bg-sky-50 text-sky-800'
                                : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300'
                            }`}
                          >
                            <span>{sibling.name}</span>
                            <VariantBadge pal={sibling} en={en} />
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <p className={`${siblings.length > 1 ? 'mt-1.5' : ''} text-[11px] font-medium text-slate-500`}>
                    {variantExplanation(currentVariant, quickPalEntry.id, en)}
                  </p>
                </div>
              );
            })()}

            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div>
                <div className="flex items-center justify-between text-xs font-bold text-slate-600">
                  <span>{en ? `Level (1–${maxAllowedLevel})` : `等级 (1–${maxAllowedLevel})`}</span>
                  <div className="flex gap-1">
                    {([1, 50, 65, safeMaxLevel] as const).map((lv) => (
                      <button
                        type="button"
                        key={lv}
                        onClick={() => setPalLevel(String(lv))}
                        className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                          Number(palLevel) === lv ? 'bg-sky-600 text-white' : 'bg-white text-slate-500 border border-slate-200'
                        }`}
                      >
                        Lv.{lv}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="mt-1.5 flex items-center gap-2">
                  <input
                    type="range"
                    min={1}
                    max={maxAllowedLevel}
                    value={Math.min(maxAllowedLevel, Math.max(1, Number(palLevel) || 1))}
                    onChange={(event) => setPalLevel(event.target.value)}
                    className="h-1.5 flex-1 accent-sky-600"
                  />
                  <input
                    aria-label="帕鲁等级"
                    type="number"
                    min={1}
                    max={maxAllowedLevel}
                    value={palLevel}
                    onChange={(event) => setPalLevel(event.target.value)}
                    className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-center text-xs font-bold text-slate-700"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-xs font-bold text-slate-600">
                  <span>{en ? `Quantity (1–${maxNormalGrant})` : `数量 (1–${maxNormalGrant})`}</span>
                  <div className="flex gap-1">
                    {([1, 5, 10] as const).map((qty) => (
                      <button
                        type="button"
                        key={qty}
                        onClick={() => setPalCount(String(qty))}
                        className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                          Number(palCount) === qty ? 'bg-slate-800 text-white' : 'bg-white text-slate-500 border border-slate-200'
                        }`}
                      >
                        ×{qty}
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  aria-label="普通帕鲁发放数量"
                  type="number"
                  min={1}
                  max={maxNormalGrant}
                  value={palCount}
                  onChange={(event) => setPalCount(event.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 focus:border-sky-500 focus:outline-none"
                />
              </div>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-2 text-[11px] font-bold text-slate-500">
              <input
                aria-label="显示高级帕鲁内容"
                type="checkbox"
                checked={showAdvancedPals}
                onChange={(event) => setShowAdvancedPals(event.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500"
              />
              显示高级帕鲁内容（头目 / 高塔 Boss / 捕食者 / 突袭）
            </label>
          </div>

          <label className="relative mt-2.5 block">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              aria-label={en ? 'Search Pal catalog' : '搜索帕鲁目录'}
              value={palSearch}
              onChange={(event) => setPalSearch(event.target.value)}
              placeholder={en ? 'Chinese or English name or PalID' : '搜索中英文名称或 PalID（如 枯星龙、阿努比斯、Astralym）'}
              className="w-full rounded-xl border border-slate-200 py-2.5 pl-9 pr-3 text-xs font-semibold text-slate-700 focus:border-sky-500 focus:outline-none"
            />
          </label>

          {/* Variant Filter Pills */}
          <div className="mt-2.5 flex flex-wrap gap-1.5" role="group" aria-label={en ? 'Filter by Pal variant' : '按帕鲁变体筛选'}>
            {VARIANT_FILTER_PILLS.map(([id, zhLabel, enLabel]) => (
              <button
                type="button"
                key={id}
                aria-pressed={variantFilter === id}
                onClick={() => handleSelectVariantPill(id)}
                className={`rounded-full border px-2.5 py-1 text-[10px] font-bold transition-colors ${
                  variantFilter === id
                    ? 'border-sky-400 bg-sky-100 text-sky-900'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {en ? enLabel : zhLabel}
              </button>
            ))}
          </div>

          <CatalogFilterControls kind="pals" facets={facets} entries={palCatalog} category={category} setCategory={setCategory} rarity={rarity} setRarity={setRarity} />

          <div className="mt-3 grid max-h-60 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2 2xl:grid-cols-3">
            {filteredPalCatalog.map((pal) => {
              const active = palID.toLowerCase() === pal.id.toLowerCase();
              return (
                <button
                  type="button"
                  key={pal.id}
                  onClick={() => handleSelectPalFromGrid(pal)}
                  aria-pressed={active}
                  className={`flex min-w-0 items-center gap-2.5 rounded-xl border p-2 text-left transition-colors ${
                    active ? 'border-sky-400 bg-sky-50 ring-1 ring-sky-200' : 'border-slate-100 bg-slate-50/70 hover:border-slate-300 hover:bg-white'
                  }`}
                >
                  <PalIcon characterID={pal.id} name={pal.name} className="h-9 w-9 shrink-0 rounded-lg" />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-1">
                      <span className="truncate text-[11px] font-bold text-slate-800">{pal.name}</span>
                      <VariantBadge pal={pal} en={en} />
                      {pal.version === '1.1' && (
                        <span className="rounded bg-sky-600 px-1 py-0.5 text-[8px] font-black text-white">v1.1</span>
                      )}
                    </span>
                    <span className="mt-0.5 block truncate font-mono text-[9px] text-slate-400">{pal.id}</span>
                  </span>
                </button>
              );
            })}
          </div>

          {quickRiskWarnings.length > 0 && (
            <RiskWarningBanner warnings={quickRiskWarnings} />
          )}

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void directGrant()}
              disabled={disabled || !palID.trim()}
              className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-bold text-white disabled:opacity-40"
            >
              {pending === 'give-pal' ? <LoaderCircle size={14} className="animate-spin" /> : <Send size={14} />}
              发放帕鲁
            </button>
            <button
              type="button"
              onClick={() => loadSelectedPalIntoEditor()}
              disabled={!palID.trim()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-violet-200 bg-violet-50 px-3 py-2.5 text-xs font-bold text-violet-700 disabled:opacity-40"
            >
              <Sparkles size={13} />
              定制词条/技能后发放
            </button>
            <a href="https://paldb.cc/cn/Pal" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-bold text-sky-600">
              图鉴参考 <ExternalLink size={12} />
            </a>
          </div>

          <div className="mt-4 grid grid-cols-3 gap-2 border-t border-slate-100 pt-3">
            <SmallCount label="队伍 (上限 5)" value={teamCount} />
            <SmallCount label="帕鲁终端" value={palboxCount} />
            <SmallCount label="基地工作" value={baseCampCount} />
          </div>
        </section>

        {/* Top-Right: Saved Templates & Player Pal Export */}
        <section className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-800">
              <FileJson size={16} className="text-violet-500" />
              模板发放与导出
            </h3>
            <p className="mt-1 text-[11px] font-semibold text-slate-400">
              导出的现有帕鲁先读取到编辑器，再另存为可复用模板（单次最多发放 {maxCustomGrant} 只）。
            </p>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <label className="text-xs font-bold text-slate-600">
              已保存模板
              <select
                aria-label="已保存模板"
                value={selectedTemplate}
                onChange={(event) => setSelectedTemplate(event.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-semibold text-slate-700"
              >
                <option value="">请选择</option>
                {(templatesQuery.data?.templates ?? []).map((template) => (
                  <option key={template.name} value={template.name}>
                    {template.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-bold text-slate-600">
              导出文件
              <select
                aria-label="导出帕鲁模板"
                value={selectedExport}
                onChange={(event) => setSelectedExport(event.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-semibold text-slate-700"
              >
                <option value="">请选择</option>
                {(exportedQuery.data?.templates ?? []).map((template) => (
                  <option key={template.name} value={template.name}>
                    {template.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-bold text-slate-600">
              发放数量
              <input
                aria-label="模板发放数量"
                type="number"
                min={1}
                max={maxCustomGrant}
                value={templateCount}
                onChange={(event) => setTemplateCount(event.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-xs font-semibold text-slate-700 focus:border-violet-500 focus:outline-none"
              />
            </label>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void giveTemplate()}
              disabled={disabled || !selectedTemplate}
              className="inline-flex items-center gap-2 rounded-xl bg-violet-600 px-4 py-2.5 text-xs font-bold text-white disabled:opacity-40"
            >
              {pending === 'give-template' ? <LoaderCircle size={14} className="animate-spin" /> : <Upload size={14} />}
              发放模板
            </button>
            <button
              type="button"
              onClick={() => void loadManagedTemplate()}
              disabled={!selectedTemplate}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2.5 text-xs font-bold text-slate-600 disabled:opacity-40"
            >
              <FileJson size={14} />
              编辑模板
            </button>
            <button
              type="button"
              onClick={() => void exportPals()}
              disabled={!canWrite || busy || !identifier || !online}
              title={online ? '通过 PalDefender 导出玩家当前帕鲁' : 'PalDefender /exportpals 需要玩家在线并完成角色加载'}
              className="inline-flex items-center gap-2 rounded-xl border border-sky-200 bg-sky-50 px-3 py-2.5 text-xs font-bold text-sky-700 disabled:opacity-40"
            >
              {pending === 'export-pals' ? <LoaderCircle size={14} className="animate-spin" /> : <Download size={14} />}
              导出玩家帕鲁
            </button>
            <button
              type="button"
              onClick={() => void loadExportedTemplate()}
              disabled={!selectedExport}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2.5 text-xs font-bold text-slate-600 disabled:opacity-40"
            >
              <RefreshCw size={14} />
              载入导出文件
            </button>
          </div>

          {!online && (
            <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-[11px] font-semibold leading-5 text-amber-800">
              玩家离线时 PalDefender 不会加载用于导出的帕鲁容器。请让玩家进入服务器并完成角色加载后再导出；以前已经导出的文件仍可在上方选择和编辑。
            </p>
          )}

          {/* Live Server Rules Summary Card */}
          <div className="mt-4 rounded-xl border border-slate-100 bg-slate-50/80 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-black text-slate-700">
                <ShieldAlert size={13} className="text-sky-600" />
                {en ? 'Active Server Pal Rules' : '当前服务器帕鲁规则基线'}
              </span>
              <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-bold text-slate-500">
                {palRules?.configured ? (en ? 'Live Config' : '已读取实时配置') : (en ? 'Official v1.1 Defaults' : '官方 v1.1 默认安全基线')}
              </span>
            </div>
            <div className="mt-2 flex flex-wrap gap-2 text-[10px] font-semibold text-slate-600">
              <span className="rounded-lg bg-white px-2 py-1">官方满级：<strong>Lv.{safeMaxLevel}</strong></span>
              <span className="rounded-lg bg-white px-2 py-1">词条上限：<strong>{maxSafePassives} 个</strong></span>
              <span className="rounded-lg bg-white px-2 py-1">主动技能：<strong>{maxActiveSkills} 个</strong></span>
              <span className="rounded-lg bg-white px-2 py-1">
                最高星级：<strong>{palRules?.anti_cheat.pal_stats_max_rank ?? 4}★</strong>
              </span>
              {palRules?.anti_cheat.do_action_upon_illegal_pal_stats && (
                <span className="rounded-lg bg-amber-50 px-2 py-1 text-amber-800">
                  异常属性处置：<strong>{palRules.anti_cheat.do_action_upon_illegal_pal_stats}</strong>
                </span>
              )}
              {(palRules?.default_rule?.BannedPalIDs?.length ?? 0) > 0 && (
                <span className="rounded-lg bg-rose-50 px-2 py-1 text-rose-700">
                  ImportRules 禁用：<strong>{palRules?.default_rule?.BannedPalIDs?.length} 种</strong>
                </span>
              )}
            </div>
          </div>
        </section>
      </div>

      {/* T10: Standalone Pal Egg & Special Egg Grant Card */}
      <PalEggGrantCard
        locale={locale}
        identifier={identifier}
        playerName={playerName}
        canWrite={canWrite}
        available={available}
        busy={busy}
        pending={pending}
        itemCatalog={effectiveItems}
        palCatalog={palCatalog}
        selectedPalID={palID}
        selectedPalLevel={Number(palLevel) || 1}
        customTemplate={currentCustomTemplate}
        maxEggGrant={palRules?.max_egg_grant ?? 20}
        safeMaxLevel={safeMaxLevel}
        overlimitEnabled={overlimitMode}
        riskWarnings={palID ? quickRiskWarnings : customRiskWarnings}
        onRun={onRun}
        onStatusMessage={setGrantMessage}
      />

      {/* Custom PalTemplate Visual Build Editor */}
      <section ref={editorSectionRef} className="scroll-mt-6 rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-800">
              <Save size={16} className="text-emerald-500" />
              PalTemplate 自定义流派编辑器
            </h3>
            <p className="mt-0.5 text-[11px] font-semibold text-slate-400">
              全程点选预设、星级、词条、装扮与技能即可发放或封装进帕鲁蛋；持久保存模板需 security:write 权限。
            </p>
          </div>
          <label className={`inline-flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-bold ${
            overlimitMode ? 'border-rose-300 bg-rose-50 text-rose-700' : 'border-slate-200 bg-slate-50 text-slate-600'
          }`}>
            <input
              aria-label="开启高级/超限模式"
              type="checkbox"
              checked={overlimitMode}
              onChange={(event) => setOverlimitMode(event.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300 text-rose-600"
            />
            {en ? 'Overlimit Mode (Lv.81–255 / >4 Passives)' : '高级/超限模式（解锁 Lv.81~255 与 >4 词条）'}
          </label>
        </div>

        {overlimitMode && (
          <p role="status" className="mt-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] font-bold text-rose-700">
            超限风险提示：Palworld v1.1 官方最高等级为 Lv.{safeMaxLevel}、合法被动词条上限为 {maxSafePassives} 个。超出上限的帕鲁在开启属性反作弊检测（palStatsDetectionEnabled）的服务器上可能触发告警或踢出。
          </p>
        )}

        {/* JSON Import / New File Bar */}
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-2xl border border-sky-100 bg-sky-50/50 p-3">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-sky-600 px-3 py-2 text-xs font-bold text-white">
            <Upload size={14} />
            导入 JSON 模板
            <input
              aria-label="导入帕鲁模板文件"
              type="file"
              accept=".json,application/json"
              className="sr-only"
              onChange={(event) => {
                const file = event.target.files?.[0];
                void importTemplateFile(file);
                event.target.value = '';
              }}
            />
          </label>
          <button
            type="button"
            onClick={() => void createTemplate()}
            disabled={busy}
            title="立即创建一个最小可用的 PalTemplate JSON 文件"
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-600 disabled:opacity-40"
          >
            {pending === 'create-template' ? <LoaderCircle size={14} className="animate-spin" /> : <FileJson size={14} />}
            新建模板文件
          </button>
          {palID.trim() && editor.palID.trim().toLowerCase() !== palID.trim().toLowerCase() && (
            <button
              type="button"
              onClick={() => loadSelectedPalIntoEditor()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-violet-200 bg-white px-3 py-2 text-xs font-bold text-violet-700"
            >
              <ArrowDownToLine size={13} />
              同步上方所选帕鲁 ({quickPalEntry?.name || palID})
            </button>
          )}
        </div>

        {templateImportMessage && <p role="status" className="mt-2 rounded-xl bg-emerald-50 px-3 py-2 text-[11px] font-semibold text-emerald-700">{templateImportMessage}</p>}
        {templateImportError && <p role="alert" className="mt-2 rounded-xl bg-rose-50 px-3 py-2 text-[11px] font-semibold text-rose-700">导入失败：{templateImportError}</p>}
        {grantMessage && <p role="status" className="mt-2 rounded-xl bg-sky-50 px-3 py-2 text-[11px] font-semibold text-sky-700">{grantMessage}</p>}

        {/* T12: 6 One-Click Build Presets */}
        <PalPresetsBar locale={locale} activePresetId={activePresetId} onApply={handleApplyPreset} />

        {/* Core Identity + Safe Level + Star Condensation Row */}
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-600">目标帕鲁 (PalID)</span>
              {editorPalEntry && <VariantBadge pal={editorPalEntry} en={en} />}
            </div>
            <div className="mt-1.5 flex items-center gap-2">
              <PalIcon characterID={editor.palID || undefined} name={editorPalEntry?.name || editor.palID || '未选'} className="h-8 w-8 shrink-0 rounded-lg" />
              <input
                aria-label="PalID"
                value={editor.palID}
                onChange={(event) => setEditor({ ...editor, palID: event.target.value })}
                placeholder="从上方点击或输入如 Anubis"
                className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs font-semibold text-slate-700 focus:border-sky-500 focus:outline-none"
              />
            </div>
          </div>

          <TextField
            label="昵称"
            value={editor.nickname}
            onChange={(value) => setEditor({ ...editor, nickname: value })}
            placeholder="可选自定义昵称"
          />

          <label className="text-xs font-bold text-slate-600">
            性别
            <select
              aria-label="性别"
              value={editor.gender}
              onChange={(event) => setEditor({ ...editor, gender: event.target.value })}
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-semibold text-slate-700"
            >
              <option value="">默认随机</option>
              <option value="Male">雄性 (Male)</option>
              <option value="Female">雌性 (Female)</option>
              <option value="None">无性别 (None)</option>
            </select>
          </label>

          <TextField
            label="模板名称"
            value={editor.name}
            onChange={(value) => setEditor({ ...editor, name: value })}
            placeholder="例如 reward_anubis"
          />
        </div>

        {/* Safe Level Slider + Condensation Star Pills + Awakening/Shiny */}
        <div className="mt-3 grid gap-3 lg:grid-cols-12">
          <div className="rounded-xl border border-slate-200 p-3 lg:col-span-5">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <span className={`text-xs font-bold ${Number(editor.level) > safeMaxLevel ? 'text-rose-700' : 'text-slate-700'}`}>
                等级 (1–{maxAllowedLevel})
              </span>
              <div className="flex flex-wrap gap-1">
                {([1, 30, 50, 65, safeMaxLevel] as const).map((lv) => (
                  <button
                    type="button"
                    key={lv}
                    onClick={() => setEditor({ ...editor, level: String(lv) })}
                    className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${
                      Number(editor.level) === lv ? 'bg-sky-600 text-white' : 'border border-slate-200 bg-slate-50 text-slate-600'
                    }`}
                  >
                    Lv.{lv}
                  </button>
                ))}
              </div>
            </div>
            <div className="mt-2 flex items-center gap-2.5">
              <input
                type="range"
                min={1}
                max={maxAllowedLevel}
                value={Math.min(maxAllowedLevel, Math.max(1, Number(editor.level) || 1))}
                onChange={(event) => setEditor({ ...editor, level: event.target.value })}
                className={`h-1.5 flex-1 ${Number(editor.level) > safeMaxLevel ? 'accent-rose-600' : 'accent-sky-600'}`}
              />
              <input
                aria-label="等级"
                type="number"
                min={1}
                max={maxAllowedLevel}
                value={editor.level}
                onChange={(event) => setEditor({ ...editor, level: event.target.value })}
                className="w-16 rounded-lg border border-slate-200 px-2 py-1 text-center text-xs font-bold text-slate-700"
              />
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 p-3 lg:col-span-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-700">浓缩星级（联动伙伴技能 Lv.1~5）</span>
              <div className="flex items-center gap-1.5 text-[10px] font-bold text-slate-600">
                <span>技能Lv</span>
                <input
                  aria-label="伙伴技能等级"
                  type="number"
                  min={1}
                  max={5}
                  value={editor.partnerSkillLevel}
                  onChange={(event) => setEditor({ ...editor, partnerSkillLevel: event.target.value })}
                  className="w-11 rounded border border-slate-200 px-1 py-0.5 text-center text-[11px] font-bold text-amber-800"
                />
                <span>浓缩</span>
                <input
                  aria-label="浓缩数量 / 星级进度"
                  type="number"
                  min={0}
                  max={116}
                  value={editor.condensedPals}
                  onChange={(event) => setEditor({ ...editor, condensedPals: event.target.value })}
                  className="w-14 rounded border border-slate-200 px-1 py-0.5 text-center text-[11px] font-bold text-amber-800"
                />
              </div>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="浓缩星级点选">
              {STAR_STEPS.map((step) => {
                const selected = Number(editor.condensedPals || '0') === step.condensed;
                return (
                  <button
                    type="button"
                    key={step.stars}
                    aria-pressed={selected}
                    onClick={() =>
                      setEditor({
                        ...editor,
                        condensedPals: String(step.condensed),
                        partnerSkillLevel: String(step.partnerSkill),
                      })
                    }
                    className={`flex-1 rounded-lg border px-2 py-1.5 text-[11px] font-black transition-colors ${
                      selected
                        ? 'border-amber-400 bg-amber-50 text-amber-900 ring-1 ring-amber-200'
                        : 'border-slate-200 bg-slate-50/70 text-slate-600 hover:bg-white'
                    }`}
                  >
                    {step.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 lg:col-span-2">
            <CheckboxEditor label="闪光稀有" checked={editor.shiny} onChange={(checked) => setEditor({ ...editor, shiny: checked })} />
            <CheckboxEditor label="觉醒个体" checked={editor.isAwakening} onChange={(checked) => setEditor({ ...editor, isAwakening: checked })} />
          </div>
        </div>

        {/* IV (0/50/100) & Pal Souls (0/10/20) Visual Sliders + Quick Capsules */}
        <div className="mt-3 grid gap-3 lg:grid-cols-2">
          <div className="rounded-2xl border border-slate-200/80 bg-slate-50/40 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-black text-slate-700">个体值 IV (0–100)</span>
              <div className="flex items-center gap-1">
                <span className="text-[10px] font-semibold text-slate-400">全属性快捷：</span>
                {([0, 50, 100] as const).map((val) => (
                  <button
                    type="button"
                    key={val}
                    onClick={() =>
                      setEditor({
                        ...editor,
                        ivHealth: String(val),
                        ivAttackMelee: String(val),
                        ivAttackShot: String(val),
                        ivDefense: String(val),
                      })
                    }
                    className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-bold text-slate-700 hover:border-sky-300 hover:bg-sky-50"
                  >
                    全 {val}
                  </button>
                ))}
              </div>
            </div>
            <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
              <StatQuickSlider label="IV 生命" max={100} pills={[0, 50, 100]} value={editor.ivHealth} onChange={(v) => setEditor({ ...editor, ivHealth: v })} />
              <StatQuickSlider label="IV 近战攻击" max={100} pills={[0, 50, 100]} value={editor.ivAttackMelee} onChange={(v) => setEditor({ ...editor, ivAttackMelee: v })} />
              <StatQuickSlider label="IV 远程攻击" max={100} pills={[0, 50, 100]} value={editor.ivAttackShot} onChange={(v) => setEditor({ ...editor, ivAttackShot: v })} />
              <StatQuickSlider label="IV 防御" max={100} pills={[0, 50, 100]} value={editor.ivDefense} onChange={(v) => setEditor({ ...editor, ivDefense: v })} />
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200/80 bg-slate-50/40 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-black text-slate-700">帕鲁之魂强化 (0–20)</span>
              <div className="flex items-center gap-1">
                <span className="text-[10px] font-semibold text-slate-400">全属性快捷：</span>
                {([0, 10, 20] as const).map((val) => (
                  <button
                    type="button"
                    key={val}
                    onClick={() =>
                      setEditor({
                        ...editor,
                        soulHealth: val === 0 ? '' : String(val),
                        soulAttack: val === 0 ? '' : String(val),
                        soulDefense: val === 0 ? '' : String(val),
                        soulCraftSpeed: val === 0 ? '' : String(val),
                      })
                    }
                    className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-bold text-slate-700 hover:border-violet-300 hover:bg-violet-50"
                  >
                    全 {val}
                  </button>
                ))}
              </div>
            </div>
            <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
              <StatQuickSlider label="魂强化 生命" max={20} pills={[0, 10, 20]} value={editor.soulHealth} onChange={(v) => setEditor({ ...editor, soulHealth: v })} />
              <StatQuickSlider label="魂强化 攻击" max={20} pills={[0, 10, 20]} value={editor.soulAttack} onChange={(v) => setEditor({ ...editor, soulAttack: v })} />
              <StatQuickSlider label="魂强化 防御" max={20} pills={[0, 10, 20]} value={editor.soulDefense} onChange={(v) => setEditor({ ...editor, soulDefense: v })} />
              <StatQuickSlider label="魂强化 作业速度" max={20} pills={[0, 10, 20]} value={editor.soulCraftSpeed} onChange={(v) => setEditor({ ...editor, soulCraftSpeed: v })} />
            </div>
          </div>
        </div>

        {/* Passive Skills Selector with Rarity & Category Filter Capsules + Max 4 Guard */}
        <section className="mt-4 rounded-2xl border border-violet-100 bg-violet-50/40 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="flex items-center gap-2 text-xs font-black text-violet-800">
                <Sparkles size={14} />
                指定被动词条（支持彩虹 / 金色稀有度与功能分类点选）
              </h4>
              <p className="mt-0.5 text-[10px] font-semibold text-violet-500">
                支持中文名、英文名、社区别名（如 不动王之心、保姆、重甲）或内部 ID 搜索；游戏合法上限为 {maxSafePassives} 个词条。
              </p>
            </div>
            <div className="flex items-center gap-2">
              {selectedPassiveIDs.length > 0 && (
                <button
                  type="button"
                  onClick={() => setEditor({ ...editor, passives: '' })}
                  className="text-[10px] font-bold text-slate-400 hover:text-rose-600"
                >
                  清空词条
                </button>
              )}
              <span className={`rounded-full px-2.5 py-1 text-[10px] font-black ${
                selectedPassiveIDs.length > maxSafePassives
                  ? 'bg-rose-100 text-rose-800'
                  : selectedPassiveIDs.length === maxSafePassives
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-white text-violet-700'
              }`}>
                已选 {selectedPassiveIDs.length} / {maxSafePassives}
              </span>
            </div>
          </div>

          {selectedPassiveIDs.length > 0 && (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {selectedPassiveIDs.map((id) => {
                const entry = passiveByID.get(id.toLowerCase());
                const badgeTone = PASSIVE_TIER_BADGE[entry?.tier || 'common'] || PASSIVE_TIER_BADGE.common;
                return (
                  <button
                    type="button"
                    key={id}
                    onClick={() => removePassive(id)}
                    aria-label={`移除词条 ${entry?.name || id}`}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-bold shadow-2xs ${badgeTone}`}
                  >
                    <span>{entry?.name || id}</span>
                    {entry && <span className="font-mono text-[9px] opacity-65">{id}</span>}
                    <X size={11} />
                  </button>
                );
              })}
            </div>
          )}

          <div className="mt-3 flex flex-wrap gap-1.5">
            {PASSIVE_TIERS.map(([id, zhLabel, enLabel]) => (
              <button
                type="button"
                key={id}
                aria-pressed={passiveTierFilter === id}
                onClick={() => setPassiveTierFilter(id)}
                className={`rounded-full border px-2.5 py-1 text-[10px] font-bold ${
                  passiveTierFilter === id
                    ? 'border-violet-400 bg-violet-100 text-violet-900'
                    : 'border-violet-100 bg-white text-slate-600 hover:bg-violet-50'
                }`}
              >
                {en ? enLabel : zhLabel}
              </button>
            ))}
            <span className="mx-1 self-center text-slate-300">·</span>
            {PASSIVE_CATEGORIES.map(([id, zhLabel, enLabel]) => (
              <button
                type="button"
                key={id}
                aria-pressed={passiveCategoryFilter === id}
                onClick={() => setPassiveCategoryFilter(id)}
                className={`rounded-full border px-2.5 py-1 text-[10px] font-bold ${
                  passiveCategoryFilter === id
                    ? 'border-sky-400 bg-sky-100 text-sky-900'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {en ? enLabel : zhLabel}
              </button>
            ))}
          </div>

          <label className="relative mt-2.5 block">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              aria-label="搜索被动词条"
              value={passiveSearch}
              onChange={(event) => setPassiveSearch(event.target.value)}
              placeholder="例如 鬼神、传说、卓绝技艺、吸血鬼、明镜止水、不动王之心、Legend"
              className="w-full rounded-xl border border-violet-100 bg-white py-2 pl-9 pr-3 text-xs font-semibold text-slate-700 focus:border-violet-400 focus:outline-none"
            />
          </label>

          <div className="mt-2.5 grid max-h-48 gap-2 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3">
            {filteredPassiveCatalog.map((passive) => {
              const cardTone = PASSIVE_TIER_BADGE[passive.tier || 'common'] || PASSIVE_TIER_BADGE.common;
              return (
                <button
                  type="button"
                  key={passive.id}
                  disabled={passiveCapReached}
                  onClick={() => addPassive(passive.id)}
                  className={`rounded-xl border p-2.5 text-left transition-all hover:border-violet-400 disabled:opacity-45 ${cardTone}`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate text-[11px] font-black">{passive.name}</span>
                    <span className="shrink-0 font-mono text-[9px] opacity-60">{passive.id}</span>
                  </div>
                  {passive.description && (
                    <span className="mt-0.5 block truncate text-[10px] font-medium opacity-75">{passive.description}</span>
                  )}
                </button>
              );
            })}
          </div>
        </section>

        {/* T11: Standalone Skin Picker + Active/Learned Skills Picker + Collapsed Raw IDs */}
        <PalPickerSelectors
          locale={locale}
          selectedPalID={editor.palID || palID}
          skinID={editor.skinID}
          onSkinChange={(skinID) => setEditor({ ...editor, skinID })}
          activeSkills={editor.activeSkills}
          onActiveSkillsChange={(activeSkills) => setEditor({ ...editor, activeSkills })}
          learntSkills={editor.learntSkills}
          onLearntSkillsChange={(learntSkills) => setEditor({ ...editor, learntSkills })}
          passivesRaw={editor.passives}
          onPassivesRawChange={(passives) => setEditor({ ...editor, passives })}
          skins={skinsQuery.data?.items ?? []}
          skinsLiveAvailable={skinsQuery.data?.live_available}
          skills={skillsQuery.data?.items ?? []}
          maxActiveSkills={maxActiveSkills}
        />

        {/* Work Suitability Checkboxes with Per-Pal Base Cap Awareness */}
        <section className="mt-4 rounded-2xl border border-slate-100 bg-slate-50/60 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="flex items-center gap-1.5 text-xs font-black text-slate-700">
                <Wrench size={13} className="text-slate-500" />
                工作适性勾选覆盖（按帕鲁天然上限智能提示）
              </h4>
              <p className="mt-0.5 text-[10px] font-semibold text-slate-400">
                勾选需要额外覆盖的适性才会写入模板；未勾选项保持帕鲁原版适性不变（常规满级 Lv.5，部分世界树帕鲁可达 Lv.6~10）。
              </p>
            </div>
            {Object.keys(editor.workSuitabilities).length > 0 && (
              <button
                type="button"
                onClick={() => setEditor({ ...editor, workSuitabilities: {} })}
                className="text-[10px] font-bold text-slate-400 hover:text-rose-600"
              >
                清除全部适性覆盖
              </button>
            )}
          </div>

          <div className="mt-2.5 grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {WORK_SUITABILITY_FIELDS.map(([key, label]) => {
              const nativeMax = editorPalEntry?.max_work_suitability?.[key];
              const safeCap = overlimitMode ? 255 : Math.max(5, nativeMax ?? 5);
              const val = editor.workSuitabilities[key] || '';
              const checked = val.trim() !== '';
              return (
                <div
                  key={key}
                  className={`flex items-center justify-between gap-1.5 rounded-xl border px-2.5 py-1.5 transition-colors ${
                    checked
                      ? 'border-sky-400 bg-sky-50 text-sky-900 ring-1 ring-sky-200'
                      : nativeMax
                        ? 'border-emerald-200 bg-white text-slate-700'
                        : 'border-slate-200 bg-white text-slate-500'
                  }`}
                >
                  <button
                    type="button"
                    aria-pressed={checked}
                    onClick={() => toggleWorkSuitability(key, Math.max(5, nativeMax ?? 5))}
                    className="flex min-w-0 flex-1 items-center gap-1 text-left text-[11px] font-bold"
                  >
                    <span className="truncate">{label}</span>
                    {nativeMax && (
                      <span className="shrink-0 rounded bg-emerald-100 px-1 text-[9px] font-black text-emerald-800">
                        上限{nativeMax}
                      </span>
                    )}
                  </button>
                  <input
                    aria-label={label}
                    type="number"
                    min={0}
                    max={safeCap}
                    value={val}
                    placeholder="-"
                    onChange={(event) =>
                      setEditor({
                        ...editor,
                        workSuitabilities: { ...editor.workSuitabilities, [key]: event.target.value },
                      })
                    }
                    className="w-12 rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-center text-[11px] font-bold text-slate-700 focus:border-sky-500 focus:outline-none"
                  />
                </div>
              );
            })}
          </div>
        </section>

        {/* Pre-Submit Risk Warning Banner */}
        {customRiskWarnings.length > 0 && (
          <RiskWarningBanner warnings={customRiskWarnings} />
        )}

        {/* Submit & Save Template Footer */}
        <div className="mt-4 flex flex-wrap items-center gap-2.5">
          <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-600">
            发放数量 (1–{maxCustomGrant})
            <input
              aria-label="自定义发放数量"
              type="number"
              min={1}
              max={maxCustomGrant}
              value={customCount}
              onChange={(event) => setCustomCount(event.target.value)}
              className="w-20 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700"
            />
          </label>
          <button
            type="button"
            onClick={() => void giveCustomPal()}
            disabled={disabled || !editor.palID.trim()}
            className="inline-flex items-center gap-2 rounded-xl bg-violet-600 px-4 py-2.5 text-xs font-bold text-white shadow-xs hover:bg-violet-700 disabled:opacity-40"
          >
            {pending === 'give-custom-pal' ? <LoaderCircle size={14} className="animate-spin" /> : <Sparkles size={14} />}
            直接发放当前配置
          </button>
          <button
            type="button"
            onClick={() => void saveTemplate()}
            disabled={busy || !available || !canManageTemplates || !editor.name.trim() || !editor.palID.trim()}
            title={canManageTemplates ? '保存为持久模板' : '需要 security:write 权限'}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-40"
          >
            {pending === 'save-template' ? <LoaderCircle size={14} className="animate-spin" /> : <Save size={14} />}
            保存模板
          </button>
        </div>
      </section>

      {/* Player Save Pals List */}
      <section className="rounded-2xl border border-slate-100 bg-white">
        <div className="border-b border-slate-100 px-4 py-3">
          <h3 className="text-sm font-bold text-slate-800">存档解析中的玩家帕鲁</h3>
          <p className="mt-1 text-[11px] font-semibold text-slate-400">点击卡片可一键将该种类同步到上方发放栏。</p>
        </div>
        {savePals.length === 0 ? (
          <div className="px-4 py-10 text-center text-xs font-semibold text-slate-400">没有匹配的存档帕鲁</div>
        ) : (
          <div className="grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {savePals.map((pal) => (
              <div key={pal.id} className="flex min-w-0 items-center gap-3 rounded-xl border border-slate-100 bg-slate-50/70 p-3">
                <button
                  type="button"
                  onClick={() => {
                    if (pal.character_id) setPalID(pal.character_id);
                  }}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                >
                  <PalIcon characterID={pal.character_id} name={pal.name} className="h-12 w-12 rounded-xl" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-bold text-slate-700">{pal.nickname || pal.name}</span>
                    <span className="block truncate font-mono text-[10px] text-slate-400">{pal.character_id || pal.id}</span>
                    <span className="mt-1 block text-[10px] font-bold text-slate-500">
                      Lv.{pal.level} · {pal.gender || '未知性别'} · Rank {pal.rank ?? 0}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  aria-label={`放生 ${pal.nickname || pal.name}`}
                  title="谨慎放生"
                  onClick={() => {
                    setReleaseTarget(pal);
                    setReleaseConfirmation('');
                  }}
                  disabled={!canWrite || !available || busy || !pal.character_id}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-600 disabled:opacity-35"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {releaseTarget && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/50 p-4" role="presentation">
          <section
            ref={releaseDialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="release-pal-title"
            tabIndex={-1}
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl"
          >
            <h3 id="release-pal-title" className="flex items-center gap-2 text-base font-black text-rose-700">
              <AlertTriangle size={17} />
              确认放生帕鲁
            </h3>
            <p className="mt-3 text-xs font-semibold leading-5 text-slate-600">
              将通过 PalDefender 删除最多一只匹配帕鲁：<strong>{releaseTarget.nickname || releaseTarget.name}</strong>，
              {releaseTarget.character_id}，Lv.{releaseTarget.level}
              {releaseTarget.gender ? `，${releaseTarget.gender}` : ''}
              {releaseTarget.rank != null ? `，Rank ${releaseTarget.rank}` : ''}。
            </p>
            <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2.5 text-[11px] font-semibold leading-5 text-amber-800">
              PalDefender 按属性筛选而不是实例 ID；存在完全相同帕鲁时，可能删除其中任意一只。存档快照也可能暂时滞后。
            </p>
            <label className="mt-4 block text-xs font-bold text-slate-600">
              输入玩家名称“{playerName}”确认
              <input
                aria-label="放生确认玩家名称"
                data-dialog-initial-focus
                value={releaseConfirmation}
                onChange={(event) => setReleaseConfirmation(event.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-xs font-semibold"
              />
            </label>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReleaseTarget(null)}
                disabled={busy}
                className="rounded-xl border border-slate-200 px-4 py-2.5 text-xs font-bold text-slate-600 disabled:opacity-40"
              >
                取消
              </button>
              <button
                type="button"
                onClick={async () => {
                  if (await onRelease(releaseTarget)) setReleaseTarget(null);
                }}
                disabled={busy || releaseConfirmation !== playerName}
                className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-xs font-bold text-white disabled:opacity-40"
              >
                {pending === 'release-pal' && <LoaderCircle size={14} className="animate-spin" />}
                确认放生
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};

const VariantBadge: React.FC<{ pal: { id: string; variant?: string }; en: boolean }> = ({ pal, en }) => {
  const kind = detectPalVariant(pal);
  const meta = VARIANT_META[kind];
  return (
    <span className={`shrink-0 rounded border px-1.5 py-0.2 text-[9px] font-bold ${meta.badge}`}>
      {en ? meta.en : meta.zh}
    </span>
  );
};

const RiskWarningBanner: React.FC<{ warnings: string[] }> = ({ warnings }) => (
  <div role="status" className="mt-3 flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-[11px] font-semibold leading-5 text-amber-900">
    <AlertTriangle size={15} className="mt-0.5 shrink-0 text-amber-600" />
    <div className="space-y-0.5">
      {warnings.map((warning) => (
        <p key={warning}>{warning}</p>
      ))}
    </div>
  </div>
);

const StatQuickSlider: React.FC<{
  label: string;
  max: number;
  pills: readonly number[];
  value: string;
  onChange: (value: string) => void;
}> = ({ label, max, pills, value, onChange }) => {
  const numeric = value.trim() === '' ? 0 : Math.min(max, Math.max(0, Number(value) || 0));
  return (
    <div className="rounded-xl border border-slate-200/80 bg-white p-2">
      <div className="flex items-center justify-between gap-1">
        <span className="text-[11px] font-bold text-slate-700">{label}</span>
        <div className="flex gap-1">
          {pills.map((pill) => {
            const active = value.trim() !== '' && numeric === pill;
            return (
              <button
                type="button"
                key={pill}
                onClick={() => onChange(pill === 0 && max === 20 ? '' : String(pill))}
                className={`rounded px-1.5 py-0.5 text-[9px] font-bold ${
                  active ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {pill}
              </button>
            );
          })}
        </div>
      </div>
      <div className="mt-1.5 flex items-center gap-2">
        <input
          type="range"
          min={0}
          max={max}
          value={numeric}
          onChange={(event) => onChange(event.target.value)}
          className="h-1 flex-1 accent-violet-600"
        />
        <input
          aria-label={label}
          type="number"
          min={0}
          max={max}
          value={value}
          placeholder="默认"
          onChange={(event) => onChange(event.target.value)}
          className="w-14 rounded-md border border-slate-200 px-1.5 py-0.5 text-center text-[11px] font-bold text-slate-700"
        />
      </div>
    </div>
  );
};

interface TemplateEditor {
  name: string;
  palID: string;
  nickname: string;
  skinID: string;
  gender: string;
  level: string;
  partnerSkillLevel: string;
  condensedPals: string;
  shiny: boolean;
  isAwakening: boolean;
  ivHealth: string;
  ivAttackMelee: string;
  ivAttackShot: string;
  ivDefense: string;
  soulHealth: string;
  soulAttack: string;
  soulDefense: string;
  soulCraftSpeed: string;
  passives: string;
  activeSkills: string;
  learntSkills: string;
  workSuitabilities: Record<string, string>;
}

const WORK_SUITABILITY_FIELDS = [
  ['EmitFlame', '生火'],
  ['Watering', '浇水'],
  ['Seeding', '播种'],
  ['GenerateElectricity', '发电'],
  ['Handcraft', '手工作业'],
  ['Collection', '采集'],
  ['Deforest', '伐木'],
  ['Mining', '采矿'],
  ['OilExtraction', '采油'],
  ['ProductMedicine', '制药'],
  ['Cool', '冷却'],
  ['Transport', '搬运'],
  ['MonsterFarm', '牧场'],
  ['BaseCampBattle', '基地战斗'],
  ['Anyone', '任意工作'],
] as const;

const emptyTemplateEditor = (): TemplateEditor => ({
  name: '',
  palID: '',
  nickname: '',
  skinID: '',
  gender: '',
  level: '50',
  partnerSkillLevel: '1',
  condensedPals: '',
  shiny: false,
  isAwakening: false,
  ivHealth: '',
  ivAttackMelee: '',
  ivAttackShot: '',
  ivDefense: '',
  soulHealth: '',
  soulAttack: '',
  soulDefense: '',
  soulCraftSpeed: '',
  passives: '',
  activeSkills: '',
  learntSkills: '',
  workSuitabilities: {},
});

const textList = (value: string) =>
  [...new Set(value.split(/[\n,，;；]+/).map((item) => item.trim()).filter(Boolean))];
const optionalNumber = (value: string) => (value.trim() === '' ? undefined : Number(value));
const compactMap = (values: Record<string, string>) =>
  Object.fromEntries(Object.entries(values).flatMap(([key, value]) => (value.trim() === '' ? [] : [[key, Number(value)]])));

const templateFromEditor = (editor: TemplateEditor, base: PalDefenderPalTemplate | null = null): PalDefenderPalTemplate => {
  const ivs = compactMap({
    Health: editor.ivHealth,
    AttackMelee: editor.ivAttackMelee,
    AttackShot: editor.ivAttackShot,
    Defense: editor.ivDefense,
  });
  const souls = compactMap({
    Health: editor.soulHealth,
    Attack: editor.soulAttack,
    Defense: editor.soulDefense,
    CraftSpeed: editor.soulCraftSpeed,
  });
  const workSuitabilities = compactMap(editor.workSuitabilities);
  const template: PalDefenderPalTemplate = { ...(base ?? {}), PalID: editor.palID.trim() };
  delete template.Nickname;
  delete template.SkinId;
  delete template.Gender;
  delete template.Level;
  delete template.PartnerSkillLevel;
  delete template.CondensedPals;
  delete template.Shiny;
  delete template.IsAwakening;
  delete template.IVs;
  delete template.PalSouls;
  delete template.Passives;
  delete template.ActiveSkills;
  delete template.LearntSkills;
  delete template.ExtraWorkSuitabilities;
  if (editor.nickname.trim()) template.Nickname = editor.nickname.trim();
  if (editor.skinID.trim()) template.SkinId = editor.skinID.trim();
  if (editor.gender) template.Gender = editor.gender as 'Male' | 'Female' | 'None';
  if (optionalNumber(editor.level) !== undefined) template.Level = optionalNumber(editor.level);
  if (optionalNumber(editor.partnerSkillLevel) !== undefined) template.PartnerSkillLevel = optionalNumber(editor.partnerSkillLevel);
  if (optionalNumber(editor.condensedPals) !== undefined) template.CondensedPals = optionalNumber(editor.condensedPals);
  if (editor.shiny) template.Shiny = true;
  if (editor.isAwakening) template.IsAwakening = true;
  if (Object.keys(ivs).length > 0) template.IVs = ivs;
  if (Object.keys(souls).length > 0) template.PalSouls = souls;
  if (textList(editor.passives).length > 0) template.Passives = textList(editor.passives);
  if (textList(editor.activeSkills).length > 0) template.ActiveSkills = textList(editor.activeSkills).slice(0, 3);
  if (textList(editor.learntSkills).length > 0) template.LearntSkills = textList(editor.learntSkills);
  if (Object.keys(workSuitabilities).length > 0) template.ExtraWorkSuitabilities = workSuitabilities;
  return template;
};

const editorFromTemplate = (name: string, template: PalDefenderPalTemplate): TemplateEditor => ({
  name: name.replace(/\.json$/i, ''),
  palID: template.PalID || '',
  nickname: template.Nickname || '',
  skinID: template.SkinId || '',
  gender: template.Gender || '',
  level: template.Level == null ? '' : String(template.Level),
  partnerSkillLevel: template.PartnerSkillLevel == null ? '' : String(template.PartnerSkillLevel),
  condensedPals: template.CondensedPals == null ? '' : String(template.CondensedPals),
  shiny: Boolean(template.Shiny),
  isAwakening: Boolean(template.IsAwakening),
  ivHealth: template.IVs?.Health == null ? '' : String(template.IVs.Health),
  ivAttackMelee: template.IVs?.AttackMelee == null ? '' : String(template.IVs.AttackMelee),
  ivAttackShot: template.IVs?.AttackShot == null ? '' : String(template.IVs.AttackShot),
  ivDefense: template.IVs?.Defense == null ? '' : String(template.IVs.Defense),
  soulHealth: template.PalSouls?.Health == null ? '' : String(template.PalSouls.Health),
  soulAttack: template.PalSouls?.Attack == null ? '' : String(template.PalSouls.Attack),
  soulDefense: template.PalSouls?.Defense == null ? '' : String(template.PalSouls.Defense),
  soulCraftSpeed: template.PalSouls?.CraftSpeed == null ? '' : String(template.PalSouls.CraftSpeed),
  passives: (template.Passives ?? []).join(', '),
  activeSkills: (template.ActiveSkills ?? []).join(', '),
  learntSkills: (template.LearntSkills ?? []).join(', '),
  workSuitabilities: Object.fromEntries(
    Object.entries(template.ExtraWorkSuitabilities ?? {}).map(([key, value]) => [key, String(value)]),
  ),
});

const SmallCount: React.FC<{ label: string; value: number }> = ({ label, value }) => (
  <div className="rounded-xl bg-slate-50 px-3 py-2.5 text-center">
    <p className="text-[9px] font-bold text-slate-400">{label}</p>
    <p className="mt-1 text-sm font-black text-slate-700">{value}</p>
  </div>
);

const TextField: React.FC<{
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}> = ({ label, value, onChange, placeholder }) => (
  <label className="text-xs font-bold text-slate-600">
    {label}
    <input
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      placeholder={placeholder}
      className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-xs font-semibold text-slate-700 focus:border-sky-500 focus:outline-none"
    />
  </label>
);

const CheckboxEditor: React.FC<{
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}> = ({ label, checked, onChange }) => (
  <label className="flex min-h-[62px] cursor-pointer items-center justify-between rounded-xl border border-slate-200 px-3 text-xs font-bold text-slate-600 hover:bg-slate-50">
    <span>{label}</span>
    <input
      aria-label={label}
      type="checkbox"
      checked={checked}
      onChange={(event) => onChange(event.target.checked)}
      className="h-4 w-4 rounded border-slate-300 text-violet-600"
    />
  </label>
);
