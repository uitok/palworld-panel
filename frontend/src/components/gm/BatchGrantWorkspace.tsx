import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getErrorMessage } from '../../api/client';
import { createBatchGrantKey, palDefenderGMApi, type BatchGrantResult, type BatchGrantTargets } from '../../api/paldefenderGM';
import { useI18n } from '../../i18n';
import type { PalDefenderItemGrant } from '../../types';
import { useDialogs } from '../ui/useDialogs';
import { ItemGrantEditor } from './BatchGrantFields';
import { grantButton, playerLimit, primaryGrantButton } from './batchGrantControls';
import { BatchPalGrantEditor } from './BatchPalGrantEditor';
import { BatchProgressionEditor } from './BatchProgressionEditor';
import { ItemBundleWorkspace } from './ItemBundleWorkspace';

const modes = [
  ['items', 'Items', '物品'],
  ['pals', 'Pals', '帕鲁'],
  ['progression', 'Progression', '成长数值'],
  ['bundles', 'Item bundles', '物品礼包'],
  ['history', 'Grant history', '发放历史'],
] as const;
type Mode = (typeof modes)[number][0];
const receiptLabels = {
  succeeded: ['Succeeded', '成功'], failed: ['Failed', '失败'], unknown: ['Unconfirmed', '结果未确认'],
} as const;
const playersQueryKey = ['paldefender-gm', 'batch', 'players'];
const historyQueryKey = ['paldefender-gm', 'batch', 'history'];

function GrantReceipts({ result }: { result: BatchGrantResult }) {
  const { locale } = useI18n();
  const lang = locale === 'en-US' ? 0 : 1;
  return <div className="rounded-xl border border-slate-200 bg-white p-3">
    <p className="text-sm font-semibold text-slate-800" aria-live="polite">
      {receiptLabels.succeeded[lang]} {result.succeeded} · {receiptLabels.failed[lang]} {result.failed} · {receiptLabels.unknown[lang]} {result.unknown}
    </p>
    <ul className="mt-2 max-h-56 divide-y divide-slate-100 overflow-y-auto">
      {result.receipts.map((receipt) => <li key={receipt.player_id} className="grid gap-1 py-2 text-xs text-slate-600">
        <div className="flex flex-wrap justify-between gap-2">
          <code className="break-all">{receipt.player_id}</code>
          <span className={receipt.status === 'succeeded' ? 'font-bold text-emerald-700' : 'font-bold text-amber-800'}>
            {receiptLabels[receipt.status][lang]}
          </span>
        </div>
        {receipt.error && <p className="break-all text-slate-500">{receipt.error}</p>}
      </li>)}
    </ul>
  </div>;
}

