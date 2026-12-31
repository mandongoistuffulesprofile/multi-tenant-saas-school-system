package platform

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/lib/pq"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/audit"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/config"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/ledger"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

// generateRandomToken returns a hex string of n random bytes. Used for
// school_payment_channels.channel_token (NOT NULL) when provisioning a new
// tenant's payment channels.
func generateRandomToken(n int) (string, error) {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

// seedStandardFeeCategories creates the standard Kenyan school fee categories
// for a new tenant. These are custom categories (tenant_id = tenantID) that
// correspond to the global defaults but are owned by the school so they can
// be customized (amounts, mandatory/optional, etc.).
func (h *Handler) seedStandardFeeCategories(ctx context.Context, tx *sql.Tx, tenantID, actor string) error {
	standardCategories := []struct {
		Code            string
		Name            string
		Description     string
		IsTuition       bool
		IsOptional      bool
		RequiresConsent bool
	}{
		{"MEALS", "Meals", "School meals / feeding program", false, true, true},
		{"TRANSPORT", "Transport", "School transport / bus fees", false, true, true},
		{"UNIFORM", "Uniform", "School uniform", false, true, false},
		{"EXAM", "Examination", "Internal examination fees", false, false, false},
		{"ACTIVITY", "Activity", "Co-curricular activities", false, true, true},
		{"BOARDING", "Boarding", "Boarding / accommodation fees", false, true, false},
		{"OTHER", "Other", "Miscellaneous fees", false, true, true},
		{"PTA", "PTA Levy", "Parent-Teacher Association levy", false, true, true},
		{"DEVELOPMENT", "Development Fund", "School infrastructure development fund", false, true, true},
		{"ICT", "ICT Levy", "Information & Communication Technology levy", false, true, true},
	}

	for _, cat := range standardCategories {
		_, err := tx.ExecContext(ctx,
			`INSERT INTO fee_categories (tenant_id, code, name, description, is_tuition, is_optional, requires_consent, is_active)
			 VALUES ($1,$2,$3,$4,$5,$6,$7,true)
			 ON CONFLICT (tenant_id, (upper(code))) WHERE tenant_id IS NOT NULL DO NOTHING`,
			tenantID, cat.Code, cat.Name, cat.Description, cat.IsTuition, cat.IsOptional, cat.RequiresConsent)
		if err != nil {
			return err
		}
	}
	return nil
}

type OnboardingState struct {
	TenantID    string          `json:"tenant_id"`
	Status      string          `json:"status"`
	CurrentStep string          `json:"current_step"`
	Steps       json.RawMessage `json:"steps"`
	Draft       json.RawMessage `json:"draft"`
	Readiness   json.RawMessage `json:"readiness"`
	CreatedBy   *string         `json:"created_by,omitempty"`
	UpdatedBy   *string         `json:"updated_by,omitempty"`
	HandedOffAt *string         `json:"handed_off_at,omitempty"`
	CreatedAt   string          `json:"created_at"`
	UpdatedAt   string          `json:"updated_at"`
}

type ReadinessCheck struct {
	Code    string `json:"code"`
	Status  string `json:"status"` // ok|warn|block
	Message string `json:"message"`
}

// SetupSchool is the school-profile slice the setup wizard edits and echoes
// back in its header and review step.
type SetupSchool struct {
	SchoolName  string `json:"school_name"`
	Subdomain   string `json:"subdomain"`
	SchoolType  string `json:"school_type"`
	FundingMode string `json:"funding_mode"`
	County      string `json:"county"`
	SubCounty   string `json:"sub_county"`
	Address     string `json:"address"`
	NemisCode   string `json:"nemis_code"`
	KemisCode   string `json:"kemis_code"`
	KnecCode    string `json:"knec_code"`
	Status      string `json:"status"`
	HostsJunior bool   `json:"hosts_junior"`
}

// SetupGrade is a row of the global grades reference table. The structure and
// finance steps pick from it instead of typing raw grade IDs.
type SetupGrade struct {
	GradeID        string `json:"grade_id"`
	GradeLabel     string `json:"grade_label"`
	LevelBand      string `json:"level_band"`
	LessonsPerWeek int    `json:"lessons_per_week"`
}

type ReadinessResult struct {
	Ready       bool             `json:"ready"`
	Checks      []ReadinessCheck `json:"checks"`
	EvaluatedAt string           `json:"evaluated_at"`
}

// seedBaselineChartOfAccounts creates the baseline chart of accounts for a
// tenant, from the one definition the demo seed is also generated from
// (internal/ledger). Without these rows an in-kind intake is refused with
// "chart of accounts has no INV_FOOD account", so a school onboarded through
// the wizard could not use in-kind or the value ledger at all. It is
// idempotent, so every setup step that can be the first one may call it.
func seedBaselineChartOfAccounts(ctx context.Context, tx *sql.Tx, tenantID string) error {
	for _, account := range ledger.BaselineChart {
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO ledger_accounts (tenant_id, code, name, type)
			 VALUES ($1,$2,$3,$4)
			 ON CONFLICT (tenant_id, code) DO NOTHING`,
			tenantID, account.Code, account.Name, account.Type); err != nil {
			return err
		}
	}
	return nil
}

func (h *Handler) ensureOnboarding(ctx context.Context, tenantID, actor string) error {
	_, err := h.qctx(ctx).Exec(
		`INSERT INTO platform_tenant_onboarding (tenant_id, status, current_step, created_by, updated_by)
		 VALUES ($1, 'PENDING_SETUP', 'PROVISIONED', NULLIF($2,'')::uuid, NULLIF($2,'')::uuid)
		 ON CONFLICT (tenant_id) DO NOTHING`, tenantID, actor)
	return err
}

func (h *Handler) getOnboarding(ctx context.Context, tenantID string) (*OnboardingState, error) {
	var st OnboardingState
	var steps, draft, ready []byte
	var createdBy, updatedBy, handed sql.NullString
	err := h.qctx(ctx).QueryRow(
		`SELECT tenant_id, status, current_step, steps, draft, readiness, created_by::text, updated_by::text, handed_off_at::text, created_at::text, updated_at::text
		 FROM platform_tenant_onboarding WHERE tenant_id = $1`, tenantID).
		Scan(&st.TenantID, &st.Status, &st.CurrentStep, &steps, &draft, &ready, &createdBy, &updatedBy, &handed, &st.CreatedAt, &st.UpdatedAt)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	st.Steps, st.Draft, st.Readiness = steps, draft, ready
	if createdBy.Valid {
		st.CreatedBy = &createdBy.String
	}
	if updatedBy.Valid {
		st.UpdatedBy = &updatedBy.String
	}
	if handed.Valid {
		st.HandedOffAt = &handed.String
	}
	return &st, nil
}

func (h *Handler) updateOnboarding(ctx context.Context, tenantID, status, step, actor string, patchSteps, patchDraft map[string]any) error {
	stepsJSON, _ := json.Marshal(patchSteps)
	draftJSON, _ := json.Marshal(patchDraft)
	_, err := h.qctx(ctx).Exec(
		`INSERT INTO platform_tenant_onboarding (tenant_id, status, current_step, steps, draft, updated_by)
		 VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, NULLIF($6,'')::uuid)
		 ON CONFLICT (tenant_id) DO UPDATE SET
		   status = CASE
		     WHEN platform_tenant_onboarding.status IN ('READY_FOR_HANDOFF','HANDED_OFF','LEGACY_COMPLETE')
		       AND EXCLUDED.status = 'IN_PROGRESS'
		     THEN platform_tenant_onboarding.status
		     ELSE EXCLUDED.status
		   END,
		   current_step = CASE
		     WHEN platform_tenant_onboarding.status IN ('READY_FOR_HANDOFF','HANDED_OFF','LEGACY_COMPLETE')
		       AND EXCLUDED.status = 'IN_PROGRESS'
		     THEN platform_tenant_onboarding.current_step
		     ELSE EXCLUDED.current_step
		   END,
		   steps = COALESCE(platform_tenant_onboarding.steps,'{}'::jsonb) || EXCLUDED.steps,
		   draft = COALESCE(platform_tenant_onboarding.draft,'{}'::jsonb) || EXCLUDED.draft,
		   updated_by = NULLIF($6,'')::uuid,
		   updated_at = CURRENT_TIMESTAMP`, tenantID, status, step, string(stepsJSON), string(draftJSON), actor)
	return err
}

func (h *Handler) tenantExists(ctx context.Context, tenantID string) (bool, string, error) {
	var status string
	err := h.qctx(ctx).QueryRow(`SELECT status FROM schools WHERE tenant_id = $1`, tenantID).Scan(&status)
	if err == sql.ErrNoRows {
		return false, "", nil
	}
	if err != nil {
		return false, "", err
	}
	return true, status, nil
}

func (h *Handler) requireSetupTenant(c *gin.Context) (string, bool) {
	tenantID := c.Param("id")
	ok, schoolStatus, err := h.tenantExists(c.Request.Context(), tenantID)
	if err != nil {
		validation.DBError(c, err)
		return "", false
	}
	if !ok {
		validation.NotFound(c, "Tenant not found")
		return "", false
	}
	if schoolStatus == "SUSPENDED" {
		validation.Conflict(c, "Tenant is suspended; reactivate before setup")
		return "", false
	}
	_ = h.ensureOnboarding(c.Request.Context(), tenantID, c.GetString("user_id"))
	return tenantID, true
}

func (h *Handler) GetTenantOnboarding(c *gin.Context) {
	tenantID, ok := h.requireSetupTenant(c)
	if !ok {
		return
	}
	state, err := h.getOnboarding(c.Request.Context(), tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	if state == nil {
		state = &OnboardingState{TenantID: tenantID, Status: "PENDING_SETUP", CurrentStep: "PROVISIONED", Steps: []byte("{}"), Draft: []byte("{}"), Readiness: []byte("{}")}
	}
	readiness, _ := h.computeReadiness(c.Request.Context(), tenantID)
	school, _ := h.setupSchool(c.Request.Context(), tenantID)
	grades, _ := h.setupGrades(c.Request.Context())
	staffAccess, _ := h.setupStaffAccess(c.Request.Context(), tenantID)
	c.JSON(http.StatusOK, gin.H{
		"onboarding":   state,
		"readiness":    readiness,
		"school":       school,
		"grades":       grades,
		"staff_access": staffAccess,
	})
}

func (h *Handler) setupSchool(ctx context.Context, tenantID string) (*SetupSchool, error) {
	school := &SetupSchool{}
	err := h.qctx(ctx).QueryRow(
		`SELECT COALESCE(school_name,''), COALESCE(subdomain,''), COALESCE(school_type,''),
		        COALESCE(funding_mode,''), COALESCE(county,''), COALESCE(sub_county,''),
		        COALESCE(address,''), COALESCE(nemis_code,''), COALESCE(kemis_code,''),
		        COALESCE(knec_code,''), COALESCE(status,''), COALESCE(hosts_junior,false)
		 FROM schools WHERE tenant_id = $1`, tenantID).
		Scan(&school.SchoolName, &school.Subdomain, &school.SchoolType, &school.FundingMode,
			&school.County, &school.SubCounty, &school.Address, &school.NemisCode,
			&school.KemisCode, &school.KnecCode, &school.Status, &school.HostsJunior)
	if err != nil {
		return nil, err
	}
	return school, nil
}

// setupStaffAccess lists the tenant's active staff with whether each one has a
// way to sign in. Like computeReadiness it pins one connection because the RLS
// settings are session-local.
func (h *Handler) setupStaffAccess(ctx context.Context, tenantID string) ([]SetupStaffAccess, error) {
	tx, err := h.service.database.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	if _, err := tx.ExecContext(ctx, `SELECT set_config('app.current_tenant_id', $1, true)`, tenantID); err != nil {
		return nil, err
	}
	rows, err := tx.QueryContext(ctx,
		`SELECT tm.user_id::text, tm.role,
		        TRIM(CONCAT(COALESCE(u.first_name,''), ' ', COALESCE(u.last_name,''))),
		        COALESCE(u.first_name,''), COALESCE(u.last_name,''),
		        COALESCE(u.phone_number,''), COALESCE(u.email::text,''),
		        (u.password_hash IS NOT NULL AND u.status = 'ACTIVE'),
		        live.expires_at::text
		 FROM tenant_memberships tm
		 JOIN users u ON u.user_id = tm.user_id
		 LEFT JOIN LATERAL (
		     SELECT MIN(it.expires_at) AS expires_at FROM invite_tokens it
		      WHERE it.tenant_id = tm.tenant_id AND it.user_id = tm.user_id
		        AND it.used_at IS NULL AND it.expires_at > now()
		 ) live ON true
		 WHERE tm.tenant_id = $1 AND tm.status = 'ACTIVE'
		 ORDER BY tm.created_at`, tenantID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	staff := make([]SetupStaffAccess, 0)
	for rows.Next() {
		var row SetupStaffAccess
		var canSignIn bool
		var expires sql.NullString
		if err := rows.Scan(&row.UserID, &row.Role, &row.Name, &row.FirstName, &row.LastName, &row.PhoneNumber, &row.Email, &canSignIn, &expires); err != nil {
			return nil, err
		}
		switch {
		case canSignIn:
			row.InviteStatus = "CAN_SIGN_IN"
		case expires.Valid:
			row.InviteStatus = "INVITED"
			row.InviteExpiresAt = &expires.String
		default:
			row.InviteStatus = "NO_INVITE"
		}
		staff = append(staff, row)
	}
	return staff, rows.Err()
}

func (h *Handler) setupGrades(ctx context.Context) ([]SetupGrade, error) {
	rows, err := h.qctx(ctx).Query(
		`SELECT grade_id, grade_label, level_band, lessons_per_week FROM grades
		 ORDER BY CASE level_band WHEN 'EYE' THEN 0 WHEN 'LOWER_PRIMARY' THEN 1
		          WHEN 'UPPER_PRIMARY' THEN 2 WHEN 'JSS' THEN 3 ELSE 4 END, grade_label`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	grades := make([]SetupGrade, 0, 11)
	for rows.Next() {
		var g SetupGrade
		if err := rows.Scan(&g.GradeID, &g.GradeLabel, &g.LevelBand, &g.LessonsPerWeek); err != nil {
			return nil, err
		}
		grades = append(grades, g)
	}
	return grades, rows.Err()
}

// staffSigninCheck turns the two staff counts into the handoff gate. An account
// with no password and no invite cannot sign in at all, so it blocks handoff; an
// unused invite is a way in the invitee has not taken up yet, so it only warns.
func staffSigninCheck(withoutInvite, invited int) ReadinessCheck {
	switch {
	case withoutInvite > 0:
		return ReadinessCheck{"staff_signin", "block", fmt.Sprintf(
			"%d staff account(s) cannot sign in: they have no password and no invite. Send each one an invite link.", withoutInvite)}
	case invited > 0:
		return ReadinessCheck{"staff_signin", "warn", fmt.Sprintf(
			"%d staff account(s) hold an invite but have not set a password yet.", invited)}
	default:
		return ReadinessCheck{"staff_signin", "ok", "Every active staff account can sign in or holds an invite"}
	}
}

func (h *Handler) computeReadiness(ctx context.Context, tenantID string) (ReadinessResult, error) {
	// RLS policies key off app.current_tenant_id, which is session-local — a
	// *sql.DB pool hands out a different connection to each Exec/Query, so the
	// counts would silently see zero rows and report false "block"s. Run the
	// whole evaluation on one pinned connection instead.
	tx, err := h.service.database.BeginTx(ctx, nil)
	if err != nil {
		return ReadinessResult{}, err
	}
	defer func() { _ = tx.Rollback() }()
	if _, err := tx.ExecContext(ctx, `SELECT set_config('app.current_tenant_id', $1, true)`, tenantID); err != nil {
		return ReadinessResult{}, err
	}
	checks := []ReadinessCheck{}
	var adminCount int
	if err := tx.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM tenant_memberships WHERE tenant_id=$1 AND role='SCHOOL_ADMIN' AND status='ACTIVE'`, tenantID).Scan(&adminCount); err != nil {
		return ReadinessResult{}, err
	}
	if adminCount > 0 {
		checks = append(checks, ReadinessCheck{"school_admin", "ok", "School admin assigned"})
	} else {
		checks = append(checks, ReadinessCheck{"school_admin", "block", "No active school admin membership"})
	}

	var yearCount, currentYear int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM academic_years WHERE tenant_id=$1`, tenantID).Scan(&yearCount); err != nil {
		return ReadinessResult{}, err
	}
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM academic_years WHERE tenant_id=$1 AND is_current=true`, tenantID).Scan(&currentYear); err != nil {
		return ReadinessResult{}, err
	}
	if yearCount == 0 {
		checks = append(checks, ReadinessCheck{"academic_year", "block", "No academic year created"})
	}
	if yearCount > 0 && currentYear == 0 {
		checks = append(checks, ReadinessCheck{"current_year", "warn", "No academic year marked current"})
	}
	if currentYear > 0 {
		checks = append(checks, ReadinessCheck{"current_year", "ok", "Current academic year set"})
	}

	var termCount int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM terms t JOIN academic_years y ON y.year_id=t.year_id WHERE y.tenant_id=$1`, tenantID).Scan(&termCount); err != nil {
		return ReadinessResult{}, err
	}
	if termCount == 0 {
		checks = append(checks, ReadinessCheck{"terms", "block", "No terms configured"})
	} else {
		checks = append(checks, ReadinessCheck{"terms", "ok", "Terms configured"})
	}

	var cgCount int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM class_groups WHERE tenant_id=$1`, tenantID).Scan(&cgCount); err != nil {
		return ReadinessResult{}, err
	}
	if cgCount == 0 {
		checks = append(checks, ReadinessCheck{"structure", "warn", "No class groups/streams created"})
	} else {
		checks = append(checks, ReadinessCheck{"structure", "ok", "Class groups configured"})
	}

	var feeStruct int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM fee_structures WHERE tenant_id=$1`, tenantID).Scan(&feeStruct); err != nil {
		return ReadinessResult{}, err
	}
	if feeStruct == 0 {
		checks = append(checks, ReadinessCheck{"finance", "warn", "No fee structures created"})
	} else {
		checks = append(checks, ReadinessCheck{"finance", "ok", "Fee structures configured"})
	}

	// No chart of accounts means nothing can post: in-kind intake and the value
	// ledger both refuse. Setup seeds these now, so zero here means a tenant
	// created outside the wizard.
	var accountCount int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM ledger_accounts WHERE tenant_id=$1`, tenantID).Scan(&accountCount); err != nil {
		return ReadinessResult{}, err
	}
	if accountCount == 0 {
		checks = append(checks, ReadinessCheck{"ledger", "warn", "No chart of accounts: in-kind intake and the value ledger cannot post"})
	} else {
		checks = append(checks, ReadinessCheck{"ledger", "ok", "Chart of accounts seeded"})
	}

	var channelCount int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM school_payment_channels WHERE tenant_id=$1`, tenantID).Scan(&channelCount); err != nil {
		return ReadinessResult{}, err
	}
	if channelCount == 0 {
		checks = append(checks, ReadinessCheck{"payment_channels", "warn", "No payment channels configured"})
	} else {
		checks = append(checks, ReadinessCheck{"payment_channels", "ok", "Payment channels configured"})
	}

	// Handoff means the school can actually use the accounts it was given. An
	// active staff account with no password has no way in; an unused invite is a
	// way in the invitee has not taken up yet, so it warns instead of blocking.
	const staffNoAccess = `FROM tenant_memberships tm JOIN users u ON u.user_id = tm.user_id
		 WHERE tm.tenant_id = $1 AND tm.status = 'ACTIVE'
		   AND NOT (u.password_hash IS NOT NULL AND u.status = 'ACTIVE')`
	const liveInvite = `EXISTS (SELECT 1 FROM invite_tokens it
		 WHERE it.tenant_id = tm.tenant_id AND it.user_id = tm.user_id
		   AND it.used_at IS NULL AND it.expires_at > now())`
	var staffWithoutInvite, staffInvited int
	if err := tx.QueryRowContext(ctx,
		`SELECT COUNT(*) `+staffNoAccess+` AND NOT `+liveInvite, tenantID).Scan(&staffWithoutInvite); err != nil {
		return ReadinessResult{}, err
	}
	if err := tx.QueryRowContext(ctx,
		`SELECT COUNT(*) `+staffNoAccess+` AND `+liveInvite, tenantID).Scan(&staffInvited); err != nil {
		return ReadinessResult{}, err
	}
	checks = append(checks, staffSigninCheck(staffWithoutInvite, staffInvited))

	ready := true
	for _, ck := range checks {
		if ck.Status == "block" {
			ready = false
			break
		}
	}
	if err := tx.Commit(); err != nil {
		return ReadinessResult{}, err
	}
	return ReadinessResult{Ready: ready, Checks: checks, EvaluatedAt: time.Now().UTC().Format(time.RFC3339)}, nil
}

func (h *Handler) withTenantTx(ctx context.Context, tenantID, actor string, fn func(*sql.Tx) error) error {
	tx, err := h.service.database.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() {
		if err != nil {
			_ = tx.Rollback()
		}
	}()
	if _, err = tx.ExecContext(ctx, `SELECT set_config('app.current_tenant_id', $1, true)`, tenantID); err != nil {
		return err
	}
	if actor != "" {
		// Every statement below runs inside this transaction; if the actor scope
		// fails and is ignored, the transaction is aborted and the caller only sees
		// a confusing failure at Commit.
		if _, err = tx.ExecContext(ctx, `SELECT set_config('app.current_user_id', $1, true)`, actor); err != nil {
			return err
		}
	}
	if err = fn(tx); err != nil {
		return err
	}
	return tx.Commit()
}

// auditPlatform records a platform-onboarding action against the tenant it
// changed. It uses the shared audit helper so the event lands in the same
// audit_events columns the tenant audit log and platform console read.
func (h *Handler) auditPlatform(c *gin.Context, tenantID, action string, detail map[string]any) {
	if detail == nil {
		detail = map[string]any{}
	}
	detail["target_tenant_id"] = tenantID
	audit.TenantAction(h.q(c), c, action, "platform_onboarding", "", detail)
}

func (h *Handler) SetupProfile(c *gin.Context) {
	tenantID, ok := h.requireSetupTenant(c)
	if !ok {
		return
	}
	var req map[string]any
	if err := c.ShouldBindJSON(&req); err != nil {
		validation.BadRequest(c, "Invalid request", nil)
		return
	}
	allowed := map[string]bool{"school_name": true, "school_type": true, "funding_mode": true, "county": true, "sub_county": true, "address": true, "nemis_code": true, "knec_code": true, "kemis_code": true, "default_locale": true, "hosts_junior": true}
	sets := []string{"updated_at = now()"}
	args := []any{}
	i := 1
	for k, v := range req {
		if !allowed[k] {
			continue
		}
		if k == "hosts_junior" {
			switch val := v.(type) {
			case bool:
				v = val
			case string:
				v = strings.EqualFold(strings.TrimSpace(val), "true")
			default:
				v = false
			}
		}
		if k == "nemis_code" {
			if s, ok := v.(string); ok {
				v = strings.ToUpper(strings.TrimSpace(strings.ReplaceAll(s, " ", "")))
			}
		}
		sets = append(sets, fmt.Sprintf("%s=$%d", k, i))
		args = append(args, v)
		i++
	}
	if len(args) == 0 {
		c.JSON(http.StatusOK, gin.H{"tenant_id": tenantID})
		return
	}
	args = append(args, tenantID)
	actor := c.GetString("user_id")
	err := h.withTenantTx(c.Request.Context(), tenantID, actor, func(tx *sql.Tx) error {
		if _, e := tx.ExecContext(c.Request.Context(), `UPDATE schools SET `+strings.Join(sets, ",")+` WHERE tenant_id=$`+strconv.Itoa(i), args...); e != nil {
			return e
		}
		// The profile step is the first one a tenant completes, so the ledger
		// is usable from then on even if the finance step is skipped.
		return seedBaselineChartOfAccounts(c.Request.Context(), tx, tenantID)
	})
	if err != nil {
		if strings.Contains(err.Error(), "uq_schools_nemis") {
			validation.Conflict(c, "NEMIS code already in use")
			return
		}
		validation.DBError(c, err)
		return
	}
	_ = h.updateOnboarding(c.Request.Context(), tenantID, "IN_PROGRESS", "PROFILE", actor, map[string]any{"profile": "done"}, map[string]any{"profile": req})
	h.auditPlatform(c, tenantID, "PLATFORM_SETUP_PROFILE", map[string]any{"fields": len(args) - 1})
	c.JSON(http.StatusOK, gin.H{"tenant_id": tenantID, "step": "PROFILE"})
}

// Requests for the platform setup steps. They are named so the same payload can
// be applied by the HTTP handlers and exercised directly by tests.
type setupTerm struct {
	TermName  string `json:"term_name" binding:"required"`
	StartDate string `json:"start_date" binding:"required"`
	EndDate   string `json:"end_date" binding:"required"`
}

type setupCalendarRequest struct {
	YearLabel  string      `json:"year_label" binding:"required"`
	StartDate  string      `json:"start_date" binding:"required"`
	EndDate    string      `json:"end_date" binding:"required"`
	SetCurrent bool        `json:"set_current"`
	Terms      []setupTerm `json:"terms"`
}

type setupClassGroup struct {
	GradeID    string `json:"grade_id" binding:"required"`
	StreamID   string `json:"stream_id"`
	StreamName string `json:"stream_name"`
}

type setupStructureRequest struct {
	Streams             []string          `json:"streams"`
	ClassGroups         []setupClassGroup `json:"class_groups"`
	CurriculumVersionID string            `json:"curriculum_version_id"`
	GradingMode         string            `json:"grading_mode"`
}

type setupFinanceCategory struct {
	Name        string `json:"name" binding:"required"`
	Code        string `json:"code" binding:"required"`
	Description string `json:"description"`
	IsMandatory bool   `json:"is_mandatory"`
}

type setupFinanceStructure struct {
	GradeID      string  `json:"grade_id" binding:"required"`
	CategoryCode string  `json:"category_code"`
	YearID       string  `json:"year_id"`
	Amount       float64 `json:"amount" binding:"required"`
	Term         string  `json:"term"`
}

type setupFinanceChannel struct {
	ChannelType         string   `json:"channel_type" binding:"required"`
	ShortcodeOrAccount  string   `json:"shortcode_or_account" binding:"required"`
	Label               string   `json:"label" binding:"required"`
	Environment         string   `json:"environment"`
	IsDefault           bool     `json:"is_default"`
	RoutedFeeCategories []string `json:"routed_fee_categories"`
}

type setupFinanceRequest struct {
	Categories      []setupFinanceCategory  `json:"categories"`
	Structures      []setupFinanceStructure `json:"structures"`
	Channels        []setupFinanceChannel   `json:"channels"`
	GradeIDs        []string                `json:"grade_ids"`
	FinanceSettings map[string]any          `json:"finance_settings"`
}

var (
	errFeeYearRequired      = errors.New("create the current academic year before saving the fee schedule")
	errFeeUnknownCategory   = errors.New("unknown fee category")
	errFeeMissingGrade      = errors.New("fee structure has no grade")
	errFeeNonPositiveAmount = errors.New("fee amount must be greater than zero")
)

// applyCalendar creates or updates one academic year and its terms. Re-saving
// the same year updates dates and labels in place instead of appending a second
// set of terms, which is what the resumable setup wizard needs.
func (h *Handler) applyCalendar(ctx context.Context, tx *sql.Tx, tenantID string, req setupCalendarRequest) (string, error) {
	if len(req.Terms) > 3 {
		return "", fmt.Errorf("a Kenyan academic year has at most three terms")
	}
	if req.SetCurrent {
		if _, err := tx.ExecContext(ctx, `UPDATE academic_years SET is_current=false WHERE tenant_id=$1`, tenantID); err != nil {
			return "", err
		}
	}
	var yearID string
	err := tx.QueryRowContext(ctx,
		`INSERT INTO academic_years (tenant_id, year_label, start_date, end_date, is_current)
		 VALUES ($1,$2,$3,$4,$5)
		 ON CONFLICT (tenant_id, year_label) DO UPDATE SET
		   is_current = EXCLUDED.is_current,
		   start_date = EXCLUDED.start_date,
		   end_date = EXCLUDED.end_date
		 RETURNING year_id`,
		tenantID, req.YearLabel, req.StartDate, req.EndDate, req.SetCurrent).Scan(&yearID)
	if err != nil {
		return "", err
	}
	for i, t := range req.Terms {
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO terms (tenant_id, year_id, term_number, term_label, start_date, end_date)
			 VALUES ($1,$2,$3,$4,$5,$6)
			 ON CONFLICT (tenant_id, year_id, term_number) DO UPDATE SET
			   term_label = EXCLUDED.term_label,
			   start_date = EXCLUDED.start_date,
			   end_date = EXCLUDED.end_date`,
			tenantID, yearID, i+1, t.TermName, t.StartDate, t.EndDate); err != nil {
			return "", err
		}
	}
	return yearID, nil
}

