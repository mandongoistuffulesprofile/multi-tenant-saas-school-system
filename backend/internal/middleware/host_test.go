package middleware

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/auth"
)

func TestRequireAdminHost(t *testing.T) {
	t.Setenv("PLATFORM_DOMAIN", "termly.co.ke")
	t.Setenv("ADMIN_HOST", "")
	gin.SetMode(gin.TestMode)

	router := gin.New()
	router.Use(RequireAdminHost())
	router.GET("/admin", func(c *gin.Context) { c.Status(http.StatusOK) })

	cases := []struct {
		host string
		want int
	}{
		{"admin.termly.co.ke", http.StatusOK},
		{"school-a.termly.co.ke", http.StatusForbidden},
		{"termly.co.ke", http.StatusForbidden},
		{"localhost:8080", http.StatusOK},
	}
	for _, tc := range cases {
		req := httptest.NewRequest(http.MethodGet, "/admin", nil)
		req.Host = tc.host
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != tc.want {
			t.Fatalf("host %s: got %d, want %d", tc.host, w.Code, tc.want)
		}
	}
}

func TestSchoolRoleCannotReachPlatformAdminRoutes(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.Use(func(c *gin.Context) {
		roles := []string{"SCHOOL_ADMIN"}
		if c.GetHeader("X-Roles") == "platform" {
			roles = []string{"SAAS_ADMIN"}
		}
		c.Set(ContextRoles, roles)
		c.Next()
	})
	router.GET("/platform", RequireRole(RolePlatformAdministrators...), func(c *gin.Context) {
		c.Status(http.StatusOK)
	})

	school := httptest.NewRecorder()
	router.ServeHTTP(school, httptest.NewRequest(http.MethodGet, "/platform", nil))
	if school.Code != http.StatusForbidden {
		t.Fatalf("school role got %d, want 403", school.Code)
	}

	admin := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/platform", nil)
	req.Header.Set("X-Roles", "platform")
	router.ServeHTTP(admin, req)
	if admin.Code != http.StatusOK {
		t.Fatalf("platform role got %d, want 200", admin.Code)
	}
}

func TestSchoolACookieRejectedOnSchoolBHost(t *testing.T) {
	t.Setenv("PLATFORM_DOMAIN", "termly.co.ke")
	t.Setenv("ADMIN_HOST", "")
	t.Setenv("APP_BASE_URL", "")
	t.Setenv("DOMAIN", "")
	gin.SetMode(gin.TestMode)

	jm := auth.NewJWTManager("middleware-test-signing-key-0123456789", 15*time.Minute, time.Hour)
	pair, err := jm.GenerateTokenPair("user-a", "school-a", []string{"SCHOOL_ADMIN"})
	if err != nil {
		t.Fatalf("generate token: %v", err)
	}
	router := gin.New()
	router.Use(TenantContextMiddleware(jm, nil))
	router.GET("/api/v1/me", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{"tenant_id": c.GetString(ContextTenantID)})
	})

	rejected := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "https://school-b.termly.co.ke/api/v1/me", nil)
	req.Host = "school-b.termly.co.ke"
	req.AddCookie(&http.Cookie{Name: auth.AccessCookie, Value: pair.AccessToken})
	router.ServeHTTP(rejected, req)
	if rejected.Code != http.StatusForbidden {
		t.Fatalf("school B got %d, want 403: %s", rejected.Code, rejected.Body.String())
	}

	accepted := httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodGet, "https://school-a.termly.co.ke/api/v1/me", nil)
	req.Host = "school-a.termly.co.ke"
	req.AddCookie(&http.Cookie{Name: auth.AccessCookie, Value: pair.AccessToken})
	router.ServeHTTP(accepted, req)
	if accepted.Code != http.StatusOK {
		t.Fatalf("school A got %d, want 200: %s", accepted.Code, accepted.Body.String())
	}
}
