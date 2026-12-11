import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { saveIndexApi } from '../../../api/saveIndex';
import { I18nProvider, localeStorageKey } from '../../../i18n';
import { PalZonesEditorWorkspace } from './PalZonesEditorWorkspace';
import type { PalZonesZone } from './model';

vi.mock('./PalZonesMapCanvas', () => ({
  PalZonesMapCanvas: ({ zones, invalidZoneIDs, onCreateZone, onMovePoint, referenceEntities }: {
    zones: PalZonesZone[];
    invalidZoneIDs: ReadonlySet<string>;
    onCreateZone: (points: Array<{ x: number; y: number }>) => void;
    onMovePoint: (id: string, index: number, point: { x: number; y: number }) => void;
    referenceEntities?: Array<{ id: string; label: string }>;
  }) => (
    <div>
      <button type="button" onClick={() => onCreateZone([{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 0, y: 1000 }])}>模拟绘制</button>
      <button type="button" onClick={() => onMovePoint(zones[0].id, 0, { x: -750, y: 250 })}>模拟拖动顶点</button>
      <output aria-label="Highlighted polygons">{zones.filter((zone) => invalidZoneIDs.has(zone.id)).map((zone) => zone.name).join(', ')}</output>
      <output aria-label="Reference points">{referenceEntities?.map((entity) => entity.label).join(', ')}</output>
    </div>
  ),
}));

const file = {
  id: 'zones', name: 'zones.json', path: 'Config/zones.json', extension: '.json', size: 64,
  modified_at: '2026-07-24T00:00:00Z', revision: 'revision-1', executable: false,
};

const emptyConfig = { global: { permissions: {} }, zones: [] };
const shape = [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 1000 }, { x: 0, y: 1000 }];
const makeZone = (name: string, points = shape) => ({ name, points, permissions: {}, levelRequirement: 1 });
const makeDocument = (config: { global: { permissions: object }; zones: ReturnType<typeof makeZone>[] } = emptyConfig) => ({
  file, content: JSON.stringify(config), format: 'json', fields: [],
});
const preview = () => JSON.parse((screen.getByLabelText('PalZones 原始 JSON', { selector: 'textarea' }) as HTMLTextAreaElement).value);

