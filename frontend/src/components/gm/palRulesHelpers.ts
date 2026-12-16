import type {
  PalDefenderPalImportRule,
  PalDefenderPalRulesReport,
} from '../../types';

export interface PalPresetPatch {
  level?: string;
  partnerSkillLevel: string;
  condensedPals: string;
  ivHealth: string;
  ivAttackMelee: string;
  ivAttackShot: string;
  ivDefense: string;
  soulHealth: string;
  soulAttack: string;
  soulDefense: string;
  soulCraftSpeed: string;
  passives?: string;
}

export interface PalPresetDefinition {
  id: string;
  icon: string;
  title: string;
  enTitle: string;
  subtitle: string;
  enSubtitle: string;
  tone: string;
  patch: PalPresetPatch;
}

export const PAL_PRESETS: readonly PalPresetDefinition[] = [
  {
    id: 'combat-dps',
    icon: '⚔️',
    title: '战斗输出',
    enTitle: 'Combat DPS',
    subtitle: '鬼神 / 传说 / 凶猛 / 脑筋 · 满 IV · 满攻击魂',
    enSubtitle: 'Demon God / Legend / Ferocious / Musclehead · IV 100 · ATK Soul 20',
    tone: 'border-rose-200 bg-rose-50/70 text-rose-900 hover:border-rose-300 hover:bg-rose-50',
    patch: {
      partnerSkillLevel: '5',
      condensedPals: '116',
      ivHealth: '100',
      ivAttackMelee: '100',
      ivAttackShot: '100',
      ivDefense: '100',
      soulHealth: '20',
      soulAttack: '20',
      soulDefense: '20',
      soulCraftSpeed: '',
      passives: 'PAL_ALLAttack_up3, Legend, PAL_ALLAttack_up2, Noukin',
    },
  },
  {
    id: 'tank-survival',
    icon: '🛡️',
    title: '肉盾生存',
    enTitle: 'Tank & Sustain',
    subtitle: '金刚之躯 / 传说 / 顽强肉体 / 吸血鬼 · 满 IV · 满生防魂',
    enSubtitle: 'Diamond Body / Legend / Burly Body / Vampiric · IV 100 · HP/DEF Soul 20',
    tone: 'border-sky-200 bg-sky-50/70 text-sky-900 hover:border-sky-300 hover:bg-sky-50',
    patch: {
      partnerSkillLevel: '5',
      condensedPals: '116',
      ivHealth: '100',
      ivAttackMelee: '100',
      ivAttackShot: '100',
      ivDefense: '100',
      soulHealth: '20',
      soulAttack: '',
      soulDefense: '20',
      soulCraftSpeed: '',
      passives: 'Deffence_up3, Legend, Deffence_up2, Vampire',
    },
  },
  {
    id: 'base-worker',
    icon: '⚒️',
    title: '据点打工',
    enTitle: 'Base Worker',
    subtitle: '卓绝技艺 / 工匠精神 / 认真 / 吸血鬼 · 满作业魂',
    enSubtitle: 'Remarkable Craftsmanship / Artisan / Serious / Vampiric · Work Soul 20',
    tone: 'border-emerald-200 bg-emerald-50/70 text-emerald-900 hover:border-emerald-300 hover:bg-emerald-50',
    patch: {
      partnerSkillLevel: '5',
      condensedPals: '116',
      ivHealth: '100',
      ivAttackMelee: '100',
      ivAttackShot: '100',
      ivDefense: '100',
      soulHealth: '',
      soulAttack: '',
      soulDefense: '',
      soulCraftSpeed: '20',
      passives: 'CraftSpeed_up3, CraftSpeed_up2, CraftSpeed_up1, Vampire',
    },
  },
  {
    id: 'speed-mount',
    icon: '🚀',
    title: '极速坐骑',
    enTitle: 'Speed Mount',
    subtitle: '神速 / 运动健将 / 灵活 / 永动机 · 4★ 满浓缩',
    enSubtitle: 'Swift / Runner / Nimble / Eternal Engine · 4★ Condensed',
    tone: 'border-violet-200 bg-violet-50/70 text-violet-900 hover:border-violet-300 hover:bg-violet-50',
    patch: {
      partnerSkillLevel: '5',
      condensedPals: '116',
      ivHealth: '100',
      ivAttackMelee: '100',
      ivAttackShot: '100',
      ivDefense: '100',
      soulHealth: '20',
      soulAttack: '',
      soulDefense: '20',
      soulCraftSpeed: '',
      passives: 'MoveSpeed_up_3, MoveSpeed_up_2, MoveSpeed_up_1, Stamina_Up_3',
    },
  },
  {
    id: 'breeding-base',
    icon: '🥚',
    title: '配种胚子',
    enTitle: 'Breeding Blank',
    subtitle: '4 满 IV 100 · Lv.1 · 0 魂强化 · 清空杂词条',
    enSubtitle: '4× IV 100 · Lv.1 · 0 Souls · Clean Passives',
    tone: 'border-slate-200 bg-slate-50 text-slate-800 hover:border-slate-300 hover:bg-slate-100/80',
    patch: {
      level: '1',
      partnerSkillLevel: '1',
      condensedPals: '0',
      ivHealth: '100',
      ivAttackMelee: '100',
      ivAttackShot: '100',
      ivDefense: '100',
      soulHealth: '',
      soulAttack: '',
      soulDefense: '',
      soulCraftSpeed: '',
      passives: '',
    },
  },
  {
    id: 'legal-max',
    icon: '✨',
    title: '一键合法满值',
    enTitle: 'Legal Max Stats',
    subtitle: 'IV 100 · 魂强化 20 · 伙伴技能 5 · 浓缩 116（保留当前词条）',
    enSubtitle: 'IV 100 · Souls 20 · Partner Lv.5 · Condensed 116 (keeps passives)',
    tone: 'border-amber-200 bg-amber-50/80 text-amber-900 hover:border-amber-300 hover:bg-amber-50',
    patch: {
      partnerSkillLevel: '5',
      condensedPals: '116',
      ivHealth: '100',
      ivAttackMelee: '100',
      ivAttackShot: '100',
      ivDefense: '100',
      soulHealth: '20',
      soulAttack: '20',
      soulDefense: '20',
      soulCraftSpeed: '20',
    },
  },
];

