package timetable

import (
	"bytes"
	"compress/zlib"
	"fmt"
	"sort"
	"strings"
	"time"
)

// TimetablePDF renders the generated schedule as a printable PDF.
type TimetablePDF struct {
	SchoolName   string
	PrimaryColor string
	Schedule     []ScheduledSlot
	Periods      []Period
	Generated    time.Time
}

func (t TimetablePDF) Render() []byte {
	if t.Generated.IsZero() {
		t.Generated = time.Now()
	}
	allLabels := []string{"Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"}
	days := 5
	for _, s := range t.Schedule {
		if s.Day+1 > days {
			days = s.Day + 1
		}
	}
	if days > 7 {
		days = 7
	}
	dayLabels := allLabels[:days]
	// Group schedule by day.
	byDay := map[int][]ScheduledSlot{}
	for _, s := range t.Schedule {
		byDay[s.Day] = append(byDay[s.Day], s)
	}

	var lines []string
	lines = append(lines, orDefault(t.SchoolName, "School"))
	lines = append(lines, "TIMETABLE")
	lines = append(lines, "Generated "+t.Generated.Format("2 January 2006 15:04"))
	lines = append(lines, "")

	for d := 0; d < days; d++ {
		lines = append(lines, dayLabels[d])
		daySlots := byDay[d]
		// sort by period
		sort.Slice(daySlots, func(i, j int) bool { return daySlots[i].PeriodNum < daySlots[j].PeriodNum })
		if len(daySlots) == 0 {
			lines = append(lines, "  (no lessons scheduled)")
			lines = append(lines, "")
			continue
		}
		for _, s := range daySlots {
			room := s.Room
			if room == "" {
				room = "—"
			}
			lines = append(lines, fmt.Sprintf("  Period %d (%s-%s): %s  Room %s", s.PeriodNum, s.StartTime, s.EndTime, s.SubjectName, room))
		}
		lines = append(lines, "")
	}

	// Build a simple content stream.
	var b strings.Builder
	y := 800.0
	for _, line := range lines {
		if y < 60 {
			break
		}
		size := 10.0
		font := "F1"
		if line == orDefault(t.SchoolName, "School") {
			size = 14
			font = "F2"
			// school brand colour
			b.WriteString(hexToRGB(t.PrimaryColor) + " rg\n")
		} else if line == "TIMETABLE" {
			size = 12
			font = "F2"
		} else if contains(dayLabels, line) {
			size = 11
			font = "F2"
		} else if strings.HasPrefix(line, "  Period") {
			// colour-code by subject: extract subject after colon
			subj := ""
			if idx := strings.Index(line, ":"); idx >= 0 {
				part := strings.TrimSpace(line[idx+1:])
				// remove trailing room info
				if ridx := strings.Index(part, "Room"); ridx >= 0 {
					part = strings.TrimSpace(part[:ridx])
				}
				subj = part
			}
			b.WriteString(subjectColor(subj) + " rg\n")
		}
		fmt.Fprintf(&b, "BT /%s %.1f Tf 56 %.1f Td (%s) Tj ET\n", font, size, y, pdfEscape(line))
		b.WriteString("0 0 0 rg\n")
		y -= size + 6
	}

	pdf := &pdfWriter{}
	pdf.object("<< /Type /Catalog /Pages 2 0 R >>")
	pdf.object("<< /Type /Pages /Kids [3 0 R] /Count 1 >>")
	pdf.object("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 4 0 R >>")
	pdf.streamObject(b.String())
	pdf.object("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
	pdf.object("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>")
	return pdf.bytes()
}

func contains(list []string, v string) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

// pdfWriter and helpers copied from reports package.
type pdfWriter struct {
	buf     bytes.Buffer
	offsets []int
}

func (w *pdfWriter) object(body string) {
	w.offsets = append(w.offsets, w.buf.Len())
	fmt.Fprintf(&w.buf, "%d 0 obj\n%s\nendobj\n", len(w.offsets), body)
}

func (w *pdfWriter) streamObject(content string) {
	var compressed bytes.Buffer
	zw := zlib.NewWriter(&compressed)
	_, _ = zw.Write([]byte(content))
	_ = zw.Close()

	w.offsets = append(w.offsets, w.buf.Len())
	fmt.Fprintf(&w.buf, "%d 0 obj\n<< /Length %d /Filter /FlateDecode >>\nstream\n",
		len(w.offsets), compressed.Len())
	w.buf.Write(compressed.Bytes())
	w.buf.WriteString("\nendstream\nendobj\n")
}

func (w *pdfWriter) bytes() []byte {
	var out bytes.Buffer
	out.WriteString("%PDF-1.4\n")
	out.Write(w.buf.Bytes())

	xref := out.Len()
	fmt.Fprintf(&out, "xref\n0 %d\n", len(w.offsets)+1)
	out.WriteString("0000000000 65535 f \n")
	for _, offset := range w.offsets {
		fmt.Fprintf(&out, "%010d 00000 n \n", offset)
	}
	fmt.Fprintf(&out, "trailer\n<< /Size %d /Root 1 0 R /Info %d 0 R >>\nstartxref\n%d\n%%%%EOF\n",
		len(w.offsets)+1, len(w.offsets), xref)
	return out.Bytes()
}

func pdfEscape(text string) string {
	var b strings.Builder
	for _, r := range text {
		switch r {
		case '(', ')', '\\':
			b.WriteByte('\\')
			b.WriteRune(r)
		case '\n', '\r':
			b.WriteByte(' ')
		default:
			if r < 32 {
				b.WriteByte(' ')
				continue
			}
			b.WriteRune(r)
		}
	}
	return b.String()
}

func hexToRGB(hex string) string {
	hex = strings.TrimSpace(hex)
	if hex == "" {
		hex = "#16283A"
	}
	hex = strings.TrimPrefix(hex, "#")
	if len(hex) != 6 {
		return "0 0 0"
	}
	// parse hex
	var rv, gv, bv int
	_, _ = fmt.Sscanf(hex[0:2], "%x", &rv)
	_, _ = fmt.Sscanf(hex[2:4], "%x", &gv)
	_, _ = fmt.Sscanf(hex[4:6], "%x", &bv)
	return fmt.Sprintf("%.3f %.3f %.3f", float64(rv)/255.0, float64(gv)/255.0, float64(bv)/255.0)
}

var subjectPalette = []string{
	"0.85 0.33 0.31", "0.29 0.56 0.89", "0.30 0.69 0.31",
	"0.95 0.77 0.06", "0.61 0.35 0.71", "0.00 0.74 0.83",
}

func subjectColor(subject string) string {
	if subject == "" {
		return "0 0 0"
	}
	h := 0
	for _, c := range subject {
		h = h*31 + int(c)
	}
	if h < 0 {
		h = -h
	}
	return subjectPalette[h%len(subjectPalette)]
}

func orDefault(value, fallback string) string {
	if strings.TrimSpace(value) == "" {
		return fallback
	}
	return value
}