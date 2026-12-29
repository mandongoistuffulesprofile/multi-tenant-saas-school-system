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

	// Create a period.
	code, body := call(t, database, tenantID, http.MethodPost, "/timetable/periods", map[string]any{
		"period_num": 1,
		"start_time": "08:00",
		"end_time":   "08:40",
		"is_break":   false,
	}, h.CreatePeriod, nil)
	if code != http.StatusCreated {
		t.Fatalf("create period status = %d body=%s", code, body)
	}
	var created struct {
		PeriodID string `json:"period_id"`
	}
	if err := json.Unmarshal(body, &created); err != nil {
		t.Fatalf("decode create period: %v", err)
	}
	if created.PeriodID == "" {
		t.Fatalf("empty period_id")
	}

	// List periods.
	code, body = call(t, database, tenantID, http.MethodGet, "/timetable/periods", nil, h.ListPeriods, nil)
	if code != http.StatusOK {
		t.Fatalf("list periods status = %d body=%s", code, body)
	}
	var periods []Period
	if err := json.Unmarshal(body, &periods); err != nil {
		t.Fatalf("decode periods: %v", err)
	}
	if len(periods) != 1 {
		t.Fatalf("periods = %d, want 1", len(periods))
	}
	if periods[0].PeriodNum != 1 {
		t.Fatalf("period_num = %d, want 1", periods[0].PeriodNum)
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

	// Create a lesson card.
	code, body := call(t, database, tenantID, http.MethodPost, "/timetable/lesson-cards", map[string]any{
		"subject_name":   "Mathematics",
		"weekly_freq":    3,
		"double_period":  false,
		"preferred_room": "Room 4",
		"constraints":    map[string]any{"no_after_lunch": true},
	}, h.CreateLessonCard, nil)
	if code != http.StatusCreated {
		t.Fatalf("create lesson card status = %d body=%s", code, body)
	}
	var created struct {
		LessonCardID string `json:"lesson_card_id"`
	}
	if err := json.Unmarshal(body, &created); err != nil {
		t.Fatalf("decode create lesson card: %v", err)
	}
	if created.LessonCardID == "" {
		t.Fatalf("empty lesson_card_id")
	}

	// List lesson cards.
	code, body = call(t, database, tenantID, http.MethodGet, "/timetable/lesson-cards", nil, h.ListLessonCards, nil)
	if code != http.StatusOK {
		t.Fatalf("list lesson cards status = %d body=%s", code, body)
	}
	var cards []LessonCard
	if err := json.Unmarshal(body, &cards); err != nil {
		t.Fatalf("decode lesson cards: %v", err)
	}
	if len(cards) != 1 {
		t.Fatalf("lesson cards = %d, want 1", len(cards))
	}
	if cards[0].SubjectName != "Mathematics" {
		t.Fatalf("subject_name = %s, want Mathematics", cards[0].SubjectName)
	}
}