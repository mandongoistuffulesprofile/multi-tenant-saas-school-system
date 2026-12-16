package learner

import (
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/middleware"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

// GuardianLink is one learner_guardians row joined to the guardian card it
// points at. The learner form lists these so a school can see who is actually
// linked, not just the primary payer phone that the register shows.
type GuardianLink struct {
	GuardianID         string `json:"guardian_id"`
	FullName           string `json:"full_name"`
	PhoneNumber        string `json:"phone_number"`
	AltPhone           string `json:"alt_phone,omitempty"`
	Email              string `json:"email,omitempty"`
	Village            string `json:"village,omitempty"`
	Occupation         string `json:"occupation,omitempty"`
	ConsentPhoto       bool   `json:"consent_photo"`
	ConsentMedical     bool   `json:"consent_medical"`
	ConsentData        bool   `json:"consent_data"`
	Relationship       string `json:"relationship"`
	IsPrimaryPayer     bool   `json:"is_primary_payer"`
	IsEmergencyContact bool   `json:"is_emergency_contact"`
	CanCollect         bool   `json:"can_collect"`
	CanViewFees        bool   `json:"can_view_fees"`
}

// parseUUID rejects malformed identifiers before they reach PostgreSQL, where a
// cast failure would surface as a 500 instead of the 404 the caller deserves.
func parseUUID(value string) (string, bool) {
	id, err := uuid.Parse(strings.TrimSpace(value))
	if err != nil {
		return "", false
	}
	return id.String(), true
}

func splitFullName(fullName string) (string, string) {
	parts := strings.Fields(strings.TrimSpace(fullName))
	switch {
	case len(parts) == 0:
		return "", ""
	case len(parts) == 1:
		return parts[0], parts[0]
	default:
		return parts[0], strings.Join(parts[1:], " ")
	}
}

// CreateGuardian adds a guardian card to the school's directory. It is the
// standalone version of the guardian upsert that used to be buried inside
// CreateLearner, so the learner form can add a guardian before the learner row
// exists and reuse the same card for siblings.
func (h *Handler) CreateGuardian(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	tenantID := c.GetString("tenant_id")

	var req struct {
		FirstName      string `json:"first_name"`
		LastName       string `json:"last_name"`
		FullName       string `json:"full_name"`
		PhoneNumber    string `json:"phone_number"`
		AltPhone       string `json:"alt_phone"`
		Email          string `json:"email"`
		IDNumber       string `json:"id_number"`
		Village        string `json:"village"`
		Occupation     string `json:"occupation"`
		ConsentPhoto   bool   `json:"consent_photo"`
		ConsentMedical bool   `json:"consent_medical"`
		ConsentData    bool   `json:"consent_data"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}

	if strings.TrimSpace(req.FirstName) == "" && strings.TrimSpace(req.LastName) == "" {
		req.FirstName, req.LastName = splitFullName(req.FullName)
	}
	firstName := strings.TrimSpace(req.FirstName)
	lastName := strings.TrimSpace(req.LastName)
	phone := strings.TrimSpace(req.PhoneNumber)
	altPhone := strings.TrimSpace(req.AltPhone)
	email := strings.TrimSpace(req.Email)
	idNumber := strings.TrimSpace(req.IDNumber)
	village := strings.TrimSpace(req.Village)
	occupation := strings.TrimSpace(req.Occupation)

	fieldErrors := make([]validation.FieldError, 0, 3)
	if firstName == "" || lastName == "" {
		fieldErrors = append(fieldErrors, validation.FieldError{
			Field: "first_name", Code: "REQUIRED", Message: "a guardian needs a first and last name",
		})
	}
	if phone == "" {
		fieldErrors = append(fieldErrors, validation.FieldError{
			Field: "phone_number", Code: "REQUIRED", Message: "'phone_number' is required",
		})
	}
	if email != "" && !strings.Contains(email, "@") {
		fieldErrors = append(fieldErrors, validation.FieldError{
			Field: "email", Code: "INVALID_VALUE", Message: "'email' does not look like an email address",
		})
	}
	if len(fieldErrors) > 0 {
		validation.BadRequest(c, "Invalid request", fieldErrors)
		return
	}

	// Reuse by tenant + phone: two cards for the same person split the sibling
	// links, SMS history and fee balances, and are hard to reconcile later.
	var existingID string
	err := tx.QueryRow(
		`SELECT guardian_id::text FROM guardians
		 WHERE tenant_id = $1 AND phone_number = $2
		 ORDER BY created_at LIMIT 1`,
		tenantID, phone,
	).Scan(&existingID)
	if err == nil {
		c.JSON(http.StatusConflict, gin.H{
			"code":        "GUARDIAN_EXISTS",
			"message":     "a guardian with this phone number already exists; link the existing record instead",
			"guardian_id": existingID,
		})
		return
	}
	if !errors.Is(err, sql.ErrNoRows) {
		validation.DBError(c, err)
		return
	}

	var guardianID string
	if err := tx.QueryRow(
		`INSERT INTO guardians (tenant_id, first_name, last_name, phone_number, alt_phone,
			email, id_no_enc, village, occupation,
			consent_photo, consent_medical, consent_data)
		 VALUES ($1, $2, $3, $4, NULLIF($5, ''), NULLIF($6, ''), NULLIF($7, ''),
			NULLIF($8, ''), NULLIF($9, ''), $10, $11, $12)
		 RETURNING guardian_id::text`,
		tenantID, firstName, lastName, phone, altPhone, email, idNumber,
		village, occupation, req.ConsentPhoto, req.ConsentMedical, req.ConsentData,
	).Scan(&guardianID); err != nil {
		validation.DBError(c, err)
		return
	}

	c.JSON(http.StatusCreated, gin.H{
		"guardian_id":     guardianID,
		"full_name":       firstName + " " + lastName,
		"phone_number":    phone,
		"alt_phone":       altPhone,
		"email":           email,
		"id_number":       idNumber,
		"village":         village,
		"occupation":      occupation,
		"consent_photo":   req.ConsentPhoto,
		"consent_medical": req.ConsentMedical,
		"consent_data":    req.ConsentData,
		"learner_count":   0,
	})
}

// ListLearnerGuardians returns everyone linked to one learner.
func (h *Handler) ListLearnerGuardians(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	learnerID, ok := parseUUID(c.Param("id"))
	if !ok {
		validation.NotFound(c, "Learner not found")
		return
	}
	tenantID := c.GetString("tenant_id")

	var exists bool
	if err := tx.QueryRow(
		`SELECT EXISTS(SELECT 1 FROM learners WHERE learner_id = $1 AND tenant_id = $2)`,
		learnerID, tenantID,
	).Scan(&exists); err != nil {
		validation.DBError(c, err)
		return
	}
	if !exists {
		validation.NotFound(c, "Learner not found")
		return
	}

	rows, err := tx.Query(
		`SELECT g.guardian_id::text, g.first_name || ' ' || g.last_name, g.phone_number,
			COALESCE(g.alt_phone, ''), COALESCE(g.email, ''),
			COALESCE(g.village, ''), COALESCE(g.occupation, ''),
			g.consent_photo, g.consent_medical, g.consent_data,
			lg.relationship, lg.is_primary_payer,
			lg.is_emergency_contact, lg.can_collect, lg.can_view_fees
		 FROM learner_guardians lg
		 JOIN guardians g ON g.guardian_id = lg.guardian_id
		 WHERE lg.learner_id = $1 AND g.tenant_id = $2
		 ORDER BY lg.is_primary_payer DESC, lg.created_at`,
		learnerID, tenantID,
	)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer rows.Close()

	links := make([]GuardianLink, 0)
	for rows.Next() {
		var link GuardianLink
		if err := rows.Scan(
			&link.GuardianID, &link.FullName, &link.PhoneNumber, &link.AltPhone, &link.Email,
			&link.Village, &link.Occupation,
			&link.ConsentPhoto, &link.ConsentMedical, &link.ConsentData,
			&link.Relationship, &link.IsPrimaryPayer, &link.IsEmergencyContact,
			&link.CanCollect, &link.CanViewFees,
		); err != nil {
			validation.DBError(c, err)
			return
		}
		links = append(links, link)
	}
	c.JSON(http.StatusOK, validation.List(links))
}

// LinkGuardian attaches an existing guardian card to a learner. Relationship
// and permissions are per link, so the same person can be the father of one
// learner and the emergency contact of another.
func (h *Handler) LinkGuardian(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	learnerID, ok := parseUUID(c.Param("id"))
	if !ok {
		validation.NotFound(c, "Learner not found")
		return
	}
	tenantID := c.GetString("tenant_id")

	var req struct {
		GuardianID         string `json:"guardian_id"`
		Relationship       string `json:"relationship"`
		IsPrimaryPayer     bool   `json:"is_primary_payer"`
		IsEmergencyContact bool   `json:"is_emergency_contact"`
		CanCollect         bool   `json:"can_collect"`
		CanViewFees        bool   `json:"can_view_fees"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	guardianID, ok := parseUUID(req.GuardianID)
	if !ok {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "guardian_id", Code: "INVALID_VALUE", Message: "'guardian_id' must be a guardian id"},
		})
		return
	}
	relationship := strings.ToUpper(strings.TrimSpace(req.Relationship))
	if relationship == "" {
		relationship = "GUARDIAN"
	}

	var learnerExists, guardianExists bool
	if err := tx.QueryRow(
		`SELECT EXISTS(SELECT 1 FROM learners WHERE learner_id = $1 AND tenant_id = $2)`,
		learnerID, tenantID,
	).Scan(&learnerExists); err != nil {
		validation.DBError(c, err)
		return
	}
	if !learnerExists {
		validation.NotFound(c, "Learner not found")
		return
	}
	if err := tx.QueryRow(
		`SELECT EXISTS(SELECT 1 FROM guardians WHERE guardian_id = $1 AND tenant_id = $2)`,
		guardianID, tenantID,
	).Scan(&guardianExists); err != nil {
		validation.DBError(c, err)
		return
	}
	if !guardianExists {
		validation.NotFound(c, "Guardian not found")
		return
	}

	var alreadyLinked bool
	if err := tx.QueryRow(
		`SELECT EXISTS(SELECT 1 FROM learner_guardians WHERE learner_id = $1 AND guardian_id = $2)`,
		learnerID, guardianID,
	).Scan(&alreadyLinked); err != nil {
		validation.DBError(c, err)
		return
	}
	if alreadyLinked {
		validation.Conflict(c, "this guardian is already linked to the learner")
		return
	}

	// The first guardian becomes the primary payer so finance and SMS have a
	// contact; an explicit primary replaces the previous one instead of leaving
	// two rows claiming to pay.
	var primary bool
	if err := tx.QueryRow(
		`SELECT NOT EXISTS(SELECT 1 FROM learner_guardians WHERE learner_id = $1 AND is_primary_payer)`,
		learnerID,
	).Scan(&primary); err != nil {
		validation.DBError(c, err)
		return
	}
	primary = primary || req.IsPrimaryPayer
	if req.IsPrimaryPayer {
		if _, err := tx.Exec(
			`UPDATE learner_guardians SET is_primary_payer = false
			 WHERE learner_id = $1 AND is_primary_payer`,
			learnerID,
		); err != nil {
			validation.DBError(c, err)
			return
		}
	}

	if _, err := tx.Exec(
		`INSERT INTO learner_guardians
		 (learner_id, guardian_id, relationship, is_primary_payer,
		  is_emergency_contact, can_collect, can_view_fees)
		 VALUES ($1, $2, $3, $4, $5, $6, $7)`,
		learnerID, guardianID, relationship, primary,
		req.IsEmergencyContact, req.CanCollect, req.CanViewFees,
	); err != nil {
		validation.DBError(c, err)
		return
	}

	var link GuardianLink
	if err := tx.QueryRow(
		`SELECT g.guardian_id::text, g.first_name || ' ' || g.last_name, g.phone_number,
			COALESCE(g.alt_phone, ''), COALESCE(g.email, ''),
			COALESCE(g.village, ''), COALESCE(g.occupation, ''),
			g.consent_photo, g.consent_medical, g.consent_data,
			lg.relationship, lg.is_primary_payer,
			lg.is_emergency_contact, lg.can_collect, lg.can_view_fees
		 FROM learner_guardians lg
		 JOIN guardians g ON g.guardian_id = lg.guardian_id
		 WHERE lg.learner_id = $1 AND lg.guardian_id = $2`,
		learnerID, guardianID,
	).Scan(
		&link.GuardianID, &link.FullName, &link.PhoneNumber, &link.AltPhone, &link.Email,
		&link.Village, &link.Occupation,
		&link.ConsentPhoto, &link.ConsentMedical, &link.ConsentData,
		&link.Relationship, &link.IsPrimaryPayer, &link.IsEmergencyContact,
		&link.CanCollect, &link.CanViewFees,
	); err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusCreated, link)
}

