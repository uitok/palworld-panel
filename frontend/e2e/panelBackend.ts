import type { Page } from '@playwright/test';

type Role = 'admin' | 'viewer';

const envelope = (data: unknown) => ({ ok: true, data });

const sessionForRole = (role: Role) => ({
  name: role,
  role,
  permissions: role === 'admin'
    ? ['read', 'server:control', 'config:write', 'backup:write', 'mods:write', 'players:write', 'security:write', 'audit:read', 'world:reset', 'ai:config']
    : ['read'],
});

export const installFakeBackend = async (
  page: Page,
  role: Role = 'admin',
  initiallyAuthenticated = true,
  locale = 'zh-CN',
  communityServerName = '国内社区服',
) => {
  await page.addInitScript((initialLocale) => {
    if (!window.localStorage.getItem('palpanel.locale')) window.localStorage.setItem('palpanel.locale', initialLocale);
  }, locale);
  let authorization = '';
  let loginBody: unknown;
  let authenticated = initiallyAuthenticated;
  let backendUnavailable = false;
  const requestedPaths = new Set<string>();
  await page.route((url) => url.pathname.startsWith('/api/'), async (route) => {
    const request = route.request();
    if (request.headers().authorization) authorization = request.headers().authorization;
    const requestURL = new URL(request.url());
    const path = requestURL.pathname;
    requestedPaths.add(path);
    if (path.startsWith('/api/backups/') && path.endsWith('/download')) {
      await route.fulfill({
        status: 200,
        headers: {
          'content-type': 'application/zip',
          'content-disposition': 'attachment; filename="palpanel manual.zip"',
          'content-length': '24',
        },
        body: 'streamed-backup-contents',
      });
      return;
    }
    if (backendUnavailable && path !== '/api/auth/status') {
      await route.fulfill({ status: 502, contentType: 'text/plain', body: 'Bad Gateway' });
      return;
    }
    let data: unknown = {};
    let status = 200;
    const headers: Record<string, string> = {};
    switch (path) {
      case '/api/auth/status':
        data = {
          initialized: true,
          authenticated,
          user: authenticated ? sessionForRole(role) : undefined,
        };
        break;
      case '/api/auth/login':
        loginBody = request.postDataJSON();
        authenticated = true;
        data = sessionForRole(role);
        headers['set-cookie'] = 'palpanel_session=e2e-session; Path=/; HttpOnly; SameSite=Lax';
        break;
      case '/api/auth/me':
        data = sessionForRole(role);
        break;
      case '/api/server/status':
        data = {
          installed: true,
          pending_restart: false,
          runtime_mode: 'wine_docker',
          setup_step: 'ready',
          config_exists: true,
          container: { exists: false, status: 'missing' },
          startup_args: [],
          ports: { game: 8211, query: 27015, rest: 8212 },
          warnings: [],
          paths: { palworld_settings: '/data/PalWorldSettings.ini' },
        };
        break;
      case '/api/server/prerequisites':
        data = [{ id: 'windows', label: 'Windows host', ok: true, required: true }, { id: 'steamcmd', label: 'SteamCMD', ok: true, required: false }];
        break;
      case '/api/server/runtime':
        data = { mode: 'windows_steamcmd' };
        break;
      case '/api/server/host':
        data = {
          os: 'windows', arch: 'amd64', supported: true, systemd: false, recommended_runtime: 'windows_steamcmd',
          docker: { cli_installed: false, daemon_reachable: false },
          sudo: { is_root: false, sudo_installed: false, passwordless: false, can_elevate: false, needs_password: false },
          current_user_in_docker_group: false, warnings: [],
        };
        break;
      case '/api/server/startup':
        data = { startup: { port: 8211, players: 32, public_lobby: false, public_ip: '', public_port: 8211, log_format: 'text', use_perf_threads: true, no_async_loading_thread: true, use_multithread_for_ds: true, number_of_worker_threads_server: 0, workshop_dir: '', no_mods: false }, args: [], issues: [] };
        break;
      case '/api/server/version':
        data = { installed: true, current_build_id: '100', latest_build_id: '100', update_available: false, compatibility_warnings: [] };
        break;
      case '/api/server/logs':
        data = { logs: '', source: 'none', available: false, reason: 'not_started' };
        break;
      case '/api/server/world':
        data = { active_world_id: 'world', reset_available: true, running: false };
        break;
      case '/api/monitor/history':
        data = [];
        break;
      case '/api/monitor/snapshot':
        data = { sample: { id: 'sample-1', created_at: '2026-07-20T00:00:00Z', cpu_available: false, cpu_percent: 0, memory_available: false, memory_usage_bytes: 0, memory_limit_bytes: 0, disk_available: true, disk_free_bytes: 1, disk_total_bytes: 2, current_players: 0, max_players: 32, rest_healthy: false, rcon_healthy: false, game_port_healthy: false, query_port_healthy: false } };
        break;
      case '/api/jobs':
        data = [{ id: 'job-1', type: 'backup', status: 'completed', progress: 100, message: 'backup completed', created_at: '2026-07-14T00:00:00Z', updated_at: '2026-07-14T00:01:00Z' }];
        break;
      case '/api/schedules':
        data = [{ id: 'schedule-1', type: 'backup', enabled: true, interval_minutes: 60, timezone: 'UTC', next_run_at: '2026-07-14T01:00:00Z', created_at: '2026-07-14T00:00:00Z', updated_at: '2026-07-14T00:00:00Z' }];
        break;
      case '/api/alerts':
        data = [];
        break;
      case '/api/backups':
        data = [{ name: 'palpanel manual.zip', path: '/data/backups/palpanel manual.zip', size_bytes: 24, created_at: '2026-07-20T00:00:00Z', reason: 'manual', status: 'available' }];
        break;
      case '/api/backups/webdav/config':
        data = { enabled: false, base_url: '', username: '', remote_path: 'PalPanel', upload_after_backup: false, password_configured: false };
        break;
      case '/api/config/palworld/schema':
        data = { version: '1.0.0', fields: [{ key: 'ServerName', label: '服务器名称', group: 'server_management', type: 'string', default: 'Palworld Server', description: '' }] };
        break;
      case '/api/config/palworld':
        data = { path: '/data/PalWorldSettings.ini', settings: { ServerName: 'E2E Server' }, pending_restart: false, issues: [] };
        break;
      case '/api/ai/translation/config':
        data = { enabled: false, base_url: '', model: '', api_key_configured: false };
        break;
      case '/api/system/update/check':
        data = { current_version: 'v1.4.0', latest_tag: 'v1.4.0', update_available: false, apply_available: false, rollback_available: false, busy: false, checks: [] };
        break;
      case '/api/community-servers':
        data = {
          servers: [{ id: 'cn-e2e', name: communityServerName, address: '203.0.113.8', port: 8211, connect: '203.0.113.8:8211', players: 18, max_players: 32, password: false, country: 'CN', version: '1.0', status: 'online' }],
          total: 1, source_total: 1, page: 1, page_size: 30, source: 'battlemetrics', fetched_at: '2026-07-18T08:00:00Z', stale: true, cache_age_seconds: 90,
        };
        break;
      case '/api/community-servers/source-status':
        data = { source: 'battlemetrics', enabled: true, base_url: 'https://api.battlemetrics.com', proxy_configured: true, reachable: false, cache_available: true, cache_fresh: false, cache_writable: true, cached_queries: 1, rate_limit_per_minute: 30 };
        break;
      case '/api/players':
        data = {
          players: [
            {
              id: 'registry-player', player_uid: 'uid_registry', steam_id: 'steam_76561198000000001', nickname: 'RegistryTester',
              level: 40, guild_id: '', guild_name: 'Builders', is_online: false, online_source: 'none', online_stale: true,
              gm_user_id: 'steam_76561198000000001', last_online_time: '2026-07-22T00:00:00Z',
              location_x: 10, location_y: 20, location_z: 30,
            },
          ],
          status: {
            enabled: true, state: 'ready', stale: false, source_path: 'Level.sav', updated_at: '2026-07-23T00:00:00Z',
            duration_ms: 10, oodle_available: true, warnings: [],
            counts: { players: 1, guilds: 0, bases: 0, pals: 0, containers: 0, map_entities: 0 },
          },
          summary: { total: 1, limit: 5000, offset: 0, returned: 1, page: 1 },
          view: requestURL.searchParams.get('source') === 'server'
            ? { scope: 'server', source_id: 'server', source_kind: 'server', source_name: '当前服务器', online_overlay: true }
            : { scope: 'active', source_id: 'import-one', source_kind: 'import', source_name: '历史存档', online_overlay: false },
        };
        break;
      case '/api/security/paldefender/gm/status':
        data = { configured: false, available: false, state: 'not_configured' };
        break;
      case '/api/mods':
        data = [];
        break;
      case '/api/mods/workshop/auth/status':
        data = { supported: true, steamcmd_installed: true, credentials_secure: false, login_in_progress: false, logged_in: false, verification_required: true, password_configured: false, steam_guard_required: false, message: 'Enter the Steam account name and password used for Workshop downloads.' };
        break;
    }
    if (!authenticated && path !== '/api/auth/status' && path !== '/api/auth/login') {
      status = 401;
    }
    await route.fulfill({ status, headers, contentType: 'application/json', body: JSON.stringify(envelope(data)) });
  });
  return {
    authorization: () => authorization,
    loginBody: () => loginBody,
    requestedPaths: () => [...requestedPaths],
    setBackendUnavailable: (unavailable: boolean) => { backendUnavailable = unavailable; },
  };
};