// applyStructure creates the streams and class groups for the current academic
// year. Both inserts are keyed, so re-running the step is a no-op rather than a
// second set of classes.
func (h *Handler) applyStructure(ctx context.Context, tx *sql.Tx, tenantID string, req setupStructureRequest) error {
	var yearID string
	if err := tx.QueryRowContext(ctx,
		`SELECT year_id FROM academic_years WHERE tenant_id=$1 AND is_current=true ORDER BY created_at DESC LIMIT 1`,
		tenantID).Scan(&yearID); err != nil {
		return fmt.Errorf("current academic year required")
	}
	streamMap := map[string]string{}
	for _, sn := range req.Streams {
		sn = strings.TrimSpace(sn)
		if sn == "" {
			continue
		}
		var sid string
		if err := tx.QueryRowContext(ctx,
			`INSERT INTO streams (tenant_id, stream_name) VALUES ($1,$2)
			 ON CONFLICT (tenant_id, lower(stream_name)) DO UPDATE SET stream_name = EXCLUDED.stream_name
			 RETURNING stream_id`,
			tenantID, sn).Scan(&sid); err != nil {
			return err
		}
		streamMap[strings.ToLower(sn)] = sid
	}
	for _, cg := range req.ClassGroups {
		sid := cg.StreamID
		if sid == "" && cg.StreamName != "" {
			sid = streamMap[strings.ToLower(strings.TrimSpace(cg.StreamName))]
		}
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO class_groups (tenant_id, year_id, grade_id, stream_id)
			 VALUES ($1,$2,$3,$4)
			 ON CONFLICT (tenant_id, year_id, grade_id,
			              (COALESCE(stream_id, '00000000-0000-0000-0000-000000000000'::uuid)))
			 DO NOTHING`,
			tenantID, yearID, cg.GradeID, nullableString(sid)); err != nil {
			return err
		}
	}
	return nil
}

// applyFinance creates the baseline fee category, per-grade fee structures and
// optional M-PESA channels. Categories and structures update in place so a
// corrected amount replaces the previous one instead of adding another row.
func (h *Handler) applyFinance(ctx context.Context, tx *sql.Tx, tenantID string, req setupFinanceRequest) error {
	// Seed standard Kenyan fee categories for this tenant.
	if err := h.seedStandardFeeCategories(ctx, tx, tenantID, ""); err != nil {
		return err
	}
	if err := seedBaselineChartOfAccounts(ctx, tx, tenantID); err != nil {
		return err
	}
	type feeCategoryRef struct {
		id        string
		mandatory bool
	}
	categoryByCode := map[string]feeCategoryRef{}
	firstCode := ""
	for _, cat := range req.Categories {
		code := strings.ToUpper(strings.TrimSpace(cat.Code))
		name := strings.TrimSpace(cat.Name)
		if code == "" || name == "" {
			continue
		}
		if firstCode == "" {
			firstCode = code
		}
		isTuition := code == "TUITION"
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO fee_categories (tenant_id, code, name, description, is_tuition, is_optional, requires_consent, is_active)
			 VALUES ($1,$2,$3,$4,$5,$6,false,true)
			 ON CONFLICT (tenant_id, (upper(code))) WHERE tenant_id IS NOT NULL
			 DO UPDATE SET
			   name = EXCLUDED.name,
			   description = EXCLUDED.description,
			   is_tuition = EXCLUDED.is_tuition,
			   is_optional = EXCLUDED.is_optional,
			   requires_consent = EXCLUDED.requires_consent,
			   is_active = true`,
			tenantID, code, name, nullableString(cat.Description), isTuition, !cat.IsMandatory); err != nil {
			return err
		}
		categoryByCode[code] = feeCategoryRef{mandatory: cat.IsMandatory}
	}
	for code, ref := range categoryByCode {
		if err := tx.QueryRowContext(ctx,
			`SELECT category_id FROM fee_categories WHERE tenant_id=$1 AND upper(code)=upper($2)`,
			tenantID, code).Scan(&ref.id); err != nil {
			return err
		}
		categoryByCode[code] = ref
	}
	var defaultYear string
	_ = tx.QueryRowContext(ctx, `SELECT year_id FROM academic_years WHERE tenant_id=$1 AND is_current=true ORDER BY created_at DESC LIMIT 1`, tenantID).Scan(&defaultYear)
	// category_id is a UUID FK. Use the category the structure names; fall back
	// to the global TUITION reference when the caller sent no categories.
	var fallbackCatID string
	if firstCode == "" {
		if e := tx.QueryRowContext(ctx,
			`SELECT category_id FROM fee_categories WHERE tenant_id IS NULL AND code='TUITION'`).Scan(&fallbackCatID); e != nil {
			return e
		}
	} else {
		fallbackCatID = categoryByCode[firstCode].id
	}
	if len(req.Structures) > 0 && defaultYear == "" {
		return errFeeYearRequired
	}
	kept := map[string]bool{}
	for _, fs := range req.Structures {
		if fs.GradeID == "" {
			return errFeeMissingGrade
		}
		if fs.Amount <= 0 {
			return fmt.Errorf("%w (%s)", errFeeNonPositiveAmount, fs.GradeID)
		}
		code := strings.ToUpper(strings.TrimSpace(fs.CategoryCode))
		catID := fallbackCatID
		mandatory := true
		if code != "" {
			ref, ok := categoryByCode[code]
			if !ok {
				return fmt.Errorf("%w %q", errFeeUnknownCategory, code)
			}
			catID = ref.id
			mandatory = ref.mandatory
		}
		yid := fs.YearID
		if yid == "" {
			yid = defaultYear
		}
		if yid == "" {
			return errFeeYearRequired
		}
		// The wizard captures a per-term amount. A Kenyan year has three terms.
		annual := fs.Amount * 3
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO fee_structures (tenant_id, academic_year_id, grade_id, category_id,
			 amount_per_term, amount_per_year, currency, is_mandatory, payment_frequency, due_day)
			 VALUES ($1,$2,$3,$4,$5,$6,'KES',$7,'PER_TERM',5)
			 ON CONFLICT (tenant_id, academic_year_id, grade_id, category_id) DO UPDATE SET
			   amount_per_term = EXCLUDED.amount_per_term,
			   amount_per_year = EXCLUDED.amount_per_year,
			   currency = EXCLUDED.currency,
			   is_mandatory = EXCLUDED.is_mandatory,
			   payment_frequency = EXCLUDED.payment_frequency,
			   due_day = EXCLUDED.due_day,
			   updated_at = CURRENT_TIMESTAMP`,
			tenantID, yid, fs.GradeID, catID, fs.Amount, annual, mandatory); err != nil {
			return err
		}
		if yid == defaultYear {
			kept[fs.GradeID+"|"+catID] = true
		}
	}
	// Re-saving the baseline replaces the current year's rows: amounts cleared
	// to zero or categories removed in the wizard must not keep billing.
	if defaultYear != "" {
		rows, err := tx.QueryContext(ctx,
			`SELECT structure_id::text, grade_id, category_id::text FROM fee_structures
			 WHERE tenant_id=$1 AND academic_year_id=$2`, tenantID, defaultYear)
		if err != nil {
			return err
		}
		stale := []string{}
		for rows.Next() {
			var id, gradeID, catID string
			if err := rows.Scan(&id, &gradeID, &catID); err != nil {
				rows.Close()
				return err
			}
			if !kept[gradeID+"|"+catID] {
				stale = append(stale, id)
			}
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return err
		}
		rows.Close()
		for _, id := range stale {
			if _, err := tx.ExecContext(ctx,
				`DELETE FROM fee_structures WHERE tenant_id=$1 AND structure_id=$2`, tenantID, id); err != nil {
				return err
			}
		}
	}
	for _, ch := range req.Channels {
		env := ch.Environment
		if env == "" {
			env = "PRODUCTION"
		}
		// routed_fee_categories is a text[]; passing a JSON string here fails with
		// "malformed array literal", which previously broke every finance save
		// that included a payment channel.
		tok, _ := generateRandomToken(16)
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO school_payment_channels (tenant_id, channel_type, shortcode_or_account, label, environment, is_default, status, reference_format, routed_fee_categories, channel_token, c2b_registered)
			 VALUES ($1,$2,$3,$4,$5,$6,'ACTIVE','ACCOUNT_NUMBER',$7,$8,false) ON CONFLICT DO NOTHING`,
			tenantID, ch.ChannelType, ch.ShortcodeOrAccount, ch.Label, env, ch.IsDefault, pq.Array(ch.RoutedFeeCategories), tok); err != nil {
			return err
		}
	}
	if len(req.FinanceSettings) > 0 {
		if _, err := tx.ExecContext(ctx, `INSERT INTO school_finance_settings (tenant_id) VALUES ($1) ON CONFLICT DO NOTHING`, tenantID); err != nil {
			return err
		}
		sets := []string{}
		args := []any{}
		i := 1
		for k, v := range req.FinanceSettings {
			if k == "tenant_id" {
				continue
			}
			sets = append(sets, fmt.Sprintf("%s=$%d", k, i))
			args = append(args, v)
			i++
		}
		if len(sets) > 0 {
			args = append(args, tenantID)
			if _, err := tx.ExecContext(ctx, `UPDATE school_finance_settings SET `+strings.Join(sets, ",")+` WHERE tenant_id=$`+strconv.Itoa(i), args...); err != nil {
				return err
			}
		}
	}
	return nil
}

