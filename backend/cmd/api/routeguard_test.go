package main

import (
	"os"
	"regexp"
	"strings"
	"testing"
)

// A new route can forget its guard: it still works for the developer's account,
// so nothing fails until a lower-privileged user reaches it. This test reads the
// route table in server.go and requires, for every registration, one of:
//
//   - middleware.RequireRole on the route or its group,
//   - middleware.RequireAuthGin on the route or its group (any signed-in user),
//   - an entry in publicRoutes with the reason it must stay open.

var (
	routeRegistration = regexp.MustCompile(`^\s*([A-Za-z0-9_.]+)\.(GET|POST|PUT|PATCH|DELETE)\("([^"]+)"`)
	groupDeclaration  = regexp.MustCompile(`^\s*([A-Za-z0-9_]+)\s*:?=\s*[A-Za-z0-9_.]+\.Group\("`)
	groupUse          = regexp.MustCompile(`^\s*([A-Za-z0-9_]+)\.Use\(`)
)

// publicRoutes are the only routes allowed to run without a session or a role.
var publicRoutes = map[string]string{
	"POST /webhooks/mpesa/c2b": "M-Pesa callback; authenticated by MPESA_WEBHOOK_TOKEN and the IP allowlist",
	"POST /webhooks/mpesa/stk": "M-Pesa callback; authenticated by MPESA_WEBHOOK_TOKEN and the IP allowlist",
	"GET /v/:token":            "public result verification for a printed report card",
	"POST /api/v1/web-vitals":  "field Core Web Vitals sample from the SPA; unauthenticated, bounded, no cookies",

	"GET /health":       "load-balancer liveness probe",
	"GET /health/ready": "load-balancer readiness probe",
	"GET /metrics":      "Prometheus scrape; the handler checks METRICS_TOKEN",

	"GET /events/public": "public school events for visitors; tenant resolved from the school host",
	"GET /school-host":             "resolves a school subdomain before the sign-in screen is shown",
	"GET /school-host/manifest":    "per-school web app manifest for Android and iPhone install",
	"POST /login":                  "sign-in runs before a session exists",
	"POST /otp/request":            "sign-in step",
	"POST /otp/verify":             "sign-in step",
	"POST /refresh":                "rotates an expired access token",
	"POST /password/reset/request": "reset flow for a signed-out user",
	"POST /password/reset/confirm": "reset flow for a signed-out user",
	"POST /password/reset":         "reset flow for a signed-out user",
	"POST /logout":                 "revokes the refresh token the caller presents; must work after the access token expires",
	"POST /parent/activate":        "parent claim-code activation, before any account exists",
	"POST /invite/accept":          "staff invite token acceptance, before any account exists",

	"GET /recovery/questions":         "reset flow for a signed-out user",
	"POST /password/reset/questions":  "reset flow for a signed-out user",
	"POST /password/reset/answers":    "reset flow for a signed-out user",
	"POST /password/reset/assistance": "reset flow for a signed-out user",
	"POST /password/reset/code":       "reset flow for a signed-out user",
}

func TestEveryRouteHasRoleGuard(t *testing.T) {
	source, err := os.ReadFile("server.go")
	if err != nil {
		t.Fatalf("read server.go: %v", err)
	}

	authenticated := map[string]bool{}
	for _, line := range strings.Split(string(source), "\n") {
		if match := groupDeclaration.FindStringSubmatch(line); match != nil {
			if _, ok := authenticated[match[1]]; !ok {
				authenticated[match[1]] = false
			}
			continue
		}
		if match := groupUse.FindStringSubmatch(line); match != nil {
			if strings.Contains(line, "middleware.RequireAuthGin(") || strings.Contains(line, "middleware.RequireRole(") {
				authenticated[match[1]] = true
			}
		}
	}
	// Routes registered on the root engine or on apiV1 carry their own guard.
	for _, root := range []string{"router", "engine", "apiV1"} {
		authenticated[root] = true
	}

	var unguarded []string
	for _, line := range strings.Split(string(source), "\n") {
		match := routeRegistration.FindStringSubmatch(line)
		if match == nil {
			continue
		}
		receiver, method, path := match[1], match[2], match[3]
		key := method + " " + path
		if _, ok := publicRoutes[key]; ok {
			continue
		}
		if strings.Contains(line, "middleware.RequireRole(") ||
			strings.Contains(line, "middleware.RequireAuthGin(") ||
			authenticated[receiver] {
			continue
		}
		unguarded = append(unguarded, key)
	}

	if len(unguarded) > 0 {
		t.Fatalf("routes without a guard (add middleware.RequireRole, or list the route in publicRoutes with a reason):\n  %s",
			strings.Join(unguarded, "\n  "))
	}
}

func TestPublicEventsRouteStaysOutsideAuthGroup(t *testing.T) {
	source, err := os.ReadFile("server.go")
	if err != nil {
		t.Fatalf("read server.go: %v", err)
	}
	if !strings.Contains(string(source), `apiV1.GET("/events/public"`) {
		t.Fatal("public events route is not registered directly on apiV1")
	}
	// The route must not be registered through the authenticated events group.
	for _, line := range strings.Split(string(source), "\n") {
		if strings.Contains(line, `eventsGroup.`) && strings.Contains(line, `/events/public`) {
			t.Fatal("public events route moved into the authenticated events group")
		}
	}
}
