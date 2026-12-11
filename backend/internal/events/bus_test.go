package events

import (
	"sync"
	"testing"
	"time"
)

func TestBusTopicScopeAndReplay(t *testing.T) {
	bus := NewBus()
	first := bus.Publish(TopicJobs, map[string]string{"id": "job-1"})
	bus.PublishScoped(TopicBreeding, "qq:1001", map[string]string{"id": "b-1"})
	bus.PublishScoped(TopicBreeding, "qq:2002", map[string]string{"id": "b-2"})

	// Scoped subscriber with Last-Event-ID only receives matching scope & topic after first.ID
	ch, unsub := bus.Subscribe([]string{TopicBreeding}, "qq:1001", first.ID)
	defer unsub()

	select {
	case ev := <-ch:
		if ev.Scope != "qq:1001" || ev.Topic != TopicBreeding {
			t.Fatalf("unexpected replayed event: %+v", ev)
		}
	case <-time.After(time.Second):
		t.Fatal("timed out waiting for replayed event")
	}

	// Must not receive qq:2002 or jobs
	select {
	case ev := <-ch:
		t.Fatalf("unexpected extra event leaked: %+v", ev)
	default:
	}

	if bus.SubscriberCount() != 1 {
		t.Fatalf("subscriber count = %d, want 1", bus.SubscriberCount())
	}
	unsub()
	if bus.SubscriberCount() != 0 {
		t.Fatalf("subscriber count after unsub = %d, want 0", bus.SubscriberCount())
	}
}

func TestBusConcurrentPublishAndUnsubscribe(t *testing.T) {
	bus := NewBus()
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			ch, unsub := bus.Subscribe(nil, "", "")
			defer unsub()
			for j := 0; j < 20; j++ {
				select {
				case <-ch:
				default:
				}
			}
		}()
	}
	for i := 0; i < 50; i++ {
		bus.Publish(TopicMonitor, i)
	}
	wg.Wait()
	if bus.SubscriberCount() != 0 {
		t.Fatalf("leaked subscribers: %d", bus.SubscriberCount())
	}
}
