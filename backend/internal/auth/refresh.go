package auth

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jmoiron/sqlx"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/config"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

// queryer is a minimal interface mimicking sql.DB methods so we can swap in
// a request-scoped transaction when one is available (TxFromGin) without
// changing the Handler struct's database field.
type queryer interface {
	Query(query string, args ...interface{}) (*sql.Rows, error)
	QueryRow(query string, args ...interface{}) *sql.Row
	Exec(query string, args ...interface{}) (sql.Result, error)
}

// loadMemberships returns every active tenant membership for a user.
// If q is a request-scoped transaction (from TxFromGin), queries run against it.
func (h *Handler) loadMemberships(userID string, q queryer) ([]Membership, error) {
	rows, err := q.Query(
		`SELECT tm.tenant_id, s.school_name, s.subdomain, tm.role, tm.status,
		        COALESCE(s.county, ''), COALESCE(s.school_type, '')
		 FROM tenant_memberships tm
		 JOIN schools s ON s.tenant_id = tm.tenant_id
		 WHERE tm.user_id = $1 AND tm.status = 'ACTIVE'
		 ORDER BY s.school_name`,
		userID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	memberships := make([]Membership, 0)
	for rows.Next() {
		var m Membership
		if err := rows.Scan(&m.TenantID, &m.SchoolName, &m.Subdomain, &m.Role,
			&m.Status, &m.County, &m.SchoolType); err != nil {
			return nil, err
		}
		memberships = append(memberships, m)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return memberships, nil
}

// Refresh validates a refresh token and returns a new token pair.
// Auth: requires a valid refresh token.
// Does NOT use request-scoped transaction because it happens at auth-time
// before tenant context is established; uses h.database directly.
func (h *Handler) Refresh(c *gin.Context) {
	type RefreshRequest struct {
		RefreshToken string `json:"refresh_token"`
	}

	var req RefreshRequest
	if c.Request.ContentLength > 0 {
		if errs := validation.BindJSON(c, &req); errs != nil {
			validation.BadRequest(c, "Invalid request", errs)
			return
		}
	}
	if req.RefreshToken == "" {
		if cookie, err := ReadSessionCookie(c, RefreshCookie); err == nil {
			req.RefreshToken = cookie
		}
	}
	if req.RefreshToken == "" {
		c.JSON(http.StatusUnauthorized, gin.H{"code": "INVALID_TOKEN", "message": "Refresh token required"})
		return
	}

	claims, err := h.jwt.ValidateToken(req.RefreshToken, TokenTypeRefresh)
	if err != nil || claims.TokenType != TokenTypeRefresh {
		c.JSON(http.StatusUnauthorized, gin.H{"code": "INVALID_TOKEN", "message": "Invalid refresh token"})
		return
	}

	// A school address only renews sessions for its own school, and the platform
	// address never renews a school session.
	hostCode := requestSchoolCode(c)
	host := requestHost(c)
	if hostCode != "" {
		rec, err := h.lookupSchoolHost(c.Request.Context(), hostCode)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "Database error"})
			return
		}
		if rec == nil {
			c.JSON(http.StatusNotFound, gin.H{"code": "SCHOOL_NOT_FOUND", "message": "This school address does not exist."})
			return
		}
		if !strings.EqualFold(rec.TenantID, claims.TenantID) {
			c.JSON(http.StatusForbidden, gin.H{"code": "SCHOOL_HOST_LOCKED", "message": "This school address only opens its own school."})
			return
		}
	} else if config.PlatformDomain() == "" && !isLocalHostname(host) {
		c.JSON(http.StatusServiceUnavailable, gin.H{
			"code":    "PLATFORM_DOMAIN_NOT_CONFIGURED",
			"message": "School sign-in is not configured for this address. Set PLATFORM_DOMAIN on the API.",
		})
		return
	}
	platformHost := hostCode == "" && isPlatformHost(host)

	if claims.TenantID == "" {
		c.JSON(http.StatusUnauthorized, gin.H{"code": "INVALID_TOKEN", "message": "Refresh token is not tenant-scoped"})
		return
	}

	// Check refresh token in DB. A token revoked within the grace window may
	// still be re-presented (the response to rotation was lost, or another tab
	// raced the refresh); after that, reuse is treated as theft and the whole
	// token family is revoked.
	const refreshGraceWindow = 30 * time.Second
	var tokenHash string
	var expiresAt time.Time
	var revokedAt sql.NullTime
	var createdAt, lastUsedAt time.Time
	var familyID string
	err = h.database.QueryRow(
		`SELECT token_hash, expires_at, revoked_at,
		        COALESCE(created_at, CURRENT_TIMESTAMP), COALESCE(last_used_at, CURRENT_TIMESTAMP), family_id
		 FROM refresh_tokens WHERE user_id = $1 AND token_hash = $2`,
		claims.UserID, hashToken(req.RefreshToken),
	).Scan(&tokenHash, &expiresAt, &revokedAt, &createdAt, &lastUsedAt, &familyID)

	if err != nil {
		if err == sql.ErrNoRows {
			c.JSON(http.StatusUnauthorized, gin.H{"code": "INVALID_TOKEN", "message": "Refresh token revoked or not found"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "Failed to validate refresh token"})
		return
	}

	if time.Now().After(expiresAt) {
		c.JSON(http.StatusUnauthorized, gin.H{"code": "TOKEN_EXPIRED", "message": "Refresh token has expired"})
		return
	}
	if revokedAt.Valid && time.Since(revokedAt.Time) > refreshGraceWindow {
		_, _ = h.database.Exec(
			`UPDATE refresh_tokens SET revoked_at = CURRENT_TIMESTAMP WHERE family_id = $1 AND revoked_at IS NULL`,
			familyID,
		)
		c.JSON(http.StatusUnauthorized, gin.H{"code": "INVALID_TOKEN", "message": "Refresh token reuse detected"})
		return
	}
	if h.idleTTL > 0 && time.Since(lastUsedAt) > h.idleTTL {
		c.JSON(http.StatusUnauthorized, gin.H{"code": "TOKEN_EXPIRED", "message": "Session expired after inactivity. Sign in again."})
		return
	}
	if h.absoluteTTL > 0 && time.Since(createdAt) > h.absoluteTTL {
		c.JSON(http.StatusUnauthorized, gin.H{"code": "TOKEN_EXPIRED", "message": "Session lifetime reached. Sign in again."})
		return
	}

	// Rotate: revoke old token (once), touch its last-used time, issue new pair
	// in the same family.
	if _, err := h.database.Exec(
		`UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, CURRENT_TIMESTAMP), last_used_at = CURRENT_TIMESTAMP
		 WHERE user_id = $1 AND token_hash = $2`,
		claims.UserID, tokenHash,
	); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "Failed to rotate refresh token"})
		return
	}

	// Re-fetch roles for the tenant baked into the refresh token. Do not use
	// the user's first membership: that would silently switch tenants (and
	// could combine roles from different schools).
	var roles []string
	rows, err := h.database.Query(
		`SELECT role FROM tenant_memberships WHERE user_id = $1 AND tenant_id = $2 AND status = 'ACTIVE'`,
		claims.UserID, claims.TenantID,
	)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "Failed to load memberships"})
		return
	}
	defer rows.Close()
	for rows.Next() {
		var role string
		if err := rows.Scan(&role); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "Failed to scan membership"})
			return
		}
		roles = append(roles, role)
	}
	if len(roles) == 0 {
		c.JSON(http.StatusForbidden, gin.H{"code": "NO_MEMBERSHIP", "message": "User has no active school membership"})
		return
	}
	if platformHost && !isPlatformTenant("", roles) {
		c.JSON(http.StatusForbidden, gin.H{
			"code":    "USE_SCHOOL_ADDRESS",
			"message": "School accounts sign in at their school address, not at the platform address.",
		})
		return
	}

	// Issue both tokens and persist the refresh token that is actually returned
	// to the client. Creating a separate refresh token here was the source of a
	// rotation bug: the stored hash and the returned token did not match.
	tokenPair, err := h.jwt.GenerateTokenPair(claims.UserID, claims.TenantID, roles)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "TOKEN_ERROR", "message": "Failed to generate tokens"})
		return
	}
	if err := h.persistRefreshTokenInFamily(claims.UserID, tokenPair.RefreshToken, familyID); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "Failed to store refresh token"})
		return
	}

	h.setSessionCookies(c, tokenPair)
	c.JSON(http.StatusOK, tokenPair)
}

