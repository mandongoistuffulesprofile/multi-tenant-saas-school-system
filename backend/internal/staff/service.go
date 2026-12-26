package staff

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
	"os"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/lib/pq"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/db"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/entitlements"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/middleware"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/sms"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

type Service struct {
	database *db.DB
}

func NewService(database *db.DB) *Service {
	return &Service{database: database}
}

type Handler struct {
	service    *Service
	smsService *sms.SMSService
}

func NewHandler(service *Service, smsService *sms.SMSService) *Handler {
	return &Handler{
		service:    service,
		smsService: smsService,
	}
}

// StaffProfile
type StaffProfile struct {
	ProfileID      string   `json:"profile_id"`
	MembershipID   string   `json:"membership_id"`
	TSCNumber      string   `json:"tsc_number"`
	NationalID     string   `json:"national_id"`
	Subjects       []string `json:"subjects"`
	EmploymentDate string   `json:"employment_date"`
}

func (h *Handler) ListStaff(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	rows, err := tx.Query(
		`SELECT tm.membership_id, tm.user_id, u.email, u.phone_number, tm.role, tm.status,
			tm.cross_school_allowed,
			sp.tsc_number, sp.national_id, sp.subjects, sp.employment_date,
			sp.first_name, sp.last_name, COALESCE(sp.employment_status, 'ACTIVE')
		 FROM tenant_memberships tm
		 JOIN users u ON tm.user_id = u.user_id
		 LEFT JOIN staff_profiles sp ON sp.membership_id = tm.membership_id
		 WHERE tm.tenant_id = $1 ORDER BY tm.created_at`,
		c.GetString("tenant_id"),
	)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer rows.Close()

	type StaffRow struct {
		MembershipID       string   `json:"membership_id"`
		UserID             string   `json:"user_id"`
		Email              string   `json:"email"`
		PhoneNumber        string   `json:"phone_number"`
		Role               string   `json:"role"`
		Status             string   `json:"status"`
		CrossSchoolAllowed bool     `json:"cross_school_allowed"`
		TSCNumber          string   `json:"tsc_number"`
		NationalID         string   `json:"national_id"`
		Subjects           []string `json:"subjects"`
		EmploymentDate     string   `json:"employment_date"`
		FirstName          string   `json:"first_name,omitempty"`
		LastName           string   `json:"last_name,omitempty"`
		EmploymentStatus   string   `json:"employment_status"`
	}
	// Initialise as an empty slice so an empty result serialises to [] not null.
	staff := make([]StaffRow, 0)
	for rows.Next() {
		var s StaffRow
		// LEFT JOINs make every staff_profiles column nullable, and users.phone_number
		// is nullable too — scan into sql.NullString to avoid scan errors.
		var email, phone, tsc, nationalID, employmentDate, firstName, lastName sql.NullString
		var subjects []byte
		if err := rows.Scan(&s.MembershipID, &s.UserID, &email, &phone,
			&s.Role, &s.Status, &s.CrossSchoolAllowed, &tsc, &nationalID, &subjects, &employmentDate,
			&firstName, &lastName, &s.EmploymentStatus); err != nil {
			validation.DBError(c, err)
			return
		}
		s.Email = email.String
		s.PhoneNumber = phone.String
		s.TSCNumber = tsc.String
		s.NationalID = nationalID.String
		s.EmploymentDate = employmentDate.String
		s.FirstName = firstName.String
		s.LastName = lastName.String

		// subjects is a JSONB array; it may be NULL or empty.
		s.Subjects = []string{}
		if len(subjects) > 0 {
			_ = json.Unmarshal(subjects, &s.Subjects)
			if s.Subjects == nil {
				s.Subjects = []string{}
			}
		}
		staff = append(staff, s)
	}
	c.JSON(http.StatusOK, validation.List(staff))
}

