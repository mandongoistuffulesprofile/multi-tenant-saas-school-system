package auth

import (
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestSchoolCodeFromHost(t *testing.T) {
	t.Setenv("PLATFORM_DOMAIN", "termly.co.ke")

	cases := []struct {
		host string
		want string
	}{
		{"mandongoi.termly.co.ke", "mandongoi"},
		{"Kitui-Central.Termly.co.ke:443", "kitui-central"},
		{"app.termly.co.ke", ""},
		{"www.termly.co.ke", ""},
		{"api.termly.co.ke", ""},
		{"admin.termly.co.ke", ""},
		{"platform.termly.co.ke", ""},
		{"static.termly.co.ke", ""},
		{"termly.co.ke", ""},
		{"a.mandongoi.termly.co.ke", ""},
		{"mandongoi.other.example", ""},
		{"localhost", ""},
		{"127.0.0.1:8080", ""},
		{"", ""},
	}
	for _, tc := range cases {
		if got := schoolCodeFromHost(tc.host); got != tc.want {
			t.Errorf("schoolCodeFromHost(%q) = %q, want %q", tc.host, got, tc.want)
		}
	}
}

func TestSchoolCodeFromHostWithoutPlatformDomain(t *testing.T) {
	t.Setenv("PLATFORM_DOMAIN", "")
	if got := schoolCodeFromHost("mandongoi.termly.co.ke"); got != "" {
		t.Fatalf("schoolCodeFromHost with no platform domain = %q, want empty", got)
	}
}

func TestRequestSchoolCodeUsesForwardedHostFromWorker(t *testing.T) {
	t.Setenv("PLATFORM_DOMAIN", "termly.co.ke")
	gin.SetMode(gin.TestMode)

	cases := []struct {
		forwarded string
		want      string
	}{
		{"Kitui-Central.termly.co.ke", "kitui-central"},
		{"mandongoi.termly.co.ke, proxy.internal", "mandongoi"},
		{"api.termly.co.ke", ""},
		{"termly.co.ke", ""},
		{"", ""},
	}
	for _, tc := range cases {
		req := httptest.NewRequest("POST", "https://api.termly.co.ke/api/v1/auth/login", nil)
		req.Host = "api.termly.co.ke"
		if tc.forwarded != "" {
			req.Header.Set("X-Forwarded-Host", tc.forwarded)
		}
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = req
		if got := requestSchoolCode(c); got != tc.want {
			t.Errorf("requestSchoolCode(X-Forwarded-Host=%q) = %q, want %q", tc.forwarded, got, tc.want)
		}
	}
}

func TestFilterMembershipsForHost(t *testing.T) {
	list := []Membership{
		{TenantID: "t1", Subdomain: "mandongoi", SchoolName: "Mandongoi"},
		{TenantID: "t2", Subdomain: "kitui-central", SchoolName: "Kitui Central"},
	}

	got := filterMembershipsForHost(list, "mandongoi")
	if len(got) != 1 || got[0].TenantID != "t1" {
		t.Fatalf("filtered = %+v, want only t1", got)
	}
	if all := filterMembershipsForHost(list, ""); len(all) != 2 {
		t.Fatalf("unfiltered len = %d, want 2", len(all))
	}
	if none := filterMembershipsForHost(list, "unknown"); len(none) != 0 {
		t.Fatalf("unknown host len = %d, want 0", len(none))
	}
}
