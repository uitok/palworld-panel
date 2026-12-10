import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DialogProvider } from '../components/ui/DialogProvider';
import type { SaveMigrationRequest } from '../api/saveSources';
import { SaveSources } from './SaveSources';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  inspectArchive: vi.fn(),
  selectImportCandidate: vi.fn(),
  importInspected: vi.fn(),
  activate: vi.fn(),
  rebuild: vi.fn(),
  rename: vi.fn(),
  remove: vi.fn(),
  migrationPlayers: vi.fn(),
  calculateMigrationUIDs: vi.fn(),
  previewMigration: vi.fn(),
  startMigration: vi.fn(),
}));

vi.mock('../api/saveSources', () => ({ saveSourcesApi: mocks }));

const renderSaveSources = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}><DialogProvider><SaveSources /></DialogProvider></QueryClientProvider>);
};

const status = {
  state: 'ready', parser: 'test', warnings: [], error: '', updated_at: '',
  counts: { players: 0, guilds: 0, bases: 0, pals: 0, containers: 0, map_entities: 0 },
};

const imported = { id: 'import-one', name: '旧世界', kind: 'import', active: true };
const mainUID = 'aaaaaaaa-0000-0000-0000-000000000000';
const hostUID = '00000000-0000-0000-0000-000000000001';
const steamID = '76561198452436974';
const steamUID = '25527209-0000-0000-0000-000000000000';
const noSteamUID = 'f8f86740-0000-0000-0000-000000000000';

