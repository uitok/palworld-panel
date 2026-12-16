import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DialogProvider } from '../ui/DialogProvider';
import { PalPresetsBar } from './PalPresetsBar';
import { PalPickerSelectors } from './PalPickerSelectors';
import { PalEggGrantCard } from './PalEggGrantCard';
import { PAL_PRESETS, detectPalVariant, evaluatePalRuleRisks } from './palRulesHelpers';
import { PalWorkspace } from './PalWorkspace';

describe('Stage 4 Pal granting UX & rules', () => {
  it('detects Pal variants and evaluates ImportRules risks accurately', () => {
    expect(detectPalVariant({ id: 'Anubis' })).toBe('normal');
    expect(detectPalVariant({ id: 'WingGolem_Fire' })).toBe('subspecies');
    expect(detectPalVariant({ id: 'BOSS_Anubis' })).toBe('alpha');
    expect(detectPalVariant({ id: 'GYM_LilyQueen_2' })).toBe('tower');
    expect(detectPalVariant({ id: 'PREDATOR_Garm' })).toBe('predator');
    expect(detectPalVariant({ id: 'RAID_NightLady_Dark' })).toBe('raid');

    const warnings = evaluatePalRuleRisks(
      {
        configured: true,
        safe_max_level: 80,
        hard_max_level: 255,
        max_passives: 4,
        max_active_skills: 3,
        max_normal_grant: 100,
        max_custom_grant: 20,
        max_egg_grant: 20,
        anti_cheat: {
          pal_stats_detection_enabled: true,
          do_action_upon_illegal_pal_stats: 'Kick',
          pal_stats_max_rank: 3,
        },
        default_rule: {
          BannedPalIDs: ['RAID_NightLady_Dark'],
          DisallowedPassives: ['Legend'],
          MaxLevel: 65,
        },
        source_files: ['Default.json'],
      },
      {
        palID: 'RAID_NightLady_Dark',
        level: 85,
        condensedPals: 116,
        passives: ['Legend', 'PAL_ALLAttack_up3', 'Noukin', 'Vampire', 'CraftSpeed_up3'],
        ivs: { Health: 100 },
        souls: { Attack: 20 },
        safeMaxLevel: 80,
        maxSafePassives: 4,
      },
    );

    expect(warnings.some((w) => w.includes('超出官方满级 Lv.80'))).toBe(true);
    expect(warnings.some((w) => w.includes('超出常规 4 个词条上限'))).toBe(true);
    expect(warnings.some((w) => w.includes('palStatsMaxRank (3★)'))).toBe(true);
    expect(warnings.some((w) => w.includes('BannedPalIDs'))).toBe(true);
    expect(warnings.some((w) => w.includes('DisallowedPassives'))).toBe(true);
  });

  it('renders all 6 one-click presets and emits verified internal passive IDs', () => {
    expect(PAL_PRESETS).toHaveLength(6);
    const onApply = vi.fn();
    render(<PalPresetsBar onApply={onApply} />);
    fireEvent.click(screen.getByRole('button', { name: /战斗输出/ }));
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply.mock.calls[0][0].patch.passives).toBe('PAL_ALLAttack_up3, Legend, PAL_ALLAttack_up2, Noukin');
  });

  it('supports visual skin selection, element-filtered active skills (max 3), and collapsed raw IDs', () => {
    const onSkinChange = vi.fn();
    const onActiveChange = vi.fn();
    render(
      <PalPickerSelectors
        selectedPalID="WingGolem"
        skinID=""
        onSkinChange={onSkinChange}
        activeSkills="SandTornado, RockLance, AirBlade"
        onActiveSkillsChange={onActiveChange}
        learntSkills=""
        onLearntSkillsChange={vi.fn()}
        passivesRaw=""
        onPassivesRawChange={vi.fn()}
        skins={[
          { id: 'WingGolem_Skin001', name: '指挥官泰锋', pal_id: 'WingGolem', pal_name: '泰锋', version: '1.1' },
        ]}
        skills={[
          { id: 'FireBlast', name: '烈焰射击', element: 'Fire', power: 45 },
        ]}
      />,
    );

    // Raw ID editor is collapsed by default
    expect(screen.queryByLabelText('皮肤 ID')).not.toBeInTheDocument();

    // Select v1.1 skin card
    fireEvent.click(screen.getByRole('button', { name: /指挥官泰锋/ }));
    expect(onSkinChange).toHaveBeenCalledWith('WingGolem_Skin001');

    // Equipped active skills already at 3/3 shows limit badge
    expect(screen.getByText('已满 3 个上限')).toBeInTheDocument();

    // Expand advanced raw IDs
    fireEvent.click(screen.getByRole('button', { name: /高级：查看\/编辑原始 ID/ }));
    expect(screen.getByLabelText('皮肤 ID')).toBeInTheDocument();
  });

  it('filters PalEgg_* items visually and switches between quick and custom egg packing modes', () => {
    render(
      <DialogProvider>
        <PalEggGrantCard
          identifier="steam_1"
          playerName="测试玩家"
          canWrite={true}
          available={true}
          busy={false}
          pending=""
          itemCatalog={[
            { id: 'Money', name: '金币', icon: 'money' },
            { id: 'PalEgg_Dragon_05', name: '巨大龙蛋', icon: 'palegg_dragon_05' },
            { id: 'PalEgg_WorldTree_05', name: '巨大不祥帕鲁蛋', icon: 'palegg_worldtree_05' },
          ]}
          palCatalog={[{ id: 'WorldTreeDragon', name: '枯星龙', kind: 'advanced', version: '1.1' }]}
          selectedPalID="WorldTreeDragon"
          selectedPalLevel={50}
          customTemplate={{ PalID: 'WorldTreeDragon', Level: 80, Passives: ['Legend'] }}
          onRun={vi.fn()}
        />
      </DialogProvider>,
    );

    expect(screen.queryByText('金币')).not.toBeInTheDocument();
    expect(screen.getByText('巨大龙蛋')).toBeInTheDocument();
    expect(screen.getByText('巨大不祥帕鲁蛋')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /封装当前自定义帕鲁/ }));
    expect(screen.getByText(/词条 1 个/)).toBeInTheDocument();
  });

  it('links star condensation capsules with PartnerSkillLevel and reveals tower bosses via variant pills', () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <DialogProvider>
          <PalWorkspace
            identifier="steam_1"
            playerName="测试玩家"
            online={true}
            canWrite={true}
            canManageTemplates={true}
            available={true}
            busy={false}
            pending=""
            savePals={[]}
            passiveCatalog={[
              { id: 'PAL_ALLAttack_up3', name: '鬼神', tier: 'rainbow', category: 'combat' },
            ]}
            palCatalog={[
              { id: 'Anubis', name: '阿努比斯', kind: 'standard', variant: 'normal' },
              { id: 'GYM_LilyQueen', name: '莉莉 & 百合女王 (高塔)', kind: 'advanced', variant: 'tower', version: '1.1' },
            ]}
            onRun={vi.fn()}
            onRelease={vi.fn()}
          />
        </DialogProvider>
      </QueryClientProvider>,
    );

    // Clicking '高塔 Boss' variant pill automatically enables advanced pals and reveals GYM_LilyQueen
    fireEvent.click(screen.getByRole('button', { name: '高塔 Boss' }));
    expect(screen.getByText('莉莉 & 百合女王 (高塔)')).toBeInTheDocument();

    // Clicking 4★ (116) condensation pill updates PartnerSkillLevel to Lv.5
    fireEvent.click(screen.getByRole('button', { name: '4★ (116)' }));
    expect(screen.getByLabelText('伙伴技能等级')).toHaveValue(5);
    expect(screen.getByLabelText('浓缩数量 / 星级进度')).toHaveValue(116);
  });
});
