package mods

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"palpanel/internal/db"
)

func TestConfigurationUniversalDiscovery(t *testing.T) {
	manager, store, root := newConfigurationTestManager(t)
	workshop := manager.cfg.WorkshopModsDir()
	imported := filepath.Join(workshop, "nexus_example")
	writeConfigurationTestFile(t, filepath.Join(imported, "Config", "Settings.JSONC"), "{\n// Hint\n\"flag\": true,\n}\n")
	for _, name := range []string{"Main.lua", "info.json", "InstallManifest.json", "palmodsettings.ini", "enabled.txt", "notes.txt", "other.lua", "settings.sample.json"} {
		writeConfigurationTestFile(t, filepath.Join(imported, name), "{}")
	}
	writeConfigurationTestFile(t, filepath.Join(imported, "looks-text.ini"), "\x01\x02\x03")
	writeConfigurationTestFile(t, filepath.Join(imported, "nonutf8.toml"), "\xff")
	writeConfigurationTestFile(t, filepath.Join(imported, "large.yaml"), strings.Repeat("x", int(MaxConfigFileBytes)+1))
	if err := store.UpsertMod(t.Context(), db.Mod{ID: "nexus_example", Name: "Nexus Example", Path: imported, Source: "import", Enabled: true}); err != nil {
		t.Fatal(err)
	}
	// A traversal-free, but unowned DB path must not make runtime files editable.
	unrelated := filepath.Join(root, "server", "Unrelated")
	writeConfigurationTestFile(t, filepath.Join(unrelated, "settings.ini"), "rate=3")
	if err := store.UpsertMod(t.Context(), db.Mod{ID: "Unrelated", Name: "Unrelated", Path: unrelated}); err != nil {
		t.Fatal(err)
	}
	writeConfigurationTestFile(t, filepath.Join(workshop, "123456789", "data.utoc"), "asset")
	writeConfigurationTestFile(t, filepath.Join(workshop, ".palpanel-imports", "upload", "settings.json"), "{}")
	writeConfigurationTestFile(t, filepath.Join(manager.cfg.Win64Dir(), "ue4ss", "Mods", "Other", "Scripts", "options.lua"), "return { Enabled = true }\n")
	writeConfigurationTestFile(t, filepath.Join(manager.cfg.Win64Dir(), "PalSchema", "mods", "Other", "settings.toml"), "enabled = true\n")
	writeConfigurationTestFile(t, filepath.Join(manager.cfg.Win64Dir(), "ue4ss", "Mods", "PalZones", "config.json"), "{}")

	adapters, err := manager.ListConfigurations(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	if len(adapters) != 13 || adapters[8].ID != "resource-sharing" {
		t.Fatalf("expected nine overlays then four unique installations; got %#v", adapters)
	}
	ids := make(map[string]bool)
	for _, adapter := range adapters[9:] {
		if !strings.HasPrefix(adapter.ID, "mod:") || ids[adapter.ID] || !adapter.Installed {
			t.Fatalf("bad discovered adapter: %#v", adapter)
		}
		ids[adapter.ID] = true
		switch adapter.Name {
		case "Nexus Example":
			if adapter.Status != ConfigurationStatusReady ||
				len(adapter.Files) != 1 || adapter.Files[0].Extension != ".jsonc" {
				t.Fatalf("imported adapter = %#v", adapter)
			}
			doc, err := manager.GetConfiguration(t.Context(), adapter.ID, adapter.Files[0].ID)
			if err != nil || doc.Format != "jsonc" || len(doc.Fields) != 1 || doc.Fields[0].Description != "Hint" {
				t.Fatalf("JSONC document = %#v, err = %v", doc, err)
			}
		case "123456789":
			if adapter.Status != ConfigurationStatusNotConfigured || !strings.Contains(adapter.StatusDetail, "Pure Pak asset mod") {
				t.Fatalf("asset adapter = %#v", adapter)
			}
		case "Other":
			if adapter.Status != ConfigurationStatusReady || len(adapter.Files) != 1 {
				t.Fatalf("native adapter = %#v", adapter)
			}
		default:
			t.Fatalf("unexpected discovered adapter: %#v", adapter)
		}
	}
	second, err := manager.ListConfigurations(t.Context())
	if err != nil || !slices.EqualFunc(adapters, second, func(a, b ConfigurationAdapter) bool { return a.ID == b.ID }) {
		t.Fatalf("adapter identities/order changed: %#v, %v", second, err)
	}
}

func TestConfigurationUniversalIdentitySurvivesMetadataChanges(t *testing.T) {
	manager, store, _ := newConfigurationTestManager(t)
	first := db.Mod{ID: "a-b", Name: "a-b", Path: filepath.Join(manager.cfg.WorkshopModsDir(), "a-b")}
	second := db.Mod{ID: "a.b", Name: "a.b", Path: filepath.Join(manager.cfg.WorkshopModsDir(), "a.b")}
	const original = `{"value":0}`
	for _, record := range []db.Mod{first, second} {
		writeConfigurationTestFile(t, filepath.Join(record.Path, "config.json"), original)
		if err := store.UpsertMod(t.Context(), record); err != nil {
			t.Fatal(err)
		}
	}
	findByName := func(name string) ConfigurationAdapter {
		t.Helper()
		adapters, err := manager.ListConfigurations(t.Context())
		if err != nil {
			t.Fatal(err)
		}
		for _, adapter := range adapters {
			if adapter.Name == name && len(adapter.Files) == 1 {
				return adapter
			}
		}
		t.Fatalf("missing adapter for %q", name)
		return ConfigurationAdapter{}
	}
	a, b := findByName(first.Name), findByName(second.Name)
	if a.ID == b.ID || a.Files[0].ID == b.Files[0].ID {
		t.Fatalf("installations share an identity: %q/%q and %q/%q", a.ID, a.Files[0].ID, b.ID, b.Files[0].ID)
	}
	const changed = `{"value":1}`
	if _, err := manager.WriteConfiguration(t.Context(), a.ID, a.Files[0].ID, ConfigWriteRequest{Content: changed, Revision: a.Files[0].Revision}); err != nil {
		t.Fatal(err)
	}
	if err := store.DeleteMod(t.Context(), first.ID); err != nil {
		t.Fatal(err)
	}
	for _, before := range []ConfigurationAdapter{a, b} {
		after := findByName(before.Name)
		if after.ID != before.ID || after.Files[0].ID != before.Files[0].ID {
			t.Errorf("%q shifted from %q/%q to %q/%q", before.Name, before.ID, before.Files[0].ID, after.ID, after.Files[0].ID)
		}
	}
	firstFile, err := manager.GetConfiguration(t.Context(), a.ID, a.Files[0].ID)
	if err != nil || firstFile.Content != changed {
		t.Fatalf("original adapter no longer targets the edited installation: %#v, %v", firstFile, err)
	}
	if backups, err := manager.ListConfigurationBackups(t.Context(), a.ID, a.Files[0].ID); err != nil || len(backups) != 1 {
		t.Fatalf("original installation lost its backup: %#v, %v", backups, err)
	}
	if backups, err := manager.ListConfigurationBackups(t.Context(), b.ID, b.Files[0].ID); err != nil || len(backups) != 0 {
		t.Fatalf("other installation did not retain its own backup scope: %#v, %v", backups, err)
	}

	// Importing a different server directory must not rebind an open editor
	// even when the new server has the same Workshop directory structure.
	otherServer := manager
	otherServer.cfg.ServerDir = filepath.Join(filepath.Dir(manager.cfg.ServerDirectory()), "other-server")
	writeConfigurationTestFile(t, filepath.Join(otherServer.cfg.WorkshopModsDir(), first.ID, "config.json"), original)
	if _, err := otherServer.GetConfiguration(t.Context(), a.ID, a.Files[0].ID); configurationErrorCode(err) != "configuration_adapter_not_found" {
		t.Fatalf("stale adapter resolved against a different server: %v", err)
	}
}

func TestConfigurationUniversalLoosePakUsesAssetOnlyAdapters(t *testing.T) {
	manager, _, root := newConfigurationTestManager(t)
	paks := filepath.Join(root, "server", "Pal", "Content", "Paks")
	for _, path := range []string{"~mods/First.pak", "~mods/FIRST.utoc", "~mods/First.ucas", "~mods/Second.pak.disabled", "LogicMods/First.pak"} {
		writeConfigurationTestFile(t, filepath.Join(paks, filepath.FromSlash(path)), "asset")
	}
	writeConfigurationTestFile(t, filepath.Join(paks, "~mods", "private.default.json"), `{"shared":true}`)
	adapters, err := manager.ListConfigurations(t.Context())
	if err != nil || len(adapters) != 12 {
		t.Fatalf("expected three distinct loose installations: %#v, %v", adapters, err)
	}
	ids := make(map[string]bool)
	for _, adapter := range adapters[9:] {
		if ids[adapter.ID] || !adapter.Installed || adapter.Status != ConfigurationStatusNotConfigured ||
			adapter.StatusDetail != pakConfigStatus || len(adapter.Files) != 0 || len(adapter.Actions) != 0 ||
			(adapter.Name == "Second") == adapter.Enabled {
			t.Fatalf("invalid asset adapter: %#v", adapter)
		}
		ids[adapter.ID] = true
		if _, err := manager.GetConfiguration(t.Context(), adapter.ID, ""); configurationErrorCode(err) != "configuration_unavailable" {
			t.Fatalf("read from shared Pak directory: %v", err)
		}
		if _, err := manager.RunConfigurationAction(t.Context(), adapter.ID, ConfigurationActionRequest{Action: "initialize"}); configurationErrorCode(err) != "configuration_unavailable" {
			t.Fatalf("initialization from shared Pak directory: %v", err)
		}
	}
}

func TestConfigurationPalSchemaJSONCInManualWorkshopInstall(t *testing.T) {
	manager, _, _ := newConfigurationTestManager(t)
	root := filepath.Join(manager.cfg.WorkshopModsDir(), palSchemaWorkshopID)
	const source = "{\n  // Feature switch\n  \"enabled\": true,\n}\n"
	writeConfigurationTestFile(t, filepath.Join(root, "settings.JSONC"), source)
	adapters, err := manager.ListConfigurations(t.Context())
	if err != nil || len(adapters) != 9 {
		t.Fatalf("expected the nine overlays and no duplicate: %#v, %v", adapters, err)
	}
	adapter := adapters[2]
	if adapter.ID != "palschema" || len(adapter.Files) != 1 {
		t.Fatalf("missing PalSchema JSONC file: %#v", adapter)
	}
	file := adapter.Files[0]
	document, err := manager.GetConfiguration(t.Context(), adapter.ID, file.ID)
	if err != nil || document.Content != source || len(document.Fields) != 1 || document.Fields[0].Description != "Feature switch" {
		t.Fatalf("JSONC document = %#v, %v", document, err)
	}
}

func TestConfigurationUniversalInitializeAndRestore(t *testing.T) {
	manager, _, _ := newConfigurationTestManager(t)
	root := filepath.Join(manager.cfg.Win64Dir(), "PalSchema", "mods", "Templated")
	original := "{\r\n  /* author's comment */\r\n  \"rate\": 2,\r\n  \"unknown\": [{\"new\": false},],\r\n}\r\n"
	writeConfigurationTestFile(t, filepath.Join(root, "nested", "Settings.default.jsonc"), original)
	adapters, err := manager.ListConfigurations(t.Context())
	if err != nil || len(adapters) != 10 {
		t.Fatalf("list = %#v, err = %v", adapters, err)
	}
	adapter := adapters[9]
	if adapter.Status != ConfigurationStatusNotConfigured || len(adapter.Files) != 0 || len(adapter.Actions) != 1 ||
		adapter.Actions[0].ID != ConfigurationActionInitialize || !adapter.Actions[0].Available {
		t.Fatalf("before initialize = %#v", adapter)
	}
	result, err := manager.RunConfigurationAction(t.Context(), adapter.ID, ConfigurationActionRequest{Action: "initialize"})
	if err != nil || result.Document == nil || result.Document.Content != original ||
		result.Document.File.Path != "nested/Settings.jsonc" || result.Adapter.Status != ConfigurationStatusReady ||
		!result.RestartRequired {
		t.Fatalf("initialize = %#v, err = %v", result, err)
	}
	changed := strings.Replace(original, "\"rate\": 2", "\"rate\": 50", 1)
	fileID := result.Document.File.ID
	revision := result.Document.File.Revision
	if _, err := manager.WriteConfiguration(t.Context(), adapter.ID, fileID, ConfigWriteRequest{Content: "{,}", Revision: revision}); configurationErrorCode(err) != "configuration_parse_failed" {
		t.Fatalf("invalid JSONC error = %v", err)
	}
	written, err := manager.WriteConfiguration(t.Context(), adapter.ID, fileID, ConfigWriteRequest{Content: changed, Revision: revision})
	if err != nil || written.Content != changed {
		t.Fatalf("write = %#v, err = %v", written, err)
	}
	if _, err := manager.WriteConfiguration(t.Context(), adapter.ID, fileID, ConfigWriteRequest{Content: original, Revision: revision}); configurationErrorCode(err) != "configuration_revision_conflict" {
		t.Fatalf("stale write error = %v", err)
	}
	if _, err := manager.RunConfigurationAction(t.Context(), adapter.ID, ConfigurationActionRequest{Action: "initialize"}); configurationErrorCode(err) != "configuration_already_initialized" {
		t.Fatalf("repeat initialize error = %v", err)
	}
	after, err := os.ReadFile(filepath.Join(root, "nested", "Settings.jsonc"))
	if err != nil || string(after) != changed {
		t.Fatalf("repeat initialize changed live file: %q, %v", after, err)
	}
	backups, err := manager.ListConfigurationBackups(t.Context(), adapter.ID, fileID)
	if err != nil || len(backups) != 1 || backups[0].Revision != revision {
		t.Fatalf("backups = %#v, %v", backups, err)
	}
	restored, err := manager.RestoreConfigurationBackup(t.Context(), adapter.ID, fileID, backups[0].ID, written.File.Revision)
	if err != nil || restored.Content != original || restored.File.Revision != revision {
		t.Fatalf("restore = %#v, %v", restored, err)
	}
}

func TestConfigurationJSONCSyntax(t *testing.T) {
	for _, source := range []string{
		"// initial\r\n{\"text\":\"/* // */ 🐾\", \"arr\":[true, null, /* comment */],}\n",
		"\xef\xbb\xbf{/* leading */\n\"foo\": \",]\", // comment\n\"obj\": {\"nested\":1,},}",
	} {
		if err := validateTextContent(".jsonc", []byte(source)); err != nil {
			t.Fatalf("valid JSONC rejected %q: %v", source, err)
		}
		if err := validateTextContent(".json", []byte(source)); err == nil {
			t.Fatalf("strict JSON accepted %q", source)
		}
	}
	for _, source := range []string{
		"{,}", "[,]", "[1,,]", "{\"k\":,}", "{\"k\":1, /* unclosed", "[tr/**/ue]", "[] {}", "{\"a\":[1,}",
	} {
		if err := validateTextContent(".jsonc", []byte(source)); configurationErrorCode(err) != "configuration_parse_failed" {
			t.Fatalf("invalid JSONC accepted %q: %v", source, err)
		}
	}
}

func TestConfigurationUniversalLuaSafety(t *testing.T) {
	manager, _, _ := newConfigurationTestManager(t)
	root := filepath.Join(manager.cfg.Win64Dir(), "ue4ss", "Mods", "Lua Options")
	safe := "local options = {\r\n  -- Set the display label\r\n  label = \"Alpha -- Beta\",\r\n  enabled = false,\r\n}\r\nreturn options\r\n"
	unsafe := "local options = { enabled = false }\noptions.enabled = require('settings').enabled\nreturn options\n"
	writeConfigurationTestFile(t, filepath.Join(root, "config.lua"), safe)
	writeConfigurationTestFile(t, filepath.Join(root, "options.lua"), unsafe)
	adapters, err := manager.ListConfigurations(t.Context())
	if err != nil || len(adapters) != 10 || len(adapters[9].Files) != 2 {
		t.Fatalf("list = %#v, err = %v", adapters, err)
	}
	adapter := adapters[9]
	for _, file := range adapter.Files {
		document, err := manager.GetConfiguration(t.Context(), adapter.ID, file.ID)
		if err != nil {
			t.Fatal(err)
		}
		if file.Name == "options.lua" {
			if !file.Executable || len(document.Fields) != 0 {
				t.Fatalf("executable should have only raw edit: %#v", document)
			}
			continue
		}
		if file.Executable || len(document.Fields) != 2 || document.Fields[0].Description != "Set the display label" {
			t.Fatalf("safe Lua fields = %#v", document)
		}
		if _, err := manager.WriteConfiguration(t.Context(), adapter.ID, file.ID, ConfigWriteRequest{Content: unsafe, Revision: file.Revision}); configurationErrorCode(err) != "executable_confirmation_required" {
			t.Fatalf("unsafe replacement wrote without confirmation: %v", err)
		}
		written, err := manager.WriteConfiguration(t.Context(), adapter.ID, file.ID, ConfigWriteRequest{Content: unsafe, Revision: file.Revision, ConfirmExecutable: true})
		if err != nil || !written.File.Executable || len(written.Fields) != 0 {
			t.Fatalf("confirmed write = %#v, %v", written, err)
		}
	}
}

func TestConfigurationPreviewScalarSpans(t *testing.T) {
	tests := []struct {
		format, source, path, literal, replacement, description string
	}{
		{"json", "{\"label\":\"⚙️🐾\", \"nested\": {\"a.b\": true}, \"unknown\": [1, null]}", "nested[\"a.b\"]", "true", "false", ""},
		{"jsonc", "{\r\n  // First 🐾\r\n  /* Second\r\n   * third */\r\n  \"mode\": \"a // b\", // inline\r\n  \"arr\": [1, {\"flag\":false,},],\r\n}", "mode", "\"a // b\"", "\"🐾\"", "First 🐾\nSecond\nthird"},
		{"ini", "[First]\r\nspeed=7\r\n[Second] ; table\r\n; Deployment 🐾\r\n# Second note\r\nspeed : 1  ; keep\r\n", "Second.speed", "1", "123", "Deployment 🐾\nSecond note"},
		{"ini", "// Limit\nrate = 1 // author hint\n", "rate", "1", "2", "Limit"},
		{"cfg", "// Hint\nuri=http://example.invalid/a#b # trailing\n", "uri", "http://example.invalid/a#b", "localhost", "Hint"},
		{"cfg", "-- Label\nname='a -- b' -- author hint\n", "name", "'a -- b'", "\"new\"", "Label"},
		{"toml", "# header\r\n[general]\r\n# Hint 🐾\r\nmessage = 'test # 1' # keep\r\nnested = { flag=true, unknown=[1,2] }\r\n", "general.message", "'test # 1'", "\"another\"", "Hint 🐾"},
		{"toml", "[general]\n# hint\nnested = { flag=true, unknown=[1,2] }\n", "general.nested.flag", "true", "false", ""},
		{"yaml", "# header 🐾\r\nouter:\r\n  # Hint 🐾\r\n  名称: \"a # b\"  # trailing\r\n  flag: true\r\n  data: [5, {max: 2}, 6]\r\n  multiline: |\r\n    preserved\r\n", "outer.名称", "\"a # b\"", "\"updated\"", "Hint 🐾"},
		{"yml", "list:\n  - nested: {level: 0, hint: plain text}\n", "list[0].nested.level", "0", "20", ""},
		{"lua", "-- Pretty label\nlocal label = 'name -- value'\nlocal options = { tag = true, nested = { limit = -1.25e2, }, }\nreturn options\n", "label", "'name -- value'", "\"🐾\"", "Pretty label"},
	}
	for _, test := range tests {
		t.Run(test.format+"/"+test.path, func(t *testing.T) {
			fields, err := PreviewConfigurationFields(test.format, test.source)
			if err != nil {
				t.Fatal(err)
			}
			for _, field := range fields {
				if field.Path != test.path {
					continue
				}
				prefix, suffix, ok := strings.Cut(test.source, test.literal)
				if test.path == "list[0].nested.level" {
					prefix = strings.SplitN(test.source, "0", 2)[0]
				}
				if !ok || field.Start != utf16Size(prefix) || field.End != utf16Size(prefix+test.literal) {
					t.Fatalf("span = (%d, %d), want (%d, %d)", field.Start, field.End, utf16Size(prefix), utf16Size(prefix+test.literal))
				}
				if test.description != "" && field.Description != test.description {
					t.Fatalf("description = %q, want %q", field.Description, test.description)
				}
				if _, err := PreviewConfigurationFields(test.format, prefix+test.replacement+suffix); err != nil {
					t.Fatalf("replacement not valid: %v", err)
				}
				return
			}
			t.Fatalf("missing %q in %#v", test.path, fields)
		})
	}
}

func TestConfigurationPreviewRejectsExecutableLua(t *testing.T) {
	for _, draft := range []string{
		"local count = 1\nfunction f() end\n",
		"return { enabled = true, count = math.max(3, 5) }",
		"for i=1,10 do x=i end",
		"local config = {}; return require('config')",
		"return { count=true }; callback()",
		"local options = { limit = 10 } --[[ unterminated",
	} {
		if fields, err := PreviewConfigurationFields("lua", draft); err != nil || len(fields) != 0 {
			t.Fatalf("executable Lua accepted for form: %q = %#v, %v", draft, fields, err)
		}
	}
}
