package pallocalize

import (
	"os"
	"path/filepath"
	"testing"
)

func TestLoadOverlayMergesAndResets(t *testing.T) {
	t.Cleanup(ResetOverlay)
	baseStats := Stats()
	if baseStats.OverlayActive {
		t.Fatalf("expected clean baseline without overlay")
	}
	dir := t.TempDir()
	write := func(name, content string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(dir, name), []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	write("manifest.json", `{"version":"1.1.0-test"}`)
	write("catalog.zh-CN.json", `{"items":{"V11_TestItem":"测试新物品"},"item_icons":{"V11_TestItem":"v11_testitem"},"passives":{"V11_Passive":"测试新词条"}}`)
	write("pals.zh-CN.json", `[{"id":"V11_NewPal","name":"测试新帕鲁"}]`)
	write("technologies.zh-CN.json", `[{"id":"V11_Tech","name":"测试新科技","level":65,"category":"建筑","boss":false}]`)

	if err := LoadOverlay(dir); err != nil {
		t.Fatalf("LoadOverlay failed: %v", err)
	}
	after := Stats()
	if !after.OverlayActive || after.OverlayVersion != "1.1.0-test" {
		t.Fatalf("unexpected overlay stats: %+v", after)
	}
	if after.Pals != baseStats.Pals+1 || after.Items != baseStats.Items+1 || after.Passives != baseStats.Passives+1 || after.Technologies != baseStats.Technologies+1 {
		t.Fatalf("expected +1 across catalogs, before=%+v after=%+v", baseStats, after)
	}
	if got := PalName("V11_NewPal"); got != "测试新帕鲁" {
		t.Fatalf("PalName = %q", got)
	}
	if got := ItemName("V11_TestItem"); got != "测试新物品" {
		t.Fatalf("ItemName = %q", got)
	}
	if got := PassiveName("V11_Passive"); got != "测试新词条" {
		t.Fatalf("PassiveName = %q", got)
	}
	if items := SearchItems("V11_TestItem", 10); len(items) != 1 || items[0].Icon != "v11_testitem" {
		t.Fatalf("SearchItems = %+v", items)
	}
	ResetOverlay()
	if got := Stats(); got.OverlayActive || got.Pals != baseStats.Pals {
		t.Fatalf("ResetOverlay did not restore baseline: %+v", got)
	}
}
