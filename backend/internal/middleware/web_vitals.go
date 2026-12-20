package middleware

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"strconv"
	"strings"
	"sync"

	"github.com/gin-gonic/gin"
)

const maxWebVitalBody = 4 << 10

// WebVitalPayload is one field Core Web Vitals sample sent by the SPA.
type WebVitalPayload struct {
	Name           string  `json:"name"`
	Value          float64 `json:"value"`
	Rating         string  `json:"rating"`
	ID             string  `json:"id"`
	Path           string  `json:"path"`
	NavigationType string  `json:"navigation_type"`
	ClientSource   string  `json:"client_source"`
}

type webVitalDef struct {
	unit   string
	bounds []float64
	good   float64
	poor   float64
}

var webVitalDefs = map[string]webVitalDef{
	"LCP":  {unit: "milliseconds", bounds: []float64{1000, 1500, 2500, 4000, 6000, 10000}, good: 2500, poor: 4000},
	"INP":  {unit: "milliseconds", bounds: []float64{50, 100, 200, 500, 1000, 2000}, good: 200, poor: 500},
	"FCP":  {unit: "milliseconds", bounds: []float64{500, 1000, 1800, 3000, 5000}, good: 1800, poor: 3000},
	"TTFB": {unit: "milliseconds", bounds: []float64{200, 500, 800, 1800, 3000}, good: 800, poor: 1800},
	"CLS":  {unit: "score", bounds: []float64{0.05, 0.1, 0.25, 0.5, 1}, good: 0.1, poor: 0.25},
}

// webVitalNames keeps the exported metric series in a stable order.
var webVitalNames = []string{"CLS", "FCP", "INP", "LCP", "TTFB"}

type webVitalStat struct {
	buckets []uint64
	count   uint64
	sum     float64
	ratings map[string]uint64
}

var (
	webVitalsMu   sync.Mutex
	webVitalStats = map[string]*webVitalStat{}
)

func webVitalRating(def webVitalDef, value float64) string {
	switch {
	case value <= def.good:
		return "good"
	case value > def.poor:
		return "poor"
	default:
		return "needs-improvement"
	}
}

// recordWebVital validates and stores one sample. The stored rating is derived
// from the value on the server so a client cannot inflate its own rating.
func recordWebVital(payload WebVitalPayload) error {
	name := strings.ToUpper(strings.TrimSpace(payload.Name))
	def, ok := webVitalDefs[name]
	if !ok {
		return errors.New("unknown metric name")
	}
	if math.IsNaN(payload.Value) || math.IsInf(payload.Value, 0) || payload.Value < 0 || payload.Value > 1e9 {
		return errors.New("metric value out of range")
	}
	path := strings.TrimSpace(payload.Path)
	if path == "" || path[0] != '/' || len(path) > 200 {
		return errors.New("invalid path")
	}
	if len(payload.ID) > 64 {
		return errors.New("sample id too long")
	}
	switch strings.ToLower(strings.TrimSpace(payload.NavigationType)) {
	case "", "navigate", "reload", "back-forward", "back-forward-cache", "prerender":
	default:
		return errors.New("invalid navigation type")
	}
	source := strings.ToLower(strings.TrimSpace(payload.ClientSource))
	if source != "pwa" {
		source = "web"
	}

	rating := webVitalRating(def, payload.Value)

	webVitalsMu.Lock()
	defer webVitalsMu.Unlock()
	stat := webVitalStats[name]
	if stat == nil {
		stat = &webVitalStat{
			buckets: make([]uint64, len(def.bounds)),
			ratings: map[string]uint64{},
		}
		webVitalStats[name] = stat
	}
	stat.count++
	stat.sum += payload.Value
	stat.ratings[rating]++
	for i, bound := range def.bounds {
		if payload.Value <= bound {
			stat.buckets[i]++
		}
	}
	return nil
}

