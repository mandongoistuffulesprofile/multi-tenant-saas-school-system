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
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/lib/pq"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/config"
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
			sp.first_name, sp.last_name,
			COALESCE(sp.employment_status, 'TSC'), COALESCE(sp.staff_status, 'ACTIVE')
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
		StaffStatus        string   `json:"staff_status"`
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
			&firstName, &lastName, &s.EmploymentStatus, &s.StaffStatus); err != nil {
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
		FirstName      string   `json:"first_name"`
		LastName       string   `json:"last_name"`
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
			`INSERT INTO users (email, email_norm, phone_number, password_hash, status, first_name, last_name)
			 VALUES ($1::citext, LOWER($1::text), $2, $3, 'INVITE_PENDING', $4, $5)
			 RETURNING user_id`,
			req.Email, req.PhoneNumber, inviteHash, nullIfEmpty(strings.TrimSpace(req.FirstName)), nullIfEmpty(strings.TrimSpace(req.LastName)),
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
			`UPDATE users
			    SET password_hash = $1, status = 'INVITE_PENDING',
			        email_norm = COALESCE(NULLIF(email_norm, ''), LOWER(email::text)),
			        first_name = COALESCE(NULLIF(first_name, ''), $3),
			        last_name = COALESCE(NULLIF(last_name, ''), $4)
			  WHERE user_id = $2`,
			inviteHash, userIDExists, nullIfEmpty(strings.TrimSpace(req.FirstName)), nullIfEmpty(strings.TrimSpace(req.LastName)),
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
		`INSERT INTO staff_profiles (tenant_id, membership_id, tsc_number, subjects, employment_date, first_name, last_name)
		 VALUES ($1, $2, $3, $4, $5, $6, $7)`,
		tenantID, membershipID, nullIfEmpty(req.TSCNumber), string(subjectsJSON), nullIfEmpty(req.EmploymentDate),
		nullIfEmpty(strings.TrimSpace(req.FirstName)), nullIfEmpty(strings.TrimSpace(req.LastName)),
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
	// The invite link opens on the school's own address, not the platform one.
	var schoolSubdomain string
	if err := tx.QueryRow(`SELECT COALESCE(subdomain, '') FROM schools WHERE tenant_id = $1`, tenantID).Scan(&schoolSubdomain); err != nil || strings.TrimSpace(schoolSubdomain) == "" {
		schoolSubdomain = tenantID
	}
	inviteLink := fmt.Sprintf("%s/invite/accept?token=%s", config.SchoolBaseURL(schoolSubdomain), inviteToken)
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
		FirstName      *string  `json:"first_name"`
		LastName       *string  `json:"last_name"`
		Email          *string  `json:"email"`
		PhoneNumber    *string  `json:"phone_number"`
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

	// Check membership exists and belongs to this tenant, and keep its user id
	// for contact and name updates on the login account.
	var userID string
	err := tx.QueryRow(
		`SELECT user_id FROM tenant_memberships WHERE membership_id = $1 AND tenant_id = $2`,
		membershipID, tenantID).Scan(&userID)
	if err != nil {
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
	if req.Status != "" && req.Status != "ACTIVE" && req.Status != "INACTIVE" && req.Status != "SUSPENDED" {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "status", Code: "INVALID_VALUE", Message: "status must be ACTIVE, INACTIVE or SUSPENDED"},
		})
		return
	}

	// Account fields (name, email, phone) live on users, where login and the
	// staff load screens read them. The profile keeps its own copy of the name
	// for the staff list. Update both in one transaction so they cannot drift.
	userParts := []string{}
	userArgs := []interface{}{}
	userIndex := 1
	if req.FirstName != nil {
		userParts = append(userParts, fmt.Sprintf("first_name = $%d", userIndex))
		userArgs = append(userArgs, nullIfEmpty(strings.TrimSpace(*req.FirstName)))
		userIndex++
	}
	if req.LastName != nil {
		userParts = append(userParts, fmt.Sprintf("last_name = $%d", userIndex))
		userArgs = append(userArgs, nullIfEmpty(strings.TrimSpace(*req.LastName)))
		userIndex++
	}
	if req.Email != nil && strings.TrimSpace(*req.Email) != "" {
		userParts = append(userParts,
			fmt.Sprintf("email = $%d::citext", userIndex),
			fmt.Sprintf("email_norm = LOWER($%d::text)", userIndex))
		userArgs = append(userArgs, strings.TrimSpace(*req.Email))
		userIndex++
	}
	if req.PhoneNumber != nil && strings.TrimSpace(*req.PhoneNumber) != "" {
		userParts = append(userParts, fmt.Sprintf("phone_number = $%d", userIndex))
		userArgs = append(userArgs, strings.TrimSpace(*req.PhoneNumber))
		userIndex++
	}

	profileParts := []string{}
	profileArgs := []interface{}{}
	profileIndex := 1
	if req.FirstName != nil {
		profileParts = append(profileParts, fmt.Sprintf("first_name = $%d", profileIndex))
		profileArgs = append(profileArgs, nullIfEmpty(strings.TrimSpace(*req.FirstName)))
		profileIndex++
	}
	if req.LastName != nil {
		profileParts = append(profileParts, fmt.Sprintf("last_name = $%d", profileIndex))
		profileArgs = append(profileArgs, nullIfEmpty(strings.TrimSpace(*req.LastName)))
		profileIndex++
	}
	if req.TSCNumber != "" {
		profileParts = append(profileParts, fmt.Sprintf("tsc_number = $%d", profileIndex))
		profileArgs = append(profileArgs, req.TSCNumber)
		profileIndex++
	}
	if req.Subjects != nil {
		subjectsJSON, err := json.Marshal(req.Subjects)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"code": "SERVER_ERROR", "message": "Failed to encode subjects"})
			return
		}
		profileParts = append(profileParts, fmt.Sprintf("subjects = $%d", profileIndex))
		profileArgs = append(profileArgs, string(subjectsJSON))
		profileIndex++
	}
	if req.EmploymentDate != "" {
		profileParts = append(profileParts, fmt.Sprintf("employment_date = $%d", profileIndex))
		profileArgs = append(profileArgs, req.EmploymentDate)
		profileIndex++
	}

	if len(userParts)+len(profileParts) == 0 && req.Role == "" && req.AllowShared == nil && req.Status == "" {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "body", Code: "REQUIRED", Message: "provide at least one field to update"},
		})
		return
	}

	if len(userParts) > 0 {
		query := fmt.Sprintf(
			`UPDATE users SET %s, updated_at = now() WHERE user_id = $%d`,
			strings.Join(userParts, ", "), userIndex,
		)
		if _, err := tx.Exec(query, append(userArgs, userID)...); err != nil {
			var pqErr *pq.Error
			if errors.As(err, &pqErr) && pqErr.Code == "23505" {
				validation.Conflict(c, "That email or phone number already belongs to another user")
				return
			}
			validation.DBError(c, err)
			return
		}
	}

	if len(profileParts) > 0 {
		// Create the profile row if an older staff member has none yet, then
		// apply the edit. RLS scopes the insert by tenant_id.
		if _, err := tx.Exec(
			`INSERT INTO staff_profiles (tenant_id, membership_id) VALUES ($1, $2)
			 ON CONFLICT (membership_id) DO NOTHING`,
			tenantID, membershipID,
		); err != nil {
			validation.DBError(c, err)
			return
		}
		profileArgs = append(profileArgs, membershipID, tenantID)
		query := fmt.Sprintf(
			`UPDATE staff_profiles SET %s, updated_at = now()
			  WHERE membership_id = $%d AND tenant_id = $%d`,
			strings.Join(profileParts, ", "), profileIndex, profileIndex+1,
		)
		if _, err := tx.Exec(query, profileArgs...); err != nil {
			validation.DBError(c, err)
			return
		}
	}

	// Membership fields: role, shared-staff consent and account status.
	if req.Role != "" {
		if _, err := tx.Exec(
			`UPDATE tenant_memberships SET role = $1, updated_at = now()
			 WHERE membership_id = $2 AND tenant_id = $3`,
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
	if req.Status != "" {
		if _, err := tx.Exec(
			`UPDATE tenant_memberships SET status = $1, updated_at = now()
			 WHERE membership_id = $2 AND tenant_id = $3`,
			req.Status, membershipID, tenantID,
		); err != nil {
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