export function BatchGrantWorkspace({ canWrite }: { canWrite: boolean }) {
  const { locale } = useI18n();
  const en = locale === 'en-US';
  const { confirm } = useDialogs();
  const client = useQueryClient();
  const [mode, setMode] = useState<Mode>('items');
  const [selected, setSelected] = useState<string[]>([]);
  const [allOnline, setAllOnline] = useState(false);
  const [items, setItems] = useState<PalDefenderItemGrant[]>([]);
  const [result, setResult] = useState<BatchGrantResult>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const attempts = useRef(new Map<string, string>());
  const roster = useQuery({ queryKey: playersQueryKey, queryFn: palDefenderGMApi.players, enabled: canWrite });
  const catalog = useQuery({
    queryKey: ['paldefender-gm', 'item-catalog'],
    queryFn: () => palDefenderGMApi.items('', 5000),
    staleTime: 30 * 60 * 1000,
    enabled: canWrite && (mode === 'items' || mode === 'bundles'),
  });
  const history = useQuery({ queryKey: historyQueryKey, queryFn: palDefenderGMApi.grantHistory, enabled: canWrite && mode === 'history' });
  const online = new Map<string, string>();
  for (const player of roster.data?.Players ?? []) {
    const id = player.UserId?.trim() || player.PlayerUID?.trim();
    if (id && player.Status.trim().toLowerCase() === 'online') online.set(id, player.Name);
  }
  const targets: BatchGrantTargets | undefined = allOnline
    ? { all_online: true }
    : selected.length ? { player_ids: [...selected].sort() } : undefined;
  const labels = {
    targets: en ? 'Recipients' : '发放目标',
    all: en ? 'All online' : '全服在线',
  };
  const targetDescription = allOnline
    ? en ? 'all players online at execution time' : '发放时在线的所有玩家'
    : en ? `${selected.length} selected player(s)` : `选中的 ${selected.length} 名玩家`;

  const runGrant = async (operation: string, action: string, payload: unknown, to: string, call: (key: string) => Promise<BatchGrantResult>) => {
    if (!canWrite || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const approved = await confirm({ message: en ? `${action} to ${to}?` : `确认向${to}${action}？` });
      if (!approved) return;
      const fingerprint = JSON.stringify([operation, payload]);
      const key = attempts.current.get(fingerprint) ?? createBatchGrantKey();
      attempts.current.set(fingerprint, key);
      if (attempts.current.size > 64) {
        const oldest = attempts.current.keys().next().value;
        if (oldest !== undefined) attempts.current.delete(oldest);
      }
      setError('');
      const next = await call(key);
      attempts.current.delete(fingerprint);
      setResult(next);
      void client.invalidateQueries({ queryKey: historyQueryKey });
    } catch (cause) {
      setError(getErrorMessage(cause));
    } finally {
      setBusy(false);
      inFlight.current = false;
    }
  };

  if (!canWrite) return <section className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
    {en ? 'Batch grants require the Players Write permission.' : '批量发放需要玩家写入权限。'}
  </section>;

  return <div className="space-y-4">
    <fieldset disabled={busy} className="rounded-2xl border border-slate-200 bg-white p-4">
      <legend className="px-2 text-sm font-bold text-slate-800">{labels.targets}</legend>
      <div className="flex flex-wrap items-center gap-3 text-xs font-semibold text-slate-600">
        <label className="flex items-center gap-2"><input type="checkbox" checked={allOnline} onChange={(event) => setAllOnline(event.target.checked)} />{labels.all}</label>
        <button type="button" className={grantButton} onClick={() => void roster.refetch()} disabled={roster.isFetching}>
          {en ? 'Refresh online players' : '刷新在线玩家'}
        </button>
        <span>{selected.length}/{playerLimit} {en ? 'selected' : '已选'}</span>
      </div>
      {roster.error && <p role="alert" className="mt-2 text-xs text-rose-700">{roster.error.message}</p>}
      {roster.isLoading && <p role="status" className="mt-2 text-xs text-slate-600">{en ? 'Loading online players…' : '正在加载在线玩家…'}</p>}
      {!allOnline && <div className="mt-3 grid max-h-52 gap-2 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
        {[...new Set([...online.keys(), ...selected])].map((id) => <label key={id}
          className="flex min-w-0 items-center gap-2 rounded-lg border border-slate-100 px-2 py-2 text-xs font-medium text-slate-700">
          <input type="checkbox" checked={selected.includes(id)} disabled={!selected.includes(id) && selected.length >= playerLimit}
            onChange={(event) => {
              const checked = event.target.checked;
              setSelected((current) => checked ? [...current, id] : current.filter((value) => value !== id));
            }} />
          <span className="truncate">{online.get(id) || (en ? 'No longer online' : '已离线')} <code className="text-slate-500">{id}</code></span>
        </label>)}
      </div>}
      {!allOnline && !roster.isLoading && !roster.error && !online.size &&
        <p className="mt-2 text-xs text-slate-500">{en ? 'No online players found' : '没有在线玩家'}</p>}
    </fieldset>
    <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap gap-2" role="group" aria-label={en ? 'Batch grant type' : '批量发放类型'}>
        {modes.map(([id, english, chinese]) => <button type="button" key={id} disabled={busy} aria-pressed={mode === id}
          className={`${grantButton} aria-pressed:border-sky-400 aria-pressed:bg-sky-50`} onClick={() => setMode(id)}>
          {en ? english : chinese}
        </button>)}
      </div>
      {mode === 'items' && <>
        <ItemGrantEditor items={items} onChange={setItems} catalog={catalog.data?.items ?? []} />
        <button type="button" disabled={busy || !targets || !items.length} className={primaryGrantButton}
          onClick={() => {
            if (targets) void runGrant('items', en ? 'Grant these items' : '发放这些物品', { targets, items }, targetDescription,
              (key) => palDefenderGMApi.batchItems(targets, items, key));
          }}>
          {en ? 'Grant items to targets' : '批量发放物品'}
        </button>
      </>}
      {mode === 'pals' && <BatchPalGrantEditor disabled={busy || !targets} onGrant={(grant) => {
        if (targets) void runGrant('pals', en ? 'Grant these Pals' : '发放这些帕鲁', { targets, grant }, targetDescription,
          (key) => palDefenderGMApi.batchPals(targets, grant, key));
      }} />}
      {mode === 'progression' && <BatchProgressionEditor disabled={busy || !targets} onGrant={(grant) => {
        if (targets) void runGrant('progression', en ? 'Grant these progression values' : '发放这些成长数值', { targets, grant }, targetDescription,
          (key) => palDefenderGMApi.batchProgression(targets, grant, key));
      }} />}
      {mode === 'bundles' && <ItemBundleWorkspace catalog={catalog.data?.items ?? []} busy={busy} canSend={Boolean(targets)} onSend={(id, name) => {
        if (targets) void runGrant('bundle', en ? `Send ${name}` : `发放礼包「${name}」`, { id, targets }, targetDescription,
          (key) => palDefenderGMApi.sendItemBundle(id, targets, key));
      }} />}
      {mode === 'history' && <div className="space-y-2">
        {history.error && <p role="alert" className="text-xs text-rose-700">{history.error.message}</p>}
        {history.isLoading && <p role="status" className="text-xs text-slate-600">{en ? 'Loading history…' : '正在加载历史…'}</p>}
        {history.data?.grants.length === 0 && <p className="text-xs text-slate-500">{en ? 'No grants yet' : '暂无发放记录'}</p>}
        {(history.data?.grants ?? []).map((entry) => <details key={entry.id} className="rounded-xl border border-slate-200 p-3">
          <summary className="cursor-pointer text-sm font-bold text-slate-700">
            {entry.bundle_name || modes.find(([id]) => id === entry.kind)?.[en ? 1 : 2] || entry.kind}
            {' · '}{new Date(entry.created_at).toLocaleString(locale)}{' · '}{entry.succeeded}/{entry.total}
          </summary>
          <div className="my-2"><GrantReceipts result={entry} /></div>
          <p className="mb-2 text-xs text-amber-800">{en ? 'Resend issues a new grant, including to recipients whose previous grant succeeded.' : '重发将创建新的发放，之前已成功的收件人也会再次收到。'}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={grantButton} disabled={busy}
              onClick={() => void runGrant('resend', en ? 'Resend this grant' : '重发此记录', { id: entry.id },
                en ? 'the original recipients' : '原收件人', (key) => palDefenderGMApi.resendGrant(entry.id, undefined, key))}>
              {en ? 'Resend to original recipients' : '向原收件人重发'}
            </button>
            <button type="button" className={grantButton} disabled={busy || !targets}
              onClick={() => {
                if (targets) void runGrant('resend', en ? 'Resend this grant' : '重发此记录', { id: entry.id, targets }, targetDescription,
                  (key) => palDefenderGMApi.resendGrant(entry.id, targets, key));
              }}>
              {en ? 'Resend to current targets' : '向当前目标重发'}
            </button>
          </div>
        </details>)}
      </div>}
      {busy && <p role="status" className="text-xs text-slate-600">{en ? 'Grant request in progress' : '正在处理发放请求'}</p>}
      {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
      {result && <GrantReceipts result={result} />}
    </section>
  </div>;
}
