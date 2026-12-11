import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DialogProvider } from '../ui/DialogProvider';
import { ModConfigWorkspace } from './ModConfigWorkspace';

const mocks = vi.hoisted(() => ({
  listAdapters: vi.fn(), getAdapter: vi.fn(), saveAdapter: vi.fn(),
  listAdapterBackups: vi.fn(), restoreAdapter: vi.fn(), listFiles: vi.fn(),
  getFile: vi.fn(), saveFile: vi.fn(), listFileBackups: vi.fn(), restoreFile: vi.fn(),
  runAction: vi.fn(),
  reloadConfig: vi.fn(), preview: vi.fn(),
}));

vi.mock('../../api/modConfigurations', () => ({ modConfigurationsApi: mocks }));
vi.mock('../../api/client', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../api/client')>(),
  apiClient: { post: mocks.preview },
}));
vi.mock('../../api/security', () => ({ securityApi: { reloadConfig: mocks.reloadConfig } }));
vi.mock('./palzones/PalZonesEditorWorkspace', () => ({ default: () => <div>PalZones 专用编辑器已加载</div> }));

const file = {
  id: 'opaque-lua', name: 'main.lua', path: 'Scripts/main.lua', extension: '.lua', size: 20,
  modified_at: '2026-07-18T08:00:00Z', revision: 'revision-1', executable: true,
  risk: 'Lua 会由 UE4SS 执行。',
};
const document = {
  file,
  content: 'local BaseRange = 2\n',
  format: 'lua',
  fields: [{ path: 'BaseRange', label: '基地范围倍率', type: 'number' as const, value: 2, min: 1, max: 10 }],
};

describe('ModConfigWorkspace', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.preview.mockImplementation(async (_url: string, request: { content: string }) => {
      const match = /BaseRange = (\d+)/.exec(request.content)!;
      const start = match.index + 'BaseRange = '.length;
      return { status: 200, data: { ok: true, data: [{
        ...document.fields[0], value: Number(match[1]), start, end: start + match[1].length,
      }] } };
    });
    mocks.listAdapters.mockResolvedValue([{
      id: 'extended-base-range', name: 'Extended Base Range', description: '范围配置', workshop_id: '3625907101',
      available: true, reload_behavior: 'restart_required', files: [file],
    }]);
    mocks.getAdapter.mockResolvedValue(document);
    mocks.listAdapterBackups.mockResolvedValue([{ id: 'backup-1', revision: 'old-revision', size: 18, created_at: '2026-07-17T08:00:00Z' }]);
    mocks.saveAdapter.mockResolvedValue({ ...document, file: { ...file, revision: 'revision-2' }, content: 'local BaseRange = 3\n' });
    mocks.restoreAdapter.mockResolvedValue({ ...document, file: { ...file, revision: 'revision-3' }, content: 'local BaseRange = 1\n' });
  });

  it('edits a typed popular Mod field and requires Lua confirmation before saving', async () => {
    render(<ModConfigWorkspace mods={[]} localFindings={[]} canWrite canReloadPalDefender={false} />, { wrapper: DialogProvider });

    expect(await screen.findByText('Extended Base Range')).toBeInTheDocument();
    expect(await screen.findByText('Lua 可执行代码')).toBeInTheDocument();
    fireEvent.change(await screen.findByRole('spinbutton'), { target: { value: '3' } });
    expect(screen.getByText('修改差异')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '保存修改' }));

    expect(await screen.findByText(/Lua 是可执行代码/)).toBeInTheDocument();
    expect(mocks.saveAdapter).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(mocks.saveAdapter).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '保存修改' }));
    fireEvent.click(await screen.findByRole('button', { name: '确认' }));
    await waitFor(() => expect(mocks.saveAdapter).toHaveBeenCalledWith('extended-base-range', 'opaque-lua', 'local BaseRange = 3\n', 'revision-1', true));
    expect(await screen.findByText('配置已保存，需要安全重启服务器后生效。')).toBeInTheDocument();
  });

  it('keeps the editor read-only without mods:write and disables restore', async () => {
    render(<ModConfigWorkspace mods={[]} localFindings={[]} canWrite={false} canReloadPalDefender={false} />, { wrapper: DialogProvider });

    const editor = await screen.findByLabelText('Mod 配置原始文件');
    expect(editor).toHaveAttribute('readonly');
    expect(screen.getByRole('button', { name: '保存修改' })).toBeDisabled();
    expect(await screen.findByRole('button', { name: '恢复' })).toBeDisabled();
    expect(mocks.saveAdapter).not.toHaveBeenCalled();
  });

  it('restores a selected backup with the current revision', async () => {
    render(<ModConfigWorkspace mods={[]} localFindings={[]} canWrite canReloadPalDefender={false} />, { wrapper: DialogProvider });

    fireEvent.click(await screen.findByRole('button', { name: '恢复' }));
    expect(mocks.restoreAdapter).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: '确认' }));
    await waitFor(() => expect(mocks.restoreAdapter).toHaveBeenCalledWith('extended-base-range', 'opaque-lua', 'backup-1', 'revision-1'));
    expect(await screen.findByText('历史版本已恢复。')).toBeInTheDocument();
  });

  it('initializes an installed PalZones adapter only after an explicit click', async () => {
    const zonesFile = { ...file, id: 'zones', name: 'zones.json', path: 'Config/zones.json', extension: '.json', executable: false };
    const configured = {
      id: 'palzones', name: 'PalZones', description: '区域权限配置', available: true,
      installed: true, configured: true, enabled: true, status: 'restart_required' as const,
      status_detail: '等待安全重启', dependencies: [], actions: [],
      reload_behavior: 'restart_required', files: [zonesFile],
    };
    mocks.listAdapters.mockResolvedValue([{
      ...configured, configured: false, status: 'not_configured', files: [],
      actions: [{ id: 'initialize', available: true, restart_required: true }],
    }]);
    mocks.runAction.mockResolvedValue({
      adapter: configured,
      document: { file: zonesFile, content: '{\n  "global": {"permissions": {}},\n  "zones": []\n}\n', format: 'json', fields: [] },
      changed: ['Config/zones.json'], restart_required: true,
    });

    render(<ModConfigWorkspace mods={[]} localFindings={[]} canWrite canReloadPalDefender={false} />, { wrapper: DialogProvider });

    expect(await screen.findByText('尚未创建区域配置')).toBeInTheDocument();
    expect(mocks.runAction).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '创建默认配置' }));
    await waitFor(() => expect(mocks.runAction).toHaveBeenCalledWith('palzones', 'initialize'));
    expect(await screen.findByText('PalZones 专用编辑器已加载')).toBeInTheDocument();
  });
});

