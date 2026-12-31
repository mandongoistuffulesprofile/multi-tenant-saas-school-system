package timetable

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/db"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/middleware"
)

func call(t *testing.T, database *db.DB, tenantID, method, path string, body any, handler gin.HandlerFunc, params gin.Params) (int, []byte) {
	t.Helper()
	ctx := context.Background()
	tx, err := database.BeginTxx(ctx, nil)
	if err != nil {
		t.Fatalf("begin tx: %v", err)
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`SELECT set_config('app.current_tenant_id', $1, true)`, tenantID); err != nil {
		t.Fatalf("tenant context: %v", err)
	}

	var payload []byte
	if body != nil {
		payload, _ = json.Marshal(body)
	}
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest(method, path, bytes.NewReader(payload))
	c.Request.Header.Set("Content-Type", "application/json")
	c.Request = c.Request.WithContext(middleware.WithTx(ctx, tx))
	c.Params = params
	c.Set("tenant_id", tenantID)
	handler(c)
	if w.Code < 400 {
		if err := tx.Commit(); err != nil {
			t.Fatalf("commit %s %s: %v", method, path, err)
		}
	}
	return w.Code, w.Body.Bytes()
}

func newTimetableFixture(t *testing.T, database *db.DB) string {
	t.Helper()
	ctx := context.Background()
	tenantID := fmt.Sprintf("timetable-%d", time.Now().UnixNano())
	err := database.WithTenant(ctx, tenantID, "", func(tx *db.Tx) error {
		_, err := tx.Exec(
			`INSERT INTO schools (tenant_id, school_name, subdomain) VALUES ($1, $2, $3)`,
			tenantID, "Timetable Test School", tenantID,
		)
		return err
	})
	if err != nil {
		t.Fatalf("seed school: %v", err)
	}
	return tenantID
}

func TestTimetablePeriods(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	database, err := db.Connect(url)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer database.Close()

	tenantID := newTimetableFixture(t, database)
	h := NewHandler(NewService(database))

	code, body := call(t, database, tenantID, http.MethodPost, "/timetable/periods", map[string]any{
		"period_num": 1,
		"start_time": "08:00",
		"end_time":   "08:40",
		"is_break":   false,
	}, h.CreatePeriod, nil)
	if code != http.StatusCreated {
		t.Fatalf("create period status = %d body=%s", code, body)
	}

	code, body = call(t, database, tenantID, http.MethodGet, "/timetable/periods", nil, h.ListPeriods, nil)
	if code != http.StatusOK {
		t.Fatalf("list periods status = %d body=%s", code, body)
	}
}

func TestTimetableLessonCards(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	database, err := db.Connect(url)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer database.Close()

	tenantID := newTimetableFixture(t, database)
	h := NewHandler(NewService(database))

	code, body := call(t, database, tenantID, http.MethodPost, "/timetable/lesson-cards", map[string]any{
		"subject_name":   "Mathematics",
		"weekly_freq":    1,
		"double_period":  false,
		"preferred_room": "Room 4",
	}, h.CreateLessonCard, nil)
	if code != http.StatusCreated {
		t.Fatalf("create lesson card status = %d body=%s", code, body)
	}

	code, body = call(t, database, tenantID, http.MethodGet, "/timetable/lesson-cards", nil, h.ListLessonCards, nil)
	if code != http.StatusOK {
		t.Fatalf("list lesson cards status = %d body=%s", code, body)
	}
}

func TestTimetableGenerateExportSaveLoadDelete(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	database, err := db.Connect(url)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer database.Close()

	tenantID := newTimetableFixture(t, database)
	h := NewHandler(NewService(database))

	// seed period and lesson card
	code, body := call(t, database, tenantID, http.MethodPost, "/timetable/periods", map[string]any{
		"period_num": 1,
		"start_time": "08:00",
		"end_time":   "08:40",
		"is_break":   false,
	}, h.CreatePeriod, nil)
	if code != http.StatusCreated {
		t.Fatalf("create period status = %d body=%s", code, body)
	}
	code, body = call(t, database, tenantID, http.MethodPost, "/timetable/lesson-cards", map[string]any{
		"subject_name":   "Mathematics",
		"weekly_freq":    1,
		"double_period":  false,
		"preferred_room": "Room 4",
	}, h.CreateLessonCard, nil)
	if code != http.StatusCreated {
		t.Fatalf("create lesson card status = %d body=%s", code, body)
	}

	// generate
	code, body = call(t, database, tenantID, http.MethodGet, "/timetable/generate", nil, h.GenerateTimetable, nil)
	if code != http.StatusOK {
		t.Fatalf("generate status = %d body=%s", code, body)
	}

	// export pdf
	code, body = call(t, database, tenantID, http.MethodGet, "/timetable/export", nil, h.ExportTimetable, nil)
	if code != http.StatusOK {
		t.Fatalf("export status = %d body=%s", code, body)
	}

	// save
	code, body = call(t, database, tenantID, http.MethodPost, "/timetable/timetables", map[string]any{
		"name":     "Test TT",
		"schedule": []any{},
	}, h.CreateGeneratedTimetable, nil)
	if code != http.StatusCreated {
		t.Fatalf("save status = %d body=%s", code, body)
	}
	var saved struct {
		TimetableID string `json:"timetable_id"`
	}
	if err := json.Unmarshal(body, &saved); err != nil {
		t.Fatalf("decode saved: %v", err)
	}
	if saved.TimetableID == "" {
		t.Fatalf("empty timetable_id")
	}

	// load
	code, body = call(t, database, tenantID, http.MethodGet, "/timetable/timetables/"+saved.TimetableID, nil, h.GetGeneratedTimetable, gin.Params{{Key: "id", Value: saved.TimetableID}})
	if code != http.StatusOK {
		t.Fatalf("load status = %d body=%s", code, body)
	}

	// delete
	code, body = call(t, database, tenantID, http.MethodDelete, "/timetable/timetables/"+saved.TimetableID, nil, h.DeleteGeneratedTimetable, gin.Params{{Key: "id", Value: saved.TimetableID}})
	if code != http.StatusOK {
		t.Fatalf("delete status = %d body=%s", code, body)
	}

	// load not found
	code, _ = call(t, database, tenantID, http.MethodGet, "/timetable/timetables/"+saved.TimetableID, nil, h.GetGeneratedTimetable, gin.Params{{Key: "id", Value: saved.TimetableID}})
	if code != http.StatusNotFound {
		t.Fatalf("expected 404 after delete, got %d", code)
	}

	// delete not found
	code, _ = call(t, database, tenantID, http.MethodDelete, "/timetable/timetables/00000000-0000-0000-0000-000000000000", nil, h.DeleteGeneratedTimetable, gin.Params{{Key: "id", Value: "00000000-0000-0000-0000-000000000000"}})
	if code != http.StatusNotFound {
		t.Fatalf("expected 404 for unknown delete, got %d", code)
	}
}