// WebVitalsHandler receives field Core Web Vitals samples from the SPA. The
// route is public because sign-in and signed-out pages still report timings;
// the client sends no cookies and the payload is bounded and non-identifying.
func WebVitalsHandler() gin.HandlerFunc {
	return func(c *gin.Context) {
		body, err := io.ReadAll(http.MaxBytesReader(c.Writer, c.Request.Body, maxWebVitalBody))
		if err != nil {
			var maxErr *http.MaxBytesError
			if errors.As(err, &maxErr) {
				c.JSON(http.StatusRequestEntityTooLarge, gin.H{
					"code":    "PAYLOAD_TOO_LARGE",
					"message": "Web vital sample is too large",
				})
				return
			}
			c.JSON(http.StatusBadRequest, gin.H{
				"code":    "INVALID_WEB_VITAL",
				"message": "Could not read web vital sample",
			})
			return
		}
		var payload WebVitalPayload
		if err := json.Unmarshal(body, &payload); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{
				"code":    "INVALID_WEB_VITAL",
				"message": "Invalid web vital sample",
			})
			return
		}
		if err := recordWebVital(payload); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{
				"code":    "INVALID_WEB_VITAL",
				"message": err.Error(),
			})
			return
		}
		c.Status(http.StatusNoContent)
	}
}

func writeWebVitalsMetrics(w io.Writer) {
	webVitalsMu.Lock()
	defer webVitalsMu.Unlock()

	fmt.Fprintln(w, "# HELP skulapp_web_vitals_milliseconds Field Core Web Vitals timings in milliseconds.")
	fmt.Fprintln(w, "# TYPE skulapp_web_vitals_milliseconds histogram")
	fmt.Fprintln(w, "# HELP skulapp_web_vitals_cls Field Cumulative Layout Shift samples.")
	fmt.Fprintln(w, "# TYPE skulapp_web_vitals_cls histogram")
	for _, name := range webVitalNames {
		stat := webVitalStats[name]
		if stat == nil {
			continue
		}
		def := webVitalDefs[name]
		if def.unit == "score" {
			for i, bound := range def.bounds {
				fmt.Fprintf(w, "skulapp_web_vitals_cls_bucket{le=%q} %d\n",
					strconv.FormatFloat(bound, 'g', -1, 64), stat.buckets[i])
			}
			fmt.Fprintf(w, "skulapp_web_vitals_cls_bucket{le=\"+Inf\"} %d\n", stat.count)
			fmt.Fprintf(w, "skulapp_web_vitals_cls_sum %g\n", stat.sum)
			fmt.Fprintf(w, "skulapp_web_vitals_cls_count %d\n", stat.count)
			continue
		}
		for i, bound := range def.bounds {
			fmt.Fprintf(w, "skulapp_web_vitals_milliseconds_bucket{metric=%q,le=%q} %d\n",
				name, strconv.FormatFloat(bound, 'g', -1, 64), stat.buckets[i])
		}
		fmt.Fprintf(w, "skulapp_web_vitals_milliseconds_bucket{metric=%q,le=\"+Inf\"} %d\n", name, stat.count)
		fmt.Fprintf(w, "skulapp_web_vitals_milliseconds_sum{metric=%q} %g\n", name, stat.sum)
		fmt.Fprintf(w, "skulapp_web_vitals_milliseconds_count{metric=%q} %d\n", name, stat.count)
	}

	fmt.Fprintln(w, "# HELP skulapp_web_vitals_samples_total Field Core Web Vitals samples by rating.")
	fmt.Fprintln(w, "# TYPE skulapp_web_vitals_samples_total counter")
	for _, name := range webVitalNames {
		stat := webVitalStats[name]
		if stat == nil {
			continue
		}
		for _, rating := range []string{"good", "needs-improvement", "poor"} {
			if n := stat.ratings[rating]; n > 0 {
				fmt.Fprintf(w, "skulapp_web_vitals_samples_total{metric=%q,rating=%q} %d\n", name, rating, n)
			}
		}
	}
}
