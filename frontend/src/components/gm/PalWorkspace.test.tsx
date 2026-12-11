import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DialogProvider } from '../ui/DialogProvider';
import { PalWorkspace } from './PalWorkspace';

describe('PalWorkspace catalog modes', () => {
  it('finds localized aliases by element and rarity', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><DialogProvider><PalWorkspace
      identifier="" playerName="玩家" online={false} canWrite={false} canManageTemplates={false} available={false} busy={false} pending=""
      savePals={[]} passiveCatalog={[]} onRun={vi.fn()} onRelease={vi.fn()}
      palCatalog={[{ id: 'SleeveRabbit', name: '兔绣袖', kind: 'standard' }, { id: 'Alpaca', name: '美露帕', kind: 'standard' }]}
    /></DialogProvider></QueryClientProvider>);
    await screen.findByRole('option', { name: '无属性' }, { timeout: 5_000 });
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索帕鲁目录' }), { target: { value: 'melpaca' } });
    fireEvent.change(screen.getByRole('combobox', { name: '帕鲁属性' }), { target: { value: 'Normal' } });
    fireEvent.change(screen.getByRole('combobox', { name: '帕鲁稀有度' }), { target: { value: '3' } });
    expect(screen.getByText('美露帕')).toBeInTheDocument();
    expect(screen.queryByText('兔绣袖')).not.toBeInTheDocument();
  });

  it('hides advanced entities until the administrator enables advanced content', () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><DialogProvider><PalWorkspace
      identifier="player" playerName="玩家" online={false} canWrite={false} canManageTemplates={false} available={false} busy={false} pending=""
      savePals={[]} passiveCatalog={[]} onRun={vi.fn()} onRelease={vi.fn()}
      palCatalog={[
        { id: 'SleeveRabbit', name: '兔绣袖', kind: 'standard', icon_url: '/assets/pals/sleeverabbit.png' },
        { id: 'PREDATOR_Garm_Quest', name: '狂暴化的猎狼', kind: 'advanced', icon_url: '/assets/pals/predator_garm_quest.png' },
      ] as never[]}
    /></DialogProvider></QueryClientProvider>);

    expect(screen.getByText('兔绣袖')).toBeInTheDocument();
    expect(screen.queryByText('狂暴化的猎狼')).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('显示高级帕鲁内容'));
    expect(screen.getByText('狂暴化的猎狼')).toBeInTheDocument();
  });
});