func (h *Handler) SetupCalendar(c *gin.Context) {
	tenantID, ok := h.requireSetupTenant(c)
	if !ok {
		return
	}
	var req setupCalendarRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		validation.BadRequest(c, "Invalid request", nil)
		return
	}
	if len(req.Terms) > 3 {
		validation.BadRequest(c, "A Kenyan academic year has at most three terms", nil)
		return
	}
	actor := c.GetString("user_id")
	var yearID string
	err := h.withTenantTx(c.Request.Context(), tenantID, actor, func(tx *sql.Tx) error {
		var e error
		yearID, e = h.applyCalendar(c.Request.Context(), tx, tenantID, req)
		return e
	})
	if err != nil {
		validation.DBError(c, err)
		return
	}
	_ = h.updateOnboarding(c.Request.Context(), tenantID, "IN_PROGRESS", "CALENDAR", actor, map[string]any{"calendar": "done"}, map[string]any{"calendar": req})
	h.auditPlatform(c, tenantID, "PLATFORM_SETUP_CALENDAR", map[string]any{"year_label": req.YearLabel, "terms": len(req.Terms)})
	c.JSON(http.StatusOK, gin.H{"tenant_id": tenantID, "step": "CALENDAR", "year_id": yearID})
}

func (h *Handler) SetupStructure(c *gin.Context) {
	tenantID, ok := h.requireSetupTenant(c)
	if !ok {
		return
	}
	var req setupStructureRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		validation.BadRequest(c, "Invalid request", nil)
		return
	}
	actor := c.GetString("user_id")
	err := h.withTenantTx(c.Request.Context(), tenantID, actor, func(tx *sql.Tx) error {
		return h.applyStructure(c.Request.Context(), tx, tenantID, req)
	})
	if err != nil {
		validation.DBError(c, err)
		return
	}
	_ = h.updateOnboarding(c.Request.Context(), tenantID, "IN_PROGRESS", "STRUCTURE", actor, map[string]any{"structure": "done"}, map[string]any{"structure": req})
	h.auditPlatform(c, tenantID, "PLATFORM_SETUP_STRUCTURE", map[string]any{"streams": len(req.Streams), "class_groups": len(req.ClassGroups)})
	c.JSON(http.StatusOK, gin.H{"tenant_id": tenantID, "step": "STRUCTURE"})
}