describe('discovered configuration adapters', () => {
  beforeEach(() => vi.clearAllMocks());
  const configFile = {
    ...file, id: 'jsonc-file', name: 'settings.jsonc', path: 'config/settings.jsonc',
    extension: '.jsonc', executable: false, risk: undefined,
  };
  const assetAdapter = {
    id: 'mod:assets', name: 'Decorative Assets', description: '', files: [],
    available: true, installed: true, configured: false, enabled: true, status: 'not_configured',
    status_detail: 'Pure Pak asset mod; no external config files',
    actions: [], dependencies: [], reload_behavior: 'restart_required',
  };
  const configAdapter = {
    ...assetAdapter, id: 'mod:configuration', name: 'Configurable Mod', status_detail: undefined,
    files: [configFile], configured: true, status: 'ready',
  };

  it('filters adapters by category and search, and describes asset-only installations', async () => {
    const dedicated = {
      ...configAdapter, id: 'quality-of-life', name: 'QualityOfLife',
    };
    mocks.listAdapters.mockResolvedValue([dedicated, assetAdapter, configAdapter]);
    mocks.getAdapter.mockResolvedValue({ file: configFile, content: '{}', format: 'jsonc', fields: [] });
    mocks.listAdapterBackups.mockResolvedValue([]);

    render(<ModConfigWorkspace mods={[]} localFindings={[]} canWrite canReloadPalDefender={false} />, { wrapper: DialogProvider });

    expect(await screen.findByRole('button', { name: /Decorative Assets/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '精选适配器' }));
    expect(screen.queryByRole('button', { name: /Decorative Assets/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /QualityOfLife/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '已发现配置' }));
    expect(screen.queryByRole('button', { name: /QualityOfLife/ })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索 Mod' }), { target: { value: 'decorative' } });
    expect(screen.queryByRole('button', { name: /Configurable Mod/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Decorative Assets/ }));
    expect(await screen.findByText('纯 Pak 资产模组，无需外部配置文件')).toBeInTheDocument();
  });

  it('initializes a template through the adapter action and opens its returned document', async () => {
    mocks.listAdapters.mockResolvedValue([{
      ...configAdapter, files: [], configured: false, status: 'not_configured',
      actions: [{ id: 'initialize', available: true, restart_required: true }],
    }]);
    mocks.runAction.mockResolvedValue({
      adapter: configAdapter, document: { file: configFile, content: '// from template\n{}', format: 'jsonc', fields: [] },
      changed: [configFile.path], restart_required: true,
    });

    render(<ModConfigWorkspace mods={[]} localFindings={[]} canWrite canReloadPalDefender={false} />, { wrapper: DialogProvider });
    expect(mocks.runAction).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: '从模板创建配置' }));
    expect(await screen.findByLabelText('Mod 配置原始文件')).toHaveValue('// from template\n{}');
    expect(mocks.runAction).toHaveBeenCalledWith(configAdapter.id, 'initialize');
  });

  it('patches only JSONC values, including after an unsaved raw edit shifts the spans', async () => {
    const original = '{\n  // 🐾 Controls spawn speed\n  "rate": 2,\n  "unknown": [{"enabled":false,},],\n}\n';
    const field = { path: 'rate', label: 'Spawn rate', description: '🐾 Controls spawn speed', type: 'integer', value: 2 };
    const initial = { file: configFile, content: original, format: 'jsonc', fields: [field] };
    mocks.listAdapters.mockResolvedValue([configAdapter]);
    mocks.getAdapter.mockResolvedValue(initial);
    mocks.listAdapterBackups.mockResolvedValue([]);
    const preview = async (_url: string, request: { content: string }) => {
      const match = /"rate": (\d+)/.exec(request.content)!;
      const start = match.index + '"rate": '.length;
      return { status: 200, data: { ok: true, data: [{ ...field, value: Number(match[1]), start, end: start + match[1].length }] } };
    };
    mocks.preview.mockImplementation(preview);
    const withRawEdit = '// additional comment\n' + original.replace('"rate": 2', '"rate": 345');
    const expected = withRawEdit.replace('"rate": 345', '"rate": 9');
    mocks.saveAdapter.mockResolvedValue({ ...initial, file: { ...configFile, revision: 'revision-2' }, content: expected });

    render(<ModConfigWorkspace mods={[]} localFindings={[]} canWrite canReloadPalDefender={false} />, { wrapper: DialogProvider });
    expect(await screen.findByText('🐾 Controls spawn speed')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '345' } });
    fireEvent.click(screen.getByRole('button', { name: '原文件源码' }));
    const raw = screen.getByLabelText('Mod 配置原始文件');
    expect(raw).toHaveValue(original.replace('"rate": 2', '"rate": 345'));
    fireEvent.change(raw, { target: { value: withRawEdit } });
    fireEvent.click(screen.getByRole('button', { name: '可视化表单' }));
    const rate = await screen.findByRole('spinbutton');
    expect(rate).toHaveValue(345);
    fireEvent.change(rate, { target: { value: '9' } });
    fireEvent.click(screen.getByRole('button', { name: '保存修改' }));
    await waitFor(() => expect(mocks.saveAdapter).toHaveBeenCalledWith('mod:configuration', 'jsonc-file', expected, 'revision-1', false));
  });

  it('quotes an INI string containing a comment marker and preserves the existing comment', async () => {
    const ini = { ...configFile, id: 'ini-file', path: 'settings.ini', extension: '.ini' };
    const original = 'name = west  -- original comment\r\n';
    const field = { path: 'name', label: 'Name', type: 'string', value: 'west', start: 7, end: 11 };
    const initial = { file: ini, content: original, format: 'ini', fields: [field] };
    const expected = 'name = "server // east"  -- original comment\r\n';
    mocks.listAdapters.mockResolvedValue([{ ...configAdapter, files: [ini] }]);
    mocks.getAdapter.mockResolvedValue(initial);
    mocks.listAdapterBackups.mockResolvedValue([]);
    mocks.preview.mockResolvedValue({ status: 200, data: { ok: true, data: [field] } });
    mocks.saveAdapter.mockResolvedValue({ ...initial, content: expected });

    render(<ModConfigWorkspace mods={[]} localFindings={[]} canWrite canReloadPalDefender={false} />, { wrapper: DialogProvider });
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'server // east' } });
    fireEvent.click(screen.getByRole('button', { name: '保存修改' }));
    await waitFor(() => expect(mocks.saveAdapter).toHaveBeenCalledWith(configAdapter.id, ini.id, expected, 'revision-1', false));
  });
});
