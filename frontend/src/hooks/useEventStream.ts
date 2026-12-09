import { useEffect, useEffectEvent } from 'react';

export type EventTopic = 'jobs' | 'server.status' | 'monitor' | 'breeding' | 'save.index' | 'alerts';

interface EventStreamOptions {
  access?: 'admin' | 'breed';
  topics: readonly EventTopic[];
  enabled?: boolean;
  fallbackMs?: number;
  /** Named events and quiet-topic snapshots use the same refresh path. */
  onRefresh: (topics: ReadonlySet<EventTopic>) => void | Promise<unknown>;
}

const defaultFallbackMs = 30_000;
const firstRetryMs = 1_000;
const maxRetryMs = 30_000;
const connectTimeoutMs = 12_000;

export function useEventStream({ access = 'admin', topics, enabled = true, fallbackMs = defaultFallbackMs, onRefresh }: EventStreamOptions) {
  const topicKey = [...new Set(topics)].sort().join(',');
  const refresh = useEffectEvent(onRefresh);

  useEffect(() => {
    if (!enabled || !topicKey) return;
    const subscribedTopics = topicKey.split(',') as EventTopic[];
    const fallbackInterval = Math.max(defaultFallbackMs, fallbackMs);
    const start = Date.now();
    const nextFallback = new Map(subscribedTopics.map((topic) => [topic, start + fallbackInterval]));
    let active = true;
    let disconnect: (() => void) | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
    let retryMs = firstRetryMs;
    let lastEventId = '';
    let refreshing = false;
    let pendingTopics = new Set<EventTopic>();

    const flush = async () => {
      if (!active || refreshing || !pendingTopics.size) return;
      refreshing = true;
      const next = pendingTopics;
      pendingTopics = new Set();
      try {
        await refresh(next);
      } catch {
        // The query or job wait owns error presentation. Keep the stream alive.
      } finally {
        refreshing = false;
        void flush();
      }
    };

    const scheduleFallback = () => {
      clearTimeout(fallbackTimer);
      if (!active) return;
      const earliest = Math.min(...nextFallback.values());
      // Topics can fall quiet independently, even on a healthy connection.
      fallbackTimer = setTimeout(() => {
        const now = Date.now();
        for (const [topic, dueAt] of nextFallback) {
          if (dueAt > now) continue;
          pendingTopics.add(topic);
          nextFallback.set(topic, now + fallbackInterval);
        }
        scheduleFallback();
        void flush();
      }, Math.max(0, earliest - Date.now()));
    };

    const scheduleReconnect = () => {
      if (!active) return;
      retryTimer = setTimeout(connect, retryMs);
      retryMs = Math.min(retryMs * 2, maxRetryMs);
    };

    function connect() {
      if (!active || typeof EventSource !== 'function') return;
      const params = new URLSearchParams();
      const endpoint = access === 'breed' ? '/api/breed/events' : '/api/events';
      if (access === 'admin') params.set('topics', topicKey);
      // Our backoff closes the browser's auto-reconnect, so replay with its query equivalent.
      if (lastEventId) params.set('last_event_id', lastEventId);
      let source: EventSource;
      try {
        source = new EventSource(params.size ? `${endpoint}?${params}` : endpoint, { withCredentials: true });
      } catch {
        scheduleReconnect();
        return;
      }
      const connectionTimer = setTimeout(onError, connectTimeoutMs);
      let healthyTimer: ReturnType<typeof setTimeout> | undefined;
      const listeners = subscribedTopics.map((topic) => {
        const onEvent = (event: Event) => {
          if (!active) return;
          lastEventId = (event as MessageEvent).lastEventId || lastEventId;
          retryMs = firstRetryMs;
          pendingTopics.add(topic);
          nextFallback.set(topic, Date.now() + fallbackInterval);
          scheduleFallback();
          void flush();
        };
        source.addEventListener(topic, onEvent);
        return [topic, onEvent] as const;
      });

      function onOpen() {
        clearTimeout(connectionTimer);
        clearTimeout(healthyTimer);
        // A connection that repeatedly opens and immediately drops still backs off.
        healthyTimer = setTimeout(() => { retryMs = firstRetryMs; }, 20_000);
      }

      function close() {
        clearTimeout(connectionTimer);
        clearTimeout(healthyTimer);
        for (const [topic, listener] of listeners) source.removeEventListener(topic, listener);
        source.removeEventListener('open', onOpen);
        source.removeEventListener('error', onError);
        source.close();
        disconnect = undefined;
      }

      function onError() {
        close();
        scheduleReconnect();
      }

      disconnect = close;
      source.addEventListener('open', onOpen);
      source.addEventListener('error', onError);
    }

    scheduleFallback();
    connect();
    return () => {
      active = false;
      disconnect?.();
      clearTimeout(retryTimer);
      clearTimeout(fallbackTimer);
    };
  }, [access, enabled, fallbackMs, topicKey]);
}
