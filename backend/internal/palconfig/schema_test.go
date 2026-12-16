package palconfig

import (
	"os"
	"path/filepath"
	"regexp"
	"testing"
)

func TestSchemaContainsOfficialEggField(t *testing.T) {
	found := false
	for _, field := range Schema() {
		if field.Key == "PalEggDefaultHatchingTime" {
			found = true
		}
		if field.Key == "EggHatchTime" {
			t.Fatal("schema must not expose obsolete EggHatchTime")
		}
	}
	if !found {
		t.Fatal("missing PalEggDefaultHatchingTime")
	}
}

func TestSchemaIncludesLocalizedPresentationMetadata(t *testing.T) {
	fields := schemaByKey()

	serverName := fields["ServerName"]
	if serverName.Label != "服务器名称" {
		t.Fatalf("ServerName label = %q", serverName.Label)
	}
	if serverName.Description == "" || serverName.Description == "Server name" {
		t.Fatalf("ServerName description was not localized: %q", serverName.Description)
	}

	deathPenalty := fields["DeathPenalty"]
	if deathPenalty.EnumLabels["All"] != "全部掉落（物品、装备和队伍帕鲁）" {
		t.Fatalf("DeathPenalty enum label for All = %q", deathPenalty.EnumLabels["All"])
	}

	for _, field := range Schema() {
		if field.Label == "" {
			t.Fatalf("field %s is missing localized label", field.Key)
		}
	}
}

func TestValidateWarnsRESTWithoutAdminPassword(t *testing.T) {
	issues := Validate(Settings{"RESTAPIEnabled": "True"})
	found := false
	for _, issue := range issues {
		if issue.Field == "AdminPassword" && issue.Severity == "warning" && contains(issue.Message, "管理员密码") {
			found = true
		}
	}
	if !found {
		t.Fatalf("expected AdminPassword warning: %#v", issues)
	}
}

func TestValidateAcceptsWholeNumberFloatForIntFields(t *testing.T) {
	issues := Validate(Settings{"ServerReplicatePawnCullDistance": "15000.000000"})
	for _, issue := range issues {
		if issue.Field == "ServerReplicatePawnCullDistance" && issue.Severity == "error" {
			t.Fatalf("expected whole-number float to be accepted for int field: %#v", issues)
		}
	}
}

func TestValidateRejectsFractionalFloatForIntFields(t *testing.T) {
	issues := Validate(Settings{"ServerReplicatePawnCullDistance": "15000.5"})
	for _, issue := range issues {
		if issue.Field == "ServerReplicatePawnCullDistance" && issue.Severity == "error" {
			return
		}
	}
	t.Fatalf("expected fractional float to be rejected for int field: %#v", issues)
}

func TestValidateRejectsNonFiniteNumbersAndIntOverflow(t *testing.T) {
	for _, test := range []struct {
		field string
		value string
	}{
		{field: "DayTimeSpeedRate", value: "NaN"},
		{field: "DayTimeSpeedRate", value: "+Inf"},
		{field: "ServerPlayerMaxNum", value: "NaN"},
		{field: "ServerPlayerMaxNum", value: "9223372036854775808"},
		{field: "ServerPlayerMaxNum", value: "1e100"},
	} {
		issues := Validate(Settings{test.field: test.value})
		if !hasIssue(issues, test.field, "error") {
			t.Errorf("%s=%q was accepted: %#v", test.field, test.value, issues)
		}
	}
}

func TestValidateReturnsLocalizedMessages(t *testing.T) {
	issues := Validate(Settings{
		"RCONEnabled":        "yes",
		"ServerPlayerMaxNum": "many",
		"DeathPenalty":       "Everything",
	})

	assertIssueMessage(t, issues, "RCONEnabled", "必须是 True 或 False")
	assertIssueMessage(t, issues, "ServerPlayerMaxNum", "必须是整数")
	assertIssueMessage(t, issues, "DeathPenalty", "必须是以下值之一：None, Item, ItemAndEquipment, All")
}

func TestCrossplayPlatformsUsesStructuredListSchema(t *testing.T) {
	for _, field := range Schema() {
		if field.Key == "CrossplayPlatforms" {
			if field.Type != TypeList {
				t.Fatalf("CrossplayPlatforms type = %q, want list", field.Type)
			}
			return
		}
	}
	t.Fatal("CrossplayPlatforms schema missing")
}

func TestValidateRejectsMalformedStructuredLists(t *testing.T) {
	for _, value := range []string{
		"(Steam,)",
		"(Steam",
		"Steam,Xbox",
		"(Steam),ServerPassword=bad",
		`("unterminated)`,
		"((Steam))",
	} {
		issues := Validate(Settings{"CrossplayPlatforms": value})
		if !hasIssue(issues, "CrossplayPlatforms", "error") {
			t.Errorf("CrossplayPlatforms=%q was accepted: %#v", value, issues)
		}
	}
}

func hasIssue(issues []ValidationIssue, field, severity string) bool {
	for _, issue := range issues {
		if issue.Field == field && issue.Severity == severity {
			return true
		}
	}
	return false
}

