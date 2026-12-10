package platform

import (
	"context"
	"database/sql"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

// UpdateSubscription edits an existing subscription row by id: plan, billing
// status and auto-renew. A missing field keeps its current value.
func (h *Handler) UpdateSubscription(c *gin.Context) {
	subscriptionID := c.Param("id")
	var req struct {
		PlanID    string `json:"plan_id"`
		Status    string `json:"status"`
		AutoRenew *bool  `json:"auto_renew"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	status := strings.ToUpper(strings.TrimSpace(req.Status))

	result, err := h.q(c).Exec(
		`UPDATE subscriptions
		    SET plan_id = COALESCE(NULLIF($2, '')::uuid, plan_id),
		        status = COALESCE(NULLIF($3, ''), status),
		        auto_renew = COALESCE($4, auto_renew),
		        updated_at = now()
		  WHERE subscription_id = $1`,
		subscriptionID, strings.TrimSpace(req.PlanID), status, req.AutoRenew)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		validation.NotFound(c, "Subscription not found")
		return
	}
	c.JSON(http.StatusOK, gin.H{"subscription_id": subscriptionID})
}

// UpdateCurriculumVersion edits a version's label, description or start date.
// It refuses is_published = true: publishing must go through
// PublishCurriculumVersion, which first refuses a version whose learning areas
// have no mapped sub-strand. Sending true here used to skip that check.
// Unpublishing (is_published = false) stays here; it needs no mapping check.
func (h *Handler) UpdateCurriculumVersion(c *gin.Context) {
	versionID := c.Param("id")
	var req struct {
		VersionLabel  string `json:"version_label"`
		Description   string `json:"description"`
		EffectiveFrom string `json:"effective_from"`
		IsPublished   *bool  `json:"is_published"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	if req.IsPublished != nil && *req.IsPublished {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "is_published", Code: "INVALID", Message: "publishing is not allowed here; POST /api/v1/platform/curriculum/versions/" + versionID + "/publish checks the learning-area mapping first"},
		})
		return
	}

	result, err := h.q(c).Exec(
		`UPDATE curriculum_versions
		    SET version_label = COALESCE(NULLIF($2, ''), version_label),
		        description = COALESCE(NULLIF($3, ''), description),
		        effective_from = COALESCE(NULLIF($4, '')::date, effective_from),
		        is_published = COALESCE($5, is_published),
		        updated_at = now()
		  WHERE version_id = $1`,
		versionID, strings.TrimSpace(req.VersionLabel), req.Description,
		req.EffectiveFrom, req.IsPublished)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		validation.NotFound(c, "Curriculum version not found")
		return
	}
	c.JSON(http.StatusOK, gin.H{"version_id": versionID})
}