func (h *Handler) persistRefreshToken(userID, token string) error {
	return h.persistRefreshTokenInFamily(userID, token, "")
}

func (h *Handler) persistRefreshTokenInFamily(userID, token, familyID string) error {
	if familyID == "" {
		_, err := h.database.Exec(
			`INSERT INTO refresh_tokens (user_id, token_hash, expires_at, revoked_at, last_used_at)
			 VALUES ($1, $2, $3, NULL, CURRENT_TIMESTAMP)`,
			userID, hashToken(token), time.Now().Add(h.jwt.RefreshTTL()),
		)
		return err
	}
	_, err := h.database.Exec(
		`INSERT INTO refresh_tokens (user_id, token_hash, expires_at, revoked_at, family_id, last_used_at)
		 VALUES ($1, $2, $3, NULL, $4, CURRENT_TIMESTAMP)`,
		userID, hashToken(token), time.Now().Add(h.jwt.RefreshTTL()), familyID,
	)
	return err
}

func hashToken(token string) string {
	b := sha256.Sum256([]byte(token))
	return hex.EncodeToString(b[:])
}

func (h *Handler) TenantSwitch(c *gin.Context) {
	type SwitchRequest struct {
		TenantID string `json:"tenant_id" binding:"required"`
	}

	var req SwitchRequest
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}

	userID := c.GetString("user_id")

	hostCode := requestSchoolCode(c)
	host := requestHost(c)
	if hostCode == "" && config.PlatformDomain() == "" && !isLocalHostname(host) {
		c.JSON(http.StatusServiceUnavailable, gin.H{
			"code":    "PLATFORM_DOMAIN_NOT_CONFIGURED",
			"message": "School sign-in is not configured for this address. Set PLATFORM_DOMAIN on the API.",
		})
		return
	}
	platformHost := hostCode == "" && isPlatformHost(host)

	// tenant_memberships is FORCE-RLS protected. Verify the membership and read
	// the roles in a transaction scoped to this user, exactly like login; the
	// self-select policy exposes only their own active memberships.
	tx, err := h.database.BeginTxx(c.Request.Context(), nil)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "Database error"})
		return
	}
	defer tx.Rollback()
	if _, err := tx.Exec(
		`SELECT set_config('app.current_user_id', $1, true)`, userID,
	); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "Database error"})
		return
	}

	var targetSubdomain string
	_ = tx.QueryRow(
		`SELECT COALESCE(s.subdomain, '')
		   FROM tenant_memberships tm
		   JOIN schools s ON s.tenant_id = tm.tenant_id
		  WHERE tm.user_id = $1 AND tm.tenant_id = $2 AND tm.status = 'ACTIVE'
		  LIMIT 1`,
		userID, req.TenantID,
	).Scan(&targetSubdomain)
	var count int
	err = tx.QueryRow(
		`SELECT COUNT(*)
		   FROM tenant_memberships tm
		   JOIN schools s ON s.tenant_id = tm.tenant_id
		  WHERE tm.user_id = $1 AND tm.tenant_id = $2 AND tm.status = 'ACTIVE'
		    AND ($3 = '' OR s.subdomain = $3)`,
		userID, req.TenantID, hostCode,
	).Scan(&count)
	if err != nil || count == 0 {
		if hostCode != "" {
			// Tell a school host user who does belong to the target school that
			// this address is locked to its own school; otherwise keep the
			// ordinary no-membership reply.
			var anywhere int
			_ = tx.QueryRow(
				`SELECT COUNT(*) FROM tenant_memberships WHERE user_id = $1 AND tenant_id = $2 AND status = 'ACTIVE'`,
				userID, req.TenantID,
			).Scan(&anywhere)
			if anywhere > 0 {
				c.JSON(http.StatusForbidden, gin.H{
					"code":    "SCHOOL_HOST_LOCKED",
					"message": "This school address only opens its own school. Switch schools at the platform address.",
				})
				return
			}
		}
		c.JSON(http.StatusForbidden, gin.H{"code": "NO_MEMBERSHIP", "message": "No membership in target tenant"})
		return
	}

	var roles []string
	if err := tx.Select(&roles,
		`SELECT role FROM tenant_memberships WHERE user_id = $1 AND tenant_id = $2 AND status = 'ACTIVE'`,
		userID, req.TenantID,
	); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "Failed to load roles"})
		return
	}
	if platformHost && !isPlatformTenant(targetSubdomain, roles) {
		c.JSON(http.StatusForbidden, gin.H{
			"code":    "USE_SCHOOL_ADDRESS",
			"message": "School accounts sign in at their school address, not at the platform address.",
		})
		return
	}
	if err := tx.Commit(); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "Database error"})
		return
	}

	tokenPair, err := h.jwt.GenerateTokenPair(userID, req.TenantID, roles)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "TOKEN_ERROR", "message": "Failed to generate tokens"})
		return
	}
	if err := h.persistRefreshToken(userID, tokenPair.RefreshToken); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "Failed to store refresh token"})
		return
	}

	h.setSessionCookies(c, tokenPair)

	c.JSON(http.StatusOK, gin.H{
		"user_id":    userID,
		"tenant_id":  req.TenantID,
		"roles":      roles,
		"token_pair": tokenPair,
	})
}

