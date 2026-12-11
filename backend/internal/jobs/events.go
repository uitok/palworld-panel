package jobs

import (
	"sync"

	"palpanel/internal/db"
	"palpanel/internal/events"
)

// JobEvent is a state notification. Diagnostics and breeding results remain
// available through the existing authorized GET endpoints.
type JobEvent struct {
	ID        string `json:"id"`
	Type      string `json:"type"`
	Status    string `json:"status"`
	Progress  int    `json:"progress"`
	ErrorCode string `json:"error_code,omitempty"`
}

// BindEvents listens at the persistence boundary shared by the executor and
// jobs that write directly to the store (including breeding).
func BindEvents(store *db.Store, bus *events.Bus) {
	type notificationKey struct{ job, scope string }
	var mu sync.Mutex
	last := make(map[notificationKey]JobEvent)
	store.SetJobObserver(func(change db.JobChange) {
		job := change.Job
		payload := JobEvent{ID: job.ID, Type: job.Type, Status: job.Status, Progress: job.Progress, ErrorCode: job.ErrorCode}
		mu.Lock()
		defer mu.Unlock()
		if len(last) >= 512 {
			clear(last)
		}
		if !change.ScopedOnly {
			key := notificationKey{job: job.ID}
			if last[key] != payload {
				bus.Publish(events.TopicJobs, payload)
				last[key] = payload
			}
		}
		// The bridge reports completion before the panel retrieves and stores
		// the result. Notify the portal once the successful result is ready.
		if job.Type == "breeding" && change.Subject != "" && (job.Status != "completed" || job.Progress == 100) {
			key := notificationKey{job: job.ID, scope: change.Subject}
			if last[key] != payload {
				bus.PublishScoped(events.TopicBreeding, change.Subject, payload)
				last[key] = payload
			}
		}
	})
}