func (h *Handler) SetupFinance(c *gin.Context) {
	tenantID, ok := h.requireSetupTenant(c)
	if !ok {
		return
	}
	var req setupFinanceRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		validation.BadRequest(c, "Invalid request", nil)
		return
	}
	actor := c.GetString("user_id")
	err := h.withTenantTx(c.Request.Context(), tenantID, actor, func(tx *sql.Tx) error {
		return h.applyFinance(c.Request.Context(), tx, tenantID, req)
	})
	if err != nil {
		if errors.Is(err, errFeeYearRequired) || errors.Is(err, errFeeUnknownCategory) ||
			errors.Is(err, errFeeMissingGrade) || errors.Is(err, errFeeNonPositiveAmount) {
			validation.BadRequest(c, err.Error(), nil)
			return
		}
		validation.DBError(c, err)
		return
	}
	_ = h.updateOnboarding(c.Request.Context(), tenantID, "IN_PROGRESS", "FINANCE", actor, map[string]any{"finance": "done"}, map[string]any{"finance": req})
	h.auditPlatform(c, tenantID, "PLATFORM_SETUP_FINANCE", map[string]any{"categories": len(req.Categories), "structures": len(req.Structures), "channels": len(req.Channels)})
	c.JSON(http.StatusOK, gin.H{"tenant_id": tenantID, "step": "FINANCE"})
}

