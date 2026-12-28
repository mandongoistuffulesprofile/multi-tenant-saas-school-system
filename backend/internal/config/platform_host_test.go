package config

import "testing"

func TestPlatformDomainPrecedence(t *testing.T) {
	t.Setenv("PLATFORM_DOMAIN", "Termly.co.ke")
	t.Setenv("APP_BASE_URL", "https://app.example.org")
	t.Setenv("DOMAIN", "app.other.example")
	if got := PlatformDomain(); got != "termly.co.ke" {
		t.Fatalf("PlatformDomain with PLATFORM_DOMAIN = %q, want termly.co.ke", got)
	}

	t.Setenv("PLATFORM_DOMAIN", "")
	if got := PlatformDomain(); got != "example.org" {
		t.Fatalf("PlatformDomain from APP_BASE_URL = %q, want example.org", got)
	}

	t.Setenv("APP_BASE_URL", "")
	if got := PlatformDomain(); got != "other.example" {
		t.Fatalf("PlatformDomain from DOMAIN = %q, want other.example", got)
	}

	t.Setenv("DOMAIN", "")
	if got := PlatformDomain(); got != "" {
		t.Fatalf("PlatformDomain with nothing set = %q, want empty", got)
	}
}

func TestSchoolBaseURL(t *testing.T) {
	t.Setenv("PLATFORM_DOMAIN", "termly.co.ke")
	t.Setenv("APP_BASE_URL", "https://termly.co.ke")
	t.Setenv("DOMAIN", "")

	if got := SchoolBaseURL("mandongoi"); got != "https://mandongoi.termly.co.ke" {
		t.Fatalf("SchoolBaseURL(mandongoi) = %q", got)
	}
	if got := SchoolBaseURL("platform-ops"); got != "https://termly.co.ke" {
		t.Fatalf("SchoolBaseURL(platform-ops) = %q, want platform host", got)
	}
	if got := SchoolBaseURL(""); got != "https://termly.co.ke" {
		t.Fatalf("SchoolBaseURL(empty) = %q, want platform host", got)
	}
}
