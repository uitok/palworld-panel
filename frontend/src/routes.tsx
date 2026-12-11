import React from 'react';
import {
  Activity, Archive, ClipboardList, Database, Dna, FolderArchive, Globe2, LayoutDashboard,
  ListTodo, Map as MapIcon, Puzzle, Settings as SettingsIcon, Shield, Sparkles,
  UserCog, UserX, Users,
} from 'lucide-react';
import { translate } from './i18n/runtime';
import type { TranslationKey } from './i18n';

const lazyPage = <T extends Record<string, React.ComponentType>>(loader: () => Promise<T>, exportName: keyof T) =>
  React.lazy(async () => ({ default: (await loader())[exportName] }));

const Backups = lazyPage(() => import('./pages/Backups'), 'Backups');
const AuditLogs = lazyPage(() => import('./pages/AuditLogs'), 'AuditLogs');
const BanList = lazyPage(() => import('./pages/BanList'), 'BanList');
const Bases = lazyPage(() => import('./pages/Bases'), 'Bases');
const BreedingLab = lazyPage(() => import('./pages/BreedingLab'), 'BreedingLab');
const Dashboard = lazyPage(() => import('./pages/Dashboard'), 'Dashboard');
const CommunityServers = lazyPage(() => import('./pages/CommunityServers'), 'CommunityServers');
const Guilds = lazyPage(() => import('./pages/Guilds'), 'Guilds');
const Mods = lazyPage(() => import('./pages/Mods'), 'Mods');
const Monitor = lazyPage(() => import('./pages/Monitor'), 'Monitor');
const LiveMap = lazyPage(() => import('./pages/LiveMap'), 'LiveMap');
const Pals = lazyPage(() => import('./pages/Pals'), 'Pals');
const PalDefenderGM = lazyPage(() => import('./pages/PalDefenderGM'), 'PalDefenderGM');
const Players = lazyPage(() => import('./pages/Players'), 'Players');
const SaveSources = lazyPage(() => import('./pages/SaveSources'), 'SaveSources');
const Security = lazyPage(() => import('./pages/Security'), 'Security');
const Settings = lazyPage(() => import('./pages/Settings'), 'Settings');
const Setup = lazyPage(() => import('./pages/Setup'), 'Setup');
const TaskQueue = lazyPage(() => import('./pages/TaskQueue'), 'TaskQueue');

export type NavGroup = 'setup' | 'workspace' | 'world' | 'system';

export interface AppRoute {
  id: string;
  path: string;
  navLabel: string;
  titleKey: TranslationKey;
  navGroup: NavGroup;
  navVisible?: boolean;
  activePaths?: string[];
  icon: React.ReactNode;
  element: React.ReactElement;
}

