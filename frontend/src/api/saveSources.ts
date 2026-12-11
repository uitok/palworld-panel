import { apiClient, handleRequest } from './client';
import { emptySaveIndexStatus, mapSaveIndexStatus } from './saveIndex';
import type { components } from './generated/contracts';
import type { SaveIndexStatus, SaveSource } from '../types';
import type { Job } from '../types';
import { mapJob } from './tasks';
import { SAVE_ARCHIVE_IMPORT_TIMEOUT_MS, SAVE_INDEX_OPERATION_TIMEOUT_MS } from './requestTimeouts';

type Schemas = components['schemas'];
type SaveSourceListWire = Schemas['SaveSourceList'];

export type SaveSourcesResponse = Omit<SaveSourceListWire, 'items' | 'active_status'> & {
  items: SaveSource[];
  active_status: SaveIndexStatus;
};

export interface SaveImportCandidate {
  id: string;
  relative_path: string;
  world_id?: string;
  player_count: number;
  level_sha256: string;
  level_size: number;
  valid: boolean;
  warnings: string[];
  errors: string[];
}

export interface SaveImportInspection {
  id: string;
  file_name: string;
  name?: string;
  candidates: SaveImportCandidate[];
  selected_candidate_id: string;
  requires_selection: boolean;
  expires_at: string;
}

export type SaveMigrationMode = 'steam' | 'nosteam';

export interface SaveMigrationUIDPair {
  steam_uid: string;
  nosteam_uid: string;
}

export interface SaveMigrationPlayer {
  player_uid: string;
  steam_id?: string;
  steam_id_source?: 'direct' | 'uid_match' | 'nickname_match';
  steam_uid?: string;
  nosteam_uid?: string;
  is_local_host: boolean;
  nickname: string;
  level: number;
  guild_name?: string;
}

export interface SaveMigrationMappingInput {
  source_uid: string;
  steam_id: string;
}

export interface SaveMigrationRequest {
  source_id: string;
  target_mode: 'auto' | SaveMigrationMode;
  mappings: SaveMigrationMappingInput[];
  replace_existing_targets?: boolean;
  expected_fingerprint?: string;
  expected_target_id?: string;
  manual_mode_confirmation?: string;
  confirmation?: string;
}

export interface SaveMigrationMappingPreview extends SaveMigrationMappingInput, SaveMigrationUIDPair {
  nickname: string;
  level: number;
  target_uid?: string;
  conflict_player_name?: string;
  conflict_level?: number;
  replaceable: boolean;
}

export interface SaveMigrationPreview {
  source: SaveSource;
  source_fingerprint: string;
  target_id: string;
  target_mode: 'unknown' | SaveMigrationMode;
  mode_source: 'server_index' | 'unproven';
  mode_matched: number;
  mode_total: number;
  requires_manual_confirmation: boolean;
  mappings: SaveMigrationMappingPreview[];
  conflicts: string[];
  ready: boolean;
}

export interface SaveMigrationPlayersResponse {
  source: SaveSource;
  source_fingerprint: string;
  target_mode: 'unknown' | SaveMigrationMode;
  players: SaveMigrationPlayer[];
}

const mapMigrationMode = (value: unknown): 'unknown' | SaveMigrationMode =>
  value === 'steam' || value === 'nosteam' ? value : 'unknown';

const mapSource = (raw: unknown): SaveSource => {
  const data = (raw && typeof raw === 'object' ? raw : {}) as Partial<Schemas['SaveSource']>;
  return {
    id: String(data.id || ''),
    name: String(data.name || data.id || '未命名存档'),
    kind: String(data.kind || 'import'),
    path: data.path ? String(data.path) : undefined,
    active: Boolean(data.active),
    fingerprint: data.fingerprint ? String(data.fingerprint) : undefined,
    parser_version: data.parser_version ? String(data.parser_version) : undefined,
    warnings: Array.isArray(data.warnings) ? data.warnings.map(String) : [],
    indexed_at: data.indexed_at ? String(data.indexed_at) : undefined,
    created_at: String(data.created_at || ''),
    updated_at: String(data.updated_at || ''),
  };
};

