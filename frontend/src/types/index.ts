import type { components } from '../api/generated/contracts';

type Schema = components['schemas'];

export type RuntimeMode = Schema['ServerStatus']['runtime_mode'];
export type Role = SessionInfo['role'];
export type Permission =
  | 'read'
  | 'server:control'
  | 'config:write'
  | 'backup:write'
  | 'mods:write'
  | 'players:write'
  | 'security:write'
  | 'audit:read'
  | 'world:reset'
  | 'ai:config';

export type SessionInfo = Schema['SessionInfo'];

export type AuthStatus = Schema['AuthStatus'];

export type DevelopmentKey = Schema['DevelopmentKey'];

export type ServerProcessStatus = 'running' | 'stopped' | 'starting' | 'stopping' | 'updating' | 'error';

export type ContainerStatus = Pick<Schema['ServerContainerStatus'], 'exists' | 'status'>;

export type ServerStatus = Omit<Schema['ServerStatus'], 'container' | 'setup_step' | 'warnings'> & {
  status: ServerProcessStatus;
  container: ContainerStatus;
  setup_step: string;
  warnings: NonNullable<Schema['ServerStatus']['warnings']>;
  cpu_percent?: number;
  memory_usage_bytes?: number;
  port?: number;
  settings_path?: string;
  pid?: number;
  version?: string;
};

export interface ServerVersionInfo {
  installed: boolean;
  current_build_id: string;
  latest_build_id: string;
  update_available: boolean;
  last_checked_at: string;
  source: string;
  manifest_path: string;
  game_version?: string;
  compatibility_target?: string;
  compatible?: boolean;
  compatibility_warnings: string[];
  error?: string;
}

export interface ServerMetrics {
  server_fps?: number;
  current_players?: number;
  max_players?: number;
  uptime?: number;
  total_pals?: number;
  active_bases?: number;
  frame_time?: number;
  days?: number;
}

export type ServerLogChannel = Schema['ServerLogChannel'];
export type ServerLogSource = Schema['ServerLogSource'];
export type ServerLogResponse = Schema['ServerLogResult'];

export interface WorldInfo {
  active_world_id: string;
  save_exists: boolean;
  last_modified?: string;
  server_running: boolean;
  reset_available: boolean;
  reset_unavailable_reason?: string;
}

export type MonitorSample = Omit<Schema['MonitorSample'], 'risk_reasons'> & { risk_reasons: MonitorRiskReason[] };

export type MonitorSnapshot = Omit<Schema['MonitorSnapshot'], 'sample'> & { sample: MonitorSample };

export interface DebugLogStatus {
  enabled: boolean;
  path: string;
  size: number;
  max_bytes: number;
  max_files: number;
}

export interface Prerequisite {
  id: string;
  label: string;
  ok: boolean;
  required: boolean;
  message?: string;
}

export interface DockerCapability {
  cli_installed: boolean;
  cli_path?: string;
  daemon_reachable: boolean;
  version?: string;
  error?: string;
}

export interface SudoCapability {
  is_root: boolean;
  sudo_installed: boolean;
  passwordless: boolean;
  can_elevate: boolean;
  needs_password: boolean;
  message?: string;
}

export interface HostCapabilities {
  os: string;
  arch: string;
  distro_id?: string;
  distro_name?: string;
  distro_version?: string;
  distro_codename?: string;
  package_manager?: string;
  systemd: boolean;
  supported: boolean;
  unsupported_reason?: string;
  recommended_runtime: RuntimeMode;
  docker: DockerCapability;
  sudo: SudoCapability;
  current_user?: string;
  current_user_in_docker_group: boolean;
  warnings?: string[];
}

export type DockerSourceID = 'auto' | 'official' | 'aliyun' | 'azurecn';
export type DockerMirrorID =
  | 'auto'
  | 'daocloud'
  | 'one_ms'
  | 'registry_cyou'
  | 'dockerproxy_net'
  | 'dockerproxy_link'
  | 'docker_jiaxin'
  | 'docker_xuanyuan'
  | 'free_hubfast';