func (h *Handler) CreateStaff(c *gin.Context) {
	type CreateRequest struct {
		Email          string   `json:"email" binding:"required"`
		PhoneNumber    string   `json:"phone_number" binding:"required"`
		Role           string   `json:"role" binding:"required"` // HEAD, DEPUTY, BURSAR, CLERK, TEACHER
		TSCNumber      string   `json:"tsc_number"`
		Subjects       []string `json:"subjects"`
		EmploymentDate string   `json:"employment_date"`
		// AllowShared is the school admin's explicit consent for this person
		// to belong to another school as well. Without it the database refuses
		// a second active staff membership.
		AllowShared bool `json:"allow_shared"`
	}
	var req CreateRequest
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}

	// Allowlist of staff roles a school admin may assign.
	allowedRoles := map[string]bool{"HEAD": true, "DEPUTY": true, "BURSAR": true, "CLERK": true, "TEACHER": true}
	if !allowedRoles[req.Role] {
		validation.BadRequest(c, "Invalid role", nil)
		return
	}

	tenantID := c.GetString("tenant_id")

	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}

	if err := entitlements.Check(c.Request.Context(), tx, tenantID, entitlements.ResourceStaff); err != nil {
		if entitlements.Respond(c, err) {
			return
		}
		validation.DBError(c, err)
		return
	}

	// Check if user exists by email/phone
	var userIDExists string
	err := tx.QueryRow(
		`SELECT user_id FROM users WHERE email = $1 OR phone_number = $2`,
		req.Email, req.PhoneNumber,
	).Scan(&userIDExists)

	if err != nil && err != sql.ErrNoRows {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "Failed to check existing user"})
		return
	}

	// Generate a single-use invite token before branching on new vs existing user.
	inviteToken := generateInviteToken()

	if err == sql.ErrNoRows {
		// Create new user with invite-only status; password set on first login
		inviteHash, err := hashInviteToken(inviteToken)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"code": "SERVER_ERROR", "message": "Failed to generate invite hash"})
			return
		}
		err = tx.QueryRow(
			`INSERT INTO users (email, phone_number, password_hash, status)
			 VALUES ($1, $2, $3, 'INVITE_PENDING') RETURNING user_id`,
			req.Email, req.PhoneNumber, inviteHash,
		).Scan(&userIDExists)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "Failed to create user"})
			return
		}
	} else {
		// Existing user: re-issue a fresh invite token for this membership.
		inviteHash, err := hashInviteToken(inviteToken)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"code": "SERVER_ERROR", "message": "Failed to generate invite hash"})
			return
		}
		_, err = tx.Exec(
			`UPDATE users SET password_hash = $1, status = 'INVITE_PENDING' WHERE user_id = $2`,
			inviteHash, userIDExists,
		)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "Failed to reissue invite"})
			return
		}
		_ = inviteHash
	}
	userID := userIDExists

	// Create membership. The unique index on active staff memberships rejects a
	// second school unless this admin ticked "Allow shared staff".
	var membershipID string
	err = tx.QueryRow(
		`INSERT INTO tenant_memberships (user_id, tenant_id, role, status, cross_school_allowed)
		 VALUES ($1, $2, $3, 'ACTIVE', $4) RETURNING membership_id`,
		userID, tenantID, req.Role, req.AllowShared,
	).Scan(&membershipID)
	if err != nil {
		if respondMembershipError(c, err) {
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "Failed to create membership"})
		return
	}

	// Create staff profile
	subjectsJSON, err := json.Marshal(req.Subjects)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "SERVER_ERROR", "message": "Failed to encode subjects"})
		return
	}
	_, err = tx.Exec(
		// tenant_id is what RLS scopes the profile by; the membership alone does
		// not carry it into the row.
		`INSERT INTO staff_profiles (tenant_id, membership_id, tsc_number, subjects, employment_date)
		 VALUES ($1, $2, $3, $4, $5)`,
		tenantID, membershipID, nullIfEmpty(req.TSCNumber), string(subjectsJSON), nullIfEmpty(req.EmploymentDate),
	)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "Failed to create staff profile"})
		return
	}

	// Persist the single-use invite token (expires in 7 days) and deliver it
	// to the invitee via SMS. The plaintext token is never stored — only its
	// SHA-256 hash — so it can only be used by the recipient who receives it.
	inviteHash, err := hashInviteToken(inviteToken)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "SERVER_ERROR", "message": "Failed to hash invite token"})
		return
	}
	_, err = tx.Exec(
		`INSERT INTO invite_tokens (user_id, tenant_id, token_hash, expires_at, created_by_ip)
		 VALUES ($1, $2, $3, now() + interval '7 days', $4)`,
		userID, tenantID, inviteHash, c.ClientIP(),
	)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "Failed to persist invite token"})
		return
	}

	// Send the invite token via SMS (non-blocking; Africa's Talking logs in dev
	// mode when no credentials are configured).
	// The link is the usable part: a code with no page to type it into is how
	// this workflow was broken before the SPA had /invite/accept. The code stays
	// in the message as a fallback when a phone cannot open the link.
	inviteLink := fmt.Sprintf("%s/invite/accept?token=%s", appBaseURL(), inviteToken)
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		msg := fmt.Sprintf(
			"You have been invited to join %s as %s. Set your password here: %s (expires in 7 days). Code: %s",
			tenantID, req.Role, inviteLink, inviteToken,
		)
		if h.smsService != nil {
			_ = h.smsService.SendSMS(ctx, req.PhoneNumber, msg)
		}
	}()

	c.JSON(http.StatusCreated, gin.H{
		"membership_id": membershipID,
		"user_id":       userID,
		"invite_token":  inviteToken,
		// Returned so the admin UI can show the same link even when SMS delivery
		// fails (it is fire-and-forget and its error is not observable here).
		"invite_url": inviteLink,
	})
}

