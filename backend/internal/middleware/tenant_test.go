package middleware

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/auth"
)

// A browser resends every same-site cookie it holds, including an access_token
// that has already expired. Those requests used to be rejected by the identity
// middleware before the handler ran, which took out /auth/login, /auth/refresh
// and /auth/invite/accept for any user with a stale session. These tests pin the
// exemption to exactly those routes and prove everything else still fails closed.

const tenantTestSigningKey = "middleware-test-signing-key-0123456789"

func expiredAccessToken(t *testing.T) string {
	t.Helper()
	// Negative TTL: the token was issued and expired two hours ago, well past
	// the validator's 60s leeway.
	jm := auth.NewJWTManager(tenantTestSigningKey, -2*time.Hour, time.Hour)
	pair, err := jm.GenerateTokenPair("user-expired", "tenant-expired", []string{"school_admin"})
	if err != nil {
		t.Fatalf("generate expired token: %v", err)
	}
	return pair.AccessToken
}

func validAccessToken(t *testing.T) string {
	t.Helper()
	jm := auth.NewJWTManager(tenantTestSigningKey, 15*time.Minute, time.Hour)
	pair, err := jm.GenerateTokenPair("user-live", "tenant-live", []string{"school_admin"})
	if err != nil {
		t.Fatalf("generate token: %v", err)
	}
	return pair.AccessToken
}

type sessionPathProbe struct {
	router       *gin.Engine
	lastTenantID string
	reached      bool
}

// newSessionPathProbe wires the real identity middleware in front of the three
// session-establishing routes and one ordinary authenticated route, the same
// order cmd/api/server.go uses.
func newSessionPathProbe(t *testing.T) *sessionPathProbe {
	t.Helper()
	gin.SetMode(gin.TestMode)
	probe := &sessionPathProbe{router: gin.New()}
	probe.router.Use(TenantContextMiddleware(auth.NewJWTManager(tenantTestSigningKey, 15*time.Minute, time.Hour), nil))

	handler := func(c *gin.Context) {
		probe.reached = true
		probe.lastTenantID = c.GetString(ContextTenantID)
		c.JSON(http.StatusOK, gin.H{"ok": true})
	}
	probe.router.POST("/api/v1/auth/login", handler)
	probe.router.POST("/api/v1/auth/refresh", handler)
	probe.router.POST("/api/v1/auth/invite/accept", handler)
	probe.router.GET("/api/v1/me", handler)
	return probe
}

func TestExpiredAccessCookieDoesNotBlockSessionRoutes(t *testing.T) {
	probe := newSessionPathProbe(t)
	expired := expiredAccessToken(t)

	for _, path := range []string{
		"/api/v1/auth/login",
		"/api/v1/auth/refresh",
		"/api/v1/auth/invite/accept",
	} {
		t.Run(path, func(t *testing.T) {
			probe.reached = false
			probe.lastTenantID = "sentinel"

			req := httptest.NewRequest(http.MethodPost, path, nil)
			req.AddCookie(&http.Cookie{Name: auth.AccessCookie, Value: expired})
			w := httptest.NewRecorder()
			probe.router.ServeHTTP(w, req)

			if w.Code != http.StatusOK {
				t.Fatalf("got %d, want 200: %s", w.Code, w.Body.String())
			}
			if !probe.reached {
				t.Fatalf("%s did not reach its handler", path)
			}
			// The stale cookie must not authenticate the request either: the
			// handler has to see an unauthenticated caller and establish the
			// session itself.
			if probe.lastTenantID != "" {
				t.Fatalf("stale cookie set tenant %q; want no session", probe.lastTenantID)
			}
		})
	}
}

func TestExpiredAccessCookieStillBlocksAuthenticatedRoutes(t *testing.T) {
	probe := newSessionPathProbe(t)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/me", nil)
	req.AddCookie(&http.Cookie{Name: auth.AccessCookie, Value: expiredAccessToken(t)})
	w := httptest.NewRecorder()
	probe.router.ServeHTTP(w, req)

	if w.Code != http.StatusUnauthorized {
		t.Fatalf("got %d, want 401: %s", w.Code, w.Body.String())
	}
	if probe.reached {
		t.Fatal("an expired session reached an authenticated handler")
	}
}

func TestInvalidBearerTokenStillRejectedOnSessionRoutes(t *testing.T) {
	probe := newSessionPathProbe(t)

	// An Authorization header is a credential the client chose to send, not a
	// cookie the browser volunteered, so it must not be waved through.
	req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", nil)
	req.Header.Set("Authorization", "Bearer not-a-token")
	w := httptest.NewRecorder()
	probe.router.ServeHTTP(w, req)

	if w.Code != http.StatusUnauthorized {
		t.Fatalf("got %d, want 401: %s", w.Code, w.Body.String())
	}
	if probe.reached {
		t.Fatal("a login request with an invalid bearer token reached the handler")
	}
}

func TestValidAccessCookieStillAuthenticates(t *testing.T) {
	probe := newSessionPathProbe(t)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/me", nil)
	req.AddCookie(&http.Cookie{Name: auth.AccessCookie, Value: validAccessToken(t)})
	w := httptest.NewRecorder()
	probe.router.ServeHTTP(w, req)

	if w.Code != http.StatusOK {
		t.Fatalf("got %d, want 200: %s", w.Code, w.Body.String())
	}
	if probe.lastTenantID != "tenant-live" {
		t.Fatalf("tenant is %q, want tenant-live", probe.lastTenantID)
	}
}