export interface DockerInstallSource {
  id: string;
  name: string;
  url: string;
  probe_url: string;
  available: boolean;
  latency_ms?: number;
  error?: string;
  selected: boolean;
}

export interface DockerInstallPlan {
  host: HostCapabilities;
  source: string;
  source_url?: string;
  sources: DockerInstallSource[];
  supported: boolean;
  can_auto_install: boolean;
  requires_manual: boolean;
  docker_installed: boolean;
  docker_ready: boolean;
  error_code?: string;
  message?: string;
  manual_command?: string;
  script?: string;
  script_path?: string;
  warnings?: string[];
}

export interface DockerInstallRequest {
  source?: DockerSourceID;
  add_current_user_to_docker_group?: boolean;
}

export interface DockerRegistryMirror {
  id: string;
  name: string;
  url: string;
  probe_url: string;
  available: boolean;
  latency_ms?: number;
  error?: string;
  selected: boolean;
}

export interface DockerMirrorPlan {
  host: HostCapabilities;
  mirror: string;
  mirrors: DockerRegistryMirror[];
  selected_mirrors: string[];
  existing_mirrors?: string[];
  config_path: string;
  supported: boolean;
  can_auto_configure: boolean;
  requires_manual: boolean;
  docker_installed: boolean;
  docker_ready: boolean;
  error_code?: string;
  message?: string;
  manual_command?: string;
  script?: string;
  script_path?: string;
  warnings?: string[];
}

export interface DockerMirrorRequest {
  mirror?: DockerMirrorID;
}

export type ValidationIssue = Omit<Schema['PalworldValidationIssue'], 'severity'> & { severity: string };

export interface StartupConfig {
  port: number;
  players: number;
  public_lobby: boolean;
  public_ip?: string;
  public_port?: number;
  log_format: 'text' | 'json' | 'Text' | 'Json' | string;
  use_perf_threads: boolean;
  no_async_loading_thread: boolean;
  use_multithread_for_ds: boolean;
  number_of_worker_threads_server?: number;
  workshop_dir?: string;
  no_mods: boolean;
}

export interface StartupRoomUpdate {
  server_name?: string;
  server_password?: string;
  clear_server_password?: boolean;
}

export type StartupUpdate = StartupConfig & StartupRoomUpdate;

export interface StartupResponse {
  startup: StartupConfig;
  args: string[];
  issues: ValidationIssue[];
  server_name: string;
  server_password_configured: boolean;
  pending_restart: boolean;
}

export type FieldType = FieldSchema['type'];

export type FieldSchema = Omit<Schema['PalworldConfigFieldSchema'], 'default' | 'label'> & {
  default?: NonNullable<Schema['PalworldConfigFieldSchema']['default']>;
  label?: Schema['PalworldConfigFieldSchema']['label'];
};

export type PalworldSettings = Record<string, string | number | boolean | undefined>;

export type PalworldConfigDraft = Schema['PalworldConfigDraft'];

export type MonitorRiskReason = Omit<Schema['MonitorRiskReason'], 'code'> & { code: string };

export type PalworldSecretState = Schema['PalworldSecretState'];

export type PalworldFormatIssue = Schema['PalworldFormatIssue'];

export type PalworldConfigResponse = Pick<Schema['PalworldConfig'], 'path' | 'pending_restart'> &
  Partial<Pick<Schema['PalworldConfig'], 'revision_sha256' | 'secret_state' | 'format_issues' | 'draft'>> & {
    settings: PalworldSettings;
    issues?: ValidationIssue[];
  };

export type PalworldSchemaResponse = Omit<Schema['PalworldConfigSchema'], 'fields'> & { fields: FieldSchema[] };

export type PalworldValidateResponse = Omit<Schema['PalworldConfigValidation'], 'issues'> & { issues: ValidationIssue[] };

