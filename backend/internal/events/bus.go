package events

import (
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const (
	TopicJobs         = "jobs"
	TopicServerStatus = "server.status"
	TopicMonitor      = "monitor"
	TopicBreeding     = "breeding"
	TopicSaveIndex    = "save.index"
	TopicAlerts       = "alerts"

	defaultHistorySize = 256
	defaultSubBuffer   = 64
)

type Event struct {
	ID        string    `json:"id"`
	Seq       uint64    `json:"-"`
	Topic     string    `json:"topic"`
	Scope     string    `json:"scope,omitempty"`
	Payload   any       `json:"payload"`
	Timestamp time.Time `json:"timestamp"`
}

type subscriber struct {
	ch     chan Event
	topics map[string]struct{}
	scope  string
	closed atomic.Bool
}

func (s *subscriber) matches(ev Event) bool {
	if len(s.topics) > 0 {
		if _, ok := s.topics[ev.Topic]; !ok {
			return false
		}
	}
	if s.scope != "" && ev.Scope != s.scope {
		return false
	}
	return true
}

type Bus struct {
	mu      sync.RWMutex
	seq     uint64
	nextSub uint64
	subs    map[uint64]*subscriber
	history []Event
	maxHist int
}

func NewBus() *Bus {
	return &Bus{
		subs:    make(map[uint64]*subscriber),
		history: make([]Event, 0, defaultHistorySize),
		maxHist: defaultHistorySize,
	}
}

func (b *Bus) Publish(topic string, payload any) Event {
	return b.PublishScoped(topic, "", payload)
}

func (b *Bus) PublishScoped(topic, scope string, payload any) Event {
	topic = strings.TrimSpace(topic)
	scope = strings.TrimSpace(scope)
	b.mu.Lock()
	b.seq++
	ev := Event{
		ID:        strconv.FormatUint(b.seq, 10),
		Seq:       b.seq,
		Topic:     topic,
		Scope:     scope,
		Payload:   payload,
		Timestamp: time.Now().UTC(),
	}
	if len(b.history) >= b.maxHist {
		copy(b.history, b.history[1:])
		b.history[len(b.history)-1] = ev
	} else {
		b.history = append(b.history, ev)
	}
	targets := make([]*subscriber, 0, len(b.subs))
	for _, sub := range b.subs {
		if sub.matches(ev) {
			targets = append(targets, sub)
		}
	}
	b.mu.Unlock()

	for _, sub := range targets {
		if sub.closed.Load() {
			continue
		}
		select {
		case sub.ch <- ev:
		default:
			// Drop event for slow subscriber instead of blocking publishers.
		}
	}
	return ev
}

func (b *Bus) Subscribe(topics []string, scope string, lastEventID string) (<-chan Event, func()) {
	topicSet := make(map[string]struct{}, len(topics))
	for _, topic := range topics {
		if trimmed := strings.TrimSpace(topic); trimmed != "" {
			topicSet[trimmed] = struct{}{}
		}
	}
	sub := &subscriber{
		ch:     make(chan Event, defaultSubBuffer),
		topics: topicSet,
		scope:  strings.TrimSpace(scope),
	}

	var lastSeq uint64
	if parsed, err := strconv.ParseUint(strings.TrimSpace(lastEventID), 10, 64); err == nil {
		lastSeq = parsed
	}

	b.mu.Lock()
	b.nextSub++
	subID := b.nextSub
	b.subs[subID] = sub
	if lastSeq > 0 {
		for _, ev := range b.history {
			if ev.Seq > lastSeq && sub.matches(ev) {
				select {
				case sub.ch <- ev:
				default:
				}
			}
		}
	}
	b.mu.Unlock()

	var once sync.Once
	unsubscribe := func() {
		once.Do(func() {
			sub.closed.Store(true)
			b.mu.Lock()
			delete(b.subs, subID)
			b.mu.Unlock()
		})
	}
	return sub.ch, unsubscribe
}

func (b *Bus) SubscriberCount() int {
	b.mu.RLock()
	defer b.mu.RUnlock()
	return len(b.subs)
}
