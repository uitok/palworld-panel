import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient, getErrorMessage, handleRequest } from '../../api/client';
import { basesApi } from '../../api/bases';
import { mapSaveInventoryContainers } from '../../api/players';
import type { MapEntity, SaveInventoryContainer } from '../../types';
import { Dialog } from '../ui/Dialog';

const button = 'rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold hover:bg-slate-50 disabled:opacity-50';

export function LiveMapMessageDialog({ player, pending, error, onClose, onSend }: {
  player: MapEntity;
  pending: boolean;
  error?: string;
  onClose: () => void;
  onSend: (text: string) => Promise<void>;
}) {
  const [text, setText] = useState('');
  const message = text.trim();
  const tooLong = new TextEncoder().encode(message).length > 4096;
  return (
    <Dialog title={`发送私聊给 ${player.label}`} onClose={() => { if (!pending) onClose(); }}>
      <form className="mt-4 space-y-3" onSubmit={(event) => {
        event.preventDefault();
        if (!message || tooLong || pending) return;
        void onSend(message);
      }}>
        <label className="block text-xs font-bold text-slate-600">私聊内容
          <textarea data-dialog-initial-focus className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" value={text}
            disabled={pending} rows={4} onChange={(event) => setText(event.target.value)} />
        </label>
        {(tooLong || error) && <p role="alert" className="text-xs text-rose-700">{tooLong ? '消息超出 4096 字节' : error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className={button} disabled={pending} onClick={onClose}>取消</button>
          <button type="submit" className={button} disabled={!message || tooLong || pending}>发送</button>
        </div>
      </form>
    </Dialog>
  );
}

export function LiveMapBaseDetails({ entity, section, onClose }: {
  entity: MapEntity;
  section: 'containers' | 'workers';
  onClose: () => void;
}) {
  const storage = useQuery({
    queryKey: ['live-map', 'base-storage', entity.id],
    queryFn: ({ signal }) => handleRequest<unknown, SaveInventoryContainer[]>(
      () => apiClient.get(`/bases/${encodeURIComponent(entity.id)}/storage`, { signal }),
      [],
      { map: mapSaveInventoryContainers, quiet: true, fallbackOnError: false },
    ),
    enabled: section === 'containers',
  });
  const base = useQuery({
    queryKey: ['live-map', 'base-workers', entity.id],
    queryFn: () => basesApi.getBase(entity.id),
    enabled: section === 'workers',
  });
  const heading = section === 'containers' ? '基地仓库' : '工作帕鲁';
  const result = section === 'containers' ? storage : base;
  const containers = storage.data ?? [];
  const workers = base.data?.base.workers ?? [];
  return (
    <Dialog title={`${entity.label} · ${heading}`} onClose={onClose} showCloseButton>
      <div className="mt-3 text-sm text-slate-700">
        {result.isPending && <p role="status">正在加载…</p>}
        {result.error && <p role="alert" className="text-rose-700">{getErrorMessage(result.error)}</p>}
        {result.isSuccess && section === 'containers' && (
          containers.length > 0 ? <ul className="space-y-2">
            {containers.map((container) => <li key={container.container_id} className="rounded-lg border border-slate-200 p-2">
              <p className="break-all font-mono text-[10px] text-slate-500">{container.container_id}</p>
              <ul className="mt-1 space-y-1 text-xs">
                {container.slots.map((slot) => <li key={slot.slot}>{slot.item_name} × {slot.count}</li>)}
              </ul>
              {container.slots.length === 0 && <p className="text-xs text-slate-500">空容器</p>}
            </li>)}
          </ul> : <p>没有记录仓库</p>
        )}
        {result.isSuccess && section === 'workers' && (
          workers.length > 0 ? <ul className="space-y-2">
            {workers.map((worker) => <li key={worker.instance_id} className="rounded-lg border border-slate-200 p-2">
              {worker.nickname || worker.name || worker.species_name || worker.character_id}{worker.level ? ` · Lv.${worker.level}` : ''}
            </li>)}
          </ul> : <p>没有记录工作帕鲁</p>
        )}
      </div>
    </Dialog>
  );
}