type JobWire = Schema['Job'];

// The UI keeps the existing progress states and supports locally queued jobs.

export type Job = Omit<JobWire, 'status' | 'message' | 'updated_at'> &
  Partial<Pick<JobWire, 'message' | 'updated_at'>> & {
    status: Exclude<JobWire['status'], 'queued' | 'completed' | 'paused' | 'canceled'> | 'success';
  };

export type ModItem = Omit<Schema['ModRecord'], 'created_at' | 'updated_at'> &
  Partial<Pick<Schema['ModRecord'], 'created_at' | 'updated_at'>>;

export type ModConfigFile = Omit<Schema['ModConfigFile'], 'extension'> & { extension: string };

export type ModConfigurationField = Schema['ModConfigurationField'];

export type ModConfigDocument = Omit<Schema['ModConfigDocument'], 'file'> & { file: ModConfigFile };

export type ModConfigurationAdapter = Omit<Schema['ModConfigurationAdapter'], 'files' | 'reload_behavior'> & {
  files: ModConfigFile[];
  reload_behavior: string;
};

export type ModConfigurationDependency = Schema['ModConfigurationAdapter']['dependencies'][number];

export type ModConfigurationAction = Schema['ModConfigurationAdapter']['actions'][number];

export type ModConfigurationActionResult = Omit<Schema['ModConfigurationActionResult'], 'adapter' | 'document'> & {
  adapter: ModConfigurationAdapter;
  document?: ModConfigDocument;
};

export type ModConfigBackup = Schema['ModConfigBackup'];

export type ImportCandidate = components['schemas']['ImportCandidate'];
export type ImportInspection = components['schemas']['ImportInspection'];
export type ModImportRequest = components['schemas']['ModImportRequest'];
export type LocalModFinding = components['schemas']['LocalModFinding'];
export type LocalScanResult = components['schemas']['LocalScanResult'];
export type LocalModAction = components['schemas']['LocalModActionCapability']['action'];
export type LocalModActionRequest = components['schemas']['LocalModActionRequest'];
export type LocalModActionResult = components['schemas']['LocalModActionResult'];

export interface WorkshopItem {
  id: string;
  title: string;
  summary?: string;
  preview_url?: string;
  steam_url: string;
  tags: string[];
  file_size?: number;
  subscriptions?: number;
  time_created?: number;
  time_updated?: number;
  installed: boolean;
  enabled: boolean;
  update_available: boolean;
  mod_id?: string;
  translation?: AITranslation;
}

export interface AITranslation {
  text: string;
  target_language: string;
  model: string;
  generated_at: string;
  cached: boolean;
}

export type AITranslationConfig = components['schemas']['AITranslationConfig'];
export type AITranslationConfigUpdate = components['schemas']['AITranslationConfigUpdate'];
export type AITranslationTestResult = components['schemas']['AITranslationTestResult'];
export type NetworkProxyConfig = components['schemas']['NetworkProxyConfig'];
export type NetworkProxyConfigUpdate = components['schemas']['NetworkProxyConfigUpdate'];
export type NetworkProxyEndpoint = components['schemas']['NetworkProxyEndpoint'];
export type NetworkProxyTestRequest = components['schemas']['NetworkProxyTestRequest'];
export type NetworkProxyTestResult = components['schemas']['NetworkProxyTestResult'];

export interface WorkshopSearchResponse {
  items: WorkshopItem[];
  next_cursor?: string;
  total: number;
  page_size: number;
}

export interface WorkshopStatus {
  configured: boolean;
  key_source?: 'environment' | 'bundled' | '';
  app_id: string;
}

export interface ServerImportResult {
  path: string;
  manifest_path: string;
  build_id: string;
  config_exists: boolean;
  already_bound: boolean;
  original_input: string;
}

export type SteamWorkshopAuthStatus = components['schemas']['SteamWorkshopAuthStatus'];