const mapImportInspection = (raw: unknown): SaveImportInspection => {
  const data = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    id: String(data.id || ''),
    file_name: String(data.file_name || ''),
    name: data.name ? String(data.name) : undefined,
    selected_candidate_id: String(data.selected_candidate_id || ''),
    requires_selection: Boolean(data.requires_selection),
    expires_at: String(data.expires_at || ''),
    candidates: (Array.isArray(data.candidates) ? data.candidates : []).map((rawCandidate) => {
      const candidate = (rawCandidate && typeof rawCandidate === 'object' ? rawCandidate : {}) as Record<string, unknown>;
      return {
        id: String(candidate.id || ''),
        relative_path: String(candidate.relative_path || ''),
        world_id: candidate.world_id ? String(candidate.world_id) : undefined,
        player_count: Number(candidate.player_count || 0),
        level_sha256: String(candidate.level_sha256 || ''),
        level_size: Number(candidate.level_size || 0),
        valid: Boolean(candidate.valid),
        warnings: Array.isArray(candidate.warnings) ? candidate.warnings.map(String) : [],
        errors: Array.isArray(candidate.errors) ? candidate.errors.map(String) : [],
      };
    }),
  };
};

const mapMigrationPlayers = (raw: unknown): SaveMigrationPlayersResponse => {
  const data = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    source: mapSource(data.source),
    source_fingerprint: String(data.source_fingerprint || ''),
    target_mode: mapMigrationMode(data.target_mode),
    players: (Array.isArray(data.players) ? data.players : []).map((entry) => {
      const player = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
      const provenance = player.steam_id_source;
      return {
        player_uid: String(player.player_uid || ''), steam_id: player.steam_id ? String(player.steam_id) : undefined,
        steam_id_source: provenance === 'direct' || provenance === 'uid_match' || provenance === 'nickname_match' ? provenance : undefined,
        steam_uid: player.steam_uid ? String(player.steam_uid) : undefined,
        nosteam_uid: player.nosteam_uid ? String(player.nosteam_uid) : undefined,
        is_local_host: Boolean(player.is_local_host),
        nickname: String(player.nickname || player.player_uid || '未命名玩家'), level: Number(player.level || 0),
        guild_name: player.guild_name ? String(player.guild_name) : undefined,
      };
    }),
  };
};

const mapMigrationPreview = (raw: unknown): SaveMigrationPreview => {
  const data = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    source: mapSource(data.source), source_fingerprint: String(data.source_fingerprint || ''), target_id: String(data.target_id || ''),
    target_mode: mapMigrationMode(data.target_mode),
    mode_source: data.mode_source === 'server_index' ? 'server_index' : 'unproven',
    mode_matched: Number(data.mode_matched || 0), mode_total: Number(data.mode_total || 0),
    requires_manual_confirmation: Boolean(data.requires_manual_confirmation),
    mappings: (Array.isArray(data.mappings) ? data.mappings : []).map((entry) => {
      const mapping = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
      return {
        source_uid: String(mapping.source_uid || ''), steam_id: String(mapping.steam_id || ''), nickname: String(mapping.nickname || ''),
        level: Number(mapping.level || 0), steam_uid: String(mapping.steam_uid || ''), nosteam_uid: String(mapping.nosteam_uid || ''),
        target_uid: mapping.target_uid ? String(mapping.target_uid) : undefined,
        conflict_player_name: mapping.conflict_player_name ? String(mapping.conflict_player_name) : undefined,
        conflict_level: typeof mapping.conflict_level === 'number' ? mapping.conflict_level : undefined,
        replaceable: Boolean(mapping.replaceable),
      };
    }),
    conflicts: Array.isArray(data.conflicts) ? data.conflicts.map(String) : [], ready: Boolean(data.ready),
  };
};

