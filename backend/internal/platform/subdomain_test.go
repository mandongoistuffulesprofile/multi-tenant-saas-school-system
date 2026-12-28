package platform

import (
	"strings"
	"testing"
)

func TestValidateSubdomain(t *testing.T) {
	valid := []string{"abc", "mandongoi", "kitui-central", "school-2026", "a1b"}
	for _, s := range valid {
		if msg := validateSubdomain(s); msg != "" {
			t.Errorf("validateSubdomain(%q) = %q, want valid", s, msg)
		}
	}

	invalid := []string{
		"",
		"ab",
		strings.Repeat("a", 31),
		"-abc",
		"abc-",
		"Abc",
		"abc_def",
		"abc.def",
		"www",
		"app",
		"api",
		"admin",
		"platform",
		"static",
		"platform-ops",
	}
	for _, s := range invalid {
		if msg := validateSubdomain(s); msg == "" {
			t.Errorf("validateSubdomain(%q) = valid, want an error", s)
		}
	}
}