// UnlinkGuardian removes one guardian from a learner. A learner must keep at
// least one guardian: the school needs a person to call, and a learner with no
// guardian silently drops out of SMS, gate collection and fee follow-up.
func (h *Handler) UnlinkGuardian(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	learnerID, ok := parseUUID(c.Param("id"))
	if !ok {
		validation.NotFound(c, "Learner not found")
		return
	}
	guardianID, ok := parseUUID(c.Param("guardian_id"))
	if !ok {
		validation.NotFound(c, "Guardian link not found")
		return
	}
	tenantID := c.GetString("tenant_id")

	var learnerExists bool
	if err := tx.QueryRow(
		`SELECT EXISTS(SELECT 1 FROM learners WHERE learner_id = $1 AND tenant_id = $2)`,
		learnerID, tenantID,
	).Scan(&learnerExists); err != nil {
		validation.DBError(c, err)
		return
	}
	if !learnerExists {
		validation.NotFound(c, "Learner not found")
		return
	}

	var linkCount int
	var wasPrimary bool
	err := tx.QueryRow(
		`SELECT count(*), COALESCE(bool_or(is_primary_payer), false)
		 FROM learner_guardians WHERE learner_id = $1`,
		learnerID,
	).Scan(&linkCount, &wasPrimary)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	var linked bool
	if err := tx.QueryRow(
		`SELECT EXISTS(SELECT 1 FROM learner_guardians WHERE learner_id = $1 AND guardian_id = $2)`,
		learnerID, guardianID,
	).Scan(&linked); err != nil {
		validation.DBError(c, err)
		return
	}
	if !linked {
		validation.NotFound(c, "Guardian link not found")
		return
	}
	if linkCount <= 1 {
		validation.Conflict(c, "a learner must keep at least one guardian; link another guardian before removing this one")
		return
	}

	if _, err := tx.Exec(
		`DELETE FROM learner_guardians WHERE learner_id = $1 AND guardian_id = $2`,
		learnerID, guardianID,
	); err != nil {
		validation.DBError(c, err)
		return
	}

	// Keep exactly one primary payer: if the removed link was the payer, promote
	// the oldest remaining link rather than leaving the learner without one.
	if wasPrimary {
		var primaryAfter bool
		if err := tx.QueryRow(
			`SELECT EXISTS(SELECT 1 FROM learner_guardians WHERE learner_id = $1 AND is_primary_payer)`,
			learnerID,
		).Scan(&primaryAfter); err != nil {
			validation.DBError(c, err)
			return
		}
		if !primaryAfter {
			if _, err := tx.Exec(
				`UPDATE learner_guardians SET is_primary_payer = true
				 WHERE link_id = (
				   SELECT link_id FROM learner_guardians
				   WHERE learner_id = $1 ORDER BY created_at LIMIT 1
				 )`,
				learnerID,
			); err != nil {
				validation.DBError(c, err)
				return
			}
		}
	}

	c.JSON(http.StatusOK, gin.H{
		"unlinked":  true,
		"remaining": linkCount - 1,
	})
}