export interface BackupInfo {
  name: string;
  path: string;
  size_bytes: number;
  created_at: string;
  reason?: string;
  status?: string;
}

export type WebDAVConfig = Schema['WebDAVConfig'];

export type WebDAVConfigUpdate = Schema['WebDAVConfigUpdate'];

export interface BackupVerifyResult {
  name: string;
  valid: boolean;
  format: string;
  checked_files: number;
  errors: string[];
}

export interface BackupRestoreRequest {
  name: string;
}

export type SafeRestartRequest = Required<Schema['SafeLifecycleRequest']>;

export interface AuditLog {
  id: string;
  actor: string;
  role: Role | string;
  action: string;
  target?: string;
  status: 'success' | 'failed' | string;
  message?: string;
  ip?: string;
  created_at: string;
}

export interface Alert {
  id: string;
  severity: 'info' | 'warning' | 'error' | string;
  title: string;
  message: string;
  source: string;
  status: 'open' | 'acked' | string;
  created_at: string;
  ack_at?: string;
}

export type ScheduleType = Schema['ScheduleInput']['type'];

export type Schedule = Omit<Schema['Schedule'], 'type'> & { type: string };

export interface ApiErrorShape {
  code?: string;
  message: string;
  status?: number;
}

export interface UnsupportedCapability {
  ok: false;
  unsupported: true;
  message: string;
}

export interface PlayerAccessEntry {
  steam_id: string;
  nickname?: string;
  reason?: string;
  created_at?: string;
  updated_at?: string;
}

export interface PalDefenderAsset {
  name: string;
  size: number;
  digest?: string;
  browser_download_url: string;
}

export interface PalDefenderRelease {
  tag_name: string;
  name: string;
  published_at: string;
  assets: PalDefenderAsset[];
}

export type UE4SSDependencyState =
  | 'not_checked'
  | 'checking'
  | 'missing'
  | 'installing'
  | 'installed'
  | 'incompatible'
  | 'failed'
  | 'rollback_required';

export interface UE4SSDependencyStatus {
  state: UE4SSDependencyState;
  installed: boolean;
  version?: string;
  compatible: boolean;
  files: Record<string, boolean>;
  path: string;
  message: string;
  error?: string;
  archive_sha256?: string;
  load_verified: boolean;
  load_evidence?: string;
}

export interface PalDefenderStatus {
  installed: boolean;
  disabled?: boolean;
  degraded?: boolean;
  scan_errors?: string[];
  incompatible_reason?: string;
  version?: string;
  release_source: string;
  needs_first_start: boolean;
  files: Record<string, boolean>;
  paths: Record<string, string>;
  rest_api_enabled: boolean;
  warnings: string[];
  ue4ss: UE4SSDependencyStatus;
  load_verified: boolean;
  load_evidence?: string;
}

export type PalDefenderCapabilities = Schema['PalDefenderCapabilities'] & {
  disabled?: boolean;
  degraded?: boolean;
  scan_errors?: string[];
  incompatible_reason?: string;
};

