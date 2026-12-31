package platform

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/lib/pq"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/auth"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/middleware"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/money"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
	"github.com/shopspring/decimal"
)

// Write side of the platform console: tenant registry, subscriptions, plans,
// reference data (curriculum versions, weighting profiles, KNEC tools) and
// export jobs.

// Tenant is the platform view of a school.
type Tenant struct {
	TenantID           string  `json:"tenant_id"`
	SchoolName         string  `json:"school_name"`
	Subdomain          string  `json:"subdomain"`
	SchoolType         string  `json:"school_type"`
	FundingMode        string  `json:"funding_mode"`
	Status             string  `json:"status"`
	County             string  `json:"county"`
	Learners           int     `json:"learners"`
	StaffCount         int     `json:"staff_count"`
	PlanCode           string  `json:"plan_code,omitempty"`
	PlanName           string  `json:"plan_name,omitempty"`
	PriceTermly        float64 `json:"price_termly"`
	IsPlatformInternal bool    `json:"is_platform_internal"`
	IsDemo             bool    `json:"is_demo"`
	LastActivity       string  `json:"last_activity"`
	OnboardingStatus   string  `json:"onboarding_status,omitempty"`
	OnboardingStep     string  `json:"onboarding_step,omitempty"`
	LicenseTier        string  `json:"license_tier,omitempty"`
}

func isInternalPlatformSubdomain(subdomain string) bool {
	s := strings.ToLower(strings.TrimSpace(subdomain))
	return s == "platform-ops" || s == "platform"
}

// reservedSubdomains are platform service labels and the internal tenant. A
// school may not take one, because those hosts belong to the platform itself.
var reservedSubdomains = map[string]bool{
	"www":          true,
	"app":          true,
	"api":          true,
	"admin":        true,
	"platform":     true,
	"static":       true,
	"platform-ops": true,
}

