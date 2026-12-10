import { useMemo } from 'react';
import { useI18n } from '../../i18n';
import { getCatalogFilters, type CatalogFacets, type CatalogKind } from './catalogFacets';

const elementLabels: Record<string, string> = {
  Normal: '无属性', Fire: '火', Water: '水', Leaf: '草', Electric: '雷', Ice: '冰',
  Dark: '暗', Dragon: '龙', Earth: '地',
};
const itemCategoryLabels: Record<string, string> = {
  Accessory: '饰品', Ammo: '弹药', Armor: '防具', Blueprint: '设计图', Consume: '消耗品',
  Essential: '关键物品', Food: '食物', Glider: '滑翔伞', Material: '材料',
  MonsterEquipWeapon: '帕鲁装备', None: '未分类', SpecialWeapon: '特殊武器', SphereModule: '帕鲁球模块', Weapon: '武器',
};
const elementEnglish: Record<string, string> = { Normal: 'Neutral', Leaf: 'Grass', Earth: 'Ground' };
const itemCategoryEnglish: Record<string, string> = {
  Consume: 'Consumables', Essential: 'Key items', MonsterEquipWeapon: 'Pal equipment', None: 'Uncategorized',
  SpecialWeapon: 'Special weapons', SphereModule: 'Sphere modules',
};

export function CatalogFilterControls({ kind, facets, entries, category, setCategory, rarity, setRarity }: {
  kind: CatalogKind;
  facets: CatalogFacets;
  entries: { id: string; name: string }[];
  category: string;
  setCategory: (value: string) => void;
  rarity: string;
  setRarity: (value: string) => void;
}) {
  const { locale } = useI18n();
  const en = locale === 'en-US';
  const filters = useMemo(() => getCatalogFilters(kind, facets, entries), [kind, facets, entries]);
  const labels = kind === 'items'
    ? en ? itemCategoryEnglish : itemCategoryLabels
    : en ? elementEnglish : elementLabels;
  const control = 'w-full rounded-lg border border-slate-200 bg-white px-2 py-2 text-xs font-semibold text-slate-700';
  const categoryLabel = kind === 'items' ? en ? 'Item category' : '物品类别' : en ? 'Pal element' : '帕鲁属性';
  const rarityLabel = kind === 'items' ? en ? 'Item rarity' : '物品稀有度' : en ? 'Pal rarity' : '帕鲁稀有度';
  return (
    <div className="mt-3 grid grid-cols-2 gap-2">
      <label className="text-xs font-semibold text-slate-600">
        {categoryLabel}
        <select value={category} onChange={(event) => setCategory(event.target.value)} className={control}>
          <option value="">{en ? 'All' : '全部'}</option>
          {filters.categories.map((value) => <option key={value} value={value}>{labels[value] || value}</option>)}
        </select>
      </label>
      <label className="text-xs font-semibold text-slate-600">
        {rarityLabel}
        <select value={rarity} onChange={(event) => setRarity(event.target.value)} className={control}>
          <option value="">{en ? 'All' : '全部'}</option>
          {filters.rarities.map((value) => <option key={value} value={String(value)}>{value}</option>)}
        </select>
      </label>
    </div>
  );
}