func (h *Handler) GetMyMemberships(c *gin.Context) {
	userID := c.GetString("user_id")

	tx := getTxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "NO_TX", "message": "No database transaction available"})
		return
	}

	memberships, err := h.loadMemberships(userID, tx)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "Failed to load memberships"})
		return
	}
	memberships = filterMembershipsForRequest(c, memberships)

	c.JSON(http.StatusOK, gin.H{"memberships": memberships})
}

func (h *Handler) GetMe(c *gin.Context) {
	userID := c.GetString("user_id")
	tenantID := c.GetString("tenant_id")
	roles, _ := c.Get("roles")

	var rolesList []string
	if r, ok := roles.([]string); ok {
		rolesList = r
	} else {
		rolesList = []string{}
	}

	// Load all memberships for this user so the frontend can render a
	// tenant picker without a second auth round-trip.
	tx := getTxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "NO_TX", "message": "No database transaction available"})
		return
	}

	memberships, err := h.loadMemberships(userID, tx)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "Failed to load memberships"})
		return
	}
	memberships = filterMembershipsForRequest(c, memberships)

	c.JSON(http.StatusOK, gin.H{
		"user_id":     userID,
		"tenant_id":   tenantID,
		"roles":       rolesList,
		"memberships": memberships,
	})
}

