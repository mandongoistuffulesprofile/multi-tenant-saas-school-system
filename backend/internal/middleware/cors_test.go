package middleware

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

// Each school is served from its own subdomain, so the API allowlist has to
// accept every school host under the platform domain without an entry per
// school. These cases pin the wildcard's exact reach: one label below the
// parent domain, on the configured scheme, and nothing else.
func TestCORSWildcardSubdomainOrigins(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.Use(CORS("https://app.example.com, https://*.shule.example"))
	router.GET("/ping", func(c *gin.Context) { c.Status(http.StatusOK) })

	cases := []struct {
		name       string
		origin     string
		allowed    bool
		wantStatus int
	}{
		{"apex listed explicitly", "https://app.example.com", true, http.StatusOK},
		{"school subdomain", "https://kitui-central.shule.example", true, http.StatusOK},
		{"another school subdomain", "https://mwingi-academy.shule.example", true, http.StatusOK},
		{"parent domain itself is not a school host", "https://shule.example", false, http.StatusOK},
		{"deeper nesting is not covered", "https://a.kitui-central.shule.example", false, http.StatusOK},
		{"other scheme", "http://kitui-central.shule.example", false, http.StatusOK},
		{"suffix trick", "https://kitui-central.shule.example.evil.test", false, http.StatusOK},
		{"unlisted origin", "https://other.example.com", false, http.StatusOK},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			w := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodGet, "/ping", nil)
			req.Header.Set("Origin", tc.origin)
			router.ServeHTTP(w, req)

			if w.Code != tc.wantStatus {
				t.Fatalf("status = %d, want %d", w.Code, tc.wantStatus)
			}
			if got := w.Header().Get("Access-Control-Allow-Origin"); tc.allowed && got != tc.origin {
				t.Fatalf("allow-origin = %q, want %q", got, tc.origin)
			} else if !tc.allowed && got != "" {
				t.Fatalf("allow-origin = %q for an origin that must be refused", got)
			}
		})
	}
}

func TestCORSWildcardSubdomainPreflight(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.Use(CORS("https://*.shule.example"))
	router.POST("/ping", func(c *gin.Context) { c.Status(http.StatusOK) })

	allowed := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodOptions, "/ping", nil)
	req.Header.Set("Origin", "https://kitui-central.shule.example")
	req.Header.Set("Access-Control-Request-Method", "POST")
	router.ServeHTTP(allowed, req)
	if allowed.Code != http.StatusNoContent {
		t.Fatalf("school preflight status = %d, want 204", allowed.Code)
	}
	if got := allowed.Header().Get("Access-Control-Allow-Credentials"); got != "true" {
		t.Fatalf("allow-credentials = %q, want true", got)
	}

	refused := httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodOptions, "/ping", nil)
	req.Header.Set("Origin", "https://evil.test")
	router.ServeHTTP(refused, req)
	if refused.Code != http.StatusForbidden {
		t.Fatalf("foreign preflight status = %d, want 403", refused.Code)
	}
}

// A foreign Origin must not be able to send a write, even when the browser
// would hide the response. Safe reads keep browser CORS behaviour (no headers),
// while writes are refused at the server.
func TestCORSRefusesForeignOriginWrites(t *testing.T) {
	gin.SetMode(gin.TestMode)
	t.Setenv("APP_ENV", "production")
	router := gin.New()
	router.Use(CORS(""))
	router.POST("/write", func(c *gin.Context) { c.Status(http.StatusOK) })
	router.GET("/read", func(c *gin.Context) { c.Status(http.StatusOK) })

	write := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/write", nil)
	req.Host = "school-a.termly.co.ke"
	req.Header.Set("Origin", "https://evil.test")
	router.ServeHTTP(write, req)
	if write.Code != http.StatusForbidden {
		t.Fatalf("foreign write status = %d, want 403", write.Code)
	}

	same := httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/write", nil)
	req.Host = "school-a.termly.co.ke"
	req.Header.Set("X-Forwarded-Proto", "https")
	req.Header.Set("Origin", "https://school-a.termly.co.ke")
	router.ServeHTTP(same, req)
	if same.Code != http.StatusOK {
		t.Fatalf("same-origin write status = %d, want 200", same.Code)
	}
}