// seededStaffInvite is one row of the handoff list the Seeds step returns: who
// was seeded, and whether they can already sign in, hold an invite, or have no
// way in yet. InviteURL is present only when this request minted the token —
// the plaintext is never stored, so a later copy has to issue a new one.
type seededStaffInvite struct {
	UserID       string `json:"user_id"`
	Name         string `json:"name"`
	PhoneNumber  string `json:"phone_number"`
	Email        string `json:"email"`
	InviteStatus string `json:"invite_status"` // CAN_SIGN_IN | INVITED | NO_INVITE
	InviteURL    string `json:"invite_url,omitempty"`
}

// SetupStaffAccess is a staff account and whether it has any way to sign in.
type SetupStaffAccess struct {
	UserID          string  `json:"user_id"`
	Name            string  `json:"name"`
	FirstName       string  `json:"first_name"`
	LastName        string  `json:"last_name"`
	Role            string  `json:"role"`
	PhoneNumber     string  `json:"phone_number"`
	Email           string  `json:"email"`
	InviteStatus    string  `json:"invite_status"` // CAN_SIGN_IN | INVITED | NO_INVITE
	InviteExpiresAt *string `json:"invite_expires_at,omitempty"`
}

var (
	errSetupStaffNotFound  = errors.New("staff member not found in this school")
	errSetupStaffActive    = errors.New("staff member can already sign in")
	errSetupStaffProtected  = errors.New("protected staff account cannot be removed here")
	errSetupStaffInvalidRole = errors.New("invalid staff role")
	errSetupStaffLastAdmin   = errors.New("last active school admin")
)

// schoolBaseForTenant is the origin the school's pages live on, so an invite
// link opens on the school address rather than the platform address. The school
// row is read inside the caller's tenant transaction; the tenant id is the
// fallback because a school's tenant id is its subdomain.
func schoolBaseForTenant(ctx context.Context, tx *sql.Tx, tenantID string) string {
	var subdomain string
	if err := tx.QueryRowContext(ctx,
		`SELECT COALESCE(subdomain, '') FROM schools WHERE tenant_id = $1`, tenantID,
	).Scan(&subdomain); err != nil || strings.TrimSpace(subdomain) == "" {
		subdomain = tenantID
	}
	return config.SchoolBaseURL(subdomain)
}