export const saveSourcesApi = {
  list: () =>
    handleRequest<unknown, SaveSourcesResponse>(
      () => apiClient.get('/save-sources'),
      { items: [], active_status: emptySaveIndexStatus },
      {
        fallbackOnError: false,
        map: (raw) => {
          const data = (raw && typeof raw === 'object' ? raw : {}) as Partial<SaveSourceListWire>;
          return {
            items: Array.isArray(data.items) ? data.items.map(mapSource) : [],
            active_status: data.active_status ? mapSaveIndexStatus(data.active_status) : emptySaveIndexStatus,
          };
        },
      },
    ),
  importArchive: (file: File, name: string) => {
    const body = new FormData();
    body.append('file', file);
    if (name.trim()) body.append('name', name.trim());
    return handleRequest<unknown, SaveSource>(() => apiClient.post('/save-sources/import', body, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: SAVE_ARCHIVE_IMPORT_TIMEOUT_MS,
    }), mapSource({}), {
      fallbackOnError: false,
      map: mapSource,
    });
  },
  inspectArchive: (file: File, name: string) => {
    const body = new FormData();
    body.append('file', file);
    if (name.trim()) body.append('name', name.trim());
    return handleRequest<unknown, SaveImportInspection>(() => apiClient.post('/save-sources/import/inspect', body, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: SAVE_ARCHIVE_IMPORT_TIMEOUT_MS,
    }), mapImportInspection({}), { fallbackOnError: false, map: mapImportInspection });
  },
  selectImportCandidate: (inspectionID: string, candidateID: string) =>
    handleRequest<unknown, SaveImportInspection>(
      () => apiClient.post(`/save-sources/import/inspect/${encodeURIComponent(inspectionID)}/select`, { candidate_id: candidateID }),
      mapImportInspection({}),
      { fallbackOnError: false, map: mapImportInspection },
    ),
  importInspected: (inspectionID: string, name: string) =>
    handleRequest<unknown, SaveSource>(
      () => apiClient.post('/save-sources/import', {
        inspection_id: inspectionID,
        ...(name.trim() ? { name: name.trim() } : {}),
      }, { timeout: SAVE_ARCHIVE_IMPORT_TIMEOUT_MS }),
      mapSource({}),
      { fallbackOnError: false, map: mapSource },
    ),
  activate: (id: string) => handleRequest(
    () => apiClient.post(`/save-sources/${encodeURIComponent(id)}/activate`, undefined, { timeout: SAVE_INDEX_OPERATION_TIMEOUT_MS }),
    {},
    { fallbackOnError: false },
  ),
  rebuild: (id: string) => handleRequest(
    () => apiClient.post(`/save-sources/${encodeURIComponent(id)}/rebuild`, undefined, { timeout: SAVE_INDEX_OPERATION_TIMEOUT_MS }),
    {},
    { fallbackOnError: false },
  ),
  rename: (id: string, name: string) => handleRequest<unknown, SaveSource>(() => apiClient.patch(`/save-sources/${encodeURIComponent(id)}`, { name }), mapSource({}), { fallbackOnError: false, map: mapSource }),
  remove: (id: string) => handleRequest(() => apiClient.delete(`/save-sources/${encodeURIComponent(id)}`), {}, { fallbackOnError: false }),
  migrationPlayers: (id: string) => handleRequest<unknown, SaveMigrationPlayersResponse>(
    () => apiClient.get(`/save-sources/${encodeURIComponent(id)}/migration/players`, { timeout: SAVE_INDEX_OPERATION_TIMEOUT_MS }),
    { source: mapSource({}), source_fingerprint: '', target_mode: 'unknown', players: [] },
    { fallbackOnError: false, map: mapMigrationPlayers },
  ),
  calculateMigrationUIDs: (steamIDs: string[]) => handleRequest<Record<string, SaveMigrationUIDPair>>(
    () => apiClient.post('/save-migrations/preview?calculate_uids=true', { steam_ids: steamIDs }),
    {},
    { fallbackOnError: false },
  ),
  previewMigration: (request: SaveMigrationRequest) => handleRequest<unknown, SaveMigrationPreview>(
    () => apiClient.post('/save-migrations/preview', request, { timeout: SAVE_INDEX_OPERATION_TIMEOUT_MS }),
    mapMigrationPreview({}),
    { fallbackOnError: false, map: mapMigrationPreview },
  ),
  startMigration: (request: SaveMigrationRequest) => handleRequest<unknown, Job>(
    () => apiClient.post('/save-migrations', request, { timeout: SAVE_INDEX_OPERATION_TIMEOUT_MS }),
    mapJob({}),
    { fallbackOnError: false, map: mapJob },
  ),
};
