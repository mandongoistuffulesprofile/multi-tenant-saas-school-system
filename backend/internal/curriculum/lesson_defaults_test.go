package curriculum

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/db"
)

// TestListLessonDefaults checks the seeded JSS lesson defaults for one grade
// and that the totals match the 41-lesson JSS week.
func TestListLessonDefaults(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	database, err := db.Connect(url)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer database.Close()

	// The global defaults need a tenant transaction only because the handler
	// reads through the request-scoped transaction.
	tenantID := fmt.Sprintf("lesson-defaults-%d", time.Now().UnixNano())
	tenantTx, err := database.BeginTenantTx(tenantID, "")
	if err != nil {
		t.Fatalf("begin tenant tx: %v", err)
	}
	defer tenantTx.Rollback()

	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest(http.MethodGet, "/api/v1/curriculum/lesson-defaults?grade_id=G7", nil)
	c.Set("tenant_id", tenantID)
	c.Set("tx", tenantTx.Tx)

	NewHandler(NewService(database)).ListLessonDefaults(c)

	if recorder.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", recorder.Code, recorder.Body.String())
	}
	var defaults []LessonDefault
	if err := json.Unmarshal(recorder.Body.Bytes(), &defaults); err != nil {
		t.Fatalf("decode body %q: %v", recorder.Body.String(), err)
	}
	want := map[string]int{
		"ENG_JSS":  5,
		"KIS_JSS":  4,
		"MAT_JSS":  5,
		"RE_JSS":   4,
		"SST_JSS":  4,
		"ISC_JSS":  5,
		"PTS_JSS":  4,
		"AGR_JSS":  4,
		"CAS_JSS":  5,
		"PASTORAL": 1,
	}
	if len(defaults) != len(want) {
		t.Fatalf("got %d defaults for G7, want %d: %+v", len(defaults), len(want), defaults)
	}
	total := 0
	for _, d := range defaults {
		if d.GradeID != "G7" {
			t.Fatalf("grade_id = %q, want G7", d.GradeID)
		}
		if want[d.SubjectCode] != d.LessonsPerWeek {
			t.Fatalf("subject %s lessons = %d, want %d", d.SubjectCode, d.LessonsPerWeek, want[d.SubjectCode])
		}
		total += d.LessonsPerWeek
	}
	if total != 41 {
		t.Fatalf("JSS weekly total = %d, want 41", total)
	}
}