func inviteAcceptURL(ctx context.Context, tx *sql.Tx, tenantID, token string) string {
	return fmt.Sprintf("%s/invite/accept?token=%s", schoolBaseForTenant(ctx, tx, tenantID), token)
}

func hashSetupInviteToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

// staffHasLiveInvite reports whether the account already holds an unused invite
// that has not expired.
func staffHasLiveInvite(ctx context.Context, tx *sql.Tx, tenantID, userID string) (bool, error) {
	var live bool
	err := tx.QueryRowContext(ctx,
		`SELECT EXISTS(SELECT 1 FROM invite_tokens
		               WHERE tenant_id=$1 AND user_id=$2 AND used_at IS NULL AND expires_at > now())`,
		tenantID, userID).Scan(&live)
	return live, err
}

// issueStaffInvite mints a single-use invite (7 days) and returns the plaintext
// token, which only the caller can still read.
func issueStaffInvite(ctx context.Context, tx *sql.Tx, tenantID, userID, ip string) (string, error) {
	token, err := generateRandomToken(32)
	if err != nil {
		return "", err
	}
	if _, err := tx.ExecContext(ctx,
		`INSERT INTO invite_tokens (user_id, tenant_id, token_hash, expires_at, created_by_ip)
		 VALUES ($1, $2, $3, now() + interval '7 days', NULLIF($4,'')::inet)`,
		userID, tenantID, hashSetupInviteToken(token), ip); err != nil {
		return "", err
	}
	return token, nil
}