func (h *Handler) UpdateMe(c *gin.Context) {
	type UpdateRequest struct {
		Locale string `json:"locale"`
		Phone  string `json:"phone"`
		Email  string `json:"email"`
	}

	var req UpdateRequest
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}

	userID := c.GetString("user_id")

	tx := getTxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "NO_TX", "message": "No database transaction available"})
		return
	}

	_, err := tx.Exec(
		`UPDATE users SET locale = $1, phone_number = $2, email = $3, updated_at = CURRENT_TIMESTAMP WHERE user_id = $4`,
		req.Locale, req.Phone, req.Email, userID,
	)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "Failed to update profile"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"code": "UPDATED", "message": "Profile updated"})
}

func (h *Handler) ParentActivate(c *gin.Context) {
	type ActivateRequest struct {
		ClaimCode   string `json:"claim_code" binding:"required"`
		Phone       string `json:"phone" binding:"required"`
		NewPassword string `json:"new_password" binding:"required"`
	}

	var req ActivateRequest
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}

	phone := h.service.NormalisePhone(req.Phone)

	var (
		claimCodeID string
		guardianID  sql.NullString
		expiresAt   time.Time
		usedAt      sql.NullTime
	)
	// Verify claim code: must exist, be unexpired, unused. Accept hashed or
	// legacy plaintext storage for compatibility.
	codeHash := HashToken(req.ClaimCode)
	err := h.database.QueryRow(
		`SELECT cc.claim_code_id, cc.guardian_id, cc.expires_at, cc.used_at
		 FROM guardian_claim_codes cc
		 WHERE (cc.code_hash = $1 OR cc.code_hash = $2) AND cc.used_at IS NULL`,
		codeHash, req.ClaimCode,
	).Scan(&claimCodeID, &guardianID, &expiresAt, &usedAt)
	if err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"code": "INVALID_CLAIM_CODE", "message": "Claim code is invalid or has already been used"})
		return
	}

	if time.Now().After(expiresAt) {
		c.JSON(http.StatusUnauthorized, gin.H{"code": "CLAIM_CODE_EXPIRED", "message": "Claim code has expired"})
		return
	}

	// Hash password for the new portal account.
	hash, err := HashPassword(req.NewPassword)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "SERVER_ERROR", "message": "Failed to hash password"})
		return
	}

	tx, err := h.database.BeginTxx(c.Request.Context(), nil)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "Failed to start activation"})
		return
	}
	defer tx.Rollback()

	// Resolve tenant and guardian from claim code context.
	var guardianTenant string
	if guardianID.Valid {
		if err := tx.QueryRowContext(c.Request.Context(),
			`SELECT tenant_id FROM guardians WHERE guardian_id = $1`, guardianID.String,
		).Scan(&guardianTenant); err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"code": "INVALID_CLAIM_CODE", "message": "Guardian not found for claim code"})
			return
		}
	}

	// Create user record linked to the guardian.
	var userID string
	err = tx.QueryRowContext(c.Request.Context(),
		`INSERT INTO users (phone_number, password_hash, status, is_active)
		 VALUES ($1, $2, 'ACTIVE', true)
		 RETURNING user_id`,
		phone, hash,
	).Scan(&userID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "Failed to create user account"})
		return
	}

	if guardianID.Valid {
		if _, err := tx.ExecContext(c.Request.Context(),
			`UPDATE guardians SET user_id = $1 WHERE guardian_id = $2`,
			userID, guardianID.String,
		); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "Failed to link guardian"})
			return
		}
		// Ensure portal membership exists for this tenant.
		if guardianTenant != "" {
			if _, err := tx.ExecContext(c.Request.Context(), `
				INSERT INTO tenant_memberships (tenant_id, user_id, role, status)
				VALUES ($1, $2, 'PARENT', 'ACTIVE')
				ON CONFLICT (user_id, tenant_id) DO NOTHING`, guardianTenant, userID); err != nil {
				// Fallback for schemas without the unique constraint yet.
				if _, err := tx.ExecContext(c.Request.Context(), `
					INSERT INTO tenant_memberships (tenant_id, user_id, role, status)
					SELECT $1, $2, 'PARENT', 'ACTIVE'
					WHERE NOT EXISTS (
						SELECT 1 FROM tenant_memberships WHERE tenant_id = $1 AND user_id = $2
					)`, guardianTenant, userID); err != nil {
					c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "Failed to create portal membership"})
					return
				}
			}
		}
	}

	if _, err := tx.ExecContext(c.Request.Context(),
		`UPDATE guardian_claim_codes SET used_at = CURRENT_TIMESTAMP WHERE claim_code_id = $1 AND used_at IS NULL`,
		claimCodeID,
	); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "Failed to consume claim code"})
		return
	}

	if err := tx.Commit(); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "Failed to complete activation"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"code": "ACTIVATED", "message": "Parent account activated. You can now log in.", "user_id": userID, "tenant_id": guardianTenant})
}