export type PalVariantKind = 'normal' | 'subspecies' | 'alpha' | 'tower' | 'predator' | 'raid' | 'collab' | 'human';

const SUBSPECIES_SUFFIXES = [
  '_fire', '_water', '_ice', '_dark', '_electric', '_thunder',
  '_ground', '_earth', '_grass', '_leaf', '_flower', '_neutral', '_dragon',
];

export function palBaseIdentity(id: string): string {
  return id
    .trim()
    .toLowerCase()
    .replace(/^(boss|predator|gym|raid|summon|tower)_/, '')
    .replace(/(_quest|_otomo|_normal|_2|_3|_hard|_extreme)+$/g, '');
}

export function variantExplanation(kind: PalVariantKind, id: string, en: boolean): string {
  const isHard = /(_2|_3|_hard|_extreme)$/i.test(id.trim());
  const isOtomo = /_otomo$/i.test(id.trim());
  if (en) {
    switch (kind) {
      case 'alpha': return 'Alpha variant: larger size & bonus HP, safe for normal player grants.';
      case 'tower': return isOtomo
        ? 'Recruitable Tower Boss companion variant (v1.1).'
        : isHard
          ? 'Hard / Extreme Tower Boss variant — may be blocked by server anti-cheat or ImportRules.'
          : 'Tower Boss variant — normally use Standard or Alpha for everyday grants.';
      case 'predator': return 'Rampaging Predator variant — special field encounter form.';
      case 'raid': return 'Raid Boss variant — intended for special events/testing, not everyday grants.';
      case 'subspecies': return 'Elemental subspecies variant, safe for normal raising and breeding.';
      default: return 'Standard Pal — recommended for normal raising, breeding, and base work.';
    }
  }
  switch (kind) {
    case 'alpha': return '头目 Alpha 形态：体型更大、血量更高，适合常规发放与养成。';
    case 'tower': return isOtomo
      ? 'v1.1 可招募高塔搭档形态。'
      : isHard
        ? '高塔极难/世界树强化形态：可能受反作弊或导入规则限制，日常发放建议选「普通」或「头目」。'
        : '高塔 Boss 专属形态：日常发放给玩家建议优先选「普通」或「头目」。';
    case 'predator': return '捕食者狂暴形态：野外特殊狂暴个体。';
    case 'raid': return '突袭团本 Boss 形态：一般仅用于活动或测试，不建议日常发放。';
    case 'subspecies': return '属性亚种形态：可正常养成与繁育。';
    default: return '普通形态：可正常养成、繁育与进据点，推荐日常发放。';
  }
}

export function detectPalVariant(pal: { id: string; variant?: string }): PalVariantKind {
  const explicit = pal.variant?.trim().toLowerCase();
  if (
    explicit === 'normal' ||
    explicit === 'subspecies' ||
    explicit === 'alpha' ||
    explicit === 'tower' ||
    explicit === 'predator' ||
    explicit === 'raid' ||
    explicit === 'collab' ||
    explicit === 'human'
  ) {
    return explicit;
  }
  const lower = pal.id.trim().toLowerCase();
  if (lower.includes('yakushimaboss')) return 'collab';
  if (lower.startsWith('gym_')) return 'tower';
  if (lower.startsWith('predator_')) return 'predator';
  if (lower.startsWith('raid_') || lower.startsWith('extreme_')) return 'raid';
  if (lower.startsWith('boss_')) return 'alpha';
  if (lower.startsWith('human_')) return 'human';
  if (SUBSPECIES_SUFFIXES.some((suffix) => lower.endsWith(suffix))) return 'subspecies';
  return 'normal';
}