describe('SaveSources archive inspection', () => {
  afterEach(() => cleanup());

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.list.mockResolvedValue({ items: [], active_status: status });
    mocks.selectImportCandidate.mockImplementation(async (inspectionID: string, candidateID: string) => ({
      id: inspectionID, file_name: 'world.zip', candidates: [], selected_candidate_id: candidateID,
      requires_selection: false, expires_at: '2026-07-22T13:00:00Z',
    }));
    mocks.importInspected.mockResolvedValue({ id: 'save-1', name: 'Imported', kind: 'import' });
    mocks.migrationPlayers.mockResolvedValue({ source: imported, source_fingerprint: 'original', target_mode: 'unknown', players: [
      { player_uid: mainUID, nickname: '旧玩家', level: 55, steam_id: steamID, steam_uid: steamUID, nosteam_uid: noSteamUID },
    ] });
    mocks.calculateMigrationUIDs.mockResolvedValue({});
    mocks.previewMigration.mockImplementation(async (request: SaveMigrationRequest) => ({
      source: imported, source_fingerprint: 'original', target_mode: request.target_mode,
      requires_manual_confirmation: request.mappings.length > 0,
      mappings: request.mappings.map((mapping) => ({ ...mapping, target_uid: request.target_mode === 'steam' ? steamUID : noSteamUID })),
      conflicts: [], ready: true,
    }));
    mocks.startMigration.mockResolvedValue({ id: 'job-migrate', type: 'save_migration', status: 'queued', progress: 0, message: 'queued' });
  });

  it('requires an explicit valid world selection before importing a multi-world archive', async () => {
    mocks.inspectArchive.mockResolvedValue({
      id: 'inspect-1', file_name: 'world.zip', selected_candidate_id: '', requires_selection: true,
      expires_at: '2026-07-22T13:00:00Z',
      candidates: [
        { id: 'candidate-a', relative_path: 'world-a', world_id: 'world-a', player_count: 3, level_sha256: 'a', level_size: 10, valid: true, warnings: [], errors: [] },
        { id: 'candidate-b', relative_path: 'world-b', world_id: 'world-b', player_count: 5, level_sha256: 'b', level_size: 20, valid: true, warnings: [], errors: [] },
        { id: 'candidate-bad', relative_path: 'broken', world_id: 'broken', player_count: 0, level_sha256: 'c', level_size: 4, valid: false, warnings: [], errors: ['parse failed'] },
      ],
    });
    renderSaveSources();

    fireEvent.change(screen.getByLabelText('存档归档文件'), { target: { files: [new File(['archive'], 'world.zip')] } });
    fireEvent.click(screen.getByRole('button', { name: '检查存档' }));

    expect(await screen.findByText('选择要导入的世界')).toBeInTheDocument();
    expect(screen.getByLabelText('世界 world-b')).toBeEnabled();
    expect(screen.getByLabelText('世界 broken')).toBeDisabled();
    fireEvent.click(screen.getByLabelText('世界 world-b'));
    fireEvent.click(screen.getByRole('button', { name: '导入所选世界' }));

    await waitFor(() => expect(mocks.selectImportCandidate).toHaveBeenCalledWith('inspect-1', 'candidate-b'));
    await waitFor(() => expect(mocks.importInspected).toHaveBeenCalledWith('inspect-1', ''));
  });

  it('imports the server-selected candidate immediately when exactly one world is valid', async () => {
    mocks.inspectArchive.mockResolvedValue({
      id: 'inspect-2', file_name: 'single.zip', selected_candidate_id: 'candidate-only', requires_selection: false,
      expires_at: '2026-07-22T13:00:00Z',
      candidates: [{ id: 'candidate-only', relative_path: 'world', world_id: 'world', player_count: 1, level_sha256: 'a', level_size: 10, valid: true, warnings: [], errors: [] }],
    });
    renderSaveSources();

    fireEvent.change(screen.getByLabelText('存档归档文件'), { target: { files: [new File(['archive'], 'single.zip')] } });
    fireEvent.click(screen.getByRole('button', { name: '检查存档' }));

    await waitFor(() => expect(mocks.importInspected).toHaveBeenCalledWith('inspect-2', ''));
    expect(mocks.selectImportCandidate).not.toHaveBeenCalled();
    expect(await screen.findByRole('region', { name: '玩家迁移向导' })).toBeInTheDocument();
    expect(screen.getByRole('combobox')).toHaveValue('save-1');
    expect(mocks.migrationPlayers).toHaveBeenCalledWith('save-1');
  });

  it('keeps invalid inspection results actionable instead of hiding the upload controls', async () => {
    mocks.inspectArchive.mockResolvedValue({
      id: 'inspect-invalid', file_name: 'broken.zip', selected_candidate_id: '', requires_selection: false,
      expires_at: '2026-07-22T13:00:00Z',
      candidates: [{ id: 'broken', relative_path: 'world', world_id: 'world', player_count: 0, level_sha256: 'a', level_size: 10, valid: false, warnings: [], errors: ['无法解析 Level.sav'] }],
    });
    renderSaveSources();

    fireEvent.change(screen.getByLabelText('存档归档文件'), { target: { files: [new File(['archive'], 'broken.zip')] } });
    fireEvent.click(screen.getByRole('button', { name: '检查存档' }));

    expect(await screen.findByText('没有可导入的世界')).toBeInTheDocument();
    expect(screen.getByText('无法解析 Level.sav')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '重新选择归档' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '导入所选世界' })).toBeDisabled();
  });

  it('shows warnings for a single valid world before importing it', async () => {
    mocks.inspectArchive.mockResolvedValue({
      id: 'inspect-warning', file_name: 'warning.zip', selected_candidate_id: 'candidate-warning', requires_selection: false,
      expires_at: '2026-07-22T13:00:00Z',
      candidates: [{
        id: 'candidate-warning', relative_path: 'world', world_id: 'world', player_count: 1,
        level_sha256: 'a', level_size: 10, valid: true,
        warnings: ['parser_incompatible'], errors: [],
      }],
    });
    renderSaveSources();

    fireEvent.change(screen.getByLabelText('存档归档文件'), { target: { files: [new File(['archive'], 'warning.zip')] } });
    fireEvent.click(screen.getByRole('button', { name: '检查存档' }));

    expect(await screen.findByText(/存档格式不兼容/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '导入所选世界' })).toBeEnabled();
    expect(mocks.importInspected).not.toHaveBeenCalled();
  });

  it('returns to archive inspection after an automatically selected world fails to import', async () => {
    mocks.importInspected.mockRejectedValueOnce(new Error('导入失败'));
    mocks.inspectArchive.mockResolvedValue({
      id: 'inspect-retry', file_name: 'single.zip', selected_candidate_id: 'only', requires_selection: false,
      expires_at: '2026-07-22T13:00:00Z',
      candidates: [{ id: 'only', relative_path: 'world', world_id: 'world', player_count: 1, level_sha256: 'a', level_size: 10, valid: true, warnings: [], errors: [] }],
    });
    renderSaveSources();

    fireEvent.change(screen.getByLabelText('存档归档文件'), { target: { files: [new File(['archive'], 'single.zip')] } });
    fireEvent.click(screen.getByRole('button', { name: '检查存档' }));

    expect(await screen.findByText('导入失败')).toBeInTheDocument();
    expect(screen.getByLabelText('存档归档文件')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '检查存档' })).toBeEnabled();
  });

  it('requires explicit high-risk confirmation when target UID mode cannot be proven', async () => {
    mocks.list.mockResolvedValue({ items: [imported], active_status: status });
    renderSaveSources();

    fireEvent.click(await screen.findByRole('button', { name: '玩家迁移向导' }));
    expect(await screen.findByText('无法自动证明目标 UID 模式')).toBeInTheDocument();
    const steam = screen.getByRole('radio', { name: '手动选择 Steam UID' });
    const noSteam = screen.getByRole('radio', { name: '手动选择 NoSteam UID' });
    expect(steam.getAttribute('name')).toBeTruthy();
    expect(noSteam).toHaveAttribute('name', steam.getAttribute('name'));
    fireEvent.click(steam);
    fireEvent.click(screen.getByRole('button', { name: '运行迁移预检' }));
    const confirmation = await screen.findByLabelText('高风险确认');
    expect(screen.getByRole('button', { name: '开始自动迁移' })).toBeDisabled();
    fireEvent.change(confirmation, { target: { value: 'USE STEAM UID' } });
    expect(screen.getByRole('button', { name: '开始自动迁移' })).toBeEnabled();
    fireEvent.click(noSteam);
    expect(steam).not.toBeChecked();
    expect(noSteam).toBeChecked();
    expect(screen.getByRole('button', { name: '开始自动迁移' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '运行迁移预检' }));
    const nextConfirmation = await screen.findByLabelText('高风险确认');
    expect(nextConfirmation).toHaveValue('');
    fireEvent.change(nextConfirmation, { target: { value: 'USE NOSTEAM UID' } });
    expect(screen.getByRole('button', { name: '开始自动迁移' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: '开始自动迁移' }));
    await waitFor(() => expect(mocks.startMigration).toHaveBeenCalledWith(expect.objectContaining({
      source_id: 'import-one', target_mode: 'nosteam', manual_mode_confirmation: 'USE NOSTEAM UID', confirmation: 'MIGRATE PLAYERS',
    })));
  });

  it('opens the clicked imported source and deploys with zero mappings and an unknown mode', async () => {
    const other = { id: 'other-import', kind: 'import', name: '备用世界', active: false };
    mocks.list.mockResolvedValue({ items: [imported, other], active_status: status });
    mocks.migrationPlayers.mockResolvedValue({ source: other, source_fingerprint: 'original', target_mode: 'unknown', players: [] });
    renderSaveSources();

    const card = (await screen.findByText(other.name)).closest('article') as HTMLElement;
    fireEvent.click(within(card).getByRole('button', { name: '部署 / 迁移至服务器' }));
    expect(screen.getByRole('combobox')).toHaveValue(other.id);
    expect(mocks.migrationPlayers).toHaveBeenCalledWith(other.id);
    const preflight = await screen.findByRole('button', { name: '预览原样部署' });
    await waitFor(() => expect(preflight).toBeEnabled());
    fireEvent.click(preflight);
    const deploy = screen.getByRole('button', { name: '原样部署到服务器' });
    await waitFor(() => expect(deploy).toBeEnabled());
    fireEvent.click(deploy);
    await waitFor(() => expect(mocks.startMigration).toHaveBeenCalledWith(expect.objectContaining({
      source_id: other.id, target_mode: 'auto', mappings: [], replace_existing_targets: false,
    })));
  });

  it('auto-selects changes, batch-fills known players and leaves missing IDs alone', async () => {
    const unchangedUID = 'b51f68b2-0000-0000-0000-000000000000';
    const batchPlayer = { player_uid: 'bbbbbbbb-0000-0000-0000-000000000000', nickname: '待匹配', level: 12 };
    mocks.list.mockResolvedValue({ items: [imported], active_status: status });
    mocks.migrationPlayers.mockResolvedValue({ source: imported, target_mode: 'nosteam', source_fingerprint: 'original', players: [
      { player_uid: mainUID, nickname: '改动玩家', steam_id: steamID, steam_uid: steamUID, nosteam_uid: noSteamUID },
      { player_uid: unchangedUID, nickname: '一致玩家', steam_id: '76561199049872899', steam_uid: 'c54b3901-0000-0000-0000-000000000000', nosteam_uid: unchangedUID, steam_id_source: 'nickname_match' },
      { player_uid: hostUID, nickname: '房主', is_local_host: true },
      batchPlayer,
      { player_uid: 'dddddddd-0000-0000-0000-000000000000', nickname: '缺少 ID' },
    ] });
    const pastedHost = '76561198000000001';
    const pastedOther = '76561198000000002';
    mocks.calculateMigrationUIDs.mockResolvedValue({
      [pastedHost]: { steam_uid: '', nosteam_uid: '11111111-0000-0000-0000-000000000000' },
      [pastedOther]: { steam_uid: '', nosteam_uid: '22222222-0000-0000-0000-000000000000' },
    });
    renderSaveSources();

    fireEvent.click(await screen.findByRole('button', { name: '部署 / 迁移至服务器' }));
    expect(await screen.findByLabelText('选择旧玩家 改动玩家')).toBeChecked();
    expect(screen.getByLabelText('选择旧玩家 一致玩家')).not.toBeChecked();
    expect(screen.getByLabelText('选择旧玩家 一致玩家')).toBeDisabled();
    expect(screen.getByText(/联机房主固定 UID/)).toBeInTheDocument();
    expect(screen.getByText(/服务器唯一昵称匹配/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('批量粘贴 SteamID64'));
    fireEvent.change(screen.getByLabelText('批量粘贴 SteamID64'), { target: { value: pastedHost + ', 待匹配=' + pastedOther } });
    fireEvent.click(screen.getByRole('button', { name: '填入 SteamID64' }));
    await waitFor(() => expect(screen.getByLabelText('选择旧玩家 房主')).toBeChecked());
    expect(screen.getByLabelText('选择旧玩家 待匹配')).toBeChecked();
    expect(screen.getByLabelText('选择旧玩家 缺少 ID')).not.toBeChecked();
    expect(mocks.calculateMigrationUIDs).toHaveBeenCalledWith([pastedHost, pastedOther]);
    fireEvent.click(screen.getByRole('button', { name: '运行迁移预检' }));
    expect(mocks.previewMigration).toHaveBeenCalledWith(expect.objectContaining({ mappings: [
      { source_uid: mainUID, steam_id: steamID },
      { source_uid: hostUID, steam_id: pastedHost },
      { source_uid: batchPlayer.player_uid, steam_id: pastedOther },
    ] }));
  });

  it('displays the occupant and requires replacement consent before starting', async () => {
    mocks.list.mockResolvedValue({ items: [imported], active_status: status });
    mocks.migrationPlayers.mockResolvedValue({
      source: imported, target_mode: 'nosteam', source_fingerprint: 'original', players: [
        { player_uid: mainUID, nickname: '旧玩家', steam_id: steamID, steam_uid: steamUID, nosteam_uid: noSteamUID },
      ],
    });
    mocks.previewMigration.mockImplementation(async (request: SaveMigrationRequest) => ({
      source: imported, source_fingerprint: 'original', target_id: 'approved-world', target_mode: 'nosteam',
      mappings: [{ ...request.mappings[0], target_uid: noSteamUID, replaceable: true, conflict_player_name: '占位角色', conflict_level: 1 }],
      conflicts: request.replace_existing_targets ? [] : ['occupied'], ready: request.replace_existing_targets,
    }));
    renderSaveSources();
    fireEvent.click(await screen.findByRole('button', { name: '部署 / 迁移至服务器' }));
    await screen.findByLabelText('选择旧玩家 旧玩家');
    const preflight = screen.getByRole('button', { name: '运行迁移预检' });
    fireEvent.click(preflight);

    expect(await screen.findByText(/占位角色（Lv.1）/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '开始自动迁移' })).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /允许腾出占用的目标 UID/ }));
    const start = screen.getByRole('button', { name: '开始自动迁移' });
    await waitFor(() => expect(start).toBeEnabled());
    fireEvent.click(preflight);
    expect(await screen.findByRole('checkbox', { name: /允许腾出占用的目标 UID/ })).not.toBeChecked();
    expect(start).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /允许腾出占用的目标 UID/ }));
    await waitFor(() => expect(start).toBeEnabled());
    fireEvent.click(start);
    await waitFor(() => expect(mocks.startMigration).toHaveBeenCalledWith(expect.objectContaining({
      replace_existing_targets: true, expected_target_id: 'approved-world',
    })));
  });
});