// InviteAccept consumes a single-use staff invite: it sets the password,
// activates the user, marks the token used and returns a session, all in one
// transaction. Accepting an invite is the last mile of POST /staff — without a
// session in the response the invitee lands back on the login form having just
// chosen a password they now have to retype.
func (h *Handler) InviteAccept(c *gin.Context) {
	type AcceptRequest struct {
		InviteToken string `json:"invite_token" binding:"required"`
		NewPassword string `json:"new_password" binding:"required"`
	}

	var req AcceptRequest
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}

	// Validate the password before touching the token, so a weak password does
	// not burn a valid invite.
	if policyErr := ValidatePasswordPolicy(req.NewPassword); policyErr != "" {
		c.JSON(http.StatusBadRequest, gin.H{
			"code":    "POLICY_VIOLATION",
			"message": policyErr,
		})
		return
	}

	// An invite link belongs on the school's own address. Refuse to open a school
	// session on the platform host before the token is consumed.
	hostCode := requestSchoolCode(c)
	host := requestHost(c)
	if hostCode == "" && config.PlatformDomain() == "" && !isLocalHostname(host) {
		c.JSON(http.StatusServiceUnavailable, gin.H{
			"code":    "PLATFORM_DOMAIN_NOT_CONFIGURED",
			"message": "School sign-in is not configured for this address. Set PLATFORM_DOMAIN on the API.",
		})
		return
	}
	platformHost := hostCode == "" && isPlatformHost(host)

	passwordHash, err := HashPassword(req.NewPassword)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"code":    "SERVER_ERROR",
			"message": "Failed to hash password",
		})
		return
	}

	// Hash the presented token (SHA-256, deterministic — matches how the token
	// was stored at invitation time).
	tokenHash := HashToken(req.InviteToken)

	ctx := c.Request.Context()
	tx, err := h.database.BeginTxx(ctx, nil)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer func() { _ = tx.Rollback() }()

	// FOR UPDATE: two devices accepting the same invite must not both succeed.
	var inviteID, userID, tenantID string
	var expiresAt time.Time
	var usedAt sql.NullTime
	err = tx.QueryRowContext(ctx,
		`SELECT invite_id, user_id::text, tenant_id, expires_at, used_at
		 FROM invite_tokens
		 WHERE token_hash = $1
		 FOR UPDATE`,
		tokenHash,
	).Scan(&inviteID, &userID, &tenantID, &expiresAt, &usedAt)
	if err == sql.ErrNoRows || (err == nil && usedAt.Valid) {
		c.JSON(http.StatusUnauthorized, gin.H{
			"code":    "INVALID_INVITE",
			"message": "Invite token is invalid or has already been used",
		})
		return
	}
	if err != nil {
		validation.DBError(c, err)
		return
	}
	if time.Now().After(expiresAt) {
		c.JSON(http.StatusUnauthorized, gin.H{
			"code":    "INVITE_EXPIRED",
			"message": "Invite token has expired. Ask your school administrator for a new invitation.",
		})
		return
	}

	school, err := h.lookupSchoolByTenantID(ctx, tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	if school == nil {
		c.JSON(http.StatusNotFound, gin.H{"code": "SCHOOL_NOT_FOUND", "message": "This school address does not exist."})
		return
	}
	if hostCode != "" && !strings.EqualFold(strings.TrimSpace(school.Subdomain), hostCode) {
		c.JSON(http.StatusForbidden, gin.H{
			"code":    "SCHOOL_HOST_LOCKED",
			"message": "This invitation belongs to another school. Open it at that school's address.",
		})
		return
	}
	if platformHost && !isPlatformTenantSubdomain(school.Subdomain) {
		redirectURL := ""
		if config.PlatformDomain() != "" && school.Subdomain != "" {
			redirectURL = config.SchoolBaseURL(school.Subdomain) + "/invite/accept?token=" + url.QueryEscape(req.InviteToken)
		}
		c.JSON(http.StatusForbidden, gin.H{
			"code":         "USE_SCHOOL_ADDRESS",
			"message":      "Staff invitations open at the school's own address.",
			"redirect_url": redirectURL,
		})
		return
	}

	if _, err := tx.ExecContext(ctx,
		`UPDATE users SET password_hash = $1, status = 'ACTIVE', updated_at = now()
		 WHERE user_id = $2`, passwordHash, userID); err != nil {
		validation.DBError(c, err)
		return
	}
	if _, err := tx.ExecContext(ctx,
		`UPDATE invite_tokens SET used_at = now() WHERE invite_id = $1`, inviteID); err != nil {
		validation.DBError(c, err)
		return
	}

	// The invite names the tenant; read the school and the roles this account
	// holds there under RLS, in the same transaction.
	if _, err := tx.ExecContext(ctx,
		`SELECT set_config('app.current_tenant_id', $1, true)`, tenantID); err != nil {
		validation.DBError(c, err)
		return
	}
	var email string
	if err := tx.QueryRowContext(ctx,
		`SELECT COALESCE(email, '') FROM users WHERE user_id = $1`, userID).Scan(&email); err != nil {
		validation.DBError(c, err)
		return
	}
	var roles []string
	if err := tx.SelectContext(ctx, &roles,
		`SELECT role FROM tenant_memberships
		 WHERE user_id = $1 AND tenant_id = $2 AND status = 'ACTIVE'
		 ORDER BY created_at`, userID, tenantID); err != nil {
		validation.DBError(c, err)
		return
	}
	var schoolName string
	_ = tx.QueryRowContext(ctx, `SELECT COALESCE(school_name, '') FROM schools WHERE tenant_id = $1`, tenantID).Scan(&schoolName)

	if len(roles) == 0 {
		c.JSON(http.StatusConflict, gin.H{
			"code":    "NO_ACTIVE_MEMBERSHIP",
			"message": "The invitation has no active role for this school. Ask your school administrator to invite you again.",
		})
		return
	}
	if err := tx.Commit(); err != nil {
		validation.DBError(c, err)
		return
	}

	pair, err := h.jwt.GenerateTokenPair(userID, tenantID, roles)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "TOKEN_ERROR", "message": "Failed to create session"})
		return
	}
	if err := h.persistRefreshToken(userID, pair.RefreshToken); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "Failed to store refresh token"})
		return
	}
	h.setSessionCookies(c, pair)

	c.JSON(http.StatusOK, gin.H{
		"code":          "INVITE_ACCEPTED",
		"message":       "Invite accepted — account activated",
		"user_id":       userID,
		"tenant_id":     tenantID,
		"email":         email,
		"school_name":   schoolName,
		"roles":         roles,
		"access_token":  pair.AccessToken,
		"refresh_token": pair.RefreshToken,
		"expires_in":    pair.ExpiresIn,
	})
}

