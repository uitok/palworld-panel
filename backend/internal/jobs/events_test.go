package jobs

import (
	"path/filepath"
	"testing"

	"palpanel/internal/db"
	"palpanel/internal/events"
)

func TestJobEventsUsePersistedBreedingOwner(t *testing.T) {
	store, err := db.Open(filepath.Join(t.TempDir(), "jobs.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	bus := events.NewBus()
	BindEvents(store, bus)
	admin, closeAdmin := bus.Subscribe([]string{events.TopicJobs}, "", "")
	defer closeAdmin()
	owner, closeOwner := bus.Subscribe([]string{events.TopicBreeding}, "qq:12", "")
	defer closeOwner()
	other, closeOther := bus.Subscribe([]string{events.TopicBreeding}, "qq:123", "")
	defer closeOther()

	if _, err := store.CreateJob(t.Context(), "ordinary", "update", "pending"); err != nil {
		t.Fatal(err)
	}
	if _, err := store.CreateJob(t.Context(), "breed", "breeding", "pending"); err != nil {
		t.Fatal(err)
	}
	if err := store.CreateBreedingResult(t.Context(), db.BreedingResult{ID: "result", JobID: "breed", Subject: "qq:12"}); err != nil {
		t.Fatal(err)
	}
	for _, progress := range []int{45, 45, 99, 100} {
		status := "running"
		if progress >= 99 {
			status = "completed"
		}
		if err := store.UpdateJob(t.Context(), "breed", status, progress, "phase", "private detail"); err != nil {
			t.Fatal(err)
		}
	}
	if err := store.UpdateJob(t.Context(), "absent", "completed", 100, "", ""); err == nil {
		t.Fatal("updating a missing job should fail")
	}
	for _, expected := range []struct {
		id       string
		progress int
	}{{"ordinary", 0}, {"breed", 0}, {"breed", 45}, {"breed", 99}, {"breed", 100}} {
		select {
		case event := <-admin:
			payload := event.Payload.(JobEvent)
			if event.Scope != "" || payload.ID != expected.id || payload.Progress != expected.progress {
				t.Fatalf("unexpected admin event: %#v", event)
			}
		default:
			t.Fatalf("missing admin event for %s %d", expected.id, expected.progress)
		}
		if expected.id != "breed" || expected.progress == 99 {
			continue
		}
		select {
		case event := <-owner:
			payload := event.Payload.(JobEvent)
			if event.Scope != "qq:12" || payload.ID != expected.id || payload.Progress != expected.progress {
				t.Fatalf("unexpected owner event: %#v", event)
			}
		default:
			t.Fatalf("missing owner event for %s %d", expected.id, expected.progress)
		}
	}
	for _, ch := range []<-chan events.Event{admin, owner, other} {
		select {
		case event := <-ch:
			t.Fatalf("unexpected duplicate or leaked event: %#v", event)
		default:
		}
	}
}
