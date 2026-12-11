package monitor

import (
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"palpanel/internal/appconfig"
	"palpanel/internal/db"
	"palpanel/internal/docker"
	"palpanel/internal/events"
	"palpanel/internal/palrest"
	"palpanel/internal/server"
)

func TestMonitorPublishesStatusChangesAndAlertTransitions(t *testing.T) {
	store, err := db.Open(filepath.Join(t.TempDir(), "monitor.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	m := New(appconfig.Config{}, store, &restartTrackingServer{}, palrest.Client{})
	bus := events.NewBus()
	m.SetEventBus(bus, nil)
	statusEvents, stopStatus := bus.Subscribe([]string{events.TopicServerStatus}, "", "")
	defer stopStatus()
	stopped := server.Status{RuntimeMode: "test", Container: docker.ContainerStatus{Status: "stopped"}}
	m.observeServerStatus(stopped, nil)
	m.observeServerStatus(stopped, nil)
	running := stopped
	running.Container.Status = "running"
	m.observeServerStatus(running, nil)
	for _, want := range []string{"stopped", "running"} {
		select {
		case event := <-statusEvents:
			if got := event.Payload.(serverStatusEvent).Container.Status; got != want {
				t.Fatalf("server status = %q, want %q", got, want)
			}
		default:
			t.Fatalf("missing server status event for %q", want)
		}
	}
	select {
	case event := <-statusEvents:
		t.Fatalf("unexpected duplicate server status event: %#v", event)
	default:
	}

	alertEvents, stopAlerts := bus.Subscribe([]string{events.TopicAlerts}, "", "")
	defer stopAlerts()
	reason := db.MonitorRiskReason{Code: "oom_killed", Message: "OOM", Severity: "critical"}
	for _, reasons := range [][]db.MonitorRiskReason{{reason}, {reason}, nil, nil, nil} {
		if err := m.processRiskAlerts(t.Context(), reasons); err != nil {
			t.Fatal(err)
		}
	}
	var alertID string
	for _, want := range []string{"open", "resolved"} {
		select {
		case event := <-alertEvents:
			alert := event.Payload.(db.Alert)
			if alert.Status != want || alert.ID == "" || alertID != "" && alertID != alert.ID {
				t.Fatalf("monitor alert = %#v, want %q in the same round", alert, want)
			}
			alertID = alert.ID
		default:
			t.Fatalf("missing monitor alert event for %q", want)
		}
	}
	select {
	case event := <-alertEvents:
		t.Fatalf("unexpected duplicate alert event: %#v", event)
	default:
	}

	rest := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte("{}"))
	}))
	defer rest.Close()
	m.palrest = palrest.New(rest.URL, "", "")
	samples, stopSamples := bus.Subscribe([]string{events.TopicMonitor}, "", "")
	defer stopSamples()
	sample, err := m.Sample(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	select {
	case event := <-samples:
		got := event.Payload.(Snapshot).Sample
		if got.ID != sample.ID || got.InstanceID != db.DefaultInstanceID {
			t.Fatalf("unexpected monitor sample event: %#v", event)
		}
	default:
		t.Fatal("missing monitor sample event")
	}
}