func (h *Handler) Logout(c *gin.Context) {
	type LogoutRequest struct {
		RefreshToken string `json:"refresh_token"`
		// AllDevices is an explicit sign-out everywhere action. The default
		// sign-out only ends the session that presented the token, so logging
		// out of a shared staffroom PC does not kill the teacher's phone.
		AllDevices bool `json:"all_devices"`
	}
	var req LogoutRequest
	_ = c.ShouldBindJSON(&req)

	token := req.RefreshToken
	if token == "" {
		if cookie, err := ReadSessionCookie(c, RefreshCookie); err == nil {
			token = cookie
		}
	}

	userID := c.GetString("user_id")
	if userID == "" && token != "" {
		if claims, err := h.jwt.ValidateToken(token, TokenTypeRefresh); err == nil && claims != nil {
			userID = claims.UserID
		}
	}
	if userID != "" {
		if req.AllDevices {
			_, _ = h.database.Exec(
				`UPDATE refresh_tokens SET revoked_at = CURRENT_TIMESTAMP WHERE user_id = $1 AND revoked_at IS NULL`,
				userID,
			)
		} else if token != "" {
			_, _ = h.database.Exec(
				`UPDATE refresh_tokens SET revoked_at = CURRENT_TIMESTAMP WHERE user_id = $1 AND token_hash = $2`,
				userID, hashToken(token),
			)
		}
	}

	clearSessionCookies(c)
	c.JSON(http.StatusOK, gin.H{"code": "LOGGED_OUT", "message": "Logged out successfully"})
}

// getTxFromGin returns the request-scoped transaction if present (set by
// TenantTxMiddleware via c.Set("tx", tx)).
func getTxFromGin(c *gin.Context) *sqlx.Tx {
	if v, ok := c.Get("tx"); ok {
		if t, ok := v.(*sqlx.Tx); ok {
			return t
		}
	}
	return nil
}