export const condensedToRank = (condensed: number): number => {
  if (condensed >= 116) return 4;
  if (condensed >= 52) return 3;
  if (condensed >= 20) return 2;
  if (condensed >= 4) return 1;
  return 0;
};

function resolveEffectiveImportRule(
  report: PalDefenderPalRulesReport | undefined,
  palID: string,
): PalDefenderPalImportRule | undefined {
  if (!report) return undefined;
  const target = palID.trim().toLowerCase();
  if (report.pal_overrides && target) {
    for (const [key, overrideRule] of Object.entries(report.pal_overrides)) {
      if (key.toLowerCase() === target) {
        return { ...(report.default_rule ?? {}), ...overrideRule };
      }
    }
  }
  return report.default_rule;
}

export function evaluatePalRuleRisks(
  report: PalDefenderPalRulesReport | undefined,
  candidate: {
    palID: string;
    level: number;
    condensedPals: number;
    gender?: string;
    passives: string[];
    ivs: Record<string, number>;
    souls: Record<string, number>;
    safeMaxLevel: number;
    maxSafePassives: number;
  },
): string[] {
  const palID = candidate.palID.trim();
  if (!palID) return [];
  const warnings: string[] = [];
  const lowerPal = palID.toLowerCase();

  if (candidate.level > candidate.safeMaxLevel) {
    warnings.push(`当前等级 Lv.${candidate.level} 超出官方满级 Lv.${candidate.safeMaxLevel}，可能触发卫士属性反作弊告警。`);
  }
  if (candidate.passives.length > candidate.maxSafePassives) {
    warnings.push(`当前已选 ${candidate.passives.length} 个被动词条，超出常规 ${candidate.maxSafePassives} 个词条上限。`);
  }

  const rank = condensedToRank(candidate.condensedPals);
  if (report?.anti_cheat.pal_stats_detection_enabled && rank > report.anti_cheat.pal_stats_max_rank) {
    warnings.push(
      `当前浓缩星级 (${rank}★) 高于服务器 Config.json 的 palStatsMaxRank (${report.anti_cheat.pal_stats_max_rank}★)${
        report.anti_cheat.do_action_upon_illegal_pal_stats ? `，可能触发 ${report.anti_cheat.do_action_upon_illegal_pal_stats}` : ''
      }。`,
    );
  }

  const rule = resolveEffectiveImportRule(report, palID);
  if (!rule || rule.Disabled) return warnings;

  if (rule.PalSelectionMode === 'AllowOnlyListed') {
    const allowed = (rule.AllowedPalIDs ?? []).some((id) => id.toLowerCase() === lowerPal);
    if (!allowed) {
      warnings.push(`服务器 ImportRules 当前为仅白名单模式（AllowOnlyListed），${palID} 不在 AllowedPalIDs 列表中。`);
    }
  } else if ((rule.BannedPalIDs ?? []).some((id) => id.toLowerCase() === lowerPal)) {
    warnings.push(`所选帕鲁 ${palID} 命中服务器 ImportRules 禁用列表（BannedPalIDs），跨服导入或校验可能被拦截。`);
  }

  if (rule.MaxLevel != null && rule.MaxLevel > 0 && candidate.level > rule.MaxLevel) {
    warnings.push(`等级 Lv.${candidate.level} 超出服务器 ImportRules 设定的 MaxLevel (${rule.MaxLevel})。`);
  }
  if (rule.MaxRank != null && rule.MaxRank >= 0 && rank > rule.MaxRank) {
    warnings.push(`浓缩星级 (${rank}★) 超出服务器 ImportRules 设定的 MaxRank (${rule.MaxRank}★)。`);
  }
  if (rule.AllowGenderNone === false && candidate.gender === 'None') {
    warnings.push('服务器 ImportRules 禁止无性别（Gender: None）帕鲁。');
  }
  if ((rule.DisallowedPassives?.length ?? 0) > 0 && candidate.passives.length > 0) {
    const disallowedSet = new Set(rule.DisallowedPassives!.map((p) => p.toLowerCase()));
    const hit = candidate.passives.filter((p) => disallowedSet.has(p.toLowerCase()));
    if (hit.length > 0) {
      warnings.push(`所选词条 [${hit.join(', ')}] 命中服务器 ImportRules 禁用词条列表（DisallowedPassives）。`);
    }
  }
  if (rule.IVs) {
    for (const [stat, val] of Object.entries(candidate.ivs)) {
      const cap = rule.IVs[stat];
      if (cap != null && val > cap) {
        warnings.push(`个体值 IV.${stat} (${val}) 超出服务器 ImportRules 上限 (${cap})。`);
        break;
      }
    }
  }
  if (rule.PalSouls) {
    for (const [stat, val] of Object.entries(candidate.souls)) {
      const cap = rule.PalSouls[stat];
      if (cap != null && val > cap) {
        warnings.push(`帕鲁之魂 ${stat} (${val}) 超出服务器 ImportRules 上限 (${cap})。`);
        break;
      }
    }
  }

  return warnings;
}
