package steamcmd

import (
	"errors"
	"strings"
	"testing"
)

func TestValidateAccountNameRejectsSteamCMDArgumentInjection(t *testing.T) {
	for _, value := range []string{"", "ab", "user name", "user+quit", "+login", "-user", "user\n", " user", "ex\"ample", "user\x00", "用户", strings.Repeat("a", 65)} {
		if err := ValidateAccountName(value); !errors.Is(err, ErrInvalidAccountName) {
			t.Errorf("ValidateAccountName(%q) = %v", value, err)
		}
	}
	for _, value := range []string{"abc", "Fixture_User_123", "legacy.name-1@example.com", "_fixture_", strings.Repeat("a", 64)} {
		if err := ValidateAccountName(value); err != nil {
			t.Errorf("ValidateAccountName(%q) = %v", value, err)
		}
	}
}

func TestWorkshopLoginClassifiesRateLimitAndOwnership(t *testing.T) {
	for _, tc := range []struct {
		output string
		want   error
	}{
		{"FAILED (Rate Limit Exceeded)", ErrSteamRateLimited},
		{"Unable to login to Steam3: RateLimitExceeded", ErrSteamRateLimited},
		{"Logged in OK\nERROR! Failed to install app '1623730' (No subscription)", ErrSteamOwnershipRequired},
	} {
		if got := explicitLoginFailure([]byte(tc.output)); !errors.Is(got, tc.want) {
			t.Errorf("explicitLoginFailure(%q) = %v, want %v", tc.output, got, tc.want)
		}
	}
}
