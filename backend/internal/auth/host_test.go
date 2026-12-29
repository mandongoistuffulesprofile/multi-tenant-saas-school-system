package auth

import (
	"encoding/json"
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
		{"platform-ops.termly.co.ke", ""},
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
	t.Setenv("APP_BASE_URL", "")
	t.Setenv("DOMAIN", "")
	if got := schoolCodeFromHost("mandongoi.termly.co.ke"); got != "" {
		t.Fatalf("schoolCodeFromHost with no platform domain = %q, want empty", got)
	}
}

func TestSchoolCodeFromHostFallsBackToAppBaseURL(t *testing.T) {
	t.Setenv("PLATFORM_DOMAIN", "")
	t.Setenv("APP_BASE_URL", "https://termly.co.ke")
	t.Setenv("DOMAIN", "")
	if got := schoolCodeFromHost("mandongoi.termly.co.ke"); got != "mandongoi" {
		t.Fatalf("schoolCodeFromHost with APP_BASE_URL fallback = %q, want mandongoi", got)
	}
}

func TestIsPlatformHost(t *testing.T) {
	t.Setenv("PLATFORM_DOMAIN", "termly.co.ke")
	t.Setenv("APP_BASE_URL", "")
	t.Setenv("DOMAIN", "")

	for _, host := range []string{
		"termly.co.ke",
		"app.termly.co.ke",
		"www.termly.co.ke",
		"api.termly.co.ke",
		"admin.termly.co.ke:443",
		"platform.termly.co.ke",
		"static.termly.co.ke",
	} {
		if !isPlatformHost(host) {
			t.Errorf("isPlatformHost(%q) = false, want true", host)
		}
	}
	for _, host := range []string{
		"mandongoi.termly.co.ke",
		"a.mandongoi.termly.co.ke",
		"mandongoi.other.example",
		"localhost:8080",
		"",
	} {
		if isPlatformHost(host) {
			t.Errorf("isPlatformHost(%q) = true, want false", host)
		}
	}
}

func TestRespondSchoolAddress(t *testing.T) {
	t.Setenv("PLATFORM_DOMAIN", "termly.co.ke")
	t.Setenv("APP_BASE_URL", "https://termly.co.ke")
	t.Setenv("DOMAIN", "")
	gin.SetMode(gin.TestMode)

	one := []loginMembership{{TenantID: "mandongoi", SchoolName: "Mandongoi", Subdomain: "mandongoi", Role: "TEACHER"}}
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	respondSchoolAddress(c, one)
	if rec.Code != 403 {
		t.Fatalf("single school status = %d, want 403", rec.Code)
	}
	var body map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if body["code"] != "USE_SCHOOL_ADDRESS" {
		t.Fatalf("code = %v, want USE_SCHOOL_ADDRESS", body["code"])
	}
	if body["redirect_url"] != "https://mandongoi.termly.co.ke/login" {
		t.Fatalf("redirect_url = %v", body["redirect_url"])
	}

	many := append(one, loginMembership{TenantID: "kitui", SchoolName: "Kitui", Subdomain: "kitui"})
	rec2 := httptest.NewRecorder()
	c2, _ := gin.CreateTestContext(rec2)
	respondSchoolAddress(c2, many)
	body = nil
	if err := json.Unmarshal(rec2.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if _, ok := body["redirect_url"]; ok {
		t.Fatal("multi-school response must list schools, not redirect to one")
	}
	schools, _ := body["schools"].([]any)
	if len(schools) != 2 {
		t.Fatalf("schools len = %d, want 2", len(schools))
	}
}

func TestIsPlatformTenant(t *testing.T) {
	if !isPlatformTenant("platform-ops", nil) {
		t.Fatal("platform-ops must allow a platform session")
	}
	if !isPlatformTenant("mandongoi", []string{"SCHOOL_ADMIN", "SAAS_ADMIN"}) {
		t.Fatal("SAAS_ADMIN must allow a platform session")
	}
	if isPlatformTenant("mandongoi", []string{"SCHOOL_ADMIN", "TEACHER"}) {
		t.Fatal("school roles must not allow a platform session")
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
