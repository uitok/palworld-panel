package monitor

import (
	"slices"
	"sync"

	"palpanel/internal/db"
	"palpanel/internal/docker"
	"palpanel/internal/events"
	"palpanel/internal/server"
)

type liveEvents struct {
	mu        sync.Mutex
	bus       *events.Bus
	saveIndex func()
	previous  *serverStatusEvent
}

type serverStatusEvent struct {
	RuntimeMode    string                 `json:"runtime_mode"`
	Installed      bool                   `json:"installed"`
	PendingRestart bool                   `json:"pending_restart"`
	Container      docker.ContainerStatus `json:"container"`
}

// SetEventBus connects the existing sampler to the API's process-local bus.
// Manager copies share the binding, including a sampler already started by main.
func (m Manager) SetEventBus(bus *events.Bus, observeSaveIndex func()) {
	if m.live == nil {
		return
	}
	m.live.mu.Lock()
	m.live.bus = bus
	m.live.saveIndex = observeSaveIndex
	m.live.previous = nil
	m.live.mu.Unlock()

	m.store.SetMonitorAlertObserver(func(alert db.Alert) {
		bus.Publish(events.TopicAlerts, alert)
	})
}

func (m Manager) observeServerStatus(status server.Status, statusErr error) {
	if m.live == nil {
		return
	}
	payload := serverStatusEvent{
		RuntimeMode:    status.RuntimeMode,
		Installed:      status.Installed,
		PendingRestart: status.PendingRestart,
		Container:      status.Container,
	}
	if statusErr != nil {
		payload.Container.Status = "error"
	}
	m.live.mu.Lock()
	defer m.live.mu.Unlock()
	if m.live.bus != nil && (m.live.previous == nil || *m.live.previous != payload) {
		m.live.previous = &payload
		m.live.bus.Publish(events.TopicServerStatus, payload)
	}
}

func (m Manager) publishSample(sample db.MonitorSample) {
	if m.live == nil {
		return
	}
	m.live.mu.Lock()
	defer m.live.mu.Unlock()
	if m.live.bus != nil {
		// Response code can amend its returned sample independently of SSE replay.
		sample.RiskReasons = slices.Clone(sample.RiskReasons)
		m.live.bus.Publish(events.TopicMonitor, Snapshot{Sample: sample})
	}
}

func (m Manager) observeSaveIndex() {
	if m.live == nil {
		return
	}
	m.live.mu.Lock()
	observe := m.live.saveIndex
	m.live.mu.Unlock()
	if observe != nil {
		observe()
	}
}