export type PalDefenderGMStatus = components['schemas']['PalDefenderGMStatus'];
export type PalDefenderGMPlayer = components['schemas']['PalDefenderGMPlayer'];
export type PalDefenderGMPlayers = components['schemas']['PalDefenderGMPlayers'];
export type PalDefenderGMInventory = components['schemas']['PalDefenderGMInventory'];
export type PalDefenderInventory = components['schemas']['PalDefenderInventory'];
export type PalDefenderInventoryContainer = components['schemas']['PalDefenderInventoryContainer'];
export type PalDefenderInventorySlot = components['schemas']['PalDefenderInventorySlot'];
export type PalDefenderItemGrant = components['schemas']['PalDefenderItemGrant'];
export type PalDefenderItemCatalogEntry = components['schemas']['PalDefenderItemCatalogEntry'];
export type PalDefenderItemCatalog = components['schemas']['PalDefenderItemCatalog'];
export type PalDefenderRemoveItemsRequest = components['schemas']['PalDefenderRemoveItemsRequest'];
export type PalDefenderReleasePalRequest = components['schemas']['PalDefenderReleasePalRequest'];
export type PalDefenderPalCatalogEntry = components['schemas']['PalDefenderPalCatalogEntry'];
export type PalDefenderPalCatalog = components['schemas']['PalDefenderPalCatalog'];
export type PalDefenderTechnologyCatalogEntry = components['schemas']['PalDefenderTechnologyCatalogEntry'];
export type PalDefenderTechnologyCatalog = components['schemas']['PalDefenderTechnologyCatalog'];
export type PalDefenderMessageRequest = components['schemas']['PalDefenderMessageRequest'];
export type PalDefenderPunishmentRequest = components['schemas']['PalDefenderPunishmentRequest'];
export type PalDefenderProgressionGrantRequest = components['schemas']['PalDefenderProgressionGrantRequest'];
export type PalDefenderPalGrant = components['schemas']['PalDefenderPalGrant'];
export type PalDefenderGivePalsRequest = components['schemas']['PalDefenderGivePalsRequest'];
export type PalDefenderGivePalTemplatesRequest = components['schemas']['PalDefenderGivePalTemplatesRequest'];
export type PalDefenderGiveCustomPalsRequest = components['schemas']['PalDefenderGiveCustomPalsRequest'];
export type PalDefenderPalEggGrant = components['schemas']['PalDefenderPalEggGrant'];
export type PalDefenderGivePalEggsRequest = components['schemas']['PalDefenderGivePalEggsRequest'];
export type PalDefenderGiveCustomPalEggsRequest = components['schemas']['PalDefenderGiveCustomPalEggsRequest'];
export type PalDefenderSkillCatalogEntry = components['schemas']['PalDefenderSkillCatalogEntry'];
export type PalDefenderSkillCatalog = components['schemas']['PalDefenderSkillCatalog'];
export type PalDefenderSkinCatalogEntry = components['schemas']['PalDefenderSkinCatalogEntry'];
export type PalDefenderPalImportRule = components['schemas']['PalDefenderPalImportRule'];
export type PalDefenderPalRulesReport = components['schemas']['PalDefenderPalRulesReport'];
export type PalDefenderPalTemplate = components['schemas']['PalDefenderPalTemplate'];
export type PalDefenderExportedPalTemplateInfo = components['schemas']['PalDefenderExportedPalTemplateInfo'];
export type PalDefenderExportPalsResult = components['schemas']['PalDefenderExportPalsResult'];
export type PalDefenderAccessSettingsUpdate = components['schemas']['PalDefenderAccessSettingsUpdate'];

export type PalDefenderTeleportRequest =
  | { Mode: 'coordinates'; X: number; Y: number; Z?: number }
  | { Mode: 'player'; TargetPlayer: string };

export type PalDefenderTechnologyRequest = Schema['PalDefenderTechnologyRequest'] & { Technology: string | string[] };

export interface PalDefenderProgression {
  Meta: { PlayerUID: string; Player: string };
  Progression: {
    Player: { level: number; exp: number; unusedStatusPoints: number };
    Currencies: { relics: Record<string, number>; technologyPoints: number; ancientTechnologyPoints: number };
    Bosses: Record<string, unknown>;
    Captures: Record<string, unknown>;
    Activities: Record<string, unknown>;
  };
}

export interface PalDefenderProgressionGrantResult {
  Granted: Record<string, unknown>;
  Totals: Record<string, unknown>;
}

export interface PalDefenderTechs {
  Meta: { PlayerUID: string; Player: string; UnlockedCount: number; LockedCount: number; TotalCount: number };
  Techs: { Unlocked: string[] };
}

export interface PalDefenderTechnologyResult {
  UnlockedCount?: number;
  Unlocked?: string[];
  ForgottenCount?: number;
  Forgotten?: string[] | 'All';
  Skipped: string[];
}

