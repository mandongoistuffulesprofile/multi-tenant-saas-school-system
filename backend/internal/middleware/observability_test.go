package middleware

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestMetricsExposeLatencyHistogram(t *testing.T) {
	gin.SetMode(gin.TestMode)
	metricsMu.Lock()
	metrics = map[metricKey]uint64{}
	latencies = map[latencyKey]*latencyStat{}
	metricsMu.Unlock()

	r := gin.New()
	r.Use(MetricsMiddleware())
	r.GET("/probe", func(c *gin.Context) { c.String(http.StatusOK, "ok") })
	r.GET("/metrics", MetricsHandler())

	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/probe", nil))
	if w.Code != http.StatusOK {
		t.Fatalf("probe status = %d", w.Code)
	}

	w = httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/metrics", nil))
	body := w.Body.String()
	for _, want := range []string{
		`skulapp_http_requests_total{method="GET",route="/probe",status="200"} 1`,
		`# TYPE skulapp_http_request_duration_seconds histogram`,
		`skulapp_http_request_duration_seconds_bucket{method="GET",route="/probe",le="0.005"} `,
		`skulapp_http_request_duration_seconds_bucket{method="GET",route="/probe",le="+Inf"} 1`,
		`skulapp_http_request_duration_seconds_sum{method="GET",route="/probe"} `,
		`skulapp_http_request_duration_seconds_count{method="GET",route="/probe"} 1`,
	} {
		if !strings.Contains(body, want) {
			t.Errorf("metrics output is missing %q\n%s", want, body)
		}
	}
}
