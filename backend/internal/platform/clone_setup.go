package platform

import (
	"context"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

type cloneYear struct {
	YearLabel string
	StartDate string
	EndDate   string
	IsCurrent bool
}

type cloneTerm struct {
	YearLabel  string
	TermNumber int
	TermLabel  string
	StartDate  string
	EndDate    string
}

type cloneClassGroup struct {
	GradeID    string
	StreamName string
}

type cloneFeeCategory struct {
	Code            string
	Name            string
	Description     string
	IsTuition       bool
	IsOptional      bool
	RequiresConsent bool
}

type cloneFeeStructure struct {
	YearLabel     string
	GradeID       string
	CategoryCode  string
	AmountPerTerm float64
}

type cloneChannel struct {
	ChannelType        string
	ShortcodeOrAccount string
	Label              string
	Environment        string
	IsDefault          bool
	Status             string
	ReferenceFormat    string
	RoutedCategories   string
}

type setupSnapshot struct {
	Years       []cloneYear
	Terms       []cloneTerm
	Streams     []string
	ClassGroups []cloneClassGroup
	Categories  []cloneFeeCategory
	Structures  []cloneFeeStructure
	Channels    []cloneChannel
}

// readSetupSnapshot reads one tenant's setup rows. It needs its own transaction
// because the row-level security policy keys on one tenant at a time, and the
// clone reads a different tenant than the one it writes.
func (h *Handler) readSetupSnapshot(ctx context.Context, tenantID string) (*setupSnapshot, error) {
	tx, err := h.service.database.DB.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	if _, err := tx.ExecContext(ctx, `SELECT set_config('app.current_tenant_id', $1, true)`, tenantID); err != nil {
		return nil, err
	}

	snap := &setupSnapshot{}

	rows, err := tx.QueryContext(ctx,
		`SELECT year_label, to_char(start_date, 'YYYY-MM-DD'), to_char(end_date, 'YYYY-MM-DD'), is_current
		   FROM academic_years WHERE tenant_id = $1 ORDER BY year_label`, tenantID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var y cloneYear
		if err := rows.Scan(&y.YearLabel, &y.StartDate, &y.EndDate, &y.IsCurrent); err != nil {
			rows.Close()
			return nil, err
		}
		snap.Years = append(snap.Years, y)
	}
	rows.Close()

	rows, err = tx.QueryContext(ctx,
		`SELECT y.year_label, t.term_number, t.term_label,
		        to_char(t.start_date, 'YYYY-MM-DD'), to_char(t.end_date, 'YYYY-MM-DD')
		   FROM terms t
		   JOIN academic_years y ON y.year_id = t.year_id AND y.tenant_id = t.tenant_id
		  WHERE t.tenant_id = $1 ORDER BY y.year_label, t.term_number`, tenantID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var t cloneTerm
		if err := rows.Scan(&t.YearLabel, &t.TermNumber, &t.TermLabel, &t.StartDate, &t.EndDate); err != nil {
			rows.Close()
			return nil, err
		}
		snap.Terms = append(snap.Terms, t)
	}
	rows.Close()

	rows, err = tx.QueryContext(ctx, `SELECT stream_name FROM streams WHERE tenant_id = $1 ORDER BY stream_name`, tenantID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			rows.Close()
			return nil, err
		}
		snap.Streams = append(snap.Streams, name)
	}
	rows.Close()

	rows, err = tx.QueryContext(ctx,
		`SELECT cg.grade_id::text, COALESCE(s.stream_name, '')
		   FROM class_groups cg
		   LEFT JOIN streams s ON s.stream_id = cg.stream_id
		  WHERE cg.tenant_id = $1`, tenantID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var cg cloneClassGroup
		if err := rows.Scan(&cg.GradeID, &cg.StreamName); err != nil {
			rows.Close()
			return nil, err
		}
		snap.ClassGroups = append(snap.ClassGroups, cg)
	}
	rows.Close()

	rows, err = tx.QueryContext(ctx,
		`SELECT code, name, COALESCE(description, ''), is_tuition, is_optional, requires_consent
		   FROM fee_categories WHERE tenant_id = $1 ORDER BY code`, tenantID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var c cloneFeeCategory
		if err := rows.Scan(&c.Code, &c.Name, &c.Description, &c.IsTuition, &c.IsOptional, &c.RequiresConsent); err != nil {
			rows.Close()
			return nil, err
		}
		snap.Categories = append(snap.Categories, c)
	}
	rows.Close()

	rows, err = tx.QueryContext(ctx,
		`SELECT y.year_label, fs.grade_id::text, COALESCE(fc.code, ''), fs.amount_per_term
		   FROM fee_structures fs
		   JOIN academic_years y ON y.year_id = fs.academic_year_id AND y.tenant_id = fs.tenant_id
		   LEFT JOIN fee_categories fc ON fc.category_id = fs.category_id
		  WHERE fs.tenant_id = $1`, tenantID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var fs cloneFeeStructure
		if err := rows.Scan(&fs.YearLabel, &fs.GradeID, &fs.CategoryCode, &fs.AmountPerTerm); err != nil {
			rows.Close()
			return nil, err
		}
		snap.Structures = append(snap.Structures, fs)
	}
	rows.Close()

	rows, err = tx.QueryContext(ctx,
		`SELECT channel_type, shortcode_or_account, label, environment, is_default,
		        status, reference_format, COALESCE(routed_fee_categories::text, '{}')
		   FROM school_payment_channels WHERE tenant_id = $1`, tenantID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var ch cloneChannel
		if err := rows.Scan(&ch.ChannelType, &ch.ShortcodeOrAccount, &ch.Label, &ch.Environment,
			&ch.IsDefault, &ch.Status, &ch.ReferenceFormat, &ch.RoutedCategories); err != nil {
			rows.Close()
			return nil, err
		}
		snap.Channels = append(snap.Channels, ch)
	}
	rows.Close()

	return snap, tx.Commit()
}

// CloneSetupFrom copies another school's calendar, streams and class groups,
// fee categories, fee structures and payment channels into the target tenant.
// The setup wizard uses it to start a new school from a template school.
func (h *Handler) CloneSetupFrom(c *gin.Context) {
	targetID, ok := h.requireSetupTenant(c)
	if !ok {
		return
	}
	var req struct {
		SourceTenantID string `json:"source_tenant_id" binding:"required"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	sourceID := strings.TrimSpace(req.SourceTenantID)
	if sourceID == targetID {
		validation.Conflict(c, "A school cannot be cloned from itself")
		return
	}
	exists, _, err := h.tenantExists(c.Request.Context(), sourceID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	if !exists {
		validation.NotFound(c, "Source tenant not found")
		return
	}

	snap, err := h.readSetupSnapshot(c.Request.Context(), sourceID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	actor := c.GetString("user_id")

	job := &cloneJob{
		JobID:          uuid.NewString(),
		TargetTenantID: targetID,
		SourceTenantID: sourceID,
		Status:         "queued",
		Counts:         map[string]int{},
		CreatedAt:      time.Now(),
		UpdatedAt:      time.Now(),
	}
	job.Snapshot = snap

	h.cloneMu.Lock()
	h.evictCloneJobsLocked()
	h.cloneJobs[job.JobID] = job
	h.cloneMu.Unlock()

	go h.doClone(context.Background(), targetID, sourceID, actor, job)

	c.JSON(http.StatusAccepted, gin.H{"job_id": job.JobID, "status": "queued"})
}