describe('PalZonesEditorWorkspace', () => {
  it('draws, edits, validates, and saves a Chinese zone draft', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<PalZonesEditorWorkspace
      document={{ file, content: JSON.stringify({ global: { permissions: {} }, zones: [] }), format: 'json', fields: [] }}
      canWrite
      saving={false}
      onSave={onSave}
    />);

    fireEvent.click(await screen.findByRole('button', { name: '模拟绘制' }));
    fireEvent.change(screen.getByLabelText('区域名称'), { target: { value: '新手保护区' } });
    fireEvent.click(screen.getByRole('switch', { name: '允许玩家建造' }));
    fireEvent.click(screen.getByRole('button', { name: '世界树' }));
    fireEvent.click(screen.getByRole('button', { name: '主世界' }));
    fireEvent.click(screen.getByRole('button', { name: '保存区域配置' }));

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    const output = JSON.parse(onSave.mock.calls[0][0]);
    expect(output.zones[0]).toMatchObject({ name: '新手保护区', levelRequirement: 1 });
    expect(output.zones[0].permissions.Player.world).not.toContain('Build');
    expect(output.zones[0].points).toEqual([
      { x: '0.00', y: '0.00' }, { x: '1000.00', y: '0.00' }, { x: '0.00', y: '1000.00' },
    ]);
  });

  it('undoes and redoes a completed vertex drag without reverting the zone name', async () => {
    render(<PalZonesEditorWorkspace document={makeDocument({ ...emptyConfig, zones: [makeZone('Harbor')] })} canWrite saving={false} onSave={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Harbor' }));
    fireEvent.click(await screen.findByRole('button', { name: '模拟拖动顶点' }));
    fireEvent.change(screen.getByLabelText('区域名称'), { target: { value: 'Harbor North' } });
    expect(preview().zones[0].points[0]).toEqual({ x: '-750.00', y: '250.00' });

    fireEvent.click(screen.getByRole('button', { name: '撤销顶点编辑' }));
    expect(preview().zones[0].name).toBe('Harbor North');
    expect(preview().zones[0].points[0]).toEqual({ x: '0.00', y: '0.00' });
    fireEvent.click(screen.getByRole('button', { name: '重做顶点编辑' }));
    expect(preview().zones[0].points[0]).toEqual({ x: '-750.00', y: '250.00' });
  });

  it('highlights both overlapping polygons and a self-intersecting polygon', async () => {
    const zones = [
      makeZone('Harbor'),
      makeZone('Pier', shape.map((point) => ({ x: point.x + 500, y: point.y + 500 }))),
      makeZone('Bridge', [{ x: 5000, y: 5000 }, { x: 6000, y: 6000 }, { x: 6000, y: 5000 }, { x: 5000, y: 6000 }]),
    ];
    render(<PalZonesEditorWorkspace document={makeDocument({ ...emptyConfig, zones })} canWrite saving={false} onSave={vi.fn()} />);
    expect(await screen.findByLabelText('Highlighted polygons')).toHaveTextContent('Harbor, Pier, Bridge');
    expect(screen.getByRole('button', { name: '保存区域配置' })).toBeDisabled();
  });

  it('loads only bases and located online players when the reference layer is enabled', async () => {
    const baseline = { x: 100, y: 100, z: 10, source: 'live' };
    const getMapEntities = vi.spyOn(saveIndexApi, 'getMapEntities').mockResolvedValue({
      entities: [
        { ...baseline, id: 'camp', label: 'West Camp', type: 'base' },
        { ...baseline, id: 'alice', label: 'Alice', type: 'player', is_online: true },
        { ...baseline, id: 'offline', label: 'Offline User', type: 'player', is_online: false },
        { ...baseline, id: 'no-position', label: 'No Position', type: 'player', is_online: true, x: 0, y: 0, z: 0 },
        { ...baseline, id: 'pal', label: 'Pal', type: 'pal' },
      ],
      status: {} as Awaited<ReturnType<typeof saveIndexApi.getMapEntities>>['status'],
      summary: {} as Awaited<ReturnType<typeof saveIndexApi.getMapEntities>>['summary'],
      live: { available: true, source: 'live', online_players: 1, refreshed_at: '' },
    });
    try {
      render(<PalZonesEditorWorkspace document={makeDocument()} canWrite saving={false} onSave={vi.fn()} />);
      expect(getMapEntities).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('checkbox', { name: '世界参考图层' }));
      await waitFor(() => expect(screen.getByLabelText('Reference points')).toHaveTextContent(/^West Camp, Alice$/));
      fireEvent.click(screen.getByRole('checkbox', { name: '世界参考图层' }));
      expect(screen.getByLabelText('Reference points')).toBeEmptyDOMElement();
    } finally {
      getMapEntities.mockRestore();
    }
  });

  it('imports a JSON draft in English and retains it after an invalid import', async () => {
    localStorage.setItem(localeStorageKey, 'en-US');
    try {
      render(<I18nProvider><PalZonesEditorWorkspace document={makeDocument()} canWrite saving={false} onSave={vi.fn()} /></I18nProvider>);
      const input = screen.getByLabelText('Import zones JSON', { selector: 'input' });
      fireEvent.change(input, { target: { files: [new File([JSON.stringify({ ...emptyConfig, zones: [makeZone('Safe harbor')] })], 'zones.json', { type: 'application/json' })] } });
      expect(await screen.findByRole('button', { name: 'Safe harbor' })).toBeVisible();
      fireEvent.change(input, { target: { files: [new File(['{}'], 'invalid.json')] } });
      expect(await screen.findByRole('alert')).toHaveTextContent('global must be an object');
      expect(screen.getByRole('button', { name: 'Safe harbor' })).toBeVisible();
    } finally {
      localStorage.removeItem(localeStorageKey);
    }
  });
});