// PingIntegration answers the operations console's "ping" button. It checks
// what the platform can actually check from here: a database round trip and
// whether any payment channel is configured. It does not call the provider,
// and the answer says so.
func (h *Handler) PingIntegration(c *gin.Context) {
	var req struct {
		Name string `json:"name" binding:"required"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}

	started := time.Now()
	var one int
	err := h.q(c).QueryRow(`SELECT 1`).Scan(&one)
	latency := time.Since(started).Milliseconds()
	if err != nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{
			"name":       req.Name,
			"ok":         false,
			"status":     "unhealthy",
			"latency_ms": latency,
			"message":    "the platform database did not answer",
			"checked":    "database round trip",
		})
		return
	}

	var configured int
	_ = h.q(c).QueryRow(
		`SELECT count(*) FROM school_payment_channels WHERE status = 'ACTIVE'`).Scan(&configured)

	note := "Checked the platform database only; the provider API is not called from the API server yet."
	c.JSON(http.StatusOK, gin.H{
		"name":               req.Name,
		"ok":                 true,
		"status":             "healthy",
		"latency_ms":         latency,
		"configured_channels": configured,
		"checked":            "database round trip",
		"note":               note,
	})
}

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
	Onboarding  map[string]string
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

	snap := &setupSnapshot{Onboarding: map[string]string{}}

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

	var steps, draft string
	err = tx.QueryRowContext(ctx,
		`SELECT COALESCE(steps::text, '{}'), COALESCE(draft::text, '{}')
		   FROM platform_tenant_onboarding WHERE tenant_id = $1`, tenantID).Scan(&steps, &draft)
	if err == nil {
		snap.Onboarding["steps"] = steps
		snap.Onboarding["draft"] = draft
	} else if err != sql.ErrNoRows {
		return nil, err
	}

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

	yearIDs := map[string]string{}
	streamIDs := map[string]string{}
	catIDs := map[string]string{}
	var yearsN, termsN, classesN, categoriesN, structuresN, channelsN int

	err = h.withTenantTx(c.Request.Context(), targetID, actor, func(tx *sql.Tx) error {
		for _, yr := range snap.Years {
			var id string
			if err := tx.QueryRowContext(c.Request.Context(),
				`INSERT INTO academic_years (tenant_id, year_label, start_date, end_date, is_current)
				 VALUES ($1, $2, $3, $4, $5)
				 ON CONFLICT (tenant_id, year_label) DO UPDATE SET
				   start_date = EXCLUDED.start_date,
				   end_date = EXCLUDED.end_date,
				   is_current = EXCLUDED.is_current
				 RETURNING year_id`,
				targetID, yr.YearLabel, yr.StartDate, yr.EndDate, yr.IsCurrent).Scan(&id); err != nil {
				return err
			}
			yearIDs[yr.YearLabel] = id
			yearsN++
		}
		for _, t := range snap.Terms {
			yearID, ok := yearIDs[t.YearLabel]
			if !ok {
				continue
			}
			if _, err := tx.ExecContext(c.Request.Context(),
				`INSERT INTO terms (tenant_id, year_id, term_number, term_label, start_date, end_date)
				 VALUES ($1, $2, $3, $4, $5, $6)
				 ON CONFLICT (tenant_id, year_id, term_number) DO UPDATE SET
				   term_label = EXCLUDED.term_label,
				   start_date = EXCLUDED.start_date,
				   end_date = EXCLUDED.end_date`,
				targetID, yearID, t.TermNumber, t.TermLabel, t.StartDate, t.EndDate); err != nil {
				return err
			}
			termsN++
		}
		for _, name := range snap.Streams {
			var id string
			if err := tx.QueryRowContext(c.Request.Context(),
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
			if _, err := tx.ExecContext(c.Request.Context(),
				`INSERT INTO class_groups (tenant_id, year_id, grade_id, stream_id)
				 VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
				targetID, yearID, cg.GradeID, nullableString(streamID)); err != nil {
				return err
			}
			classesN++
		}
		for _, cat := range snap.Categories {
			if _, err := tx.ExecContext(c.Request.Context(),
				`INSERT INTO fee_categories (tenant_id, code, name, description, is_tuition, is_optional, requires_consent, is_active)
				 VALUES ($1, $2, $3, $4, $5, $6, $7, true)
				 ON CONFLICT (tenant_id, (upper(code))) WHERE tenant_id IS NOT NULL
				 DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description,
				   is_tuition = EXCLUDED.is_tuition, is_optional = EXCLUDED.is_optional,
				   requires_consent = EXCLUDED.requires_consent, is_active = true`,
				targetID, cat.Code, cat.Name, nullableString(cat.Description),
				cat.IsTuition, cat.IsOptional, cat.RequiresConsent); err != nil {
				return err
			}
			categoriesN++
		}
		rows, err := tx.QueryContext(c.Request.Context(),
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
			if _, err := tx.ExecContext(c.Request.Context(),
				`INSERT INTO fee_structures (tenant_id, academic_year_id, grade_id, category_id,
				 amount_per_term, amount_per_year, currency, is_mandatory, payment_frequency, due_day)
				 VALUES ($1, $2, $3, $4, $5, $6, 'KES', true, 'PER_TERM', 5)
				 ON CONFLICT (tenant_id, academic_year_id, grade_id, category_id) DO UPDATE SET
				   amount_per_term = EXCLUDED.amount_per_term,
				   amount_per_year = EXCLUDED.amount_per_year,
				   updated_at = CURRENT_TIMESTAMP`,
				targetID, yearID, fs.GradeID, catID, fs.AmountPerTerm, fs.AmountPerTerm); err != nil {
				return err
			}
			structuresN++
		}
		for _, ch := range snap.Channels {
			token, _ := generateRandomToken(16)
			if _, err := tx.ExecContext(c.Request.Context(),
				`INSERT INTO school_payment_channels (tenant_id, channel_type, shortcode_or_account, label,
				 environment, is_default, status, reference_format, routed_fee_categories, channel_token, c2b_registered)
				 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, false)
				 ON CONFLICT DO NOTHING`,
				targetID, ch.ChannelType, ch.ShortcodeOrAccount, ch.Label, ch.Environment,
				ch.IsDefault, ch.Status, ch.ReferenceFormat, ch.RoutedCategories, token); err != nil {
				return err
			}
			channelsN++
		}
		if len(snap.Onboarding) > 0 {
			if _, err := tx.ExecContext(c.Request.Context(),
				`INSERT INTO platform_tenant_onboarding (tenant_id, status, current_step, steps, draft, updated_by)
				 VALUES ($1, 'PENDING_SETUP', 'PROVISIONED', $2::jsonb, $3::jsonb, NULLIF($4, '')::uuid)
				 ON CONFLICT (tenant_id) DO UPDATE SET
				   steps = EXCLUDED.steps, draft = EXCLUDED.draft,
				   updated_by = EXCLUDED.updated_by, updated_at = now()`,
				targetID, snap.Onboarding["steps"], snap.Onboarding["draft"], actor); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		validation.DBError(c, err)
		return
	}

	h.auditPlatform(c, targetID, "SETUP_CLONED", map[string]any{
		"source_tenant_id": sourceID,
		"academic_years":   yearsN,
		"terms":            termsN,
		"class_groups":     classesN,
		"fee_categories":   categoriesN,
		"fee_structures":   structuresN,
		"channels":         channelsN,
	})
	c.JSON(http.StatusOK, gin.H{
		"tenant_id":        targetID,
		"source_tenant_id": sourceID,
		"academic_years":   yearsN,
		"terms":            termsN,
		"class_groups":     classesN,
		"fee_categories":   categoriesN,
		"fee_structures":   structuresN,
		"channels":         channelsN,
	})
}
