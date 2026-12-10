import { apiClient, handleRequest } from './client';
import type { components } from './generated/contracts';

type Schemas = components['schemas'];
type WorldResult = Schemas['PalDefenderGMWorldResult'];
type RCONResult = Schemas['PalDefenderGMRCONResult'];
type Transport = NonNullable<Schemas['PalDefenderGMIPBan']['transport']>;

const prefix = '/security/paldefender/gm';
const writeConfig = () => ({
  headers: { 'Idempotency-Key': `gm-world-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`}` },
});

const post = (path: string, body?: unknown, transport?: Transport) =>
  handleRequest<WorldResult>(
    () => apiClient.post(prefix + path, body, { ...writeConfig(), params: transport ? { transport } : undefined }),
    {},
    { fallbackOnError: false },
  );

export const palDefenderGMWorldApi = {
  summonPal: (request: Schemas['PalDefenderGMSummonPal'], transport: Transport) => post('/summon/pal', request, transport),
  summonNPC: (request: Schemas['PalDefenderGMSummonNPC'], transport: Transport) => post('/summon/npc', request, transport),
  unusedBases: () => handleRequest<RCONResult>(
    () => apiClient.get(prefix + '/bases/unused'),
    { command: '', output: '' },
    { fallbackOnError: false },
  ),
  deleteBase: (id: string, transport: Transport) => handleRequest<WorldResult>(
    () => apiClient.delete(prefix + '/bases/' + encodeURIComponent(id), { ...writeConfig(), params: { transport } }),
    {}, { fallbackOnError: false },
  ),
  setting: (request: Schemas['PalDefenderGMRuntimeSetting']) => post('/setting', request),
  ipBan: (request: Schemas['PalDefenderGMIPBan'], unban: boolean) => post(unban ? '/unbanip' : '/banip', request),
  guild: (id: string) => handleRequest<WorldResult>(
    () => apiClient.get(prefix + '/guilds/' + encodeURIComponent(id)), {}, { fallbackOnError: false },
  ),
  setGuildLeader: (id: string) => post('/guilds/leader/' + encodeURIComponent(id)),
  message: (request: Schemas['PalDefenderGMWorldMessage']) => post('/messages', request),
};
