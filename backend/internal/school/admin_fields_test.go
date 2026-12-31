package school

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestSchoolCannotChangeStatusOrPlan(t *testing.T) {
	gin.SetMode(gin.TestMode)
	h := &Handler{}
	for _, field := range []string{
		`{"status":"ACTIVE"}`,
		`{"license_tier":"ENTERPRISE"}`,
		`{"subdomain":"other-school"}`,
	} {
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest(http.MethodPatch, "/api/v1/school", strings.NewReader(field))
		c.Request.Header.Set("Content-Type", "application/json")
		h.UpdateSchool(c)
		if w.Code != http.StatusForbidden {
			t.Fatalf("%s: got %d, want 403: %s", field, w.Code, w.Body.String())
		}
	}
}
