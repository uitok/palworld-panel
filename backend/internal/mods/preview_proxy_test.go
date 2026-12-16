package mods

import "testing"

func TestValidateWorkshopPreviewURL(t *testing.T) {
	valid := []string{
		"https://images.steamusercontent.com/ugc/123456/ABCDEF/",
		"https://steamuserimages-a.akamaihd.net/ugc/999/XYZ/",
		"https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/1623730/header.jpg",
	}
	for _, raw := range valid {
		if _, err := ValidateWorkshopPreviewURL(raw); err != nil {
			t.Errorf("expected %q to be valid, got %v", raw, err)
		}
	}

	invalid := []string{
		"",
		"http://images.steamusercontent.com/ugc/123/",
		"https://evil.example.com/a.png",
		"https://images.steamusercontent.com:8443/ugc/123/",
		"https://user:pass@images.steamusercontent.com/ugc/123/",
		"https://127.0.0.1/secret.png",
	}
	for _, raw := range invalid {
		if _, err := ValidateWorkshopPreviewURL(raw); err == nil {
			t.Errorf("expected %q to be rejected", raw)
		}
	}
}