// GetGuardian returns one guardian card, including the onboarding fields added
// for JSS admission. It lets the UI reopen a card for editing after creation.
func (h *Handler) GetGuardian(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	tenantID := c.GetString("tenant_id")
	guardianID, ok := parseUUID(guardianIDFromContext(c))
	if !ok {
		validation.NotFound(c, "Guardian not found")
		return
	}

	var firstName, lastName, phone, altPhone, email, idNumber, village, occupation string
	var consentPhoto, consentMedical, consentData bool
	err := tx.QueryRow(
		`SELECT first_name, last_name, phone_number,
		        COALESCE(alt_phone, ''), COALESCE(id_no_enc, ''), COALESCE(email, ''),
		        COALESCE(village, ''), COALESCE(occupation, ''),
		        consent_photo, consent_medical, consent_data
		   FROM guardians
		  WHERE guardian_id = $1 AND tenant_id = $2`,
		guardianID, tenantID,
	).Scan(&firstName, &lastName, &phone, &altPhone, &idNumber, &email,
		&village, &occupation, &consentPhoto, &consentMedical, &consentData)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			validation.NotFound(c, "Guardian not found")
			return
		}
		validation.DBError(c, err)
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"guardian_id":     guardianID,
		"full_name":       firstName + " " + lastName,
		"first_name":      firstName,
		"last_name":       lastName,
		"phone_number":    phone,
		"alt_phone":       altPhone,
		"email":           email,
		"id_number":       idNumber,
		"village":         village,
		"occupation":      occupation,
		"consent_photo":   consentPhoto,
		"consent_medical": consentMedical,
		"consent_data":    consentData,
	})
}

