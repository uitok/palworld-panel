import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ItemWorkspace } from './ItemWorkspace';

describe('ItemWorkspace collaboration filters', () => {
  it('shows Terraria and ULTRAKILL items through the collaboration filter', () => {
    render(<ItemWorkspace
      catalog={[
        { id: 'Stone', name: '石头', icon: 'stone' },
        { id: 'TerrariaSword', name: '泰拉刃', icon: 'terriasword', collaboration: 'terraria' },
        { id: 'Revolver', name: '神射左轮', icon: 'revolver', collaboration: 'ultrakill' },
      ] as never[]}
      inventoryLoading={false} canWrite={false} online={false} busy={false} pending=""
      onRefresh={vi.fn()} onGive={vi.fn()} onAdjust={vi.fn()}
    />);
    fireEvent.click(screen.getByRole('button', { name: '联动物品' }));
    expect(screen.queryByText('石头')).not.toBeInTheDocument();
    expect(screen.getByText('泰拉刃')).toBeInTheDocument();
    expect(screen.getByText('神射左轮')).toBeInTheDocument();
  });

  it('combines rarity and category with the English localized item name', async () => {
    render(<ItemWorkspace catalog={[{ id: 'WeakerBow', name: '陈旧的弓' }, { id: 'Money', name: '金币' }]}
      inventoryLoading={false} canWrite={false} online={false} busy={false} pending=""
      onRefresh={vi.fn()} onGive={vi.fn()} onAdjust={vi.fn()}
    />);
    const category = screen.getByRole('combobox', { name: '物品类别' });
    await within(category).findByRole('option', { name: '武器' }, { timeout: 5_000 });
    fireEvent.change(category, { target: { value: 'Weapon' } });
    fireEvent.change(screen.getByRole('combobox', { name: '物品稀有度' }), { target: { value: '0' } });
    expect(screen.getByText('陈旧的弓')).toBeInTheDocument();
    expect(screen.queryByText('金币')).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索物品' }), { target: { value: 'gold coin' } });
    expect(screen.queryByText('陈旧的弓')).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox', { name: '物品类别' }), { target: { value: '' } });
    expect(screen.getByText('金币')).toBeInTheDocument();
  });
});
