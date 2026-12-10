import { useId, useState } from 'react';
import type { PalDefenderItemCatalogEntry, PalDefenderItemGrant, PalDefenderPalCatalogEntry } from '../../types';
import { useI18n } from '../../i18n';
import { grantButton, grantInput, isGrantNumber } from './batchGrantControls';
import { CatalogFilterControls } from './CatalogFilterControls';
import { localizedCatalogName, matchesCatalogEntry, useCatalogFacets, type CatalogKind } from './catalogFacets';

const validItemID = /^[\w:-]{1,128}$/;

export function GrantCatalogPicker({ kind, entries, value, onChange, label }: {
  kind: CatalogKind;
  entries: PalDefenderItemCatalogEntry[] | PalDefenderPalCatalogEntry[];
  value: string;
  onChange: (value: string) => void;
  label: string;
}) {
  const id = useId();
  const { locale } = useI18n();
  const en = locale === 'en-US';
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [rarity, setRarity] = useState('');
  const facets = useCatalogFacets(kind);
  const filtered = entries.filter((entry) => matchesCatalogEntry(kind, facets, entry, search, category, rarity)).slice(0, 80);
  return <>
    <label className="block text-xs font-semibold text-slate-600">
      {label}
      <input className={grantInput} value={value} maxLength={128} onChange={(event) => onChange(event.target.value)} />
    </label>
    <details className="rounded-lg border border-slate-200 p-3">
      <summary className="cursor-pointer text-xs font-semibold text-slate-700">{en ? 'Browse catalog' : '浏览目录'}</summary>
      <label htmlFor={id} className="sr-only">{en ? 'Search catalog' : '搜索目录'}</label>
      <input id={id} type="search" className={`${grantInput} mt-3`} value={search} onChange={(event) => setSearch(event.target.value)}
        placeholder={en ? 'Chinese or English name or ID' : '中英文名称或 ID'} />
      <CatalogFilterControls kind={kind} facets={facets} entries={entries} category={category} setCategory={setCategory} rarity={rarity} setRarity={setRarity} />
      <div className="mt-3 grid max-h-40 grid-cols-2 gap-1.5 overflow-y-auto sm:grid-cols-3">
        {filtered.map((entry) => <button type="button" key={entry.id} aria-pressed={value === entry.id} onClick={() => onChange(entry.id)}
          className={`${grantButton} truncate text-left aria-pressed:border-sky-400 aria-pressed:bg-sky-50`} title={entry.id}>
          {localizedCatalogName(facets, entry, en)}
        </button>)}
      </div>
      {filtered.length === 0 && <p className="mt-2 text-xs text-slate-500">{en ? 'No matching entries' : '没有匹配的条目'}</p>}
    </details>
  </>;
}

export function ItemGrantEditor({ items, onChange, catalog }: {
  items: PalDefenderItemGrant[];
  onChange: (items: PalDefenderItemGrant[]) => void;
  catalog: PalDefenderItemCatalogEntry[];
}) {
  const { locale } = useI18n();
  const en = locale === 'en-US';
  const [itemID, setItemID] = useState('');
  const [count, setCount] = useState('1');
  const normalizedID = itemID.trim();
  const amount = Number(count);
  const existing = items.find((item) => item.ItemID.toLowerCase() === normalizedID.toLowerCase());
  const canAdd = validItemID.test(normalizedID) && isGrantNumber(amount)
    && (!existing ? items.length < 100 : isGrantNumber(existing.Count + amount));

  const add = () => {
    if (!canAdd) return;
    if (existing) {
      onChange(items.map((item) => item === existing ? { ...item, Count: item.Count + amount } : item));
    } else {
      onChange([...items, { ItemID: normalizedID, Count: amount }]);
    }
    setItemID('');
    setCount('1');
  };

  return <div className="space-y-3">
    <GrantCatalogPicker kind="items" entries={catalog} value={itemID} onChange={setItemID} label={en ? 'Item ID' : '物品 ID'} />
    <div className="flex items-end gap-2">
      <label className="flex-1 text-xs font-semibold text-slate-600">
        {en ? 'Quantity' : '数量'}
        <input type="number" min={1} max={2_147_483_647} className={grantInput} value={count} onChange={(event) => setCount(event.target.value)} />
      </label>
      <button type="button" className={grantButton} disabled={!canAdd} onClick={add}>{en ? 'Add item' : '加入物品'}</button>
    </div>
    <ul className="space-y-1.5">
      {items.map((item) => <li key={item.ItemID} className="flex items-center justify-between gap-3 rounded-lg bg-slate-50 px-3 py-2 text-sm">
        <span className="break-all"><code>{item.ItemID}</code> × {item.Count.toLocaleString(locale)}</span>
        <button type="button" className={grantButton} onClick={() => onChange(items.filter((row) => row !== item))}
          aria-label={en ? `Remove ${item.ItemID}` : `移除 ${item.ItemID}`}>{en ? 'Remove' : '移除'}</button>
      </li>)}
    </ul>
  </div>;
}