func (h *Handler) SetupSeeds(c *gin.Context) {
	tenantID, ok := h.requireSetupTenant(c)
	if !ok {
		return
	}
	var req struct {
		Staff    []map[string]any `json:"staff"`
		Learners []map[string]any `json:"learners"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		validation.BadRequest(c, "Invalid request", nil)
		return
	}
	actor := c.GetString("user_id")
	seededStaff := make([]seededStaffInvite, 0, len(req.Staff))
	err := h.withTenantTx(c.Request.Context(), tenantID, actor, func(tx *sql.Tx) error {
		for _, st := range req.Staff {
			first, _ := st["first_name"].(string)
			last, _ := st["last_name"].(string)
			phone, _ := st["phone_number"].(string)
			email, _ := st["email"].(string)
			role, _ := st["role"].(string)
			role = strings.ToUpper(strings.TrimSpace(role))
			if role == "" {
				role = "TEACHER"
			}
			switch role {
			case "HEAD", "DEPUTY", "BURSAR", "CLERK", "TEACHER":
			default:
				role = "TEACHER"
			}
			if strings.TrimSpace(first) == "" || strings.TrimSpace(last) == "" {
				continue
			}
			// Kenyan staff lists often have no email at all; a phone number alone
			// identifies the person. Rows with neither identifier are unusable.
			if strings.TrimSpace(phone) == "" && strings.TrimSpace(email) == "" {
				continue
			}
			var uid string
			_ = tx.QueryRowContext(c.Request.Context(), `INSERT INTO users (email, phone_number, status) VALUES (NULLIF($1,''), NULLIF($2,''), 'ACTIVE') ON CONFLICT DO NOTHING RETURNING user_id`, strings.ToLower(strings.TrimSpace(email)), strings.TrimSpace(phone)).Scan(&uid)
			if uid == "" && strings.TrimSpace(phone) != "" {
				_ = tx.QueryRowContext(c.Request.Context(), `SELECT user_id FROM users WHERE phone_number=$1 LIMIT 1`, strings.TrimSpace(phone)).Scan(&uid)
			}
			if uid == "" && strings.TrimSpace(email) != "" {
				_ = tx.QueryRowContext(c.Request.Context(), `SELECT user_id FROM users WHERE LOWER(email)=LOWER($1) LIMIT 1`, strings.TrimSpace(email)).Scan(&uid)
			}
			if uid == "" {
				continue
			}
			if _, err := tx.ExecContext(c.Request.Context(), `INSERT INTO tenant_memberships (user_id, tenant_id, role, status) VALUES ($1,$2,$3,'ACTIVE') ON CONFLICT DO NOTHING`, uid, tenantID, role); err != nil {
				return err
			}
			// The name lives on the account. The wizard's handoff list has to name
			// the person each invite belongs to, and a seeded teacher has no staff
			// profile yet. COALESCE keeps a name the person already set.
			if _, err := tx.ExecContext(c.Request.Context(),
				`UPDATE users SET first_name = COALESCE(NULLIF(first_name,''), $1),
				        last_name = COALESCE(NULLIF(last_name,''), $2)
				 WHERE user_id = $3`,
				strings.TrimSpace(first), strings.TrimSpace(last), uid); err != nil {
				return err
			}

			// A seeded teacher has no password, so without an invite there is no way
			// in. Mint one here and hand the plaintext back to the admin; accepting it
			// sets the password and activates the account (auth.InviteAccept).
			entry := seededStaffInvite{
				UserID:       uid,
				Name:         strings.TrimSpace(first + " " + last),
				PhoneNumber:  strings.TrimSpace(phone),
				Email:        strings.ToLower(strings.TrimSpace(email)),
				InviteStatus: "INVITED",
			}
			var hasPassword bool
			if err := tx.QueryRowContext(c.Request.Context(),
				`SELECT password_hash IS NOT NULL AND status = 'ACTIVE' FROM users WHERE user_id = $1`, uid).Scan(&hasPassword); err != nil {
				return err
			}
			if hasPassword {
				entry.InviteStatus = "CAN_SIGN_IN"
			} else {
				live, err := staffHasLiveInvite(c.Request.Context(), tx, tenantID, uid)
				if err != nil {
					return err
				}
				if !live {
					token, err := issueStaffInvite(c.Request.Context(), tx, tenantID, uid, c.ClientIP())
					if err != nil {
						return err
					}
					entry.InviteURL = inviteAcceptURL(c.Request.Context(), tx, tenantID, token)
				}
			}
			seededStaff = append(seededStaff, entry)
		}
		var yearID, cgID string
		_ = tx.QueryRowContext(c.Request.Context(), `SELECT year_id FROM academic_years WHERE tenant_id=$1 AND is_current=true ORDER BY created_at DESC LIMIT 1`, tenantID).Scan(&yearID)
		if yearID != "" {
			_ = tx.QueryRowContext(c.Request.Context(), `SELECT class_group_id FROM class_groups WHERE tenant_id=$1 AND year_id=$2 ORDER BY created_at LIMIT 1`, tenantID, yearID).Scan(&cgID)
		}
		for _, lr := range req.Learners {
			first, _ := lr["first_name"].(string)
			last, _ := lr["last_name"].(string)
			adm, _ := lr["admission_number"].(string)
			if strings.TrimSpace(first) == "" || strings.TrimSpace(last) == "" {
				continue
			}
			if strings.TrimSpace(adm) == "" {
				adm = fmt.Sprintf("TMP-%d", time.Now().UnixNano()%1000000)
			}
			var lid string
			err := tx.QueryRowContext(c.Request.Context(),
				`INSERT INTO learners (tenant_id, first_name, last_name, admission_number, status)
				 VALUES ($1,$2,$3,$4,'ACTIVE') ON CONFLICT (tenant_id, admission_number) DO NOTHING RETURNING learner_id`,
				tenantID, strings.TrimSpace(first), strings.TrimSpace(last), strings.TrimSpace(adm)).Scan(&lid)
			if err == sql.ErrNoRows {
				_ = tx.QueryRowContext(c.Request.Context(), `SELECT learner_id FROM learners WHERE tenant_id=$1 AND admission_number=$2`, tenantID, strings.TrimSpace(adm)).Scan(&lid)
			}
			if err != nil && err != sql.ErrNoRows {
				return err
			}
			if lid != "" && yearID != "" {
				if _, err := tx.ExecContext(c.Request.Context(), `INSERT INTO enrolments (tenant_id, learner_id, year_id, class_group_id, status) VALUES ($1,$2,$3,$4,'ACTIVE') ON CONFLICT DO NOTHING`, tenantID, lid, yearID, nullableString(cgID)); err != nil {
					return err
				}
			}
		}
		return nil
	})
	if err != nil {
		validation.DBError(c, err)
		return
	}
	_ = h.updateOnboarding(c.Request.Context(), tenantID, "IN_PROGRESS", "SEEDS", actor, map[string]any{"seeds": "done"}, map[string]any{"seeds": req})
	h.auditPlatform(c, tenantID, "PLATFORM_SETUP_SEEDS", map[string]any{"staff": len(req.Staff), "learners": len(req.Learners)})
	c.JSON(http.StatusOK, gin.H{"tenant_id": tenantID, "step": "SEEDS", "staff": seededStaff})
}

// SetupStaffInvite mints a fresh invite for one staff account and returns the
// link. Only a hash is stored, so the link can only be shown at the moment it is
// issued — the wizard's copy action calls this instead of keeping it.
func (h *Handler) SetupStaffInvite(c *gin.Context) {
	tenantID, ok := h.requireSetupTenant(c)
	if !ok {
		return
	}
	userID := c.Param("user_id")
	actor := c.GetString("user_id")
	inviteURL := ""
	err := h.withTenantTx(c.Request.Context(), tenantID, actor, func(tx *sql.Tx) error {
		var canSignIn bool
		err := tx.QueryRowContext(c.Request.Context(),
			`SELECT u.password_hash IS NOT NULL AND u.status = 'ACTIVE'
			 FROM tenant_memberships tm JOIN users u ON u.user_id = tm.user_id
			 WHERE tm.tenant_id = $1 AND tm.user_id = $2 AND tm.status = 'ACTIVE'`,
			tenantID, userID).Scan(&canSignIn)
		if err == sql.ErrNoRows {
			return errSetupStaffNotFound
		}
		if err != nil {
			return err
		}
		// Replacing the credentials of a working account from the setup wizard is
		// not this action; a password reset belongs to the account owner.
		if canSignIn {
			return errSetupStaffActive
		}
		token, err := issueStaffInvite(c.Request.Context(), tx, tenantID, userID, c.ClientIP())
		if err != nil {
			return err
		}
		inviteURL = inviteAcceptURL(c.Request.Context(), tx, tenantID, token)
		return nil
	})
	switch {
	case errors.Is(err, errSetupStaffNotFound):
		validation.NotFound(c, "Staff member not found in this school")
	case errors.Is(err, errSetupStaffActive):
		validation.Conflict(c, "This account can already sign in and does not need an invite")
	case err != nil:
		validation.DBError(c, err)
	default:
		h.auditPlatform(c, tenantID, "PLATFORM_SETUP_STAFF_INVITE", map[string]any{"user_id": userID})
		c.JSON(http.StatusOK, gin.H{
			"tenant_id":     tenantID,
			"user_id":       userID,
			"invite_status": "INVITED",
			"invite_url":    inviteURL,
		})
	}
}

// SetupStaffReset mints a fresh invite for any active staff account, including
// one that can already sign in. Accepting the invite sets a new password, so
// it works as a platform-admin password reset after an email correction.
func (h *Handler) SetupStaffReset(c *gin.Context) {
	tenantID, ok := h.requireSetupTenant(c)
	if !ok {
		return
	}
	userID := c.Param("user_id")
	actor := c.GetString("user_id")
	inviteURL := ""
	err := h.withTenantTx(c.Request.Context(), tenantID, actor, func(tx *sql.Tx) error {
		var exists bool
		err := tx.QueryRowContext(c.Request.Context(),
			`SELECT EXISTS (
				SELECT 1 FROM tenant_memberships tm JOIN users u ON u.user_id = tm.user_id
				WHERE tm.tenant_id = $1 AND tm.user_id = $2 AND tm.status = 'ACTIVE'
			)`, tenantID, userID).Scan(&exists)
		if err != nil {
			return err
		}
		if !exists {
			return errSetupStaffNotFound
		}
		token, err := issueStaffInvite(c.Request.Context(), tx, tenantID, userID, c.ClientIP())
		if err != nil {
			return err
		}
		inviteURL = inviteAcceptURL(c.Request.Context(), tx, tenantID, token)
		return nil
	})
	switch {
	case errors.Is(err, errSetupStaffNotFound):
		validation.NotFound(c, "Staff member not found in this school")
	case err != nil:
		validation.DBError(c, err)
	default:
		h.auditPlatform(c, tenantID, "PLATFORM_SETUP_STAFF_RESET", map[string]any{"user_id": userID})
		c.JSON(http.StatusOK, gin.H{
			"tenant_id":     tenantID,
			"user_id":       userID,
			"invite_status": "INVITED",
			"invite_url":    inviteURL,
		})
	}
}

var validStaffRoles = map[string]bool{
	"SCHOOL_ADMIN": true,
	"HEAD":         true,
	"DEPUTY":       true,
	"BURSAR":       true,
	"CLERK":        true,
	"TEACHER":      true,
}

// changeStaffRole updates a staff member's role inside a tenant transaction.
// It refuses to remove the last active school administrator.
func (h *Handler) changeStaffRole(ctx context.Context, tx *sql.Tx, tenantID, userID, newRole string) error {
	newRole = strings.ToUpper(strings.TrimSpace(newRole))
	if !validStaffRoles[newRole] {
		return errSetupStaffInvalidRole
	}
	var current string
	err := tx.QueryRowContext(ctx,
		`SELECT tm.role
		 FROM tenant_memberships tm
		 WHERE tm.tenant_id = $1 AND tm.user_id = $2 AND tm.status = 'ACTIVE'`,
		tenantID, userID).Scan(&current)
	if err == sql.ErrNoRows {
		return errSetupStaffNotFound
	}
	if err != nil {
		return err
	}
	current = strings.ToUpper(strings.TrimSpace(current))
	if current == "SCHOOL_ADMIN" && newRole != "SCHOOL_ADMIN" {
		var count int
		if err := tx.QueryRowContext(ctx,
			`SELECT COUNT(*) FROM tenant_memberships
			 WHERE tenant_id = $1 AND role = 'SCHOOL_ADMIN' AND status = 'ACTIVE'`,
			tenantID).Scan(&count); err != nil {
			return err
		}
		if count <= 1 {
			return errSetupStaffLastAdmin
		}
	}
	_, err = tx.ExecContext(ctx,
		`UPDATE tenant_memberships
		 SET role = $1, updated_at = now()
		 WHERE tenant_id = $2 AND user_id = $3 AND status = 'ACTIVE'`,
		newRole, tenantID, userID)
	return err
}

// SetupStaffRole changes a staff member's role. The last active school
// administrator cannot be demoted.
func (h *Handler) SetupStaffRole(c *gin.Context) {
	tenantID, ok := h.requireSetupTenant(c)
	if !ok {
		return
	}
	userID := c.Param("user_id")
	var req struct {
		Role string `json:"role" binding:"required"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	actor := c.GetString("user_id")
	err := h.withTenantTx(c.Request.Context(), tenantID, actor, func(tx *sql.Tx) error {
		return h.changeStaffRole(c.Request.Context(), tx, tenantID, userID, req.Role)
	})
	switch {
	case errors.Is(err, errSetupStaffNotFound):
		validation.NotFound(c, "Staff member not found in this school")
	case errors.Is(err, errSetupStaffInvalidRole):
		validation.BadRequest(c, "Invalid staff role", nil)
	case errors.Is(err, errSetupStaffLastAdmin):
		validation.Conflict(c, "The last active school administrator cannot be changed here")
	case err != nil:
		validation.DBError(c, err)
	default:
		h.auditPlatform(c, tenantID, "PLATFORM_SETUP_STAFF_ROLE", map[string]any{"user_id": userID, "role": strings.ToUpper(strings.TrimSpace(req.Role))})
		c.JSON(http.StatusOK, gin.H{
			"tenant_id": tenantID,
			"user_id":   userID,
			"role":      strings.ToUpper(strings.TrimSpace(req.Role)),
		})
	}
}

// validateStaffUpdate checks the editable staff sign-in fields. It returns the
// field errors so callers can report them without a database round trip.
func validateStaffUpdate(firstName, lastName, phone, email string) []validation.FieldError {
	fieldErrors := make([]validation.FieldError, 0)
	if strings.TrimSpace(firstName) == "" {
		fieldErrors = append(fieldErrors, validation.FieldError{Field: "first_name", Code: "REQUIRED", Message: "first_name is required"})
	}
	if strings.TrimSpace(lastName) == "" {
		fieldErrors = append(fieldErrors, validation.FieldError{Field: "last_name", Code: "REQUIRED", Message: "last_name is required"})
	}
	if strings.TrimSpace(phone) == "" && strings.TrimSpace(email) == "" {
		fieldErrors = append(fieldErrors, validation.FieldError{Field: "phone_number", Code: "REQUIRED", Message: "Add a phone number or an email"})
	}
	if strings.TrimSpace(phone) != "" {
		ok := false
		// Kenyan mobile numbers: 07XXXXXXXX or 01XXXXXXXX (10 digits), or
		// 2547XXXXXXXX / 2541XXXXXXXX (12 digits). Reject anything else.
		if len(phone) == 10 && (strings.HasPrefix(phone, "07") || strings.HasPrefix(phone, "01")) {
			ok = true
		}
		if len(phone) == 12 && (strings.HasPrefix(phone, "2547") || strings.HasPrefix(phone, "2541")) {
			ok = true
		}
		if !ok {
			fieldErrors = append(fieldErrors, validation.FieldError{Field: "phone_number", Code: "INVALID", Message: "Phone should be a valid Kenyan mobile number, e.g. 07XX XXX XXX"})
		}
	}
	return fieldErrors
}

// SetupStaffUpdate lets the platform admin correct a staff account's sign-in
// details (name, phone, email). The school administrator account cannot be
// removed here, but its contact details can be fixed so it can sign in.
func (h *Handler) SetupStaffUpdate(c *gin.Context) {
	tenantID, ok := h.requireSetupTenant(c)
	if !ok {
		return
	}
	userID := c.Param("user_id")
	type setupStaffUpdateRequest struct {
		FirstName   string `json:"first_name" binding:"required,max=100"`
		LastName    string `json:"last_name" binding:"required,max=100"`
		PhoneNumber string `json:"phone_number" binding:"max=20"`
		Email       string `json:"email" binding:"omitempty,email,max=255"`
		Role        string `json:"role" binding:"omitempty,oneof=SCHOOL_ADMIN HEAD DEPUTY BURSAR CLERK TEACHER"`
	}
	var req setupStaffUpdateRequest
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	firstName := strings.TrimSpace(req.FirstName)
	lastName := strings.TrimSpace(req.LastName)
	email := strings.ToLower(strings.TrimSpace(req.Email))
	requestedRole := strings.ToUpper(strings.TrimSpace(req.Role))
	phone := strings.TrimSpace(req.PhoneNumber)
	phone = strings.ReplaceAll(phone, " ", "")
	phone = strings.ReplaceAll(phone, "(", "")
	phone = strings.ReplaceAll(phone, ")", "")
	phone = strings.ReplaceAll(phone, "-", "")
	if strings.HasPrefix(phone, "+254") {
		phone = "0" + phone[4:]
	}

	fieldErrors := validateStaffUpdate(firstName, lastName, phone, email)
	if len(fieldErrors) > 0 {
		validation.BadRequest(c, "Invalid request", fieldErrors)
		return
	}

	actor := c.GetString("user_id")
	err := h.withTenantTx(c.Request.Context(), tenantID, actor, func(tx *sql.Tx) error {
		var role string
		err := tx.QueryRowContext(c.Request.Context(),
			`SELECT tm.role
			 FROM tenant_memberships tm
			 WHERE tm.tenant_id = $1 AND tm.user_id = $2 AND tm.status = 'ACTIVE'`,
			tenantID, userID).Scan(&role)
		if err == sql.ErrNoRows {
			return errSetupStaffNotFound
		}
		if err != nil {
			return err
		}
		if requestedRole != "" {
			if err := h.changeStaffRole(c.Request.Context(), tx, tenantID, userID, requestedRole); err != nil {
				return err
			}
		}
		// Conflict checks against other accounts.
		if email != "" {
			var taken bool
			if err := tx.QueryRowContext(c.Request.Context(),
				`SELECT EXISTS (SELECT 1 FROM users WHERE (email = $1::citext OR email_norm = LOWER($1::text)) AND user_id <> $2::uuid)`,
				email, userID).Scan(&taken); err != nil {
				return err
			}
			if taken {
				return fmt.Errorf("email in use")
			}
		}
		if phone != "" {
			var taken bool
			if err := tx.QueryRowContext(c.Request.Context(),
				`SELECT EXISTS (SELECT 1 FROM users WHERE phone_number = $1 AND user_id <> $2::uuid)`,
				phone, userID).Scan(&taken); err != nil {
				return err
			}
			if taken {
				return fmt.Errorf("phone in use")
			}
		}
		// Update the identity row.
		_, err = tx.ExecContext(c.Request.Context(),
			`UPDATE users
			 SET first_name = NULLIF($1, ''),
			     last_name = NULLIF($2, ''),
			     phone_number = NULLIF($3, ''),
			     email = NULLIF($4::citext, ''::citext),
			     email_norm = CASE WHEN $4 = '' THEN NULL ELSE LOWER($4) END,
			     updated_at = now()
			 WHERE user_id = $5::uuid`,
			firstName, lastName, phone, email, userID)
		if err != nil {
			return err
		}
		return nil
	})
	switch {
	case errors.Is(err, errSetupStaffNotFound):
		validation.NotFound(c, "Staff member not found in this school")
	case errors.Is(err, errSetupStaffInvalidRole):
		validation.BadRequest(c, "Invalid staff role", nil)
	case errors.Is(err, errSetupStaffLastAdmin):
		validation.Conflict(c, "The last active school administrator cannot be changed here")
	case err != nil && strings.Contains(err.Error(), "email in use"):
		validation.Conflict(c, "An account already uses that email address")
	case err != nil && strings.Contains(err.Error(), "phone in use"):
		validation.Conflict(c, "An account already uses that phone number")
	case err != nil:
		var pgErr *pq.Error
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			if strings.Contains(pgErr.Constraint, "email") {
				validation.Conflict(c, "An account already uses that email address")
			} else {
				validation.Conflict(c, "An account already uses that phone number")
			}
			return
		}
		validation.DBError(c, err)
	default:
		h.auditPlatform(c, tenantID, "PLATFORM_SETUP_STAFF_UPDATE", map[string]any{"user_id": userID})
		c.JSON(http.StatusOK, gin.H{
			"tenant_id": tenantID,
			"user_id":   userID,
		})
	}
}


