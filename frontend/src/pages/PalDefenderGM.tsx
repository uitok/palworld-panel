import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BatchGrantWorkspace } from '../components/gm/BatchGrantWorkspace';
import { WorldOperations } from '../components/gm/WorldOperations';
import { securityApi, type PalDefenderCapabilities } from '../api/security';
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
  const [capabilities, setCapabilities] = useState<PalDefenderCapabilities | null>(null);
  useEffect(() => {
    let active = true;
    securityApi.capabilities().then((value) => {
      if (active) setCapabilities(value);
    }).catch(() => {
      // Capabilities are advisory and must not block the GM page.
    });
    return () => { active = false; };
  }, []);
  const degraded = capabilities && (capabilities.disabled || capabilities.degraded || !capabilities.rest_reachable);
  const reason = capabilities?.disabled
    ? 'PalDefender 已停用（安全模式）'
    : capabilities?.degraded
      ? `PalDefender 异常/未适配（降级）${capabilities.incompatible_reason ? `：${capabilities.incompatible_reason}` : ''}`
      : 'PalDefender REST API 当前不可达，GM 扩展暂不可用';
  return <div className="space-y-4">
    {degraded && <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-900">
      <span>{reason}。基础玩家管理仍可使用，GM 扩展待卫士更新后恢复。</span>
      <Link to="/security" className="rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs font-bold text-amber-800 hover:bg-amber-100">前往安全中心</Link>
    </div>}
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
