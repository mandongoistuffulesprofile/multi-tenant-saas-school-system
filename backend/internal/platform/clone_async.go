package platform

import (
	"context"
	"database/sql"
	"sort"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

// cloneJobTTL is how long a finished clone job stays readable before it is
// evicted from the in-memory store. Clone jobs are short-lived status objects;
// callers poll them within minutes.
const cloneJobTTL = time.Hour

// cloneJobMax caps the number of clone jobs kept in memory so a long-running
// process cannot grow without bound.
const cloneJobMax = 1000

type cloneJob struct {
	JobID          string         `json:"job_id"`
	TargetTenantID string         `json:"target_tenant_id"`
	SourceTenantID string         `json:"source_tenant_id"`
	Status         string         `json:"status"`
	Progress       int            `json:"progress"`
	Counts         map[string]int `json:"counts,omitempty"`
	Error          string         `json:"error,omitempty"`
	Snapshot       *setupSnapshot `json:"-"`
	CreatedAt      time.Time      `json:"created_at"`
	UpdatedAt      time.Time      `json:"updated_at"`
}

func (h *Handler) GetCloneJob(c *gin.Context) {
	jobID := c.Param("job_id")
	h.cloneMu.Lock()
	h.evictCloneJobsLocked()
	job, ok := h.cloneJobs[jobID]
	var copy cloneJob
	if ok {
		copy = *job
		if job.Counts != nil {
			copy.Counts = make(map[string]int, len(job.Counts))
			for k, v := range job.Counts {
				copy.Counts[k] = v
			}
		}
	}
	h.cloneMu.Unlock()
	if !ok || copy.TargetTenantID != c.Param("id") {
		validation.NotFound(c, "Clone job not found")
		return
	}
	c.JSON(200, copy)
}

// evictCloneJobsLocked removes expired finished jobs and enforces cloneJobMax.
// Caller must hold cloneMu.
func (h *Handler) evictCloneJobsLocked() {
	now := time.Now()
	for id, j := range h.cloneJobs {
		if j.Status == "done" || j.Status == "failed" {
			if now.Sub(j.UpdatedAt) > cloneJobTTL {
				delete(h.cloneJobs, id)
			}
		}
	}
	if len(h.cloneJobs) <= cloneJobMax {
		return
	}
	type cand struct {
		id       string
		finished bool
		t        time.Time
	}
	cands := make([]cand, 0, len(h.cloneJobs))
	for id, j := range h.cloneJobs {
		finished := j.Status == "done" || j.Status == "failed"
		cands = append(cands, cand{id: id, finished: finished, t: j.UpdatedAt})
	}
	// Finished jobs go first so in-flight jobs survive; then oldest first.
	sort.Slice(cands, func(i, k int) bool {
		if cands[i].finished != cands[k].finished {
			return cands[i].finished
		}
		return cands[i].t.Before(cands[k].t)
	})
	toRemove := len(h.cloneJobs) - cloneJobMax
	for i := 0; i < toRemove && i < len(cands); i++ {
		delete(h.cloneJobs, cands[i].id)
	}
}

func (h *Handler) doClone(ctx context.Context, targetID, sourceID, actor string, job *cloneJob) {
	h.cloneMu.Lock()
	snap := job.Snapshot
	job.Status = "running"
	job.UpdatedAt = time.Now()
	h.cloneMu.Unlock()
	_ = snap

	var err error

	yearIDs := map[string]string{}
	streamIDs := map[string]string{}
	catIDs := map[string]string{}
	var yearsN, termsN, classesN, categoriesN, structuresN, channelsN int

	err = h.withTenantTx(ctx, targetID, actor, func(tx *sql.Tx) error {
		for _, yr := range snap.Years {
			result, err := tx.ExecContext(ctx,
				`INSERT INTO academic_years (tenant_id, year_label, start_date, end_date, is_current)
				 VALUES ($1, $2, $3, $4, $5)
				 ON CONFLICT (tenant_id, year_label) DO UPDATE SET
				   start_date = EXCLUDED.start_date,
				   end_date = EXCLUDED.end_date,
				   is_current = EXCLUDED.is_current`,
				targetID, yr.YearLabel, yr.StartDate, yr.EndDate, yr.IsCurrent)
			if err != nil {
				return err
			}
			if written, _ := result.RowsAffected(); written > 0 {
				yearsN++
			}
			var id string
			if err := tx.QueryRowContext(ctx,
				`SELECT year_id FROM academic_years WHERE tenant_id = $1 AND year_label = $2`,
				targetID, yr.YearLabel).Scan(&id); err != nil {
				return err
			}
			yearIDs[yr.YearLabel] = id
		}
		for _, t := range snap.Terms {
			yearID, ok := yearIDs[t.YearLabel]
			if !ok {
				continue
			}
			result, err := tx.ExecContext(ctx,
				`INSERT INTO terms (tenant_id, year_id, term_number, term_label, start_date, end_date)
				 VALUES ($1, $2, $3, $4, $5, $6)
				 ON CONFLICT (tenant_id, year_id, term_number) DO UPDATE SET
				   term_label = EXCLUDED.term_label,
				   start_date = EXCLUDED.start_date,
				   end_date = EXCLUDED.end_date`,
				targetID, yearID, t.TermNumber, t.TermLabel, t.StartDate, t.EndDate)
			if err != nil {
				return err
			}
			if written, _ := result.RowsAffected(); written > 0 {
				termsN++
			}
		}
		for _, name := range snap.Streams {
			var id string
			if err := tx.QueryRowContext(ctx,
				`INSERT INTO streams (tenant_id, stream_name) VALUES ($1, $2)
				 ON CONFLICT (tenant_id, lower(stream_name)) DO UPDATE SET stream_name = EXCLUDED.stream_name
				 RETURNING stream_id`,
				targetID, name).Scan(&id); err != nil {
				return err
			}
			streamIDs[strings.ToLower(name)] = id
		}
		for _, cg := range snap.ClassGroups {
			yearID := ""
			for _, yr := range snap.Years {
				if yr.IsCurrent {
					yearID = yearIDs[yr.YearLabel]
					break
				}
			}
			if yearID == "" && len(snap.Years) > 0 {
				yearID = yearIDs[snap.Years[0].YearLabel]
			}
			if yearID == "" {
				break
			}
			streamID := streamIDs[strings.ToLower(cg.StreamName)]
			result, err := tx.ExecContext(ctx,
				`INSERT INTO class_groups (tenant_id, year_id, grade_id, stream_id)
				 VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
				targetID, yearID, cg.GradeID, nullableString(streamID))
			if err != nil {
				return err
			}
			// Count the row the statement wrote, not the attempt: ON CONFLICT
			// DO NOTHING reports no row for a class group that already exists.
			if written, _ := result.RowsAffected(); written > 0 {
				classesN++
			}
		}
		for _, cat := range snap.Categories {
			result, err := tx.ExecContext(ctx,
				`INSERT INTO fee_categories (tenant_id, code, name, description, is_tuition, is_optional, requires_consent, is_active)
				 VALUES ($1, $2, $3, $4, $5, $6, $7, true)
				 ON CONFLICT (tenant_id, (upper(code))) WHERE tenant_id IS NOT NULL
				 DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description,
				   is_tuition = EXCLUDED.is_tuition, is_optional = EXCLUDED.is_optional,
				   requires_consent = EXCLUDED.requires_consent, is_active = true`,
				targetID, cat.Code, cat.Name, nullableString(cat.Description),
				cat.IsTuition, cat.IsOptional, cat.RequiresConsent)
			if err != nil {
				return err
			}
			if written, _ := result.RowsAffected(); written > 0 {
				categoriesN++
			}
		}
		rows, err := tx.QueryContext(ctx,
			`SELECT category_id::text, code FROM fee_categories WHERE tenant_id = $1`, targetID)
		if err != nil {
			return err
		}
		for rows.Next() {
			var id, code string
			if err := rows.Scan(&id, &code); err != nil {
				rows.Close()
				return err
			}
			catIDs[strings.ToUpper(code)] = id
		}
		rows.Close()

		for _, fs := range snap.Structures {
			yearID, ok := yearIDs[fs.YearLabel]
			if !ok {
				continue
			}
			catID, ok := catIDs[strings.ToUpper(fs.CategoryCode)]
			if !ok {
				continue
			}
			result, err := tx.ExecContext(ctx,
				`INSERT INTO fee_structures (tenant_id, academic_year_id, grade_id, category_id,
				 amount_per_term, amount_per_year, currency, is_mandatory, payment_frequency, due_day)
				 VALUES ($1, $2, $3, $4, $5, $6, 'KES', true, 'PER_TERM', 5)
				 ON CONFLICT (tenant_id, academic_year_id, grade_id, category_id) DO UPDATE SET
				   amount_per_term = EXCLUDED.amount_per_term,
				   amount_per_year = EXCLUDED.amount_per_year,
				   updated_at = CURRENT_TIMESTAMP`,
				targetID, yearID, fs.GradeID, catID, fs.AmountPerTerm, fs.AmountPerTerm)
			if err != nil {
				return err
			}
			if written, _ := result.RowsAffected(); written > 0 {
				structuresN++
			}
		}
		for _, ch := range snap.Channels {
			token, _ := generateRandomToken(16)
			// The copy starts INACTIVE. school_payment_channels has a unique
			// index on shortcode_or_account for ACTIVE rows (migrations/0008),
			// so a copy that kept the source status would collide with the
			// source row and ON CONFLICT DO NOTHING would drop it without a
			// word. The school activates it once it knows the shortcode is its
			// own.
			result, err := tx.ExecContext(ctx,
				`INSERT INTO school_payment_channels (tenant_id, channel_type, shortcode_or_account, label,
				 environment, is_default, status, reference_format, routed_fee_categories, channel_token, c2b_registered)
				 VALUES ($1, $2, $3, $4, $5, false, 'INACTIVE', $6, $7, $8, false)
				 ON CONFLICT DO NOTHING`,
				targetID, ch.ChannelType, ch.ShortcodeOrAccount, ch.Label, ch.Environment,
				ch.ReferenceFormat, ch.RoutedCategories, token)
			if err != nil {
				return err
			}
			if written, _ := result.RowsAffected(); written > 0 {
				channelsN++
			}
		}
		return nil
	})

	if err != nil {
		h.cloneMu.Lock()
		job.Status = "failed"
		job.Error = err.Error()
		job.Snapshot = nil
		job.UpdatedAt = time.Now()
		h.cloneMu.Unlock()
		return
	}
	h.cloneMu.Lock()
	job.Counts = map[string]int{
		"academic_years": yearsN,
		"terms":          termsN,
		"class_groups":   classesN,
		"fee_categories": categoriesN,
		"fee_structures": structuresN,
		"channels":       channelsN,
	}
	job.Status = "done"
	job.Progress = 100
	job.Snapshot = nil
	job.UpdatedAt = time.Now()
	h.cloneMu.Unlock()
}