// Platform admin can use it to remove a seeded account that should not be there
// (for example a row saved with the wrong email). The school administrator
// account itself cannot be removed here.
func (h *Handler) SetupStaffRevoke(c *gin.Context) {
	tenantID, ok := h.requireSetupTenant(c)
	if !ok {
		return
	}
	userID := c.Param("user_id")
	actor := c.GetString("user_id")
	err := h.withTenantTx(c.Request.Context(), tenantID, actor, func(tx *sql.Tx) error {
		var role string
		err := tx.QueryRowContext(c.Request.Context(),
			`SELECT tm.role
			 FROM tenant_memberships tm
			 WHERE tm.tenant_id = $1 AND tm.user_id = $2 AND tm.status = 'ACTIVE'`,
			tenantID, userID).Scan(&role)
		if err == sql.ErrNoRows {
			return errSetupStaffNotFound
		}
		if err != nil {
			return err
		}
		if strings.ToUpper(strings.TrimSpace(role)) == "SCHOOL_ADMIN" {
			return errSetupStaffProtected
		}
		if _, err := tx.ExecContext(c.Request.Context(),
			`UPDATE tenant_memberships SET status = 'INACTIVE', updated_at = now()
			 WHERE tenant_id = $1 AND user_id = $2 AND status = 'ACTIVE'`,
			tenantID, userID); err != nil {
			return err
		}
		return nil
	})
	switch {
	case errors.Is(err, errSetupStaffNotFound):
		validation.NotFound(c, "Staff member not found in this school")
	case errors.Is(err, errSetupStaffProtected):
		validation.Conflict(c, "The school administrator account cannot be removed here")
	case err != nil:
		validation.DBError(c, err)
	default:
		h.auditPlatform(c, tenantID, "PLATFORM_SETUP_STAFF_REVOKE", map[string]any{"user_id": userID})
		c.JSON(http.StatusOK, gin.H{
			"tenant_id":     tenantID,
			"user_id":       userID,
			"invite_status": "REVOKED",
		})
	}
}

func (h *Handler) CompleteSetup(c *gin.Context) {
	tenantID, ok := h.requireSetupTenant(c)
	if !ok {
		return
	}
	actor := c.GetString("user_id")
	res, err := h.computeReadiness(c.Request.Context(), tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	if !res.Ready {
		c.JSON(http.StatusConflict, gin.H{"code": "NOT_READY", "message": "Setup has blocking issues", "readiness": res})
		return
	}
	readyBytes, _ := json.Marshal(res)
	_, err = h.q(c).Exec(
		`UPDATE platform_tenant_onboarding SET status='READY_FOR_HANDOFF', current_step='HANDOFF', readiness=$2::jsonb, updated_by=NULLIF($3,'')::uuid, updated_at=CURRENT_TIMESTAMP WHERE tenant_id=$1`,
		tenantID, string(readyBytes), actor)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	h.auditPlatform(c, tenantID, "PLATFORM_SETUP_COMPLETE", map[string]any{"ready": true})
	c.JSON(http.StatusOK, gin.H{"tenant_id": tenantID, "status": "READY_FOR_HANDOFF", "readiness": res})
}

func (h *Handler) MarkHandoff(c *gin.Context) {
	tenantID, ok := h.requireSetupTenant(c)
	if !ok {
		return
	}
	actor := c.GetString("user_id")
	_, err := h.q(c).Exec(
		`UPDATE platform_tenant_onboarding SET status='HANDED_OFF', current_step='HANDED_OFF', handed_off_at=CURRENT_TIMESTAMP, updated_by=NULLIF($2,'')::uuid, updated_at=CURRENT_TIMESTAMP WHERE tenant_id=$1`,
		tenantID, actor)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	h.auditPlatform(c, tenantID, "PLATFORM_SETUP_HANDOFF", map[string]any{})
	c.JSON(http.StatusOK, gin.H{"tenant_id": tenantID, "status": "HANDED_OFF"})
}

var _ = errors.New