func TestSchemaCoversOfficialOneDotZeroFields(t *testing.T) {
	fields := schemaByKey()
	for _, key := range []string{
		"BaseCampMaxNum",
		"BuildObjectDamageRate",
		"BuildObjectDeteriorationDamageRate",
		"CollectionObjectHpRate",
		"CollectionObjectRespawnSpeedRate",
		"EquipmentDurabilityDamageRate",
		"GuildPlayerMaxNum",
		"GuildRejoinCooldownMinutes",
		"ItemCorruptionMultiplier",
		"ItemWeightRate",
		"MonsterFarmActionSpeedRate",
		"PalAutoHPRegeneRate",
		"PalAutoHpRegeneRateInSleep",
		"PhysicsActiveDropItemMaxNum",
		"PlayerAutoHPRegeneRate",
		"PlayerAutoHpRegeneRateInSleep",
		"RespawnPenaltyDurationThreshold",
		"RespawnPenaltyTimeScale",
		"VoiceChatMaxVolumeDistance",
		"VoiceChatZeroVolumeDistance",
		"bCharacterRecreateInHardcore",
		"bEnableAimAssistPad",
		"bEnableBuildingPlayerUIdDisplay",
		"bEnableInvaderEnemy",
		"bEnableVoiceChat",
		"bInvisibleOtherGuildBaseCampAreaFX",
		"bIsRandomizerPalLevelRandom",
		"bPalLost",
	} {
		if _, ok := fields[key]; !ok {
			t.Errorf("schema is missing official 1.0.0 field %s", key)
		}
	}
	if _, ok := fields["AllowConnectPlatform"]; ok {
		t.Fatal("schema must exclude unavailable AllowConnectPlatform")
	}
}

func TestSchemaUsesUpdatedDedicatedServerDefaults(t *testing.T) {
	fields := schemaByKey()
	want := map[string]string{
		"PhysicsActiveDropItemMaxNum":     "-1",
		"MonsterFarmActionSpeedRate":      "1.0",
		"bEnableVoiceChat":                "False",
		"VoiceChatMaxVolumeDistance":      "3000.0",
		"VoiceChatZeroVolumeDistance":     "15000.0",
		"bEnableBuildingPlayerUIdDisplay": "False",
		"DeathPenalty":                    "Item",
		"PalEggDefaultHatchingTime":       "1.0",
	}
	for key, expected := range want {
		if fields[key].Default == nil || *fields[key].Default != expected {
			t.Errorf("%s default = %#v, want %q", key, fields[key].Default, expected)
		}
	}
}

func TestSchemaOnlyPublishesSupportedNumericRanges(t *testing.T) {
	fields := schemaByKey()
	if fields["ServerPlayerMaxNum"].Min != nil || fields["ServerPlayerMaxNum"].Max != nil {
		t.Fatal("ServerPlayerMaxNum must not publish an undocumented range")
	}
	if fields["BaseCampMaxNumInGuild"].Max == nil || *fields["BaseCampMaxNumInGuild"].Max != 10 {
		t.Fatal("BaseCampMaxNumInGuild must publish the official maximum of 10")
	}
	if fields["ServerReplicatePawnCullDistance"].Min == nil || *fields["ServerReplicatePawnCullDistance"].Min != 5000 {
		t.Fatal("ServerReplicatePawnCullDistance must publish the official minimum")
	}
}

func TestSerializeKeepsEnumAndListBare(t *testing.T) {
	got := Serialize(Settings{"DeathPenalty": "All", "DenyTechnologyList": `("GrapplingGun")`})
	if !contains(got, "DeathPenalty=All") {
		t.Fatalf("DeathPenalty should not be quoted: %s", got)
	}
	if !contains(got, `DenyTechnologyList=("GrapplingGun")`) {
		t.Fatalf("list should not be quoted: %s", got)
	}
}

func schemaByKey() map[string]FieldSchema {
	fields := map[string]FieldSchema{}
	for _, field := range Schema() {
		fields[field.Key] = field
	}
	return fields
}

func assertIssueMessage(t *testing.T, issues []ValidationIssue, field, message string) {
	t.Helper()
	for _, issue := range issues {
		if issue.Field == field && issue.Message == message {
			return
		}
	}
	t.Fatalf("expected %s issue %q, got %#v", field, message, issues)
}

