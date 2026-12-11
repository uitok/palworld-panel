import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getErrorMessage } from '../../api/client';
import { palDefenderGMApi, type ItemBundle, type ItemBundleInput } from '../../api/paldefenderGM';
import { useI18n } from '../../i18n';
import type { PalDefenderItemCatalogEntry } from '../../types';
import { useDialogs } from '../ui/useDialogs';
import { ItemGrantEditor } from './BatchGrantFields';
import { grantButton, grantInput, primaryGrantButton } from './batchGrantControls';

const bundleQueryKey = ['paldefender-gm', 'batch', 'bundles'];
const emptyBundle: ItemBundleInput = { name: '', description: '', items: [] };

export function ItemBundleWorkspace({ catalog, canSend, busy, onSend }: {
  catalog: PalDefenderItemCatalogEntry[];
  canSend: boolean;
  busy: boolean;
  onSend: (id: string, name: string) => void;
}) {
  const { locale } = useI18n();
  const en = locale === 'en-US';
  const { confirm } = useDialogs();
  const client = useQueryClient();
  const [draft, setDraft] = useState<(ItemBundleInput & { id?: string }) | null>(null);
  const query = useQuery({ queryKey: bundleQueryKey, queryFn: palDefenderGMApi.itemBundles });
  const save = useMutation({
    mutationFn: (value: ItemBundleInput & { id?: string }) => {
      const { id, name, description, items } = value;
      const input = { name: name.trim(), description: description?.trim(), items };
      return id ? palDefenderGMApi.updateItemBundle(id, input) : palDefenderGMApi.createItemBundle(input);
    },
    onSuccess: async () => {
      setDraft(null);
      await client.invalidateQueries({ queryKey: bundleQueryKey });
    },
  });
  const remove = useMutation({
    mutationFn: palDefenderGMApi.deleteItemBundle,
    onSuccess: async (_, id) => {
      setDraft((current) => current?.id === id ? null : current);
      await client.invalidateQueries({ queryKey: bundleQueryKey });
    },
  });
  const disabled = busy || save.isPending || remove.isPending;
  const hasError = query.error || save.error || remove.error;
  const edit = (bundle?: ItemBundle) => {
    save.reset();
    remove.reset();
    setDraft(bundle ?? emptyBundle);
  };

  return <div className="space-y-3">
    <button type="button" className={grantButton} disabled={disabled} onClick={() => edit()}>
      {en ? 'New item bundle' : '新建物品礼包'}
    </button>
    {hasError && <p role="alert" className="text-xs text-rose-700">{getErrorMessage(hasError)}</p>}
    {query.isLoading && <p role="status" className="text-xs text-slate-600">{en ? 'Loading bundles…' : '正在加载礼包…'}</p>}
    {query.data?.bundles.length === 0 && <p className="text-xs text-slate-500">
      {en ? 'No saved bundles. Create a starter pack or compensation pack from the items you choose.' : '暂无礼包，可按需选择物品创建新手包或补偿包。'}
    </p>}
    {(query.data?.bundles ?? []).map((bundle) => <article key={bundle.id} className="space-y-2 rounded-xl border border-slate-200 p-3">
      <h3 className="break-all text-sm font-bold text-slate-800">{bundle.name}</h3>
      {bundle.description && <p className="break-words text-xs text-slate-600">{bundle.description}</p>}
      <ul className="flex flex-wrap gap-1.5">
        {bundle.items.map((item) => <li key={item.ItemID} className="break-all rounded-md bg-slate-100 px-1.5 py-1 text-xs text-slate-700"><code>{item.ItemID}</code> × {item.Count}</li>)}
      </ul>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={primaryGrantButton} disabled={disabled || !canSend} onClick={() => onSend(bundle.id, bundle.name)}
          aria-label={en ? `Send ${bundle.name}` : `发放 ${bundle.name}`}>{en ? 'Send bundle' : '发放礼包'}</button>
        <button type="button" className={grantButton} disabled={disabled} onClick={() => edit(bundle)}
          aria-label={en ? `Edit ${bundle.name}` : `编辑 ${bundle.name}`}>{en ? 'Edit' : '编辑'}</button>
        <button type="button" className={grantButton} disabled={disabled}
          aria-label={en ? `Delete ${bundle.name}` : `删除 ${bundle.name}`}
          onClick={() => void confirm({ message: en ? `Delete the bundle “${bundle.name}”?` : `删除礼包「${bundle.name}」？` }).then((approved) => {
            if (approved) remove.mutate(bundle.id);
          })}>{en ? 'Delete' : '删除'}</button>
      </div>
    </article>)}
    {draft && <fieldset className="space-y-3 rounded-xl border border-slate-200 p-3" disabled={disabled}>
      <legend className="px-2 text-sm font-bold text-slate-800">{draft.id ? en ? 'Edit bundle' : '编辑礼包' : en ? 'New bundle' : '新建礼包'}</legend>
      <label className="block text-xs font-semibold text-slate-600">
        {en ? 'Bundle name' : '礼包名称'}
        <input className={grantInput} maxLength={80} value={draft.name} placeholder={en ? 'Starter pack' : '新手包'}
          onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
      </label>
      <label className="block text-xs font-semibold text-slate-600">
        {en ? 'Description' : '描述'}
        <textarea rows={2} className={grantInput} maxLength={500} value={draft.description ?? ''}
          onChange={(event) => setDraft({ ...draft, description: event.target.value })} />
      </label>
      <ItemGrantEditor key={draft.id || 'new'} items={draft.items} catalog={catalog} onChange={(items) => setDraft({ ...draft, items })} />
      <div className="flex flex-wrap gap-2">
        <button type="button" className={primaryGrantButton} disabled={!draft.name.trim() || !draft.items.length}
          onClick={() => save.mutate(draft)}>{en ? 'Save bundle' : '保存礼包'}</button>
        <button type="button" className={grantButton} onClick={() => setDraft(null)}>{en ? 'Cancel' : '取消'}</button>
      </div>
    </fieldset>}
  </div>;
}
