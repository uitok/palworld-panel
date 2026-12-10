import React from 'react';
import { QueryClientContext, useQuery } from '@tanstack/react-query';
import { Home, Map as MapIcon, Network, Sword, UserCog, Users } from 'lucide-react';
import { NavLink, useLocation } from 'react-router-dom';
import { saveSourcesApi } from '../../api/saveSources';

const tabs = [
  { path: '/player-center', label: '玩家中心', liveOnly: true, icon: <UserCog size={15} /> },
  { path: '/world', label: '玩家档案', icon: <Users size={15} /> },
  { path: '/guilds', label: '公会', icon: <Network size={15} /> },
  { path: '/bases', label: '基地', icon: <Home size={15} /> },
  { path: '/pal-inventory', label: '帕鲁仓库', icon: <Sword size={15} /> },
  { path: '/breeding', label: '配种实验室', icon: <Sword size={15} /> },
  { path: '/map', label: '实时地图', liveOnly: true, icon: <MapIcon size={15} /> },
];

const tabClass = 'inline-flex min-h-9 shrink-0 items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-bold transition-colors';

const SaveDataNavigation: React.FC<{ archived?: boolean }> = ({ archived }) => (
  <nav className="flex max-w-full gap-1.5 overflow-x-auto rounded-xl border border-slate-200/80 bg-white p-1.5 shadow-sm" aria-label="存档数据分类">
    {tabs.map((tab) => archived && tab.liveOnly ? (
      <span key={tab.path} role="link" aria-disabled="true" className={`${tabClass} cursor-not-allowed text-slate-400`}>
        {tab.icon}{tab.label}
      </span>
    ) : (
      <NavLink key={tab.path} to={tab.path} className={({ isActive }) =>
        `${tabClass} ${isActive ? 'bg-sky-100 text-sky-800 shadow-sm ring-1 ring-sky-200' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-800'}`
      }>
        {tab.icon}{tab.label}
      </NavLink>
    ))}
  </nav>
);

const SaveDataTabsWithSource: React.FC = () => {
  const { pathname } = useLocation();
  const { data } = useQuery({ queryKey: ['save-sources'], queryFn: saveSourcesApi.list });
  const active = data?.items.find((item) => item.active);
  const path = pathname.toLowerCase().replace(/\/+$/, '');
  const liveView = tabs.some((tab) => tab.liveOnly && tab.path === path);
  const archived = Boolean(active && active.kind !== 'server' && !liveView);
  return (
    <div className="space-y-2">
      <SaveDataNavigation archived={archived} />
      {archived ? (
        <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
          只读归档快照 · {active?.name}。玩家中心和实时地图仅适用于服务器世界。
          {path === '/bases' && '查看归档时无法清理实时服务器基地。'}
          <NavLink className="ml-1 underline" to="/save-sources">切换存档源</NavLink>
        </p>
      ) : (liveView || active) && (
        <p role="status" className="px-3 text-xs font-medium text-sky-800">
          实时服务器世界{liveView && active && active.kind !== 'server' ? ' · 当前页面使用服务器数据，存档分析仍使用所选归档。' : ''}
        </p>
      )}
    </div>
  );
};

export const SaveDataTabs: React.FC = () => {
  const queryClient = React.useContext(QueryClientContext);
  return queryClient ? <SaveDataTabsWithSource /> : <SaveDataNavigation />;
};
