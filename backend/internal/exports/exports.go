package exports

import (
	"archive/zip"
	"bytes"
	"database/sql"
	"fmt"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/jmoiron/sqlx"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/middleware"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

type Handler struct{}

func NewHandler() *Handler { return &Handler{} }

func tenantTx(c *gin.Context) (*sqlx.Tx, bool) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return nil, false
	}
	return tx, true
}

func (h *Handler) ExportLearners(c *gin.Context) {
	tx, ok := tenantTx(c)
	if !ok {
		return
	}
	tenantID := c.GetString("tenant_id")
	format := c.DefaultQuery("format", "csv")

	idsParam := c.Query("ids")
	var ids []string
	if idsParam != "" {
		for _, id := range strings.Split(idsParam, ",") {
			id = strings.TrimSpace(id)
			if id != "" {
				ids = append(ids, id)
			}
		}
	}

	query := `SELECT l.admission_number, l.first_name, l.middle_name, l.last_name,
		COALESCE(l.status,''), COALESCE(g.grade_label,''), COALESCE(s.stream_name,''),
		COALESCE(gd.phone_number,'')
		FROM learners l
		LEFT JOIN class_groups cg ON cg.class_group_id = l.class_group_id
		LEFT JOIN grades g ON g.grade_id = cg.grade_id
		LEFT JOIN streams s ON s.stream_id = cg.stream_id
		LEFT JOIN guardians gd ON gd.guardian_id = (
			SELECT lg.guardian_id FROM learner_guardians lg WHERE lg.learner_id = l.learner_id LIMIT 1
		)
		WHERE l.tenant_id = $1`
	args := []interface{}{tenantID}
	if len(ids) > 0 {
		placeholders := make([]string, len(ids))
		for i, id := range ids {
			placeholders[i] = fmt.Sprintf("$%d", i+2)
			args = append(args, id)
		}
		query += " AND l.learner_id IN (" + strings.Join(placeholders, ",") + ")"
	}
	query += " ORDER BY l.admission_number"

	type row struct {
		Admission, First, Middle, Last, Status, Grade, Stream, GuardianPhone string
	}
	var rows []row
	r, err := tx.Query(query, args...)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer r.Close()
	for r.Next() {
		var rr row
		var middle sql.NullString
		if err := r.Scan(&rr.Admission, &rr.First, &middle, &rr.Last, &rr.Status, &rr.Grade, &rr.Stream, &rr.GuardianPhone); err != nil {
			validation.DBError(c, err)
			return
		}
		rr.Middle = middle.String
		rows = append(rows, rr)
	}

	if format == "xlsx" {
		var buf bytes.Buffer
		zw := zip.NewWriter(&buf)
		write := func(name, content string) {
			w, _ := zw.Create(name)
			_, _ = w.Write([]byte(content))
		}
		write("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`)
		write("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`)
		write("xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Learners" sheetId="1" r:id="rId1"/></sheets></workbook>`)
		write("xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`)

		escape := func(s string) string {
			s = strings.ReplaceAll(s, "&", "&amp;")
			s = strings.ReplaceAll(s, "<", "&lt;")
			s = strings.ReplaceAll(s, ">", "&gt;")
			return s
		}
		var out strings.Builder
		out.WriteString(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>`)
		writeRow := func(vals []string) {
			out.WriteString("<row>")
			for _, v := range vals {
				out.WriteString(`<c t="inlineStr"><is><t>` + escape(v) + `</t></is></c>`)
			}
			out.WriteString("</row>")
		}
		writeRow([]string{"Admission No", "First Name", "Middle Name", "Last Name", "Status", "Grade", "Stream", "Guardian Phone"})
		for _, r := range rows {
			writeRow([]string{r.Admission, r.First, r.Middle, r.Last, r.Status, r.Grade, r.Stream, r.GuardianPhone})
		}
		out.WriteString(`</sheetData></worksheet>`)
		write("xl/worksheets/sheet1.xml", out.String())
		_ = zw.Close()

		c.Header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
		c.Header("Content-Disposition", `attachment; filename="learners.xlsx"`)
		c.Data(http.StatusOK, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buf.Bytes())
		return
	}

	var b strings.Builder
	b.WriteString("Admission No,First Name,Middle Name,Last Name,Status,Grade,Stream,Guardian Phone\n")
	for _, r := range rows {
		b.WriteString(fmt.Sprintf("%s,%s,%s,%s,%s,%s,%s,%s\n",
			csvEscape(r.Admission), csvEscape(r.First), csvEscape(r.Middle), csvEscape(r.Last),
			csvEscape(r.Status), csvEscape(r.Grade), csvEscape(r.Stream), csvEscape(r.GuardianPhone)))
	}
	c.Header("Content-Type", "text/csv")
	c.Header("Content-Disposition", `attachment; filename="learners.csv"`)
	c.String(http.StatusOK, b.String())
}

func (h *Handler) ExportEvents(c *gin.Context) {
	tx, ok := tenantTx(c)
	if !ok {
		return
	}
	tenantID := c.GetString("tenant_id")
	format := c.DefaultQuery("format", "csv")

	rows, err := tx.Query(`SELECT title, COALESCE(description,''), event_date::text, COALESCE(image_url,''), created_at::text
		FROM school_events WHERE tenant_id = $1 AND deleted_at IS NULL ORDER BY event_date DESC`, tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer rows.Close()
	type ev struct{ Title, Desc, Date, Image, Created string }
	var out []ev
	for rows.Next() {
		var e ev
		if err := rows.Scan(&e.Title, &e.Desc, &e.Date, &e.Image, &e.Created); err != nil {
			validation.DBError(c, err)
			return
		}
		out = append(out, e)
	}

	if format == "xlsx" {
		var buf bytes.Buffer
		zw := zip.NewWriter(&buf)
		write := func(name, content string) { w, _ := zw.Create(name); _, _ = w.Write([]byte(content)) }
		write("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`)
		write("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`)
		write("xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Events" sheetId="1" r:id="rId1"/></sheets></workbook>`)
		write("xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`)
		escape := func(s string) string {
			s = strings.ReplaceAll(s, "&", "&amp;")
			s = strings.ReplaceAll(s, "<", "&lt;")
			s = strings.ReplaceAll(s, ">", "&gt;")
			return s
		}
		var b strings.Builder
		b.WriteString(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>`)
		wr := func(vals []string) {
			b.WriteString("<row>")
			for _, v := range vals {
				b.WriteString(`<c t="inlineStr"><is><t>` + escape(v) + `</t></is></c>`)
			}
			b.WriteString("</row>")
		}
		wr([]string{"Title", "Description", "Event Date", "Image URL", "Created At"})
		for _, e := range out {
			wr([]string{e.Title, e.Desc, e.Date, e.Image, e.Created})
		}
		b.WriteString(`</sheetData></worksheet>`)
		write("xl/worksheets/sheet1.xml", b.String())
		_ = zw.Close()
		c.Header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
		c.Header("Content-Disposition", `attachment; filename="events.xlsx"`)
		c.Data(http.StatusOK, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buf.Bytes())
		return
	}

	var b strings.Builder
	b.WriteString("Title,Description,Event Date,Image URL,Created At\n")
	for _, e := range out {
		b.WriteString(fmt.Sprintf("%s,%s,%s,%s,%s\n", csvEscape(e.Title), csvEscape(e.Desc), csvEscape(e.Date), csvEscape(e.Image), csvEscape(e.Created)))
	}
	c.Header("Content-Type", "text/csv")
	c.Header("Content-Disposition", `attachment; filename="events.csv"`)
	c.String(http.StatusOK, b.String())
}

func csvEscape(v string) string {
	if strings.ContainsAny(v, ",\"\n") {
		return "\"" + strings.ReplaceAll(v, "\"", "\"\"") + "\""
	}
	return v
}