const routeDefinitions: Omit<AppRoute, 'navLabel'>[] = [
  { id: 'setup', path: '/setup', titleKey: 'route.setup', navGroup: 'setup', icon: <Sparkles size={18} />, element: <Setup /> },
  { id: 'dashboard', path: '/dashboard', titleKey: 'route.dashboard', navGroup: 'workspace', icon: <LayoutDashboard size={18} />, element: <Dashboard /> },
  { id: 'monitor', path: '/monitor', titleKey: 'route.monitor', navGroup: 'workspace', icon: <Activity size={18} />, element: <Monitor /> },
  { id: 'community-servers', path: '/community-servers', titleKey: 'route.communityServers', navGroup: 'workspace', icon: <Globe2 size={18} />, element: <CommunityServers /> },
  { id: 'player-center', path: '/player-center', titleKey: 'route.playerCenter', navGroup: 'world', activePaths: ['/gm'], icon: <UserCog size={18} />, element: <PalDefenderGM /> },
  { id: 'save-sources', path: '/save-sources', titleKey: 'route.saveSources', navGroup: 'world', icon: <FolderArchive size={18} />, element: <SaveSources /> },
  { id: 'world-archive', path: '/world', titleKey: 'route.worldArchive', navGroup: 'world', activePaths: ['/players', '/guilds', '/bases'], icon: <Database size={18} />, element: <Players /> },
  { id: 'pal-inventory', path: '/pal-inventory', titleKey: 'route.palInventory', navGroup: 'world', activePaths: ['/pals'], icon: <Dna size={18} />, element: <Pals /> },
  { id: 'breeding', path: '/breeding', titleKey: 'route.breeding', navGroup: 'world', icon: <Dna size={18} />, element: <BreedingLab /> },
  { id: 'live-map', path: '/map', titleKey: 'route.liveMap', navGroup: 'world', icon: <MapIcon size={18} />, element: <LiveMap /> },
  { id: 'mods', path: '/mods', titleKey: 'route.mods', navGroup: 'world', icon: <Puzzle size={18} />, element: <Mods /> },
  { id: 'backups', path: '/backups', titleKey: 'route.backups', navGroup: 'system', icon: <Archive size={18} />, element: <Backups /> },
  { id: 'tasks', path: '/tasks', titleKey: 'route.tasks', navGroup: 'system', icon: <ListTodo size={18} />, element: <TaskQueue /> },
  { id: 'security', path: '/security', titleKey: 'route.security', navGroup: 'system', icon: <Shield size={18} />, element: <Security /> },
  { id: 'banlist', path: '/banlist', titleKey: 'route.banlist', navGroup: 'system', icon: <UserX size={18} />, element: <BanList /> },
  { id: 'audit', path: '/audit', titleKey: 'route.audit', navGroup: 'system', icon: <ClipboardList size={18} />, element: <AuditLogs /> },
  { id: 'settings', path: '/settings', titleKey: 'route.settings', navGroup: 'system', icon: <SettingsIcon size={18} />, element: <Settings /> },

  // Legacy routes remain directly addressable and are highlighted under their new parent entries.
  { id: 'legacy-gm', path: '/gm', titleKey: 'route.playerCenter', navGroup: 'world', navVisible: false, icon: <UserCog size={18} />, element: <PalDefenderGM /> },
  { id: 'legacy-players', path: '/players', titleKey: 'route.worldArchive', navGroup: 'world', navVisible: false, icon: <Users size={18} />, element: <Players /> },
  { id: 'legacy-guilds', path: '/guilds', titleKey: 'route.worldArchive', navGroup: 'world', navVisible: false, icon: <Users size={18} />, element: <Guilds /> },
  { id: 'legacy-bases', path: '/bases', titleKey: 'route.worldArchive', navGroup: 'world', navVisible: false, icon: <Users size={18} />, element: <Bases /> },
  { id: 'legacy-pals', path: '/pals', titleKey: 'route.palInventory', navGroup: 'world', navVisible: false, icon: <Dna size={18} />, element: <Pals /> },
];

export const appRoutes: AppRoute[] = routeDefinitions.map((route) => ({
  ...route,
  navLabel: translate('zh-CN', route.titleKey),
}));

export const navGroups: Array<{ id: NavGroup; items: AppRoute[] }> = [
  { id: 'setup', items: appRoutes.filter((route) => route.navGroup === 'setup' && route.navVisible !== false) },
  { id: 'workspace', items: appRoutes.filter((route) => route.navGroup === 'workspace' && route.navVisible !== false) },
  { id: 'world', items: appRoutes.filter((route) => route.navGroup === 'world' && route.navVisible !== false) },
  { id: 'system', items: appRoutes.filter((route) => route.navGroup === 'system' && route.navVisible !== false) },
];

export const getRouteMetaByPathname = (pathname: string): AppRoute | undefined => {
  const normalizedPath = pathname.replace(/\/+$/, '') || '/dashboard';
  return appRoutes.find((route) => route.path === normalizedPath || route.activePaths?.includes(normalizedPath));
};
