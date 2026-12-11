package db

import (
	"sync"
	"sync/atomic"
)

type JobChange struct {
	Job        Job
	Subject    string
	ScopedOnly bool
}

type liveObservers struct {
	job        atomic.Pointer[func(JobChange)]
	jobWrite   sync.Mutex
	alert      atomic.Pointer[func(Alert)]
	alertWrite sync.Mutex
}

// SetJobObserver installs the process-local listener for committed job writes.
func (s *Store) SetJobObserver(observer func(JobChange)) {
	s.live.job.Store(&observer)
}

// SetMonitorAlertObserver installs the listener for committed monitor alert transitions.
func (s *Store) SetMonitorAlertObserver(observer func(Alert)) {
	s.live.alert.Store(&observer)
}