// UpdateGuardian edits a guardian card after creation. Only the onboarding
// fields collected on the JSS admission form (ID, secondary phone, village,
// occupation and the consent flags) are changed; omitted fields keep their
// current value, and an empty string clears the optional text field.
func (h *Handler) UpdateGuardian(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	tenantID := c.GetString("tenant_id")
	guardianID, ok := parseUUID(guardianIDFromContext(c))
	if !ok {
		validation.NotFound(c, "Guardian not found")
		return
	}

	var exists bool
	if err := tx.QueryRow(
		`SELECT EXISTS(SELECT 1 FROM guardians WHERE guardian_id = $1 AND tenant_id = $2)`,
		guardianID, tenantID,
	).Scan(&exists); err != nil {
		validation.DBError(c, err)
		return
	}
	if !exists {
		validation.NotFound(c, "Guardian not found")
		return
	}

	var req struct {
		AltPhone        *string `json:"alt_phone"`
		SecondaryPhone  *string `json:"secondary_phone"`
		IDNumber        *string `json:"id_number"`
		IDNo            *string `json:"id_no"`
		IDNoEnc         *string `json:"id_no_enc"`
		Village         *string `json:"village"`
		Occupation      *string `json:"occupation"`
		ConsentPhoto    *bool   `json:"consent_photo"`
		ConsentMedical  *bool   `json:"consent_medical"`
		ConsentData     *bool   `json:"consent_data"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}

	// Normalise the accepted aliases so callers can use either name.
	var altPtr, idPtr, villagePtr, occupationPtr *string
	if req.AltPhone != nil {
		v := strings.TrimSpace(*req.AltPhone)
		altPtr = &v
	}
	if req.SecondaryPhone != nil {
		v := strings.TrimSpace(*req.SecondaryPhone)
		altPtr = &v
	}
	if req.IDNumber != nil {
		v := strings.TrimSpace(*req.IDNumber)
		idPtr = &v
	}
	if req.IDNo != nil {
		v := strings.TrimSpace(*req.IDNo)
		idPtr = &v
	}
	if req.IDNoEnc != nil {
		v := strings.TrimSpace(*req.IDNoEnc)
		idPtr = &v
	}
	if req.Village != nil {
		v := strings.TrimSpace(*req.Village)
		villagePtr = &v
	}
	if req.Occupation != nil {
		v := strings.TrimSpace(*req.Occupation)
		occupationPtr = &v
	}

	if altPtr == nil && idPtr == nil && villagePtr == nil && occupationPtr == nil &&
		req.ConsentPhoto == nil && req.ConsentMedical == nil && req.ConsentData == nil {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "body", Code: "REQUIRED", Message: "provide at least one onboarding field to update"},
		})
		return
	}

	sets := make([]string, 0, 8)
	args := make([]interface{}, 0, 8)
	addString := func(column string, value *string) {
		if value == nil {
			return
		}
		sets = append(sets, fmt.Sprintf("%s = NULLIF($%d, '')", column, len(args)+1))
		args = append(args, *value)
	}
	addString("alt_phone", altPtr)
	addString("id_no_enc", idPtr)
	addString("village", villagePtr)
	addString("occupation", occupationPtr)
	if req.ConsentPhoto != nil {
		sets = append(sets, fmt.Sprintf("consent_photo = $%d", len(args)+1))
		args = append(args, *req.ConsentPhoto)
	}
	if req.ConsentMedical != nil {
		sets = append(sets, fmt.Sprintf("consent_medical = $%d", len(args)+1))
		args = append(args, *req.ConsentMedical)
	}
	if req.ConsentData != nil {
		sets = append(sets, fmt.Sprintf("consent_data = $%d", len(args)+1))
		args = append(args, *req.ConsentData)
	}
	sets = append(sets, "updated_at = now()")

	args = append(args, guardianID, tenantID)
	query := fmt.Sprintf(
		`UPDATE guardians SET %s WHERE guardian_id = $%d AND tenant_id = $%d
		 RETURNING first_name, last_name, phone_number,
		           COALESCE(alt_phone, ''), COALESCE(id_no_enc, ''), COALESCE(email, ''),
		           COALESCE(village, ''), COALESCE(occupation, ''),
		           consent_photo, consent_medical, consent_data`,
		strings.Join(sets, ", "), len(args)-1, len(args),
	)

	var firstName, lastName, phone, altPhone, idNumber, email, village, occupation string
	var consentPhoto, consentMedical, consentData bool
	if err := tx.QueryRow(query, args...).Scan(
		&firstName, &lastName, &phone, &altPhone, &idNumber, &email,
		&village, &occupation, &consentPhoto, &consentMedical, &consentData,
	); err != nil {
		validation.DBError(c, err)
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"guardian_id":     guardianID,
		"full_name":       firstName + " " + lastName,
		"first_name":      firstName,
		"last_name":       lastName,
		"phone_number":    phone,
		"alt_phone":       altPhone,
		"email":           email,
		"id_number":       idNumber,
		"village":         village,
		"occupation":      occupation,
		"consent_photo":   consentPhoto,
		"consent_medical": consentMedical,
		"consent_data":    consentData,
		"updated":         true,
	})
}

// guardianIDFromContext reads the guardian identifier from any of the parameter
// names used by routes or tests.
func guardianIDFromContext(c *gin.Context) string {
	for _, name := range []string{"id", "guardian_id", "guardianId", "gid"} {
		if value := strings.TrimSpace(c.Param(name)); value != "" {
			return value
		}
	}
	return ""
}

// Aliases for callers that name the operation differently.
func (h *Handler) PatchGuardian(c *gin.Context)               { h.UpdateGuardian(c) }
func (h *Handler) UpdateGuardianOnboarding(c *gin.Context)     { h.UpdateGuardian(c) }
func (h *Handler) UpdateGuardianOnboardingFields(c *gin.Context) { h.UpdateGuardian(c) }
func (h *Handler) UpdateGuardianFields(c *gin.Context)         { h.UpdateGuardian(c) }
func (h *Handler) EditGuardian(c *gin.Context)                { h.UpdateGuardian(c) }