func TestSchemaVersionOneDotOneAndNewOfficialFields(t *testing.T) {
	if SchemaVersion != "1.1.0" {
		t.Fatalf("SchemaVersion = %q, want 1.1.0", SchemaVersion)
	}
	schema := Schema()
	if len(schema) != 123 {
		t.Fatalf("len(Schema()) = %d, want 123", len(schema))
	}

	fields := schemaByKey()
	crossplay := fields["CrossplayPlatforms"]
	if crossplay.Default == nil || *crossplay.Default != "(Steam,Xbox,PS5,Mac,Epic)" {
		t.Fatalf("CrossplayPlatforms default = %#v, want (Steam,Xbox,PS5,Mac,Epic)", crossplay.Default)
	}
	if issues := Validate(Settings{"CrossplayPlatforms": "(Steam,Xbox,PS5,Mac,Epic)"}); len(issues) != 0 {
		t.Fatalf("CrossplayPlatforms with Epic should be valid, got %#v", issues)
	}
	if issues := Validate(Settings{"CrossplayPlatforms": "(Steam,UnknownConsole)"}); !hasIssue(issues, "CrossplayPlatforms", "error") {
		t.Fatalf("CrossplayPlatforms with unsupported platform should fail: %#v", issues)
	}

	wantV11Defaults := map[string]struct {
		typ FieldType
		def string
	}{
		"MaxProductionReservationNum":                 {typ: TypeInt, def: "9999"},
		"bAllowEnemyCampSpawnNearBaseCamp":            {typ: TypeBool, def: "False"},
		"BuildingNameDisplayCacheTTLSeconds":          {typ: TypeInt, def: "60"},
		"AutoTransferMasterCheckIntervalSeconds":      {typ: TypeFloat, def: "3600.0"},
		"AutoTransferMasterThresholdDays":             {typ: TypeInt, def: "14"},
		"MaxGuildsPerFrame":                           {typ: TypeInt, def: "10"},
		"FishingDifficultyRate":                       {typ: TypeFloat, def: "1.0"},
		"PlayerDataPalStorageUpdateCheckTickInterval": {typ: TypeFloat, def: "1.0"},
		"MaxBuildingLimitNumPerPlayer":                {typ: TypeInt, def: "0"},
		"EnablePredatorBossPal":                       {typ: TypeBool, def: "True"},
	}
	for key, expected := range wantV11Defaults {
		field, ok := fields[key]
		if !ok {
			t.Fatalf("missing v1.1 schema field %s", key)
		}
		if field.Type != expected.typ {
			t.Errorf("%s type = %q, want %q", key, field.Type, expected.typ)
		}
		if field.Default == nil || *field.Default != expected.def {
			t.Errorf("%s default = %#v, want %q", key, field.Default, expected.def)
		}
		if field.Label == "" || field.Label == key {
			t.Errorf("%s missing localized Chinese label, got %q", key, field.Label)
		}
	}

	if issues := Validate(Settings{
		"MaxProductionReservationNum":                 "9999",
		"bAllowEnemyCampSpawnNearBaseCamp":            "False",
		"BuildingNameDisplayCacheTTLSeconds":          "60",
		"AutoTransferMasterCheckIntervalSeconds":      "3600.000000",
		"AutoTransferMasterThresholdDays":             "14",
		"MaxGuildsPerFrame":                           "10",
		"FishingDifficultyRate":                       "1.000000",
		"PlayerDataPalStorageUpdateCheckTickInterval": "1.000000",
		"MaxBuildingLimitNumPerPlayer":                "0",
		"EnablePredatorBossPal":                       "True",
	}); len(issues) != 0 {
		t.Fatalf("official v1.1 defaults produced validation issues: %#v", issues)
	}

	if issues := Validate(Settings{"MaxGuildsPerFrame": "0"}); !hasIssue(issues, "MaxGuildsPerFrame", "error") {
		t.Fatalf("expected MaxGuildsPerFrame=0 to fail range validation: %#v", issues)
	}
}

func TestSchemaMatchesFrontendLocaleKeyCounts123(t *testing.T) {
	goFields := schemaByKey()
	if len(goFields) != 123 {
		t.Fatalf("Go Schema unique key count = %d, want 123", len(goFields))
	}

	keyPattern := regexp.MustCompile(`'palworldSchema\.([A-Za-z0-9_]+)\.(label|description)'\s*:`)
	for _, locale := range []string{"zh-CN", "en-US"} {
		localePath := filepath.Join("..", "..", "..", "frontend", "src", "i18n", "locales", locale, "palworldSchema.ts")
		raw, err := os.ReadFile(localePath)
		if err != nil {
			t.Fatalf("read %s: %v", localePath, err)
		}
		labels := map[string]bool{}
		descriptions := map[string]bool{}
		for _, match := range keyPattern.FindAllStringSubmatch(string(raw), -1) {
			fieldKey, kind := match[1], match[2]
			if kind == "label" {
				labels[fieldKey] = true
			} else {
				descriptions[fieldKey] = true
			}
		}
		if len(labels) != 123 || len(descriptions) != 123 {
			t.Fatalf("%s schema keys: labels=%d descriptions=%d, want 123 each", locale, len(labels), len(descriptions))
		}
		for key := range goFields {
			if !labels[key] || !descriptions[key] {
				t.Errorf("%s palworldSchema.ts missing label or description for %s", locale, key)
			}
		}
		for key := range labels {
			if _, ok := goFields[key]; !ok {
				t.Errorf("%s palworldSchema.ts contains extra key %s not in Go Schema", locale, key)
			}
		}
	}
}