export interface PalDefenderGMPals {
  Meta: { PlayerUID: string; Player: string; TeamCount: number; PalboxCount: number; BaseCampCount: number };
  Pals: Record<string, unknown>;
}

export interface PalDefenderGivePalsResult {
  Granted: { Pals: number };
}

export interface PalDefenderGivePalTemplatesResult {
  Granted: { PalTemplates: number };
}

export interface PalDefenderGivePalEggsResult {
  Granted: { PalEggs: number };
}

export interface PalDefenderSkinCatalogResult {
  items: PalDefenderSkinCatalogEntry[];
  returned: number;
  live_available: boolean;
  live_error?: string;
  catalog: PalDefenderRCONResult;
  reference_url: string;
}

export interface PalDefenderPalTemplateInfo {
  name: string;
  path: string;
  size: number;
  modified_at: string;
}

export interface PalDefenderRCONResult {
  command: string;
  output: string;
  entries: string[];
}

export interface PalDefenderCommandCatalogEntry {
  name: string;
  syntax: string;
  description: string;
  category: string;
  transport: 'rest' | 'rcon';
  destructive: boolean;
  reference_url: string;
}

export interface PalDefenderAccessSettings extends PalDefenderAccessSettingsUpdate {
  reload_required: boolean;
  reference_url: string;
}

export interface PalDefenderCatalogReferences {
  pals: string;
  pal_creator: string;
  technology: string;
  passives: string;
  skills: string;
  commands: string;
}

export interface PalDefenderGiveItemsResult {
  Granted: {
    Items: number;
  };
}

export interface TokenResult {
  name: string;
  token: string;
  permissions: string[];
  path: string;
}

export type Player = Omit<Schema['Player'], 'x' | 'y' | 'z'> & {
  // Existing views use these aliases for the canonical location_* coordinates.
  x: Schema['Player']['location_x'];
  y: Schema['Player']['location_y'];
  z: Schema['Player']['location_z'];
};

export type SaveInventorySlot = Omit<Schema['SaveInventorySlot'], 'durability'> & {
  durability: NonNullable<Schema['SaveInventorySlot']['durability']>;
};

export type SaveInventoryContainer = Omit<Schema['SaveInventoryContainer'], 'slots'> & { slots: SaveInventorySlot[] };

export type PlayerDataView = Schema['PlayerDataView'];

export interface PlayerListResponse extends EntityListResponse<Player> {
  view: PlayerDataView;
}

export type SavePlayerDetail = Omit<Schema['PlayerDetailResult'], 'player' | 'status'> & {
  player: Player;
  status: SaveIndexStatus;
};

export type SavePlayerInventory = Omit<Schema['PlayerInventoryResult'], 'containers' | 'status'> & {
  containers: SaveInventoryContainer[];
  status: SaveIndexStatus;
};

export interface PalSkill {
  name: string;
  type: string;
  power: number;
}

export interface WorkSuitability {
  type:
    | 'Handiwork'
    | 'Transport'
    | 'Watering'
    | 'Planting'
    | 'Generating'
    | 'Gathering'
    | 'Lumbering'
    | 'Mining'
    | 'Cooling'
    | 'Farming'
    | 'Medicine';
  level: number;
}

export interface Pal {
  id: string;
  instance_id?: string;
  character_id?: string;
  species_name?: string;
  name: string;
  nickname?: string;
  level: number;
  rarity: 'Common' | 'Rare' | 'Boss';
  rarity_name?: string;
  owner_player_uid?: string;
  owner_nickname: string;
  owner_steam_id: string;
  guild_id?: string;
  container_id?: string;
  slot_index?: number;
  location_type?: string;
  gender?: 'male' | 'female' | 'wildcard' | string;
  rank?: number;
  iv_hp?: number;
  iv_attack?: number;
  iv_defense?: number;
  equipped_skills?: string[];
  old_owner_uids?: string[];
  on_expedition?: boolean;
  skills: PalSkill[];
  passives?: string[];
  raw_passives?: string[];
  raw_skills?: string[];
  work_suitability: WorkSuitability[];
  health: number;
  max_health: number;
  status: 'Healthy' | 'Injured' | 'Working' | 'Battling' | 'Dead';
  x: number;
  y: number;
  z: number;
}