// validateSubdomain enforces the labels that can be a DNS subdomain and a
// school host: 3 to 30 lower-case letters, digits or hyphens, no hyphen at
// either end, and no platform service name. It returns an empty string when the
// subdomain is valid.
func validateSubdomain(subdomain string) string {
	if len(subdomain) < 3 || len(subdomain) > 30 {
		return "Subdomain must be 3 to 30 characters"
	}
	if subdomain[0] == '-' || subdomain[len(subdomain)-1] == '-' {
		return "Subdomain cannot start or end with a hyphen"
	}
	for i := 0; i < len(subdomain); i++ {
		ch := subdomain[i]
		if (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch == '-' {
			continue
		}
		return "Subdomain can only use lowercase letters, numbers and hyphens"
	}
	if reservedSubdomains[subdomain] {
		return "That subdomain is reserved by the platform"
	}
	return ""
}

func (h *Handler) ListTenants(c *gin.Context) {
	// Platform routes are not wrapped in TenantTxMiddleware, so there is no
	// request transaction carrying the SAAS_ADMIN role that the bypass policies
	// key on. Open one here so the registry can read across tenants even when
	// the app role is not a superuser.
	tx := middleware.TxFromGin(c)
	ownTx := false
	if tx == nil {
		started, err := h.service.database.Beginx()
		if err != nil {
			validation.DBError(c, err)
			return
		}
		if _, err := started.Exec(`SELECT set_config('app.current_user_role', 'SAAS_ADMIN', true)`); err != nil {
			_ = started.Rollback()
			validation.DBError(c, err)
			return
		}
		tx = started
		ownTx = true
	}
	if ownTx {
		defer func() { _ = tx.Rollback() }()
	}

	rows, err := tx.Query(
		`SELECT s.tenant_id, s.school_name, s.subdomain, s.school_type, s.funding_mode,
			s.status, COALESCE(s.county, ''),
			(SELECT COUNT(*) FROM learners l WHERE l.tenant_id = s.tenant_id AND l.status = 'ACTIVE'),
			(SELECT COUNT(*) FROM tenant_memberships m WHERE m.tenant_id = s.tenant_id AND m.status = 'ACTIVE' AND m.role NOT IN ('PARENT', 'GUARDIAN')),
			COALESCE((SELECT p.plan_code FROM subscriptions sub JOIN plans p ON p.plan_id = sub.plan_id WHERE sub.tenant_id = s.tenant_id AND sub.status <> 'CANCELLED' ORDER BY sub.created_at DESC LIMIT 1), ''),
			COALESCE((SELECT p.name FROM subscriptions sub JOIN plans p ON p.plan_id = sub.plan_id WHERE sub.tenant_id = s.tenant_id AND sub.status <> 'CANCELLED' ORDER BY sub.created_at DESC LIMIT 1), ''),
			COALESCE((SELECT p.price_termly::float8 FROM subscriptions sub JOIN plans p ON p.plan_id = sub.plan_id WHERE sub.tenant_id = s.tenant_id AND sub.status <> 'CANCELLED' ORDER BY sub.created_at DESC LIMIT 1), 0),
			COALESCE((SELECT MAX(a.created_at)::text FROM audit_events a WHERE a.tenant_id = s.tenant_id), ''),
			COALESCE(o.status, ''),
			COALESCE(o.current_step, ''),
			COALESCE(s.license_tier, ''),
			COALESCE(s.is_demo, false)
		 FROM schools s
		 LEFT JOIN platform_tenant_onboarding o ON o.tenant_id = s.tenant_id
		 ORDER BY s.school_name`)
	if err != nil {
		rows, err = tx.Query(
			`SELECT s.tenant_id, s.school_name, s.subdomain, s.school_type, s.funding_mode,
				s.status, COALESCE(s.county, ''),
				(SELECT COUNT(*) FROM learners l WHERE l.tenant_id = s.tenant_id AND l.status = 'ACTIVE'),
				0, '', '', 0,
				COALESCE((SELECT MAX(a.created_at)::text FROM audit_events a WHERE a.tenant_id = s.tenant_id), ''),
				'', '',
				COALESCE(s.license_tier, ''),
				COALESCE(s.is_demo, false)
			 FROM schools s ORDER BY s.school_name`)
	}
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer rows.Close()

	tenants := make([]Tenant, 0)
	for rows.Next() {
		var t Tenant
		if err := rows.Scan(&t.TenantID, &t.SchoolName, &t.Subdomain, &t.SchoolType,
			&t.FundingMode, &t.Status, &t.County, &t.Learners, &t.StaffCount,
			&t.PlanCode, &t.PlanName, &t.PriceTermly, &t.LastActivity,
			&t.OnboardingStatus, &t.OnboardingStep, &t.LicenseTier, &t.IsDemo); err != nil {
			validation.DBError(c, err)
			return
		}
		t.IsPlatformInternal = isInternalPlatformSubdomain(t.Subdomain)
		tenants = append(tenants, t)
	}
	if ownTx {
		if err := tx.Commit(); err != nil {
			validation.DBError(c, err)
			return
		}
		ownTx = false
	}
	c.JSON(http.StatusOK, validation.List(tenants))
}

// CreateTenant registers a new school and its first administrator.
func (h *Handler) CreateTenant(c *gin.Context) {
	var req struct {
		SchoolName    string `json:"school_name" binding:"required"`
		Subdomain     string `json:"subdomain" binding:"required"`
		SchoolType    string `json:"school_type"`
		FundingMode   string `json:"funding_mode"`
		County        string `json:"county"`
		LicenseTier   string `json:"license_tier"`
		AdminFullName string `json:"admin_full_name"`
		AdminEmail    string `json:"admin_email" binding:"required"`
		AdminPhone    string `json:"admin_phone" binding:"required"`
		AdminPassword string `json:"admin_password"`
		PlanCode      string `json:"plan_code"`
		Plan          string `json:"plan"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	adminUserID := c.GetString("user_id")

	schoolType := strings.ToUpper(strings.TrimSpace(req.SchoolType))
	if schoolType == "" {
		schoolType = "PRIVATE"
	}
	fundingMode := strings.ToUpper(strings.TrimSpace(req.FundingMode))
	if fundingMode == "" {
		fundingMode = "CUSTOM"
	}
	licenseTier := strings.ToUpper(strings.TrimSpace(req.LicenseTier))
	if licenseTier == "" {
		licenseTier = "STANDARD"
	}
	subdomain := strings.ToLower(strings.TrimSpace(req.Subdomain))
	tenantID := subdomain
	if tenantID == "" {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{{Field: "subdomain", Code: "REQUIRED", Message: "subdomain is required"}})
		return
	}
	if msg := validateSubdomain(subdomain); msg != "" {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{{Field: "subdomain", Code: "INVALID_VALUE", Message: msg}})
		return
	}

	var exists int
	if err := h.q(c).QueryRow(`SELECT COUNT(*) FROM schools WHERE tenant_id = $1`, tenantID).Scan(&exists); err == nil && exists > 0 {
		validation.Conflict(c, "That subdomain is already in use")
		return
	}

	tx, err := h.service.database.Beginx()
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer tx.Rollback()

	if _, err := tx.Exec(`SELECT set_config('app.current_tenant_id', $1, true)`, tenantID); err != nil {
		validation.DBError(c, err)
		return
	}

	// The administrator becomes a real account in the shared users table, so a
	// duplicate email or phone has to be reported as the conflict it is. Without
	// this the request failed deep in the transaction with a raw unique-index
	// error, after the school row had been written.
	adminEmail := strings.TrimSpace(req.AdminEmail)
	adminPhone := strings.TrimSpace(req.AdminPhone)
	var emailTaken, phoneTaken bool
	if err := tx.QueryRow(`SELECT EXISTS (SELECT 1 FROM users WHERE email = $1::citext OR email_norm = LOWER($1::text))`,
		adminEmail).Scan(&emailTaken); err != nil {
		validation.DBError(c, err)
		return
	}
	if err := tx.QueryRow(`SELECT EXISTS (SELECT 1 FROM users WHERE phone_number = $1)`,
		adminPhone).Scan(&phoneTaken); err != nil {
		validation.DBError(c, err)
		return
	}
	switch {
	case emailTaken && phoneTaken:
		validation.Conflict(c, "An account already uses that administrator email and phone number")
		return
	case emailTaken:
		validation.Conflict(c, "An account already uses that administrator email")
		return
	case phoneTaken:
		validation.Conflict(c, "An account already uses that phone number")
		return
	}

	if _, err := tx.Exec(
		`INSERT INTO schools (tenant_id, school_name, subdomain, school_type, funding_mode, status, license_tier, county)
		 VALUES ($1, $2, $3, $4, $5, 'ACTIVE', $6, $7)`,
		tenantID, req.SchoolName, subdomain, schoolType, fundingMode, licenseTier, nullableString(req.County)); err != nil {
		validation.DBError(c, err)
		return
	}

	if strings.TrimSpace(req.AdminPassword) == "" {
		b := make([]byte, 8)
		_, _ = rand.Read(b)
		req.AdminPassword = hex.EncodeToString(b)
	}
	hash, err := auth.HashPassword(req.AdminPassword)
	if err != nil {
		validation.ServerError(c, err)
		return
	}

	// The administrator's name lives on the users row (migration 0005); there is
	// no separate staff record at onboarding time, so the console has to write
	// it here or the name is lost.
	firstName, lastName := splitFullName(req.AdminFullName)

	var userID string
	// email_norm is what the login lookup and the unique index use, so it has to
	// be written here rather than left NULL for an account created by the console.
	err = tx.QueryRow(
		`INSERT INTO users (email, email_norm, phone_number, password_hash, status, first_name, last_name)
		 VALUES ($1::citext, LOWER($1::text), $2, $3, 'ACTIVE', NULLIF($4, ''), NULLIF($5, '')) RETURNING user_id`,
		adminEmail, adminPhone, hash, firstName, lastName).Scan(&userID)
	if err != nil {
		// Two operators onboarding at the same moment can pass the check above;
		// the unique indexes decide, and that race deserves the same answer.
		var pgErr *pq.Error
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			if strings.Contains(pgErr.Constraint, "email") {
				validation.Conflict(c, "An account already uses that administrator email")
			} else {
				validation.Conflict(c, "An account already uses that phone number")
			}
			return
		}
		validation.DBError(c, err)
		return
	}

	if _, err := tx.Exec(
		`INSERT INTO tenant_memberships (user_id, tenant_id, role, status)
		 VALUES ($1, $2, 'SCHOOL_ADMIN', 'ACTIVE')`, userID, tenantID); err != nil {
		validation.DBError(c, err)
		return
	}

	if _, err := tx.Exec(
		`INSERT INTO school_finance_settings (tenant_id, tuition_invoicing, optional_services, capitation_tracking, arrears_reminders)
		 VALUES ($1, $2, true, $3, true)`,
		tenantID, fundingMode == "CUSTOM" || schoolType == "PRIVATE", fundingMode == "CAPITATION"); err != nil {
		validation.DBError(c, err)
		return
	}

	// A school must start on a plan. Without a subscription row the expiry
	// sweep has nothing to end, so the school would keep full access forever
	// and never be billed. The plan is therefore required, not optional.
	planCode := strings.ToUpper(strings.TrimSpace(req.PlanCode))
	if planCode == "" {
		planCode = strings.ToUpper(strings.TrimSpace(req.Plan))
	}
	if planCode == "" {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "plan_code", Code: "REQUIRED", Message: "'plan_code' is required so the school starts on a plan"},
		})
		return
	}
	var planID string
	if err := tx.QueryRow(`SELECT plan_id FROM plans WHERE plan_code = $1 AND is_active = TRUE`, planCode).Scan(&planID); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			// A misspelt or retired plan used to register the school with no
			// subscription at all, silently. Say so instead.
			validation.BadRequest(c, "Invalid request", []validation.FieldError{
				{Field: "plan_code", Code: "INVALID_VALUE", Message: "plan_code does not match an active plan"},
			})
			return
		}
		validation.DBError(c, err)
		return
	}
	// The first period is one term (3 months) from today and auto-renews. The
	// expiry sweep extends a live subscription by its cycle, so every school
	// created here has a due date from its first day.
	if _, err := tx.Exec(
		`INSERT INTO subscriptions (tenant_id, plan_id, status, billing_cycle, started_at, ends_at, ends_at_source, auto_renew)
		 VALUES ($1, $2, 'ACTIVE', 'TERM', now(), now() + interval '3 months', 'INITIAL', true)`, tenantID, planID); err != nil {
		validation.DBError(c, err)
		return
	}

	// created_by/updated_by are UUID columns, and the platform operator's id is
	// carried as text, so the cast is explicit. The insert used to be unattended:
	// lib/pq rejected the text value, the ignored error aborted the transaction
	// and every onboarding answered 500 at Commit.
	if _, err := tx.Exec(
		`INSERT INTO platform_tenant_onboarding (tenant_id, status, current_step, created_by, updated_by)
		 VALUES ($1, 'PENDING_SETUP', 'PROVISIONED', NULLIF($2,'')::uuid, NULLIF($2,'')::uuid)
		 ON CONFLICT (tenant_id) DO NOTHING`, tenantID, adminUserID); err != nil {
		validation.DBError(c, err)
		return
	}

	if err := tx.Commit(); err != nil {
		validation.DBError(c, err)
		return
	}

	h.auditPlatform(c, tenantID, "PLATFORM_TENANT_CREATED", map[string]any{"subdomain": subdomain})
	c.JSON(http.StatusCreated, gin.H{
		"tenant_id":     tenantID,
		"subdomain":     subdomain,
		"user_id":       userID,
		"created_by":    adminUserID,
		"temp_password": req.AdminPassword,
		"school_name":   req.SchoolName,
		"admin_email":   req.AdminEmail,
		"plan_code":     planCode,
	})
}

// UpdateTenant edits a school's registration details.
func (h *Handler) UpdateTenant(c *gin.Context) {
	tenantID := c.Param("id")
	var req struct {
		SchoolName  string `json:"school_name"`
		SchoolType  string `json:"school_type"`
		FundingMode string `json:"funding_mode"`
		County      string `json:"county"`
		LicenseTier string `json:"license_tier"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	sets := []string{"updated_at = now()"}
	args := []interface{}{}
	add := func(fragment string, value interface{}) {
		args = append(args, value)
		sets = append(sets, fragment+" = $"+itoa(len(args)))
	}
	if req.SchoolName != "" {
		add("school_name", req.SchoolName)
	}
	if req.SchoolType != "" {
		add("school_type", strings.ToUpper(req.SchoolType))
	}
	if req.FundingMode != "" {
		add("funding_mode", strings.ToUpper(req.FundingMode))
	}
	if req.County != "" {
		add("county", req.County)
	}
	if req.LicenseTier != "" {
		add("license_tier", strings.ToUpper(req.LicenseTier))
	}
	if len(sets) == 1 {
		c.JSON(http.StatusOK, gin.H{"tenant_id": tenantID})
		return
	}
	args = append(args, tenantID)

	// Read the previous values so the audit row says what changed.
	var oldValues map[string]any
	var oldName, oldType, oldFunding, oldCounty, oldTier string
	if err := h.q(c).QueryRow(
		`SELECT school_name, COALESCE(school_type,''), COALESCE(funding_mode,''), COALESCE(county,''), COALESCE(license_tier,'')
		   FROM schools WHERE tenant_id = $1`, tenantID,
	).Scan(&oldName, &oldType, &oldFunding, &oldCounty, &oldTier); err == nil {
		oldValues = map[string]any{
			"school_name": req.SchoolName, "school_type": oldType,
			"funding_mode": oldFunding, "county": oldCounty, "license_tier": oldTier,
		}
		oldValues["school_name"] = oldName
	} else if err == sql.ErrNoRows {
		validation.NotFound(c, "Tenant not found")
		return
	} else {
		validation.DBError(c, err)
		return
	}

	result, err := h.q(c).Exec(
		`UPDATE schools SET `+strings.Join(sets, ", ")+` WHERE tenant_id = $`+itoa(len(args)), args...)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		validation.NotFound(c, "Tenant not found")
		return
	}
	changes := map[string]any{}
	for field, key := range map[string]string{
		"school_name": req.SchoolName, "school_type": req.SchoolType,
		"funding_mode": req.FundingMode, "county": req.County, "license_tier": req.LicenseTier,
	} {
		if strings.TrimSpace(key) == "" {
			continue
		}
		next := key
		if field == "school_type" || field == "funding_mode" || field == "license_tier" {
			next = strings.ToUpper(strings.TrimSpace(key))
		}
		if prev, _ := oldValues[field].(string); prev != next {
			changes[field] = map[string]any{"from": prev, "to": next}
		}
	}
	if len(changes) > 0 {
		h.auditPlatform(c, tenantID, "PLATFORM_TENANT_UPDATED", map[string]any{"changes": changes})
	}
	c.JSON(http.StatusOK, gin.H{"tenant_id": tenantID})
}

// SetTenantStatus pauses, suspends, archives or reactivates a school.
//
// The console sends the new status in the JSON body
// (PUT /platform/tenants/:id/status {"status":"SUSPENDED"}). The older
// /status/:status form is still accepted when the body is absent.
func (h *Handler) SetTenantStatus(c *gin.Context) {
	tenantID := c.Param("id")
	var req struct {
		Status string `json:"status"`
		// ExpectedStatus is the state the operator was looking at. When it no longer
		// matches, someone else changed this school first and the caller is told so
		// instead of silently overwriting their decision.
		ExpectedStatus string `json:"expected_status"`
	}
	status := strings.TrimSpace(c.Param("status"))
	if c.Request.ContentLength != 0 {
		if errs := validation.BindJSON(c, &req); errs != nil {
			validation.BadRequest(c, "Invalid request", errs)
			return
		}
		status = req.Status
	}
	status = strings.ToUpper(strings.TrimSpace(status))
	switch status {
	case "ACTIVE", "PAUSED", "SUSPENDED", "ARCHIVED":
	default:
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "status", Code: "INVALID_VALUE", Message: "'status' must be ACTIVE, PAUSED, SUSPENDED or ARCHIVED"},
		})
		return
	}
	if status == "PAUSED" || status == "SUSPENDED" || status == "ARCHIVED" {
		var targetSubdomain string
		if err := h.q(c).QueryRow(`SELECT COALESCE(subdomain, '') FROM schools WHERE tenant_id = $1`, tenantID).Scan(&targetSubdomain); err == nil && isInternalPlatformSubdomain(targetSubdomain) {
			validation.JSONError(c, "PLATFORM_TENANT_PROTECTED",
				"The internal Platform Operations tenant cannot be suspended or archived.",
				http.StatusForbidden, nil)
			return
		}
	}

	var previousStatus string
	if err := h.q(c).QueryRow(`SELECT COALESCE(status, '') FROM schools WHERE tenant_id = $1`, tenantID).Scan(&previousStatus); err != nil {
		if err == sql.ErrNoRows {
			validation.NotFound(c, "Tenant not found")
			return
		}
		validation.DBError(c, err)
		return
	}

	expected := strings.ToUpper(strings.TrimSpace(req.ExpectedStatus))
	query := `UPDATE schools SET status = $1, updated_at = now() WHERE tenant_id = $2`
	args := []any{status, tenantID}
	if expected != "" {
		query += ` AND status = $3`
		args = append(args, expected)
	}
	result, err := h.q(c).Exec(query, args...)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		// Either the school is gone or the status moved under us; say which.
		var current string
		switch err := h.q(c).QueryRow(`SELECT status FROM schools WHERE tenant_id = $1`, tenantID).Scan(&current); {
		case err == sql.ErrNoRows:
			validation.NotFound(c, "Tenant not found")
			return
		case err != nil:
			validation.DBError(c, err)
			return
		case strings.EqualFold(current, status):
			// The change the operator asked for is already in force: someone else
			// got there first, usually on a double submit or a stale screen.
			validation.JSONError(c, "STATUS_CHANGED",
				"This school is already "+current+" — another operator changed it before you. Reload to see the current state.",
				http.StatusConflict, nil)
			return
		default:
			validation.JSONError(c, "STATUS_CHANGED",
				"Another operator changed this school to "+current+". Reload and try again.",
				http.StatusConflict, nil)
			return
		}
	}
	h.auditPlatform(c, tenantID, "PLATFORM_TENANT_STATUS_CHANGED", map[string]any{
		"from": strings.ToUpper(strings.TrimSpace(previousStatus)),
		"to":   status,
	})
	h.service.invalidateTenantStatus(tenantID)
	c.JSON(http.StatusOK, gin.H{"tenant_id": tenantID, "status": status})
}

