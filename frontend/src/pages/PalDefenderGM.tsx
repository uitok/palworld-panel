import { useState } from 'react';
import { BatchGrantWorkspace } from '../components/gm/BatchGrantWorkspace';
import { WorldOperations } from '../components/gm/WorldOperations';
import { useI18n } from '../i18n';
import { useServerStore } from '../store/useServerStore';
import { PlayerCenter } from './PlayerCenter';

const workspaces = [
  ['players', 'Player management', '玩家管理'],
  ['batch', 'Batch grants', '批量发放'],
  ['world', 'World operations', '世界运维'],
] as const;
type Workspace = (typeof workspaces)[number][0];

export function PalDefenderGM() {
  const { locale } = useI18n();
  const { session } = useServerStore();
  const canWrite = Boolean(session?.permissions.includes('players:write'));
  const [active, setActive] = useState<Workspace>('players');
  const [batchOpened, setBatchOpened] = useState(false);
  return <div className="space-y-4">
    <nav aria-label={locale === 'en-US' ? 'PalDefender workspaces' : 'PalDefender 管理工作区'} className="flex flex-wrap gap-2">
      {workspaces.map(([id, english, chinese]) => <button type="button" key={id} aria-pressed={active === id}
        onClick={() => {
          setActive(id);
          if (id === 'batch') setBatchOpened(true);
        }}
        className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:border-sky-400 aria-pressed:border-sky-300 aria-pressed:bg-sky-50">
        {locale === 'en-US' ? english : chinese}
      </button>)}
    </nav>
    {active === 'players' && <PlayerCenter />}
    {batchOpened && <div hidden={active !== 'batch'}><BatchGrantWorkspace canWrite={canWrite} /></div>}
    {active === 'world' && <WorldOperations />}
  </div>;
}