export interface Base {
  id: string;
  name: string;
  guild_id?: string;
  guild_name: string;
  x: number;
  y: number;
  z: number;
  structures_count: number;
  pals_count: number;
  status: 'Safe' | 'Raid';
  online_members: string[];
  workers?: Array<{
    instance_id: string;
    character_id: string;
    species_name?: string;
    name?: string;
    nickname?: string;
    level?: number;
  }>;
  containers?: string[];
}

export interface GuildMember {
  player_uid: string;
  nickname: string;
  last_online_time?: string;
}

export interface Guild {
  id: string;
  name: string;
  owner_player_uid: string;
  members: GuildMember[];
  base_ids: string[];
  online_member_count: number;
}

export type SaveIndexCounts = Schema['SaveIndexCounts'];

export type SaveIndexStatus = Omit<Schema['SaveIndexStatus'], 'state'> & { state: string };

export type SaveSource = Omit<Schema['SaveSource'], 'kind'> & { kind: string };

export interface BreedingCatalogItem {
  id: string;
  name: string;
  raw_name?: string;
}

export interface BreedingPassive extends BreedingCatalogItem {
  supports_surgery: boolean;
  surgery_cost: number;
}

export interface BreedingCatalog {
  version: string;
  pals: BreedingCatalogItem[];
  passives: BreedingPassive[];
  active_skills: BreedingCatalogItem[];
}

export interface BreedingTreeNode {
  type: 'owned' | 'composite_owned' | 'wild' | 'bred' | 'surgery' | string;
  pal_id: string;
  pal_name: string;
  raw_pal_name?: string;
  gender: string;
  passives: string[];
  raw_passives?: string[];
  effort_seconds: number;
  self_effort_seconds: number;
  cost: number;
  probability?: number;
  eggs?: number;
  instance_id?: string;
  owner_player_id?: string;
  container_id?: string;
  slot_index?: number;
  location_type?: string;
  operations?: string[];
  children?: BreedingTreeNode[];
}

export interface BreedingSolveResult {
  pal_id: string;
  pal_name: string;
  raw_pal_name?: string;
  gender: string;
  passives: string[];
  raw_passives?: string[];
  effort_seconds: number;
  breeding_steps: number;
  eggs: number;
  wild_pals: number;
  gold_cost: number;
  tree: BreedingTreeNode;
}

export type MapEntityType = 'player' | 'base' | 'pal' | 'map_object' | string;

export interface MapEntity {
  type: MapEntityType;
  id: string;
  label: string;
  raw_label?: string;
  x: number;
  y: number;
  z: number;
  is_online?: boolean;
  live?: boolean;
  source: 'live' | 'save' | string;
  guild_id?: string;
  guild_name?: string;
  level?: number;
  ping?: number;
  owner_id?: string;
  pals_count?: number;
  structures_count?: number;
}

export interface MapLiveStatus {
  available: boolean;
  source: string;
  online_players: number;
  refreshed_at: string;
}

export interface MapEntitiesResponse {
  entities: MapEntity[];
  status: SaveIndexStatus;
  summary: ListSummary;
  live: MapLiveStatus;
}

export type ListSummary = Schema['ListSummary'];

export interface EntityListResponse<T> {
  items: T[];
  status: SaveIndexStatus;
  summary: ListSummary;
}

export interface EntityListParams {
  limit?: number;
  offset?: number;
  page?: number;
  q?: string;
  online?: boolean;
  status?: string;
  owner_player_uid?: string;
  guild_id?: string;
  container_id?: string;
}

export type UnsupportedActionResult = {
  ok: false;
  unsupported: true;
  message: string;
};
