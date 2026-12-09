package finance

import (
	"encoding/json"
	"net/http/httptest"
	"testing"
)

// decode reads a recorder's JSON body into a generic map so handler tests can
// assert on field names without declaring a struct per endpoint.
func decode(t *testing.T, w *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	var body map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode body failed: %v\nbody: %s", err, w.Body.String())
	}
	return body
}
