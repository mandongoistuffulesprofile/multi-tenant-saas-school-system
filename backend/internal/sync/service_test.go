package sync

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestNumberOrNilKeepsZero(t *testing.T) {
	if got := numberOrNil(float64(0)); got != float64(0) {
		t.Fatalf("numberOrNil(0) = %v, want 0", got)
	}
	if got := numberOrNil(nil); got != nil {
		t.Fatalf("numberOrNil(nil) = %v, want nil", got)
	}
	if got := numberOrNil(""); got != nil {
		t.Fatalf("numberOrNil(\"\") = %v, want nil", got)
	}
	if got := numberOrNil(json.Number("12.5")); got != 12.5 {
		t.Fatalf("numberOrNil(json.Number) = %v, want 12.5", got)
	}
}

func TestTruthy(t *testing.T) {
	for _, v := range []any{true, "true", "TRUE", float64(1), 1} {
		if !truthy(v) {
			t.Fatalf("truthy(%v) = false, want true", v)
		}
	}
	for _, v := range []any{false, "false", "", nil, float64(0)} {
		if truthy(v) {
			t.Fatalf("truthy(%v) = true, want false", v)
		}
	}
}

func TestNullableFloatEquals(t *testing.T) {
	if !nullableFloatEquals(sql.NullFloat64{}, nil) {
		t.Fatal("both missing should be equal")
	}
	if nullableFloatEquals(sql.NullFloat64{Float64: 0, Valid: true}, nil) {
		t.Fatal("zero should not equal missing")
	}
	if !nullableFloatEquals(sql.NullFloat64{Float64: 0, Valid: true}, float64(0)) {
		t.Fatal("zero should equal zero")
	}
	if nullableFloatEquals(sql.NullFloat64{Float64: 2, Valid: true}, float64(1)) {
		t.Fatal("different values should not be equal")
	}
}

func TestUUIDParse(t *testing.T) {
	if _, err := uuidParse("11111111-1111-1111-1111-111111111111"); err != nil {
		t.Fatalf("valid uuid rejected: %v", err)
	}
	for _, bad := range []string{"", "not-a-uuid", "11111111-1111-1111-1111-11111111111z", "111111111111111111111111111111111111"} {
		if _, err := uuidParse(bad); err == nil {
			t.Fatalf("uuidParse(%q) should fail", bad)
		}
	}
}

func TestPushRejectsOversizedBatch(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	handler := NewHandler(NewService())
	router.POST("/push", handler.Push)

	items := make([]SyncItem, maxPushBatch+1)
	for i := range items {
		items[i] = SyncItem{EntityType: EntityAttendanceMark, ClientUUID: "c"}
	}
	body, _ := json.Marshal(gin.H{
		"device_id": "11111111-1111-1111-1111-111111111111",
		"sync_type": "PUSH",
		"items":     items,
	})
	req := httptest.NewRequest(http.MethodPost, "/push", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want 400; body=%s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), "at most") {
		t.Fatalf("unexpected body: %s", rec.Body.String())
	}
}
