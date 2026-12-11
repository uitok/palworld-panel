import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEventStream } from './useEventStream';

class FakeEventSource extends EventTarget {
  static instances: FakeEventSource[] = [];
  readonly close = vi.fn();
  readonly url: string;
  readonly options: EventSourceInit;

  constructor(url: string, options: EventSourceInit) {
    super();
    this.url = url;
    this.options = options;
    FakeEventSource.instances.push(this);
  }
}

describe('useEventStream', () => {
  beforeEach(() => {
    FakeEventSource.instances = [];
    vi.useFakeTimers();
    vi.stubGlobal('EventSource', FakeEventSource);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

  it('uses the scoped cookie stream and only dispatches subscribed topics with the latest callback', async () => {
    const refresh = vi.fn();
    const replacement = vi.fn();
    const { rerender, unmount } = renderHook(({ onRefresh }) => useEventStream({
      access: 'breed', topics: ['breeding'], onRefresh,
    }), { initialProps: { onRefresh: refresh } });
    const [source] = FakeEventSource.instances;
    expect(source.url).toBe('/api/breed/events');
    expect(source.options).toEqual({ withCredentials: true });
    rerender({ onRefresh: replacement });
    expect(FakeEventSource.instances).toHaveLength(1);

    source.dispatchEvent(new Event('open'));
    source.dispatchEvent(new MessageEvent('jobs', { lastEventId: '1' }));
    source.dispatchEvent(new MessageEvent('breeding', { lastEventId: '2' }));
    await advance(0);
    expect(refresh).not.toHaveBeenCalled();
    expect(replacement).toHaveBeenCalledExactlyOnceWith(new Set(['breeding']));

    unmount();
    source.dispatchEvent(new MessageEvent('breeding', { lastEventId: '3' }));
    await advance(120_000);
    expect(source.close).toHaveBeenCalledOnce();
    expect(replacement).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('backs off, preserves the cursor and cancels pending reconnects on unmount', async () => {
    const { unmount } = renderHook(() => useEventStream({ topics: ['jobs'], onRefresh: vi.fn() }));
    const [source] = FakeEventSource.instances;
    expect(source.url).toBe('/api/events?topics=jobs');
    source.dispatchEvent(new Event('open'));
    source.dispatchEvent(new MessageEvent('jobs', { lastEventId: '9' }));
    source.dispatchEvent(new Event('error'));
    source.dispatchEvent(new Event('error'));
    expect(source.close).toHaveBeenCalledOnce();

    await advance(999);
    expect(FakeEventSource.instances).toHaveLength(1);
    await advance(1);
    expect(FakeEventSource.instances).toHaveLength(2);
    const retry = FakeEventSource.instances[1];
    expect(retry.url).toBe('/api/events?topics=jobs&last_event_id=9');
    retry.dispatchEvent(new Event('open'));
    retry.dispatchEvent(new Event('error'));
    await advance(1999);
    expect(FakeEventSource.instances).toHaveLength(2);
    await advance(1);
    FakeEventSource.instances[2].dispatchEvent(new Event('error'));
    unmount();
    await advance(120_000);
    expect(FakeEventSource.instances).toHaveLength(3);
  });

  it('refreshes on quiet or unsupported streams only after 30 seconds of inactivity', async () => {
    const refresh = vi.fn();
    const first = renderHook(() => useEventStream({ topics: ['monitor'], onRefresh: refresh }));
    const [source] = FakeEventSource.instances;
    source.dispatchEvent(new Event('open'));
    await advance(25_000);
    source.dispatchEvent(new MessageEvent('monitor', { lastEventId: '1' }));
    await advance(29_999);
    expect(refresh).toHaveBeenCalledExactlyOnceWith(new Set(['monitor']));
    await advance(1);
    expect(refresh).toHaveBeenLastCalledWith(new Set(['monitor']));
    expect(refresh).toHaveBeenCalledTimes(2);
    first.unmount();

    vi.stubGlobal('EventSource', undefined);
    refresh.mockClear();
    const second = renderHook(() => useEventStream({ topics: ['monitor'], onRefresh: refresh }));
    await advance(59_999);
    expect(refresh).toHaveBeenCalledExactlyOnceWith(new Set(['monitor']));
    second.unmount();
    await advance(30_000);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('refreshes a silent topic even when other subscribed topics stay active', async () => {
    const refresh = vi.fn();
    renderHook(() => useEventStream({ topics: ['jobs', 'alerts'], onRefresh: refresh }));
    const [source] = FakeEventSource.instances;
    source.dispatchEvent(new Event('open'));
    await advance(15_000);
    source.dispatchEvent(new MessageEvent('alerts', { lastEventId: '1' }));
    await advance(15_000);
    expect(refresh.mock.calls).toEqual([[new Set(['alerts'])], [new Set(['jobs'])]]);
  });
});
