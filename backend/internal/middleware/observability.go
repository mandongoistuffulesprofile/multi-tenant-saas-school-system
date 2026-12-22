package middleware

import (
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

// RequestIDMiddleware ensures every request has a correlation ID. Incoming
// X-Request-ID is honoured; otherwise a UUID is generated. The value is stored
// in the Gin context and echoed back as a response header.
func RequestIDMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		requestID := c.GetHeader("X-Request-ID")
		if requestID == "" {
			requestID = uuid.New().String()
		}
		c.Set(ContextRequestID, requestID)
		c.Header("X-Request-ID", requestID)
		c.Next()
	}
}

// RequestLogger emits one structured line per request.
func RequestLogger() gin.HandlerFunc {
	return func(c *gin.Context) {
		start := time.Now()
		c.Next()

		attrs := []any{
			"method", c.Request.Method,
			"path", c.Request.URL.Path,
			"route", c.FullPath(),
			"status", c.Writer.Status(),
			"latency_ms", time.Since(start).Milliseconds(),
			"request_id", c.GetString(ContextRequestID),
			"ip", c.ClientIP(),
		}
		if tenant := c.GetString(ContextTenantID); tenant != "" {
			attrs = append(attrs, "tenant_id", tenant)
		}
		// Installed-PWA launches send source=pwa; keep the value constrained so a
		// client cannot inject arbitrary high-cardinality log fields.
		if source := c.GetHeader("X-Client-Source"); source == "pwa" || source == "web" {
			attrs = append(attrs, "client_source", source)
		}
		if len(c.Errors) > 0 {
			attrs = append(attrs, "error", c.Errors.String())
		}

		switch {
		case c.Writer.Status() >= 500:
			slog.Error("http_request", attrs...)
		case c.Writer.Status() >= 400:
			slog.Warn("http_request", attrs...)
		default:
			slog.Info("http_request", attrs...)
		}
	}
}

// SecurityHeaders applies low-risk headers to every response. The API returns
// JSON, so the CSP is deliberately strict; the frontend is served by Caddy with
// its own policy.
func SecurityHeaders() gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Header("X-Content-Type-Options", "nosniff")
		c.Header("X-Frame-Options", "DENY")
		c.Header("Referrer-Policy", "no-referrer")
		c.Header("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
		c.Header("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
		c.Next()
	}
}

// BodyLimit rejects oversized request bodies before a handler can allocate
// memory for them. 2 MiB is comfortably above the largest JSON payload.
func BodyLimit(maxBytes int64) gin.HandlerFunc {
	return func(c *gin.Context) {
		if c.Request.Body != nil {
			c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxBytes)
		}
		c.Next()
	}
}

type metricKey struct {
	method string
	route  string
	status int
}

// latencyKey groups request durations by method and route (not status) so the
// SLO p95 can be checked per endpoint.
type latencyKey struct {
	method string
	route  string
}

type latencyStat struct {
	buckets [len(latencyBounds)]uint64
	count   uint64
	sum     float64
}

// latencyBounds are the upper bounds of the Prometheus histogram buckets in
// seconds. 5 ms to 10 s spans edge callbacks through heavy reports.
var latencyBounds = [...]float64{0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10}

var (
	metricsMu    sync.Mutex
	metrics      = map[metricKey]uint64{}
	latencies    = map[latencyKey]*latencyStat{}
)

// MetricsMiddleware records request counts and a latency histogram. A
// dependency-free implementation keeps the single-VPS image small while still
// exposing the p95 the SLO in docs/SLO.md requires.
func MetricsMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		start := time.Now()
		c.Next()
		elapsed := time.Since(start)
		route := c.FullPath()
		if route == "" {
			route = "unmatched"
		}
		key := metricKey{method: c.Request.Method, route: route, status: c.Writer.Status()}
		lkey := latencyKey{method: c.Request.Method, route: route}
		secs := elapsed.Seconds()
		metricsMu.Lock()
		metrics[key]++
		stat := latencies[lkey]
		if stat == nil {
			stat = &latencyStat{}
			latencies[lkey] = stat
		}
		stat.count++
		stat.sum += secs
		for i, bound := range latencyBounds {
			if secs <= bound {
				stat.buckets[i]++
			}
		}
		metricsMu.Unlock()
	}
}

// MetricsHandler exposes the counters in Prometheus text format.
// In production, METRICS_TOKEN must be configured; requests without a valid
// bearer token are rejected to avoid exposing operational data.
func MetricsHandler() gin.HandlerFunc {
	return func(c *gin.Context) {
		want := strings.TrimSpace(os.Getenv("METRICS_TOKEN"))
		if os.Getenv("APP_ENV") == "production" && want == "" {
			c.AbortWithStatus(http.StatusNotFound)
			return
		}
		if want != "" {
			if c.GetHeader("Authorization") != "Bearer "+want {
				c.AbortWithStatus(http.StatusUnauthorized)
				return
			}
		}

		metricsMu.Lock()
		keys := make([]metricKey, 0, len(metrics))
		for k := range metrics {
			keys = append(keys, k)
		}
		sort.Slice(keys, func(i, j int) bool {
			if keys[i].route != keys[j].route {
				return keys[i].route < keys[j].route
			}
			if keys[i].method != keys[j].method {
				return keys[i].method < keys[j].method
			}
			return keys[i].status < keys[j].status
		})

		c.Header("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
		_, _ = fmt.Fprintln(c.Writer, "# HELP skulapp_http_requests_total HTTP requests by method, route and status.")
		_, _ = fmt.Fprintln(c.Writer, "# TYPE skulapp_http_requests_total counter")
		for _, k := range keys {
			_, _ = fmt.Fprintf(c.Writer, "skulapp_http_requests_total{method=%q,route=%q,status=%q} %d\n",
				k.method, k.route, fmt.Sprintf("%d", k.status), metrics[k])
		}

		lkeys := make([]latencyKey, 0, len(latencies))
		for k := range latencies {
			lkeys = append(lkeys, k)
		}
		sort.Slice(lkeys, func(i, j int) bool {
			if lkeys[i].route != lkeys[j].route {
				return lkeys[i].route < lkeys[j].route
			}
			return lkeys[i].method < lkeys[j].method
		})
		_, _ = fmt.Fprintln(c.Writer, "# HELP skulapp_http_request_duration_seconds HTTP request latency.")
		_, _ = fmt.Fprintln(c.Writer, "# TYPE skulapp_http_request_duration_seconds histogram")
		for _, k := range lkeys {
			stat := latencies[k]
			for i, bound := range latencyBounds {
				_, _ = fmt.Fprintf(c.Writer, "skulapp_http_request_duration_seconds_bucket{method=%q,route=%q,le=\"%g\"} %d\n",
					k.method, k.route, bound, stat.buckets[i])
			}
			_, _ = fmt.Fprintf(c.Writer, "skulapp_http_request_duration_seconds_bucket{method=%q,route=%q,le=\"+Inf\"} %d\n",
				k.method, k.route, stat.count)
			_, _ = fmt.Fprintf(c.Writer, "skulapp_http_request_duration_seconds_sum{method=%q,route=%q} %g\n",
				k.method, k.route, stat.sum)
			_, _ = fmt.Fprintf(c.Writer, "skulapp_http_request_duration_seconds_count{method=%q,route=%q} %d\n",
				k.method, k.route, stat.count)
		}
		metricsMu.Unlock()

		writeWebVitalsMetrics(c.Writer)
	}
}