// nullIfEmpty converts an empty string to nil so optional columns (dates in
// particular) are stored as NULL instead of failing PostgreSQL's cast.
func nullIfEmpty(s string) interface{} {
	if s == "" {
		return nil
	}
	return s
}

func generateInviteToken() string {
	b := make([]byte, 32)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func hashInviteToken(token string) (string, error) {
	b := sha256.Sum256([]byte(token))
	return hex.EncodeToString(b[:]), nil
}

func (h *Handler) UpdateStaff(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	membershipID := c.Param("id")
	tenantID := c.GetString("tenant_id")

	var req struct {
		Role           string   `json:"role"`
		TSCNumber      string   `json:"tsc_number"`
		Subjects       []string `json:"subjects"`
		EmploymentDate string   `json:"employment_date"`
		Status         string   `json:"status"`
		// AllowShared lets a school admin allow or revoke shared staff for an
		// existing member. Omit it to leave the setting unchanged.
		AllowShared *bool `json:"allow_shared"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}

	// Check membership exists and belongs to this tenant
	var exists bool
	err := tx.QueryRow(
		`SELECT EXISTS(SELECT 1 FROM tenant_memberships WHERE membership_id = $1 AND tenant_id = $2)`,
		membershipID, tenantID).Scan(&exists)
	if err != nil || !exists {
		validation.NotFound(c, "Staff member not found")
		return
	}

	// Validate role if provided
	if req.Role != "" {
		allowedRoles := map[string]bool{"HEAD": true, "DEPUTY": true, "BURSAR": true, "CLERK": true, "TEACHER": true}
		if !allowedRoles[req.Role] {
			validation.BadRequest(c, "Invalid role", []validation.FieldError{
				{Field: "role", Code: "INVALID_VALUE", Message: "role must be one of: HEAD, DEPUTY, BURSAR, CLERK, TEACHER"},
			})
			return
		}
	}

	// Build dynamic update query
	setParts := []string{}
	args := []interface{}{}
	argIndex := 1

	if req.Role != "" {
		setParts = append(setParts, fmt.Sprintf("role = $%d", argIndex))
		args = append(args, req.Role)
		argIndex++
	}
	if req.TSCNumber != "" {
		setParts = append(setParts, fmt.Sprintf("tsc_number = $%d", argIndex))
		args = append(args, req.TSCNumber)
		argIndex++
	}
	if req.Subjects != nil {
		subjectsJSON, err := json.Marshal(req.Subjects)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"code": "SERVER_ERROR", "message": "Failed to encode subjects"})
			return
		}
		setParts = append(setParts, fmt.Sprintf("subjects = $%d", argIndex))
		args = append(args, string(subjectsJSON))
		argIndex++
	}
	if req.EmploymentDate != "" {
		setParts = append(setParts, fmt.Sprintf("employment_date = $%d", argIndex))
		args = append(args, req.EmploymentDate)
		argIndex++
	}
	if req.Status != "" {
		setParts = append(setParts, fmt.Sprintf("status = $%d", argIndex))
		args = append(args, req.Status)
		argIndex++
	}

	if len(setParts) == 0 {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "body", Code: "REQUIRED", Message: "provide at least one field to update"},
		})
		return
	}

	setParts = append(setParts, "updated_at = now()")
	args = append(args, membershipID, tenantID)

	query := fmt.Sprintf(
		`UPDATE staff_profiles SET %s WHERE membership_id = $%d AND tenant_id = $%d`,
		strings.Join(setParts, ", "), argIndex, argIndex+1,
	)

	if _, err := tx.Exec(query, args...); err != nil {
		validation.DBError(c, err)
		return
	}

	// If role or the shared-staff flag changed, also update tenant_memberships.
	// The two rows have to agree, so a failure here must fail the request rather
	// than leave them divergent.
	if req.Role != "" {
		if _, err := tx.Exec(
			`UPDATE tenant_memberships SET role = $1 WHERE membership_id = $2 AND tenant_id = $3`,
			req.Role, membershipID, tenantID,
		); err != nil {
			if respondMembershipError(c, err) {
				return
			}
			validation.DBError(c, err)
			return
		}
	}
	if req.AllowShared != nil {
		if _, err := tx.Exec(
			`UPDATE tenant_memberships SET cross_school_allowed = $1, updated_at = now()
			 WHERE membership_id = $2 AND tenant_id = $3`,
			*req.AllowShared, membershipID, tenantID,
		); err != nil {
			if respondMembershipError(c, err) {
				return
			}
			validation.DBError(c, err)
			return
		}
	}

	c.JSON(http.StatusOK, gin.H{"message": "Staff updated"})
}

func (h *Handler) DeleteStaff(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	membershipID := c.Param("id")
	tenantID := c.GetString("tenant_id")

	// Check membership exists and belongs to this tenant
	var exists bool
	err := tx.QueryRow(
		`SELECT EXISTS(SELECT 1 FROM tenant_memberships WHERE membership_id = $1 AND tenant_id = $2)`,
		membershipID, tenantID).Scan(&exists)
	if err != nil || !exists {
		validation.NotFound(c, "Staff member not found")
		return
	}

	// Soft delete: mark membership as INACTIVE
	_, err = tx.Exec(
		`UPDATE tenant_memberships SET status = 'INACTIVE' WHERE membership_id = $1 AND tenant_id = $2`,
		membershipID, tenantID,
	)
	if err != nil {
		validation.DBError(c, err)
		return
	}

	c.JSON(http.StatusOK, gin.H{"message": "Staff member deactivated"})
}

var _ = http.StatusOK

const staffSingleSchoolIndex = "uq_tenant_memberships_single_school_staff"

// respondMembershipError turns the cross-school unique index into a clear 409
// and reports whether it handled the error.
func respondMembershipError(c *gin.Context, err error) bool {
	var pqErr *pq.Error
	if !errors.As(err, &pqErr) || pqErr.Code != "23505" || pqErr.Constraint != staffSingleSchoolIndex {
		return false
	}
	c.JSON(http.StatusConflict, gin.H{
		"code":    "CROSS_SCHOOL_NOT_ALLOWED",
		"message": "This person already belongs to another school. Tick \"Allow shared staff\" only if you allow them to belong to this school too.",
	})
	return true
}

// appBaseURL is the public origin the SPA is served from. APP_BASE_URL is set in
// deployed environments; the Vite dev server is the local default, matching the
// password-reset link convention in the auth package.
func appBaseURL() string {
	base := strings.TrimRight(os.Getenv("APP_BASE_URL"), "/")
	if base == "" {
		base = "http://localhost:5173"
	}
	return base
}
