package api

import (
	"context"
	"sync"
	"time"
)

type cacheStatus string

const (
	cacheStatusHit   cacheStatus = "hit"
	cacheStatusMiss  cacheStatus = "miss"
	cacheStatusStale cacheStatus = "stale"
)

const defaultCacheMaxItems = 256

type ttlCache struct {
	mu      sync.Mutex
	items   map[string]ttlCacheItem
	flights map[string]*ttlCacheCall

	// maxItems bounds the number of cached entries. Zero or less means no limit.
	maxItems int
}

type ttlCacheItem struct {
	value     any
	expiresAt time.Time
}

type ttlCacheCall struct {
	wg       sync.WaitGroup
	value    any
	err      error
	stale    any
	hasStale bool
}

func newTTLCache() *ttlCache {
	return &ttlCache{
		items:    map[string]ttlCacheItem{},
		flights:  map[string]*ttlCacheCall{},
		maxItems: defaultCacheMaxItems,
	}
}

func (c *ttlCache) Get(key string) (any, cacheStatus, bool) {
	now := time.Now()
	c.mu.Lock()
	defer c.mu.Unlock()
	item, ok := c.items[key]
	if !ok {
		return nil, cacheStatusMiss, false
	}
	if now.Before(item.expiresAt) {
		return item.value, cacheStatusHit, true
	}
	// The value is still handed to the caller for stale-while-error fallbacks,
	// but the expired entry must not linger until something overwrites it.
	delete(c.items, key)
	return item.value, cacheStatusStale, true
}

func (c *ttlCache) Set(key string, value any, ttl time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.setLocked(key, value, time.Now().Add(ttl))
}

func (c *ttlCache) setLocked(key string, value any, expiresAt time.Time) {
	if _, exists := c.items[key]; !exists {
		for c.maxItems > 0 && len(c.items) >= c.maxItems {
			if !evictEarliestCacheItem(c.items) {
				break
			}
		}
	}
	c.items[key] = ttlCacheItem{value: value, expiresAt: expiresAt}
}

func evictEarliestCacheItem(items map[string]ttlCacheItem) bool {
	var earliestKey string
	var earliest time.Time
	found := false
	for key, item := range items {
		if !found || item.expiresAt.Before(earliest) {
			earliestKey, earliest, found = key, item.expiresAt, true
		}
	}
	if !found {
		return false
	}
	delete(items, earliestKey)
	return true
}

func (c *ttlCache) DeletePrefix(prefix string) {
	c.mu.Lock()
	for key := range c.items {
		if len(key) >= len(prefix) && key[:len(prefix)] == prefix {
			delete(c.items, key)
		}
	}
	c.mu.Unlock()
}

func (c *ttlCache) GetOrLoad(ctx context.Context, key string, ttl time.Duration, refresh bool, load func(context.Context) (any, error)) (any, cacheStatus, error) {
	c.mu.Lock()
	var stale any
	hasStale := false
	if !refresh {
		if item, ok := c.items[key]; ok {
			if time.Now().Before(item.expiresAt) {
				c.mu.Unlock()
				return item.value, cacheStatusHit, nil
			}
			// Keep the expired value for this load attempt only, so a failed
			// reload can still serve it; the entry itself leaves the cache.
			stale, hasStale = item.value, true
			delete(c.items, key)
		}
	}
	if call, ok := c.flights[key]; ok {
		c.mu.Unlock()
		call.wg.Wait()
		if call.err != nil {
			if call.hasStale {
				return call.stale, cacheStatusStale, nil
			}
			if value, _, ok := c.Get(key); ok {
				return value, cacheStatusStale, nil
			}
			return nil, cacheStatusMiss, call.err
		}
		return call.value, cacheStatusHit, nil
	}
	call := &ttlCacheCall{stale: stale, hasStale: hasStale}
	call.wg.Add(1)
	c.flights[key] = call
	c.mu.Unlock()

	call.value, call.err = load(ctx)
	call.wg.Done()

	c.mu.Lock()
	delete(c.flights, key)
	if call.err == nil {
		c.setLocked(key, call.value, time.Now().Add(ttl))
	}
	c.mu.Unlock()

	if call.err != nil {
		if call.hasStale {
			return call.stale, cacheStatusStale, nil
		}
		if value, _, ok := c.Get(key); ok {
			return value, cacheStatusStale, nil
		}
		return nil, cacheStatusMiss, call.err
	}
	return call.value, cacheStatusMiss, nil
}
