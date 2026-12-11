import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptySaveIndexStatus } from '../../api/saveIndex';
import { I18nProvider, localeStorageKey } from '../../i18n';
import { SaveIndexStatusBar } from './SaveIndexStatusBar';

describe('SaveIndexStatusBar', () => {
  it('keeps verbose player-save warnings collapsed behind a compact summary', () => {
    render(<SaveIndexStatusBar status={{
      enabled: true,
      state: 'ready',
      stale: false,
      source_path: 'Level.sav',
      updated_at: '2026-07-20T00:55:14Z',
      duration_ms: 10,
      parser: 'palpanel-sav-cli-go',
      counts: { players: 15, guilds: 8, bases: 29, pals: 3548, containers: 0, map_entities: 0 },
      warnings: [
        'player save warning: first.sav could not be parsed: utf16 fstring is too large',
        'player save warning: second.sav could not be parsed: ascii fstring is too large',
      ],
    }} onRefresh={vi.fn()} onRebuild={vi.fn()} />);

    expect(screen.getByText('2 个玩家存档解析失败')).toBeInTheDocument();
    expect(screen.getByText(/玩家 15 · 公会 8 · 基地 29 · 帕鲁 3548/)).toBeInTheDocument();
    const details = screen.getByText('查看解析警告详情（2）').closest('details');
    expect(details).not.toHaveAttribute('open');
    fireEvent.click(screen.getByText('查看解析警告详情（2）'));
    expect(details).toHaveAttribute('open');
  });

  it('shows stale cached data instead of a fatal parse failure', () => {
    render(<SaveIndexStatusBar status={{
      enabled: true,
      state: 'error',
      stale: true,
      source_path: 'Level.sav',
      updated_at: '2026-07-20T00:55:14Z',
      duration_ms: 10,
      parser: 'palpanel-sav-cli-go',
      error: 'save indexer failed; inspect the sav-cli text logs',
      error_code: 'parser_incompatible',
      counts: { players: 15, guilds: 8, bases: 29, pals: 3548, containers: 0, map_entities: 0 },
      warnings: ['returning stale save index after rebuild failed'],
    }} onRefresh={vi.fn()} onRebuild={vi.fn()} />);

    expect(screen.getByText('存档索引已过期')).toBeInTheDocument();
    expect(screen.queryByText('存档解析失败')).not.toBeInTheDocument();
    expect(screen.getByText('parser_incompatible')).toBeInTheDocument();
  });

  it('maps a fatal error code to an actionable Chinese hint', () => {
    render(<SaveIndexStatusBar status={{
      enabled: true,
      state: 'error',
      stale: false,
      source_path: 'Level.sav',
      updated_at: '2026-07-20T00:55:14Z',
      duration_ms: 10,
      parser: 'palpanel-sav-cli-go',
      error: 'save indexer failed (parser_incompatible); inspect the sav-cli text logs',
      error_code: 'parser_incompatible',
      error_detail: 'unknown property type StructProperty',
      oodle_available: true,
      counts: { players: 0, guilds: 0, bases: 0, pals: 0, containers: 0, map_entities: 0 },
      warnings: [],
    }} onRefresh={vi.fn()} onRebuild={vi.fn()} />);

    expect(screen.getByText(/存档格式不兼容/)).toBeInTheDocument();
    expect(screen.getByText('parser_incompatible')).toBeInTheDocument();
    expect(screen.getByText(/unknown property type StructProperty/)).toBeInTheDocument();
  });

  it.each([
    ['save_indexer_unavailable', /sav-cli 存档解析服务不可用/],
    ['save_index_timeout', /sav-cli 存档解析超时/],
  ])('distinguishes %s errors', (errorCode, message) => {
    render(<SaveIndexStatusBar status={{
      enabled: true,
      state: 'error',
      stale: false,
      source_path: 'Level.sav',
      updated_at: '',
      duration_ms: 0,
      error_code: errorCode,
      counts: { players: 0, guilds: 0, bases: 0, pals: 0, containers: 0, map_entities: 0 },
      warnings: [],
    }} onRefresh={vi.fn()} onRebuild={vi.fn()} />);

    expect(screen.getByText(message)).toBeInTheDocument();
  });

  it('reports missing Oodle support separately from parser incompatibility', () => {
    render(<SaveIndexStatusBar status={{
      enabled: true,
      state: 'error',
      stale: false,
      source_path: 'Level.sav',
      updated_at: '',
      duration_ms: 0,
      error_code: 'parser_incompatible',
      oodle_available: false,
      counts: { players: 0, guilds: 0, bases: 0, pals: 0, containers: 0, map_entities: 0 },
      warnings: [],
    }} onRefresh={vi.fn()} onRebuild={vi.fn()} />);

    expect(screen.getByText(/缺少 Oodle 解压能力/)).toBeInTheDocument();
    expect(screen.getByText('parser_incompatible')).toBeInTheDocument();
  });

  afterEach(() => { vi.unstubAllGlobals(); });

  it('shows calm autosave sync and refreshes the list when the completion event arrives', () => {
    const stream = new EventTarget();
    const close = vi.fn();
    vi.stubGlobal('EventSource', vi.fn(function () { return Object.assign(stream, { close }); }));
    localStorage.setItem(localeStorageKey, 'en-US');
    const onRefresh = vi.fn();
    const onRebuild = vi.fn();
    const ready = { ...emptySaveIndexStatus, enabled: true, state: 'ready' };
    const bar = (status: typeof ready) => (
      <I18nProvider><SaveIndexStatusBar status={status} onRefresh={onRefresh} onRebuild={onRebuild} /></I18nProvider>
    );
    const { container, rerender } = render(bar({ ...ready, stale: true, state: 'stale', oodle_available: false }));

    expect(screen.getByRole('status')).toHaveTextContent('New save detected, syncing in background…');
    expect(container.firstChild).toHaveClass('bg-sky-50');
    act(() => {
      stream.dispatchEvent(new MessageEvent('save.index', { lastEventId: '1' }));
    });
    expect(onRefresh).toHaveBeenCalledTimes(1);

    rerender(bar(ready));
    expect(container.firstChild).toHaveClass('bg-emerald-50');
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('reserves warning styling for a rebuild error and returns to the calm tier on retry', () => {
    localStorage.setItem(localeStorageKey, 'en-US');
    const props = {
      status: { ...emptySaveIndexStatus, enabled: true, stale: true, state: 'stale', error: 'Rebuild failed' },
      onRefresh: vi.fn(),
      onRebuild: vi.fn(),
    };
    const { container, rerender } = render(<I18nProvider><SaveIndexStatusBar {...props} /></I18nProvider>);
    expect(container.firstChild).toHaveClass('bg-amber-50');
    expect(screen.getByText(/Rebuild failed/)).toBeInTheDocument();

    rerender(<I18nProvider><SaveIndexStatusBar {...props} status={{ ...props.status, rebuilding: true }} /></I18nProvider>);
    expect(screen.getByRole('status')).toHaveTextContent('New save detected, syncing in background…');
    expect(container.firstChild).toHaveClass('bg-sky-50');
  });
});
