package selfupdate

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestReleaseCheckRevalidatesCachedRelease(t *testing.T) {
	calls := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if calls == 2 {
			if got := r.Header.Get("If-None-Match"); got != `"release-v2"` {
				t.Errorf("If-None-Match = %q", got)
			}
			w.WriteHeader(http.StatusNotModified)
			return
		}
		w.Header().Set("ETag", `"release-v2"`)
		_, _ = fmt.Fprint(w, `{"tag_name":"v2.0.0","body":"New version","assets":[{"name":"palpanel_v2.0.0_linux_amd64.tar.gz","state":"uploaded"},{"name":"SHA256SUMS","state":"uploaded"}]}`)
	}))
	defer server.Close()

	service := New("v1.4.0", "", nil)
	service.latestURL = server.URL
	service.platform = "linux"
	for i := 0; i < 2; i++ {
		result, err := service.Check(context.Background(), "")
		if err != nil || !result.AssetAvailable || !result.UpdateAvailable || result.LatestTag != "v2.0.0" || result.ReleaseNotes != "New version" {
			t.Fatalf("check = %+v, %v", result, err)
		}
	}
}

func TestRejectUnexpectedMirrorAndArguments(t *testing.T) {
	service := New("v1.4.0", "", nil)
	service.allowedMirror = "https://ghfast.top"
	for _, invalid := range []string{"http://ghfast.top", "https://ghfast.top.example", "https://ghfast.top/?q", "https://ghfast.top@localhost", "https://127.0.0.1"} {
		if _, err := service.mirror(invalid); err == nil {
			t.Errorf("accepted mirror %q", invalid)
		}
	}
	if got, err := service.mirror("https://ghfast.top/"); err != nil || got != "https://ghfast.top" {
		t.Fatalf("approved mirror = %q, %v", got, err)
	}
	for _, version := range []string{"--rollback", "v2.0.0;echo ok", "v2.0.0\n", "v2.0.0/../../"} {
		if _, err := service.Apply(context.Background(), ApplyRequest{Version: version}, nil); err != ErrInput {
			t.Errorf("accepted unsafe version %q: %v", version, err)
		}
	}
	if _, err := service.Apply(context.Background(), ApplyRequest{Version: "v2.0.0", Rollback: true}, nil); err != ErrInput {
		t.Errorf("accepted version with rollback: %v", err)
	}
}

func TestUpgradeVersionComparison(t *testing.T) {
	for _, tc := range []struct {
		installed, latest string
		want              bool
	}{
		{"v2.10.0", "2.9.0", false}, {"v2.9.0", "2.10.0", true},
		{"v2.0.0-rc.1", "v2.0.0", true}, {"v2.0.0", "2.0.0", false},
		{"dev", "2.0.0", false},
	} {
		if got := newer(tc.installed, tc.latest); got != tc.want {
			t.Errorf("newer(%q, %q) = %v", tc.installed, tc.latest, got)
		}
	}
}