// PurgeTenant permanently deletes an archived tenant, all mutable tenant-scoped
// rows (including tables without a foreign key to schools), and user accounts
// that belong exclusively to this tenant. Tenants with immutable financial or
// sealed academic records are refused so forensic history cannot be destroyed.
// audit_events and its partitions are always preserved.
func (h *Handler) PurgeTenant(c *gin.Context) {
	tenantID := c.Param("id")
	q := h.q(c)
	var localTx *sql.Tx
	if middleware.TxFromGin(c) == nil {
		tx, err := h.service.database.BeginTx(c.Request.Context(), nil)
		if err != nil {
			validation.DBError(c, err)
			return
		}
		defer func() {
			if localTx != nil {
				_ = localTx.Rollback()
			}
		}()
		localTx = tx
		q = tx
	}

	var current string
	err := q.QueryRow(`SELECT status FROM schools WHERE tenant_id = $1 FOR UPDATE`, tenantID).Scan(&current)
	if err == sql.ErrNoRows {
		validation.NotFound(c, "Tenant not found")
		return
	}
	if err != nil {
		validation.DBError(c, err)
		return
	}
	if strings.ToUpper(strings.TrimSpace(current)) != "ARCHIVED" {
		validation.Conflict(c, "Tenant must be ARCHIVED before it can be purged")
		return
	}

	immutableTables := []string{
		"payment_ledger",
		"state_transition_logs",
		"issued_documents",
		"report_card_revisions",
	}
	for _, tbl := range immutableTables {
		var exists bool
		if err := q.QueryRow(
			`SELECT EXISTS (
				SELECT 1 FROM information_schema.columns c
				JOIN information_schema.tables t
				  ON t.table_schema = c.table_schema AND t.table_name = c.table_name
				WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE'
				  AND c.table_name = $1 AND c.column_name = 'tenant_id'
			)`, tbl).Scan(&exists); err != nil {
			validation.DBError(c, err)
			return
		}
		if !exists {
			continue
		}
		var hasRows bool
		if err := q.QueryRow(`SELECT EXISTS (SELECT 1 FROM `+pq.QuoteIdentifier(tbl)+` WHERE tenant_id = $1)`, tenantID).Scan(&hasRows); err != nil {
			validation.DBError(c, err)
			return
		}
		if hasRows {
			validation.Conflict(c, "Tenant has immutable financial or sealed academic records and cannot be purged; keep it archived")
			return
		}
	}

	// Capture non-platform users belonging exclusively to this tenant before
	// tenant_memberships rows are removed.
	userRows, err := q.Query(
		`SELECT DISTINCT tm.user_id::text
		   FROM tenant_memberships tm
		  WHERE tm.tenant_id = $1
		    AND tm.role NOT IN ('SAAS_ADMIN', 'SUPER_ADMIN')
		    AND NOT EXISTS (
		      SELECT 1 FROM tenant_memberships other
		       WHERE other.user_id = tm.user_id
		         AND other.tenant_id <> $1
		    )`, tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	var exclusiveUserIDs []string
	for userRows.Next() {
		var uid string
		if err := userRows.Scan(&uid); err != nil {
			_ = userRows.Close()
			validation.DBError(c, err)
			return
		}
		exclusiveUserIDs = append(exclusiveUserIDs, uid)
	}
	if err := userRows.Close(); err != nil {
		validation.DBError(c, err)
		return
	}

	// Discover every mutable base table carrying tenant_id so orphaned rows
	// without foreign keys to schools cannot survive a purge.
	tblRows, err := q.Query(
		`SELECT c.table_name
		   FROM information_schema.columns c
		   JOIN information_schema.tables t
		     ON t.table_schema = c.table_schema AND t.table_name = c.table_name
		  WHERE c.table_schema = 'public'
		    AND t.table_type = 'BASE TABLE'
		    AND c.column_name = 'tenant_id'
		    AND c.table_name NOT IN ('schools', 'payment_ledger', 'state_transition_logs', 'issued_documents', 'report_card_revisions')
		    AND c.table_name NOT LIKE 'audit_events%'
		  ORDER BY c.table_name`)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	var tables []string
	for tblRows.Next() {
		var tbl string
		if err := tblRows.Scan(&tbl); err != nil {
			_ = tblRows.Close()
			validation.DBError(c, err)
			return
		}
		tables = append(tables, tbl)
	}
	if err := tblRows.Close(); err != nil {
		validation.DBError(c, err)
		return
	}

	// Remove impersonation sessions referencing this tenant via target_tenant_id.
	if _, err := q.Exec(`SAVEPOINT purge_imp_sp`); err != nil {
		validation.DBError(c, err)
		return
	}
	if _, err := q.Exec(`DELETE FROM impersonation_sessions WHERE target_tenant_id = $1`, tenantID); err != nil {
		_, _ = q.Exec(`ROLLBACK TO SAVEPOINT purge_imp_sp`)
		_, _ = q.Exec(`RELEASE SAVEPOINT purge_imp_sp`)
	} else {
		_, _ = q.Exec(`RELEASE SAVEPOINT purge_imp_sp`)
	}

	// Delete child tables in dependency-safe passes using savepoints so FK
	// order resolves without aborting the transaction.
	pending := tables
	deletedTables := 0
	var lastErr error
	for len(pending) > 0 {
		var nextPending []string
		progress := false
		for _, tbl := range pending {
			if _, err := q.Exec(`SAVEPOINT purge_tbl_sp`); err != nil {
				validation.DBError(c, err)
				return
			}
			_, err := q.Exec(`DELETE FROM `+pq.QuoteIdentifier(tbl)+` WHERE tenant_id = $1`, tenantID)
			if err != nil {
				lastErr = err
				_, _ = q.Exec(`ROLLBACK TO SAVEPOINT purge_tbl_sp`)
				_, _ = q.Exec(`RELEASE SAVEPOINT purge_tbl_sp`)
				nextPending = append(nextPending, tbl)
				continue
			}
			if _, err := q.Exec(`RELEASE SAVEPOINT purge_tbl_sp`); err != nil {
				validation.DBError(c, err)
				return
			}
			deletedTables++
			progress = true
		}
		if !progress {
			slog.Error("purge tenant left dependent tables", "tenant_id", tenantID, "tables", nextPending, "error", lastErr)
			validation.Conflict(c, "Tenant could not be purged cleanly because dependent records remain")
			return
		}
		pending = nextPending
	}

	if _, err := q.Exec(`DELETE FROM schools WHERE tenant_id = $1`, tenantID); err != nil {
		validation.DBError(c, err)
		return
	}

	usersDeleted := 0
	usersRetained := 0
	for _, uid := range exclusiveUserIDs {
		var remaining int
		if err := q.QueryRow(`SELECT COUNT(*) FROM tenant_memberships WHERE user_id = $1`, uid).Scan(&remaining); err != nil || remaining > 0 {
			usersRetained++
			continue
		}
		if _, err := q.Exec(`SAVEPOINT purge_user_sp`); err != nil {
			validation.DBError(c, err)
			return
		}
		if _, err := q.Exec(`DELETE FROM users WHERE user_id = $1`, uid); err != nil {
			_, _ = q.Exec(`ROLLBACK TO SAVEPOINT purge_user_sp`)
			_, _ = q.Exec(`RELEASE SAVEPOINT purge_user_sp`)
			usersRetained++
			continue
		}
		if _, err := q.Exec(`RELEASE SAVEPOINT purge_user_sp`); err != nil {
			validation.DBError(c, err)
			return
		}
		usersDeleted++
	}

	if localTx != nil {
		if err := localTx.Commit(); err != nil {
			validation.DBError(c, err)
			return
		}
		localTx = nil
	}

	h.auditPlatform(c, tenantID, "PLATFORM_TENANT_PURGED", map[string]any{
		"tables_cleared": deletedTables,
		"users_deleted":  usersDeleted,
		"users_retained": usersRetained,
	})
	c.JSON(http.StatusOK, gin.H{
		"tenant_id":      tenantID,
		"purged":         true,
		"tables_cleared": deletedTables,
		"users_deleted":  usersDeleted,
		"users_retained": usersRetained,
	})
}

// CreateImpersonation starts a time-boxed support session.
//
// The console posts {tenant_id, reason}. target_tenant_id is accepted as an
// alias and target_user_id is optional: when omitted the tenant's primary
// active school administrator is impersonated.
func (h *Handler) CreateImpersonation(c *gin.Context) {
	var req struct {
		TargetUserID    string `json:"target_user_id"`
		TargetTenantID  string `json:"target_tenant_id"`
		TenantID        string `json:"tenant_id"`
		Reason          string `json:"reason" binding:"required"`
		DurationMinutes int    `json:"duration_minutes"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	targetTenantID := strings.TrimSpace(req.TargetTenantID)
	if targetTenantID == "" {
		targetTenantID = strings.TrimSpace(req.TenantID)
	}
	if targetTenantID == "" {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "tenant_id", Code: "REQUIRED", Message: "'tenant_id' is required"},
		})
		return
	}
	duration := req.DurationMinutes
	if duration <= 0 || duration > 60 {
		duration = 60
	}
	adminUserID := c.GetString("user_id")

	var schoolName, schoolSubdomain string
	if err := h.q(c).QueryRow(`SELECT school_name, COALESCE(subdomain, '') FROM schools WHERE tenant_id = $1`, targetTenantID).Scan(&schoolName, &schoolSubdomain); err != nil {
		if err == sql.ErrNoRows {
			validation.NotFound(c, "Tenant not found")
			return
		}
		validation.DBError(c, err)
		return
	}
	if isInternalPlatformSubdomain(schoolSubdomain) {
		validation.JSONError(c, "PLATFORM_TENANT_PROTECTED",
			"Cannot start a support impersonation session for the internal Platform Operations tenant.",
			http.StatusForbidden, nil)
		return
	}

	targetUserID := strings.TrimSpace(req.TargetUserID)
	if targetUserID == "" {
		err := h.q(c).QueryRow(
			`SELECT user_id FROM tenant_memberships
			 WHERE tenant_id = $1 AND role = 'SCHOOL_ADMIN' AND status = 'ACTIVE'
			 ORDER BY created_at LIMIT 1`, targetTenantID).Scan(&targetUserID)
		if err == sql.ErrNoRows {
			validation.Conflict(c, "Tenant has no active school administrator to impersonate")
			return
		}
		if err != nil {
			validation.DBError(c, err)
			return
		}
	}

	var sessionID string
	err := h.q(c).QueryRow(
		`INSERT INTO impersonation_sessions (admin_user_id, target_user_id, target_tenant_id, reason, expires_at)
		 VALUES ($1, $2, $3, $4, now() + ($5 || ' minutes')::interval) RETURNING session_id`,
		adminUserID, targetUserID, targetTenantID, req.Reason, itoa(duration)).Scan(&sessionID)
	if err != nil {
		validation.DBError(c, err)
		return
	}

	// Generate a read-only impersonation token for the admin to use.
	// Get the JWT manager from the handler (we need to add it to the handler struct)
	// For now, we'll return the session info and the frontend will call a separate endpoint
	// to get the impersonation token. But let's add a method to get the token.

	expiresAt := time.Now().Add(time.Duration(duration) * time.Minute).UTC()
	c.JSON(http.StatusCreated, gin.H{
		"session_id":       sessionID,
		"expires_at":       expiresAt,
		"read_only":        true,
		"school_name":      schoolName,
		"target_user_id":   targetUserID,
		"target_tenant_id": targetTenantID,
	})
}

// GetImpersonationToken returns a short-lived read-only access token for an
// active impersonation session. The platform admin calls this after creating
// the session to get the token they'll use to impersonate the target user.
func (h *Handler) GetImpersonationToken(c *gin.Context) {
	sessionID := c.Param("id")
	adminUserID := c.GetString("user_id")

	// Verify the session exists, is active, and belongs to this admin
	var targetUserID, targetTenantID string
	var expiresAt time.Time
	var revokedAt *time.Time
	err := h.q(c).QueryRow(
		`SELECT target_user_id, target_tenant_id, expires_at, revoked_at
		 FROM impersonation_sessions
		 WHERE session_id = $1 AND admin_user_id = $2`,
		sessionID, adminUserID).Scan(&targetUserID, &targetTenantID, &expiresAt, &revokedAt)
	if err == sql.ErrNoRows {
		validation.NotFound(c, "Impersonation session not found")
		return
	}
	if err != nil {
		validation.DBError(c, err)
		return
	}
	if revokedAt != nil {
		validation.Conflict(c, "Impersonation session has been revoked")
		return
	}
	if time.Now().After(expiresAt) {
		validation.Conflict(c, "Impersonation session has expired")
		return
	}

	// Fetch target user's roles in the target tenant
	var roles []string
	rows, err := h.q(c).Query(
		`SELECT role FROM tenant_memberships
		 WHERE user_id = $1 AND tenant_id = $2 AND status = 'ACTIVE'`,
		targetUserID, targetTenantID)
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var role string
			if err := rows.Scan(&role); err == nil {
				roles = append(roles, role)
			}
		}
	}

	// Generate read-only token with session's remaining TTL
	ttl := time.Until(expiresAt)
	if ttl <= 0 {
		validation.Conflict(c, "Impersonation session has expired")
		return
	}
	token, err := h.service.jwt.GenerateImpersonationToken(targetUserID, targetTenantID, roles, ttl)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "TOKEN_ERROR", "message": "Failed to create impersonation token"})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"access_token":     token,
		"expires_at":       expiresAt,
		"read_only":        true,
		"user_id":          targetUserID,
		"tenant_id":        targetTenantID,
		"roles":            roles,
		"target_tenant_id": targetTenantID,
	})
}

func callerIsSuperAdmin(c *gin.Context) bool {
	if rolesVal, ok := c.Get(middleware.ContextRoles); ok {
		if roles, ok := rolesVal.([]string); ok {
			for _, role := range roles {
				if strings.EqualFold(role, middleware.RoleSuperAdmin) {
					return true
				}
			}
		}
	}
	if role, _ := c.Get(middleware.ContextRole); role != nil {
		if roleStr, ok := role.(string); ok && strings.EqualFold(roleStr, middleware.RoleSuperAdmin) {
			return true
		}
	}
	return false
}

// EndImpersonation revokes a support session owned by the caller (or any
// session when invoked by a SUPER_ADMIN).
func (h *Handler) EndImpersonation(c *gin.Context) {
	sessionID := c.Param("id")
	callerID := c.GetString("user_id")
	var result sql.Result
	var err error
	if callerIsSuperAdmin(c) {
		result, err = h.q(c).Exec(
			`UPDATE impersonation_sessions SET revoked_at = now() WHERE session_id = $1 AND revoked_at IS NULL`,
			sessionID)
	} else {
		result, err = h.q(c).Exec(
			`UPDATE impersonation_sessions SET revoked_at = now() WHERE session_id = $1 AND admin_user_id = $2 AND revoked_at IS NULL`,
			sessionID, callerID)
	}
	if err != nil {
		validation.DBError(c, err)
		return
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		validation.NotFound(c, "Impersonation session not found, not owned by you, or already ended")
		return
	}
	c.JSON(http.StatusOK, gin.H{"session_id": sessionID, "revoked": true})
}

// ListImpersonations shows support sessions for the calling operator (or all
// sessions when a SUPER_ADMIN passes ?scope=all). Supports limit/offset paging.
func (h *Handler) ListImpersonations(c *gin.Context) {
	limit := 100
	if raw := c.Query("limit"); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil && n > 0 {
			if n > 500 {
				n = 500
			}
			limit = n
		}
	}
	offset := 0
	if raw := c.Query("offset"); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil && n >= 0 {
			offset = n
		}
	}

	callerID := c.GetString("user_id")
	showAll := callerIsSuperAdmin(c) && strings.EqualFold(c.Query("scope"), "all")
	var rows *sql.Rows
	var err error
	if showAll {
		rows, err = h.q(c).Query(
			`SELECT is2.session_id, is2.admin_user_id, is2.target_user_id, is2.target_tenant_id,
			        COALESCE(s.school_name, ''), is2.reason, is2.expires_at, is2.revoked_at, is2.created_at
			 FROM impersonation_sessions is2
			 LEFT JOIN schools s ON s.tenant_id = is2.target_tenant_id
			 ORDER BY is2.created_at DESC
			 LIMIT $1 OFFSET $2`, limit, offset)
	} else {
		rows, err = h.q(c).Query(
			`SELECT is2.session_id, is2.admin_user_id, is2.target_user_id, is2.target_tenant_id,
			        COALESCE(s.school_name, ''), is2.reason, is2.expires_at, is2.revoked_at, is2.created_at
			 FROM impersonation_sessions is2
			 LEFT JOIN schools s ON s.tenant_id = is2.target_tenant_id
			 WHERE is2.admin_user_id = $1
			 ORDER BY is2.created_at DESC
			 LIMIT $2 OFFSET $3`, callerID, limit, offset)
	}
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer rows.Close()

	type session struct {
		SessionID      string `json:"session_id"`
		AdminUserID    string `json:"admin_user_id"`
		TargetUserID   string `json:"target_user_id"`
		TargetTenantID string `json:"target_tenant_id"`
		TenantID       string `json:"tenant_id"`
		SchoolName     string `json:"school_name,omitempty"`
		Reason         string `json:"reason"`
		ExpiresAt      string `json:"expires_at"`
		RevokedAt      string `json:"revoked_at,omitempty"`
		EndedAt        string `json:"ended_at,omitempty"`
		CreatedAt      string `json:"created_at"`
		StartedAt      string `json:"started_at"`
		Status         string `json:"status"`
	}
	sessions := make([]session, 0)
	for rows.Next() {
		var s session
		var revokedAt sql.NullString
		var expiresAt, createdAt string
		if err := rows.Scan(&s.SessionID, &s.AdminUserID, &s.TargetUserID, &s.TargetTenantID,
			&s.SchoolName, &s.Reason, &expiresAt, &revokedAt, &createdAt); err != nil {
			validation.DBError(c, err)
			return
		}
		s.ExpiresAt = expiresAt
		s.CreatedAt = createdAt
		s.StartedAt = createdAt
		s.TenantID = s.TargetTenantID
		s.EndedAt = revokedAt.String
		s.RevokedAt = revokedAt.String
		if revokedAt.Valid {
			s.Status = "ENDED"
		} else if expiresAt != "" {
			if t, err := time.Parse(time.RFC3339, expiresAt); err == nil && time.Now().After(t) {
				s.Status = "EXPIRED"
			} else {
				s.Status = "ACTIVE"
			}
		} else {
			s.Status = "ACTIVE"
		}
		sessions = append(sessions, s)
	}
	c.JSON(http.StatusOK, validation.List(sessions))
}

// CreatePlan adds a subscription plan.
func (h *Handler) CreatePlan(c *gin.Context) {
	var req struct {
		PlanCode     string         `json:"plan_code" binding:"required"`
		Name         string         `json:"name" binding:"required"`
		Description  string         `json:"description"`
		PriceTermly  money.Decimal  `json:"price_termly"`
		PriceMonthly money.Decimal  `json:"price_monthly"`
		PriceYearly  money.Decimal  `json:"price_yearly"`
		MaxLearners  int            `json:"max_learners"`
		MaxStaff     int            `json:"max_staff"`
		Features     map[string]any `json:"features"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	features := req.Features
	if features == nil {
		features = map[string]any{}
	}
	raw, _ := json.Marshal(features)
	// Billing charges the termly price. Keep it in step with the monthly price
	// when only the monthly value is supplied, as migration 0083 does for seeds.
	priceTermly := req.PriceTermly
	if priceTermly.IsZero() && !req.PriceMonthly.IsZero() {
		priceTermly = req.PriceMonthly.Mul(decimal.NewFromInt(3))
	}

	var planID string
	err := h.q(c).QueryRow(
		`INSERT INTO plans (plan_code, name, description, price_termly, price_monthly, price_yearly, max_learners, max_staff, features)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb) RETURNING plan_id`,
		strings.ToUpper(strings.TrimSpace(req.PlanCode)), req.Name, nullableString(req.Description),
		priceTermly, req.PriceMonthly, req.PriceYearly, req.MaxLearners, req.MaxStaff, string(raw)).Scan(&planID)
	if err != nil {
		if strings.Contains(err.Error(), "duplicate key value") {
			validation.Conflict(c, "A plan with that code already exists")
			return
		}
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusCreated, gin.H{"plan_id": planID})
}

// UpdatePlan edits a plan.
func (h *Handler) UpdatePlan(c *gin.Context) {
	planID := c.Param("id")
	var req struct {
		Name         string         `json:"name"`
		Description  string         `json:"description"`
		PriceTermly  money.Decimal  `json:"price_termly"`
		PriceMonthly money.Decimal  `json:"price_monthly"`
		PriceYearly  money.Decimal  `json:"price_yearly"`
		MaxLearners  int            `json:"max_learners"`
		MaxStaff     int            `json:"max_staff"`
		Features     map[string]any `json:"features"`
		IsActive     *bool          `json:"is_active"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	sets := []string{"updated_at = now()"}
	args := []interface{}{}
	add := func(fragment string, value interface{}) {
		args = append(args, value)
		sets = append(sets, fragment+" = $"+itoa(len(args)))
	}
	if req.Name != "" {
		add("name", req.Name)
	}
	if req.Description != "" {
		add("description", req.Description)
	}
	if !req.PriceTermly.IsZero() {
		add("price_termly", req.PriceTermly)
	}
	if !req.PriceMonthly.IsZero() {
		add("price_monthly", req.PriceMonthly)
	}
	if !req.PriceYearly.IsZero() {
		add("price_yearly", req.PriceYearly)
	}
	if req.MaxLearners != 0 {
		add("max_learners", req.MaxLearners)
	}
	if req.MaxStaff != 0 {
		add("max_staff", req.MaxStaff)
	}
	if req.Features != nil {
		raw, _ := json.Marshal(req.Features)
		args = append(args, string(raw))
		sets = append(sets, "features = $"+itoa(len(args))+"::jsonb")
	}
	if req.IsActive != nil {
		add("is_active", *req.IsActive)
	}
	args = append(args, planID)

	result, err := h.q(c).Exec(
		`UPDATE plans SET `+strings.Join(sets, ", ")+` WHERE plan_id = $`+itoa(len(args)), args...)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		validation.NotFound(c, "Plan not found")
		return
	}
	c.JSON(http.StatusOK, gin.H{"plan_id": planID})
}

// UpsertSubscription assigns a plan to a tenant.
func (h *Handler) UpsertSubscription(c *gin.Context) {
	var req struct {
		TenantID  string `json:"tenant_id" binding:"required"`
		PlanID    string `json:"plan_id" binding:"required"`
		Status    string `json:"status"`
		AutoRenew bool   `json:"auto_renew"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	status := strings.ToUpper(strings.TrimSpace(req.Status))
	if status == "" {
		status = "ACTIVE"
	}
	var oldPlan, oldStatus string
	_ = h.q(c).QueryRow(
		`SELECT COALESCE(p.plan_code, ''), COALESCE(s.status, '')
		   FROM subscriptions s JOIN plans p ON p.plan_id = s.plan_id
		  WHERE s.tenant_id = $1 ORDER BY s.created_at DESC LIMIT 1`, req.TenantID,
	).Scan(&oldPlan, &oldStatus)
	var newPlan string
	_ = h.q(c).QueryRow(`SELECT COALESCE(plan_code, '') FROM plans WHERE plan_id = $1`, req.PlanID).Scan(&newPlan)

	var subscriptionID string
	err := h.q(c).QueryRow(
		`INSERT INTO subscriptions (tenant_id, plan_id, status, auto_renew)
		 VALUES ($1, $2, $3, $4)
		 ON CONFLICT (tenant_id) DO UPDATE SET plan_id = EXCLUDED.plan_id,
		   status = EXCLUDED.status, auto_renew = EXCLUDED.auto_renew, updated_at = now()
		 RETURNING subscription_id`,
		req.TenantID, req.PlanID, status, req.AutoRenew).Scan(&subscriptionID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	h.auditPlatform(c, req.TenantID, "PLATFORM_SUBSCRIPTION_CHANGED", map[string]any{
		"from_plan": oldPlan, "to_plan": newPlan,
		"from_status": oldStatus, "to_status": status,
	})
	if status == "ACTIVE" {
		if err := activateSubscription(h.q(c), subscriptionID); err != nil {
			validation.DBError(c, err)
			return
		}
	}

	// Bill the current cycle now, so a school onboarded today has its invoice
	// that day instead of at the next daily run. A failure here must not fail
	// the subscription itself: the subscription is the record of the agreement,
	// the invoice is derived from it and the worker will retry.
	if _, err := EnsureInvoiceForSubscription(h.q(c), req.TenantID, time.Now()); err != nil {
		slog.Warn("could not issue platform invoice", "tenant_id", req.TenantID, "error", err)
	}

	c.JSON(http.StatusOK, gin.H{"subscription_id": subscriptionID})
}

// activateSubscription gives a subscription a due date from the current cycle.
//
// Activation used to change only the status, leaving an old end date in place:
// the subscription sweep then moved the school straight back to PAST_DUE, and
// the only way to get a correct date was for an operator to click Mark paid. A
// live period is never overwritten, so a paid renewal keeps its later date.
func activateSubscription(q queryer, subscriptionID string) error {
	_, err := q.Exec(
		`UPDATE subscriptions
		    SET activated_at = now(),
		        ends_at = now() + CASE WHEN billing_cycle = 'YEARLY' THEN interval '12 months' ELSE interval '3 months' END,
		        ends_at_source = 'ACTIVATION',
		        updated_at = now()
		  WHERE subscription_id = $1 AND status = 'ACTIVE'
		    AND (ends_at IS NULL OR ends_at <= now())`,
		subscriptionID)
	return err
}

// CreateExport queues an export job.
var allowedExportTypes = map[string]bool{
	"LEARNER_REGISTER": true, "ASSESSMENT_SUMMARY": true, "ATTENDANCE_SUMMARY": true,
	"FINANCE_REPORT": true, "AUDIT_EXPORT": true, "KNEC_SHEET": true,
}

func (h *Handler) CreateExport(c *gin.Context) {
	var req struct {
		TenantID   string         `json:"tenant_id" binding:"required"`
		ExportType string         `json:"export_type" binding:"required"`
		Parameters map[string]any `json:"parameters"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	tenantID := strings.TrimSpace(req.TenantID)
	exportType := strings.ToUpper(strings.TrimSpace(req.ExportType))
	if !allowedExportTypes[exportType] {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "export_type", Code: "INVALID_VALUE", Message: "unknown export type"},
		})
		return
	}
	var tenantExists bool
	if err := h.q(c).QueryRow(`SELECT EXISTS(SELECT 1 FROM schools WHERE tenant_id = $1)`, tenantID).Scan(&tenantExists); err != nil {
		validation.DBError(c, err)
		return
	}
	if !tenantExists {
		validation.NotFound(c, "Tenant not found")
		return
	}
	userID := c.GetString("user_id")

	params := req.Parameters
	if params == nil {
		params = map[string]any{}
	}
	raw, _ := json.Marshal(params)

	var exportID string
	err := h.q(c).QueryRow(
		`INSERT INTO exports (tenant_id, export_type, status, parameters, created_by)
		 VALUES ($1, $2, 'PENDING', $3::jsonb, $4) RETURNING export_id`,
		tenantID, exportType, string(raw), nullableString(userID)).Scan(&exportID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusCreated, gin.H{"export_id": exportID, "status": "PENDING"})
}

// ExportTemplates lists the export types the platform can produce.
func (h *Handler) ExportTemplates(c *gin.Context) {
	c.JSON(http.StatusOK, []gin.H{
		{"export_type": "LEARNER_REGISTER", "name": "Learner register (KEMIS/NEMIS ready)", "format": "CSV"},
		{"export_type": "ASSESSMENT_SUMMARY", "name": "Assessment summary", "format": "CSV"},
		{"export_type": "ATTENDANCE_SUMMARY", "name": "Attendance summary", "format": "CSV"},
		{"export_type": "FINANCE_REPORT", "name": "Finance report", "format": "CSV"},
		{"export_type": "AUDIT_EXPORT", "name": "Audit log export", "format": "CSV"},
		{"export_type": "KNEC_SHEET", "name": "KNEC submission sheet", "format": "CSV"},
	})
}

// CreateCurriculumVersion adds a draft curriculum version.
func (h *Handler) CreateCurriculumVersion(c *gin.Context) {
	var req struct {
		VersionLabel  string `json:"version_label" binding:"required"`
		Description   string `json:"description"`
		EffectiveFrom string `json:"effective_from"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	userID := c.GetString("user_id")

	var versionID string
	err := h.q(c).QueryRow(
		`INSERT INTO curriculum_versions (version_label, description, is_published, effective_from, created_by)
		 VALUES ($1, $2, false, $3, $4) RETURNING version_id`,
		strings.TrimSpace(req.VersionLabel), nullableString(req.Description),
		nullableString(req.EffectiveFrom), nullableString(userID)).Scan(&versionID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusCreated, gin.H{"version_id": versionID})
}

// PublishCurriculumVersion publishes a version. Publishing is blocked while
// any learning area in the version has no mapped sub-strand.
func (h *Handler) PublishCurriculumVersion(c *gin.Context) {
	versionID := c.Param("version_id")
	var unmapped int
	err := h.q(c).QueryRow(
		`SELECT COUNT(*) FROM learning_areas la
		 WHERE la.version_id = $1::uuid
		   AND NOT EXISTS (
		     SELECT 1 FROM sub_strands ss
		     JOIN strands st ON st.strand_id = ss.strand_id
		     JOIN node_mappings nm ON nm.sub_strand_id = ss.sub_strand_id
		     WHERE st.area_id = la.area_id
		   )`,
		versionID).Scan(&unmapped)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	if unmapped > 0 {
		validation.Conflict(c, "Every learning area must be mapped before publishing")
		return
	}
	result, err := h.q(c).Exec(
		`UPDATE curriculum_versions SET is_published = true, updated_at = now() WHERE version_id = $1`, versionID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		validation.NotFound(c, "Curriculum version not found")
		return
	}
	c.JSON(http.StatusOK, gin.H{"version_id": versionID, "is_published": true})
}

// CreateWeightingProfile stores a KPSEA weighting profile.
func (h *Handler) CreateWeightingProfile(c *gin.Context) {
	var req struct {
		Name        string         `json:"name" binding:"required"`
		Description string         `json:"description"`
		GradeID     string         `json:"grade_id" binding:"required"`
		Weights     map[string]any `json:"weights" binding:"required"`
		IsDefault   bool           `json:"is_default"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	raw, _ := json.Marshal(req.Weights)
	userID := c.GetString("user_id")

	var profileID string
	err := h.q(c).QueryRow(
		`INSERT INTO weighting_profiles (name, description, grade_id, weights, is_default, created_by)
		 VALUES ($1, $2, $3, $4::jsonb, $5, $6) RETURNING profile_id`,
		strings.TrimSpace(req.Name), nullableString(req.Description), req.GradeID, string(raw),
		req.IsDefault, nullableString(userID)).Scan(&profileID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusCreated, gin.H{"profile_id": profileID})
}

// UpdateWeightingProfile edits a weighting profile.
func (h *Handler) UpdateWeightingProfile(c *gin.Context) {
	profileID := c.Param("id")
	var req struct {
		Name        string         `json:"name"`
		Description string         `json:"description"`
		Weights     map[string]any `json:"weights"`
		IsDefault   *bool          `json:"is_default"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	sets := []string{"updated_at = now()"}
	args := []interface{}{}
	add := func(fragment string, value interface{}) {
		args = append(args, value)
		sets = append(sets, fragment+" = $"+itoa(len(args)))
	}
	if req.Name != "" {
		add("name", req.Name)
	}
	if req.Description != "" {
		add("description", req.Description)
	}
	if req.Weights != nil {
		raw, _ := json.Marshal(req.Weights)
		args = append(args, string(raw))
		sets = append(sets, "weights = $"+itoa(len(args))+"::jsonb")
	}
	if req.IsDefault != nil {
		add("is_default", *req.IsDefault)
	}
	args = append(args, profileID)

	result, err := h.q(c).Exec(
		`UPDATE weighting_profiles SET `+strings.Join(sets, ", ")+` WHERE profile_id = $`+itoa(len(args)), args...)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		validation.NotFound(c, "Weighting profile not found")
		return
	}
	c.JSON(http.StatusOK, gin.H{"profile_id": profileID})
}

// ListWeightingProfiles returns the platform weighting profiles.
func (h *Handler) ListWeightingProfiles(c *gin.Context) {
	rows, err := h.q(c).Query(
		`SELECT profile_id, name, COALESCE(description,''), grade_id, weights, is_default
		 FROM weighting_profiles ORDER BY grade_id, name`)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer rows.Close()

	type profile struct {
		ProfileID   string         `json:"profile_id"`
		Name        string         `json:"name"`
		Description string         `json:"description"`
		GradeID     string         `json:"grade_id"`
		Weights     map[string]any `json:"weights"`
		IsDefault   bool           `json:"is_default"`
	}
	profiles := make([]profile, 0)
	for rows.Next() {
		var p profile
		var raw []byte
		if err := rows.Scan(&p.ProfileID, &p.Name, &p.Description, &p.GradeID, &raw, &p.IsDefault); err != nil {
			validation.DBError(c, err)
			return
		}
		p.Weights = map[string]any{}
		_ = json.Unmarshal(raw, &p.Weights)
		profiles = append(profiles, p)
	}
	c.JSON(http.StatusOK, validation.List(profiles))
}

// ListKNECTools returns the global KNEC reporting tools for the platform console.
func (h *Handler) ListKNECTools(c *gin.Context) {
	rows, err := h.q(c).Query(
		`SELECT tool_id, tool_code, name, COALESCE(description, ''), grade_id,
		        assessment_year, is_active
		   FROM knec_tools ORDER BY assessment_year DESC, grade_id, name`)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer rows.Close()

	type tool struct {
		ToolID         string `json:"tool_id"`
		ToolCode       string `json:"tool_code"`
		Name           string `json:"name"`
		Description    string `json:"description"`
		GradeID        string `json:"grade_id"`
		AssessmentYear int    `json:"assessment_year"`
		IsActive       bool   `json:"is_active"`
	}
	tools := make([]tool, 0)
	for rows.Next() {
		var item tool
		if err := rows.Scan(&item.ToolID, &item.ToolCode, &item.Name, &item.Description,
			&item.GradeID, &item.AssessmentYear, &item.IsActive); err != nil {
			validation.DBError(c, err)
			return
		}
		tools = append(tools, item)
	}
	c.JSON(http.StatusOK, validation.List(tools))
}

// CreateKNECTool registers a KNEC reporting tool.
func (h *Handler) CreateKNECTool(c *gin.Context) {
	var req struct {
		ToolCode       string `json:"tool_code" binding:"required"`
		Name           string `json:"name" binding:"required"`
		Description    string `json:"description"`
		GradeID        string `json:"grade_id" binding:"required"`
		AssessmentYear int    `json:"assessment_year" binding:"required"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	var toolID string
	err := h.q(c).QueryRow(
		`INSERT INTO knec_tools (tool_code, name, description, grade_id, assessment_year)
		 VALUES ($1, $2, $3, $4, $5) RETURNING tool_id`,
		strings.ToUpper(strings.TrimSpace(req.ToolCode)), req.Name, nullableString(req.Description),
		req.GradeID, req.AssessmentYear).Scan(&toolID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusCreated, gin.H{"tool_id": toolID})
}

// UpdateKNECTool edits a KNEC reporting tool.
func (h *Handler) UpdateKNECTool(c *gin.Context) {
	toolID := c.Param("id")
	var req struct {
		Name           string `json:"name"`
		Description    string `json:"description"`
		AssessmentYear int    `json:"assessment_year"`
		IsActive       *bool  `json:"is_active"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	sets := []string{"updated_at = now()"}
	args := []interface{}{}
	add := func(fragment string, value interface{}) {
		args = append(args, value)
		sets = append(sets, fragment+" = $"+itoa(len(args)))
	}
	if req.Name != "" {
		add("name", req.Name)
	}
	if req.Description != "" {
		add("description", req.Description)
	}
	if req.AssessmentYear != 0 {
		add("assessment_year", req.AssessmentYear)
	}
	if req.IsActive != nil {
		add("is_active", *req.IsActive)
	}
	args = append(args, toolID)

	result, err := h.q(c).Exec(
		`UPDATE knec_tools SET `+strings.Join(sets, ", ")+` WHERE tool_id = $`+itoa(len(args)), args...)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		validation.NotFound(c, "KNEC tool not found")
		return
	}
	c.JSON(http.StatusOK, gin.H{"tool_id": toolID})
}

// ---------- helpers ----------

func nullableString(s string) interface{} {
	if strings.TrimSpace(s) == "" {
		return nil
	}
	return s
}

func itoa(n int) string {
	return strconv.Itoa(n)
}

// splitFullName splits a display name on the last space, so "Wanjiku Mary
// Njeri" keeps "Wanjiku Mary" as the first name. A single word is all first
// name and returns an empty last name.
func splitFullName(full string) (string, string) {
	full = strings.TrimSpace(full)
	if full == "" {
		return "", ""
	}
	if idx := strings.LastIndex(full, " "); idx > 0 {
		return strings.TrimSpace(full[:idx]), strings.TrimSpace(full[idx+1:])
	}
	return full, ""
}

// PurgeNonPlatformTenants removes every non-platform school (with all
// tenant-scoped rows and audit rows) in one call. It runs the work through a
// SECURITY DEFINER database function so the least-privilege app role can
// disable the append-only audit trigger for the duration of the purge.
func (h *Handler) PurgeNonPlatformTenants(c *gin.Context) {
	var count int
	if err := h.q(c).QueryRow(`SELECT public.purge_non_platform_tenants()`).Scan(&count); err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"purged": count})
}
