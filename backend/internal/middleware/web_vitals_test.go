package middleware

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func resetWebVitals() {
	webVitalsMu.Lock()
	webVitalStats = map[string]*webVitalStat{}
	webVitalsMu.Unlock()
}

func postWebVital(t *testing.T, r *gin.Engine, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, "/api/v1/web-vitals", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	return w
}

func TestWebVitalsHandlerRecordsAndExposesMetrics(t *testing.T) {
	gin.SetMode(gin.TestMode)
	resetWebVitals()

	r := gin.New()
	r.POST("/api/v1/web-vitals", WebVitalsHandler())
	r.GET("/metrics", MetricsHandler())

	lcp := `{"name":"LCP","value":2400,"rating":"poor","id":"lcp-1","path":"/dashboard","navigation_type":"navigate","client_source":"pwa"}`
	if w := postWebVital(t, r, lcp); w.Code != http.StatusNoContent {
		t.Fatalf("LCP status = %d, body = %s", w.Code, w.Body.String())
	}
	// The server derives the rating from the value, so a spoofed "poor"
	// rating on a good value is ignored.
	cls := `{"name":"CLS","value":0.12,"id":"cls-1","path":"/dashboard","navigation_type":"navigate","client_source":"web"}`
	if w := postWebVital(t, r, cls); w.Code != http.StatusNoContent {
		t.Fatalf("CLS status = %d, body = %s", w.Code, w.Body.String())
	}

	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/metrics", nil))
	body := w.Body.String()
	for _, want := range []string{
		`# TYPE skulapp_web_vitals_milliseconds histogram`,
		`skulapp_web_vitals_milliseconds_bucket{metric="LCP",le="2500"} 1`,
		`skulapp_web_vitals_milliseconds_bucket{metric="LCP",le="+Inf"} 1`,
		`skulapp_web_vitals_milliseconds_sum{metric="LCP"} 2400`,
		`skulapp_web_vitals_milliseconds_count{metric="LCP"} 1`,
		`skulapp_web_vitals_samples_total{metric="LCP",rating="good"} 1`,
		`skulapp_web_vitals_cls_bucket{le="0.25"} 1`,
		`skulapp_web_vitals_cls_count 1`,
		`skulapp_web_vitals_samples_total{metric="CLS",rating="needs-improvement"} 1`,
	} {
		if !strings.Contains(body, want) {
			t.Errorf("metrics output is missing %q\n%s", want, body)
		}
	}
}

func TestWebVitalsHandlerRejectsInvalidSamples(t *testing.T) {
	gin.SetMode(gin.TestMode)
	resetWebVitals()
	r := gin.New()
	r.POST("/api/v1/web-vitals", WebVitalsHandler())

	cases := map[string]string{
		"bad json":     `{"name":`,
		"unknown name": `{"name":"FID","value":10,"path":"/"}`,
		"negative":     `{"name":"LCP","value":-1,"path":"/"}`,
		"missing path": `{"name":"LCP","value":100}`,
		"bad path":     `{"name":"LCP","value":100,"path":"dashboard"}`,
		"bad nav type": `{"name":"LCP","value":100,"path":"/","navigation_type":"teleport"}`,
		"oversized id": `{"name":"LCP","value":100,"path":"/","id":"` + strings.Repeat("x", 65) + `"}`,
	}
	for name, body := range cases {
		if w := postWebVital(t, r, body); w.Code != http.StatusBadRequest {
			t.Errorf("%s: status = %d, want 400", name, w.Code)
		}
	}
}

func TestWebVitalsHandlerRejectsOversizedBody(t *testing.T) {
	gin.SetMode(gin.TestMode)
	resetWebVitals()
	r := gin.New()
	r.POST("/api/v1/web-vitals", WebVitalsHandler())

	body := `{"name":"LCP","value":100,"path":"/","id":"` + strings.Repeat("x", maxWebVitalBody) + `"}`
	if w := postWebVital(t, r, body); w.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("status = %d, want 413", w.Code)
	}
}
