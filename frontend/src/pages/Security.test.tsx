import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { securityApi } from '../api/security';
import { I18nProvider } from '../i18n';
import type { PalDefenderStatus } from '../types';
import { Security } from './Security';

const confirm = vi.hoisted(() => vi.fn(async () => true));
vi.mock('../components/ui/useDialogs', () => ({ useDialogs: () => ({ confirm }) }));
vi.mock('../api/security', () => ({
  palDefenderPanelPermissions: [],
  securityApi: {
    status: vi.fn(),
    releases: vi.fn(),
    getConfig: vi.fn(),
    putConfig: vi.fn(),
    capabilities: vi.fn(),
    installArchive: vi.fn(),
    revokeToken: vi.fn(),
    disable: vi.fn(),
    enable: vi.fn(),
  },
}));

const status: PalDefenderStatus = {
  installed: true, needs_first_start: false, release_source: 'github_latest',
  rest_api_enabled: true, load_verified: true, warnings: [], files: {}, paths: {},
  ue4ss: { state: 'installed', compatible: true, installed: true, load_verified: true, files: {}, path: '', message: '' },
};

describe('PalDefender security center', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.setItem('palpanel.locale', 'en-US');
    vi.mocked(securityApi.status).mockResolvedValue({ ...status, warnings: [] });
    vi.mocked(securityApi.releases).mockResolvedValue([]);
    vi.mocked(securityApi.getConfig).mockResolvedValue({ shouldWarnCheaters: true, extension: { count: 7 } });
    vi.mocked(securityApi.putConfig).mockImplementation(async (config) => config);
    vi.mocked(securityApi.capabilities).mockResolvedValue({
      installed: true, disabled: false, degraded: false, load_verified: true, rest_enabled: true, rest_reachable: true,
      features: { items: true }, rest_permissions: ['REST.Items.Give'], missing_permissions: [], warnings: [],
    });
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  function renderSecurity() {
    return render(<MemoryRouter><I18nProvider><Security /></I18nProvider></MemoryRouter>);
  }

  it('keeps structured editing and JSON diff in sync and saves untouched settings', async () => {
    renderSecurity();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'shouldWarnCheaters' }));
    fireEvent.click(screen.getByRole('button', { name: 'JSON & diff' }));
    expect((screen.getByRole('textbox', { name: 'Config.json draft' }) as HTMLTextAreaElement).value).toContain('"shouldWarnCheaters": false');
    expect(screen.getByRole('region', { name: 'Unsaved JSON changes' })).toHaveTextContent('shouldWarnCheaters');
    fireEvent.click(screen.getByRole('button', { name: 'Save config' }));
    await waitFor(() => expect(securityApi.putConfig).toHaveBeenCalledWith({ shouldWarnCheaters: false, extension: { count: 7 } }));
  });

  it('uploads a selected offline ZIP, displays capabilities, and reports a pending restart for revocation', async () => {
    vi.mocked(securityApi.installArchive).mockResolvedValue({ ...status, warnings: [] });
    vi.mocked(securityApi.revokeToken).mockResolvedValue({ name: 'AdminPanel', revoked: true, reload_required: true });
    renderSecurity();
    expect(await screen.findByText('REST.Items.Give')).toBeInTheDocument();
    const zip = new File(['PK test fixture'], 'PalDefender.zip', { type: 'application/zip' });
    fireEvent.change(screen.getByLabelText('Offline ZIP package'), { target: { files: [zip] } });
    fireEvent.click(screen.getByRole('button', { name: 'Install ZIP' }));
    await waitFor(() => expect(securityApi.installArchive).toHaveBeenCalledWith(zip));
    expect(await screen.findByText('Offline package installed.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Revoke token' }));
    await waitFor(() => expect(securityApi.revokeToken).toHaveBeenCalledWith('AdminPanel'));
    expect(await screen.findByText('Token removed. Restart the game server to complete revocation.')).toBeInTheDocument();
  });

  it('disables saving when the JSON draft is not an object and rejects a non-ZIP package locally', async () => {
    renderSecurity();
    expect(await screen.findByRole('checkbox', { name: 'shouldWarnCheaters' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'JSON & diff' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Config.json draft' }), { target: { value: '[]' } });
    expect(screen.getByRole('button', { name: 'Save config' })).toBeDisabled();
    expect(screen.getByText('The draft must be a JSON object.')).toBeInTheDocument();
    const nonZip = new File(['fixture'], 'PalDefender.dll');
    fireEvent.change(screen.getByLabelText('Offline ZIP package'), { target: { files: [nonZip] } });
    fireEvent.click(screen.getByRole('button', { name: 'Install ZIP' }));
    expect(await screen.findByText('Select a non-empty ZIP file up to 64 MiB.')).toBeInTheDocument();
    expect(securityApi.installArchive).not.toHaveBeenCalled();
  });

  it('shows safe-mode status and confirms disabling and re-enabling PalDefender', async () => {
    vi.mocked(securityApi.status)
      .mockResolvedValueOnce({ ...status, disabled: false, degraded: true, scan_errors: ['PalCaptureSuccess = N/A'] })
      .mockResolvedValue({ ...status, disabled: true, degraded: false });
    vi.mocked(securityApi.disable).mockResolvedValue({ ...status, disabled: true });
    vi.mocked(securityApi.enable).mockResolvedValue({ ...status, disabled: false });
    renderSecurity();
    expect(await screen.findByText('异常/未适配（降级）')).toBeInTheDocument();
    expect(screen.getByText('PalCaptureSuccess = N/A')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '停用（安全模式）' }));
    await waitFor(() => expect(securityApi.disable).toHaveBeenCalled());
    expect(confirm).toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole('button', { name: '恢复启用' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: '恢复启用' }));
    await waitFor(() => expect(securityApi.enable).toHaveBeenCalled());
  });

  it('exposes PalDefender v1.9.4/v1.10.0 anti-cheat switches, thresholds, log warnings, and ImportRules notice', async () => {
    localStorage.setItem('palpanel.locale', 'zh-CN');
    renderSecurity();

    expect(await screen.findByText(/Pals\/ImportRules\/Default\.json/)).toBeInTheDocument();
    expect(screen.getByText(/高负载服务器慎开，日志量极大/)).toBeInTheDocument();

    const antiCheatKeys = [
      'itemSpawnDetectionEnabled',
      'flyDetectionEnabled',
      'interactionDistanceDetectionEnabled',
      'lockedRecipeDetectionEnabled',
      'techPointDetectionEnabled',
      'palSphereDetectionEnabled',
      'palStatsDetectionEnabled',
      'debugFunctionDetectionEnabled',
      'forgedDamageDetectionEnabled',
      'pvpDetectionEnabled',
      'liftDetectionEnabled',
      'dismantleDetectionEnabled',
      'renameDetectionEnabled',
      'containerAccessDetectionEnabled',
      'itemDupeDetectionEnabled',
      'inventoryProtectionEnabled',
      'fleaMarketDetectionEnabled',
    ];
    for (const key of antiCheatKeys) {
      expect(screen.getByRole('checkbox', { name: key })).toBeChecked();
    }

    expect(screen.getByRole('checkbox', { name: 'logFleaMarket' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'logSummonDamage' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'logAllDamage' })).not.toBeChecked();

    fireEvent.click(screen.getByRole('checkbox', { name: 'fleaMarketDetectionEnabled' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'logAllDamage' }));
    fireEvent.change(screen.getByRole('spinbutton', { name: 'staminaCheatDetectionThresholdSeconds' }), {
      target: { value: '8', valueAsNumber: 8 },
    });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'damageCheatDetectionTolerancePercent' }), {
      target: { value: '30', valueAsNumber: 30 },
    });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'damageCheatDetectionWeaponBasePowerMultiplier' }), {
      target: { value: '3.5', valueAsNumber: 3.5 },
    });

    fireEvent.click(screen.getByRole('button', { name: '保存配置' }));
    await waitFor(() => expect(securityApi.putConfig).toHaveBeenCalledWith({
      shouldWarnCheaters: true,
      extension: { count: 7 },
      fleaMarketDetectionEnabled: false,
      logAllDamage: true,
      staminaCheatDetectionThresholdSeconds: 8,
      damageCheatDetectionTolerancePercent: 30,
      damageCheatDetectionWeaponBasePowerMultiplier: 3.5,
    }));
  });
});
