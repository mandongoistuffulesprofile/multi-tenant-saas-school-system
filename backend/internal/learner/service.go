package learner

import (
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jmoiron/sqlx"
	"github.com/lib/pq"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/db"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/entitlements"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/middleware"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

type Service struct {
	database *db.DB
}

func NewService(database *db.DB) *Service {
	return &Service{database: database}
}

type Handler struct {
	service *Service
}

func NewHandler(service *Service) *Handler {
	return &Handler{service: service}
}

// Learner
type Learner struct {
	LearnerID       string `json:"learner_id"`
	TenantID        string `json:"tenant_id"`
	AdmissionNumber string `json:"admission_number"`
	UPINEMISNumber  string `json:"upi_nemis_number"`
	FirstName       string `json:"first_name"`
	MiddleName      string `json:"middle_name"`
	LastName        string `json:"last_name"`
	DateOfBirth     string `json:"date_of_birth"`
	Gender          string `json:"gender"`
	PhotoRef        string `json:"photo_ref"`
	Status          string `json:"status"`
	AdmittedOn      string `json:"admitted_on"`
	BoardingType    string `json:"boarding_type"`
	// Kenyan enrolment dimensions. ResidenceType is more precise than the
	// legacy DAY/BOARDING pair (day scholar with or without lunch, full or
	// weekly boarder) and drives which fee structures apply.
	ResidenceType     string `json:"residence_type"`
	KEMISUPI          string `json:"kemis_upi"`
	KNECAssessmentNo  string `json:"knec_assessment_no"`
	SNECategory       string `json:"sne_category"`
	TransportZoneID   string `json:"transport_zone_id,omitempty"`
	TransportTripType string `json:"transport_trip_type"`
	// JSS admission details.
	HouseDorm         string `json:"house_dorm"`
	MedicalConditions string `json:"medical_conditions"`
	PreviousSchool    string `json:"previous_school"`
	REOption          string `json:"re_option"`
	ClassGroupID      string `json:"class_group_id,omitempty"`
	GradeLabel        string `json:"grade_label,omitempty"`
	StreamName        string `json:"stream_name,omitempty"`
	GuardianPhone     string `json:"guardian_phone,omitempty"`
}

// scanLearner reads a learner row, tolerating NULLs in optional columns.
func scanLearner(rows interface{ Scan(...interface{}) error }, l *Learner,
	classGroupID, gradeLabel, streamName, guardianPhone *sql.NullString,
) error {
	var upi, middle, dob, gender, photo, status, admittedOn, boarding sql.NullString
	var residence, kemis, knec, sne, transportZone, transportTrip sql.NullString
	var houseDorm, medicalConditions, previousSchool, reOption sql.NullString

	if err := rows.Scan(
		&l.LearnerID, &l.TenantID, &l.AdmissionNumber, &upi,
		&l.FirstName, &middle, &l.LastName, &dob, &gender,
		&photo, &status, &admittedOn, &boarding,
		&residence, &kemis, &knec, &sne, &transportZone, &transportTrip,
		&houseDorm, &previousSchool, &reOption, &medicalConditions,
		classGroupID, gradeLabel, streamName, guardianPhone,
	); err != nil {
		return err
	}

	l.UPINEMISNumber = upi.String
	l.MiddleName = middle.String
	l.DateOfBirth = dob.String
	l.Gender = gender.String
	l.PhotoRef = photo.String
	l.Status = status.String
	l.AdmittedOn = admittedOn.String
	l.BoardingType = boarding.String
	l.ResidenceType = residence.String
	l.KEMISUPI = kemis.String
	l.KNECAssessmentNo = knec.String
	l.SNECategory = sne.String
	l.TransportZoneID = transportZone.String
	l.TransportTripType = transportTrip.String
	l.HouseDorm = houseDorm.String
	l.PreviousSchool = previousSchool.String
	l.REOption = reOption.String
	l.MedicalConditions = medicalConditions.String
	return nil
}

var (
	validResidenceTypes = map[string]struct{}{
		"DAY_SCHOLAR_NO_LUNCH":   {},
		"DAY_SCHOLAR_WITH_LUNCH": {},
		"BOARDER_FULL":           {},
		"BOARDER_WEEKLY":         {},
	}
	validTransportTrips = map[string]struct{}{
		"NONE": {}, "ONE_WAY_AM": {}, "ONE_WAY_PM": {}, "TWO_WAY": {},
	}
	validSNECategories = map[string]struct{}{
		"NONE": {}, "GIFTED": {}, "VISUAL": {}, "HEARING": {},
		"PHYSICAL": {}, "NEURODIVERSE": {}, "MULTIPLE": {},
	}
	validREOptions = map[string]struct{}{
		"CRE": {}, "IRE": {}, "HRE": {},
	}
	// KNEC CBA numbers are usually [centre]/[index], but early-grade
	// school-based assessment numbering varies, so only characters are
	// constrained — not the shape.
	knecAssessmentPattern = regexp.MustCompile(`^[A-Za-z0-9/\-]{1,30}$`)
	nationalUPIPattern    = regexp.MustCompile(`^[A-Za-z0-9]{1,20}$`)
)

// boardingFromResidence keeps the legacy two-value column consistent with the
// richer residence type the school selected.
func boardingFromResidence(residence string) string {
	if strings.HasPrefix(residence, "BOARDER") {
		return "BOARDING"
	}
	return "DAY"
}

func (h *Handler) ListLearners(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	tenantID := c.GetString("tenant_id")
	grade := c.Query("grade")
	stream := c.Query("stream")
	status := c.Query("status")
	q := c.Query("q")

	limit := 50
	if v := c.Query("limit"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 && n <= 200 {
			limit = n
		}
	}
	offset := 0
	if v := c.Query("offset"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n >= 0 {
			offset = n
		}
	}

	query := `
		SELECT l.learner_id, l.tenant_id, l.admission_number, l.upi_nemis_number,
			l.first_name, l.middle_name, l.last_name, l.date_of_birth, l.gender,
			l.photo_ref, l.status, l.admitted_on, l.boarding_type,
			l.residence_type, l.kemis_upi, l.knec_assessment_no, l.sne_category,
			l.transport_zone_id, l.transport_trip_type,
			l.house_dorm, l.previous_school, l.re_option, NULL::text AS medical_conditions,
			cg.class_group_id, g.grade_label, s.stream_name,
			gd.phone_number AS guardian_phone
		FROM learners l
		LEFT JOIN enrolments e ON e.learner_id = l.learner_id AND e.status = 'ACTIVE'
		LEFT JOIN class_groups cg ON e.class_group_id = cg.class_group_id
		LEFT JOIN grades g ON cg.grade_id = g.grade_id
		LEFT JOIN streams s ON cg.stream_id = s.stream_id
		LEFT JOIN learner_guardians lg ON lg.learner_id = l.learner_id AND lg.is_primary_payer
		LEFT JOIN guardians gd ON lg.guardian_id = gd.guardian_id
		WHERE l.tenant_id = $1`
	args := []interface{}{tenantID}
	argIndex := 2

	if grade != "" {
		query += fmt.Sprintf(" AND g.grade_label = $%d", argIndex)
		args = append(args, grade)
		argIndex++
	}
	if stream != "" {
		query += fmt.Sprintf(" AND s.stream_name = $%d", argIndex)
		args = append(args, stream)
		argIndex++
	}
	if status != "" {
		// INACTIVE/TERMINATED select every learner who is no longer ACTIVE,
		// matching the three-way filter the learners screen offers.
		if status == "INACTIVE" || status == "TERMINATED" {
			query += " AND l.status <> 'ACTIVE'"
		} else {
			query += fmt.Sprintf(" AND l.status = $%d", argIndex)
			args = append(args, status)
			argIndex++
		}
	}
	if q != "" {
		query += fmt.Sprintf(" AND (l.first_name ILIKE $%d OR l.last_name ILIKE $%d OR l.admission_number ILIKE $%d)",
			argIndex, argIndex+1, argIndex+2)
		args = append(args, "%"+q+"%", "%"+q+"%", "%"+q+"%")
		argIndex += 3
	}

	// Total matching rows before pagination, so a client can show "1-50 of N"
	// and page through the rest instead of guessing from one page.
	var total int
	if err := tx.QueryRow("SELECT COUNT(*) FROM ("+query+") AS filtered", args...).Scan(&total); err != nil {
		validation.DBError(c, err)
		return
	}
	c.Header("X-Total-Count", strconv.Itoa(total))

	query += fmt.Sprintf(" ORDER BY l.last_name, l.first_name LIMIT $%d OFFSET $%d", argIndex, argIndex+1)
	args = append(args, limit, offset)

	rows, err := tx.Query(query, args...)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer rows.Close()

	// Initialise as an empty slice so the response is [] rather than null —
	// the frontend DataTable iterates the result directly.
	learners := make([]Learner, 0)
	for rows.Next() {
		var l Learner
		var classGroupID, gradeLabel, streamName, guardianPhone sql.NullString
		if err := scanLearner(rows, &l, &classGroupID, &gradeLabel, &streamName, &guardianPhone); err != nil {
			validation.DBError(c, err)
			return
		}
		if classGroupID.Valid {
			l.ClassGroupID = classGroupID.String
		}
		if gradeLabel.Valid {
			l.GradeLabel = gradeLabel.String
		}
		if streamName.Valid {
			l.StreamName = streamName.String
		}
		if guardianPhone.Valid {
			l.GuardianPhone = guardianPhone.String
		}
		learners = append(learners, l)
	}
	c.JSON(http.StatusOK, validation.List(learners))
}

// guardianRow is what a picker needs to choose a guardian by sight rather than
// by pasting a UUID.
type guardianRow struct {
	GuardianID   string `json:"guardian_id"`
	FullName     string `json:"full_name"`
	PhoneNumber  string `json:"phone_number"`
	Email        string `json:"email,omitempty"`
	LearnerCount int    `json:"learner_count"`
}

// ListGuardians lists the tenant's guardians with how many learners each one is
// linked to. The gate tag form uses it so a badge is issued to a person, not to
// a mistyped identifier.
//
// `?q=` searches by phone number or email, which is how a school recognises a
// guardian at the counter: they rarely have the guardian's UUID, and the same
// person may be recorded under a slightly different spelling of their name.
func (h *Handler) ListGuardians(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	query := `SELECT g.guardian_id::text, g.first_name || ' ' || g.last_name, g.phone_number,
			COALESCE(g.email, ''), count(lg.learner_id)
		 FROM guardians g
		 LEFT JOIN learner_guardians lg ON lg.guardian_id = g.guardian_id
		 WHERE g.tenant_id = $1`
	args := []interface{}{c.GetString("tenant_id")}
	if q := strings.TrimSpace(c.Query("q")); q != "" {
		query += ` AND (g.phone_number ILIKE $2 OR COALESCE(g.email, '') ILIKE $2)`
		args = append(args, "%"+q+"%")
	}
	query += ` GROUP BY g.guardian_id ORDER BY g.first_name, g.last_name`

	rows, err := tx.Query(query, args...)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer rows.Close()

	// Empty slice, not nil: the UI renders a list and null reads as failure.
	guardians := make([]guardianRow, 0)
	for rows.Next() {
		var g guardianRow
		if err := rows.Scan(&g.GuardianID, &g.FullName, &g.PhoneNumber, &g.Email, &g.LearnerCount); err != nil {
			validation.DBError(c, err)
			return
		}
		guardians = append(guardians, g)
	}
	c.JSON(http.StatusOK, validation.List(guardians))
}

const (
	learnerUPIIndex      = "uq_learners_active_upi_across_schools"
	learnerKEMISIndex    = "uq_learners_active_kemis_upi_across_schools"
	learnerIdentityIndex = "uq_learners_active_identity_across_schools"
)

// respondLearnerIdentityConflict turns the cross-school learner indexes into a
// clear 409 and reports whether it handled the error. The database hides the
// other school's row through RLS, so the message never names it.
func respondLearnerIdentityConflict(c *gin.Context, err error) bool {
	var pqErr *pq.Error
	if !errors.As(err, &pqErr) || pqErr.Code != "23505" {
		return false
	}
	var msg string
	switch pqErr.Constraint {
	case learnerUPIIndex:
		msg = "An active learner with this UPI already exists. Check the learner list before adding the learner again."
	case learnerKEMISIndex:
		msg = "An active learner with this KEMIS UPI already exists. Check the learner list before adding the learner again."
	case learnerIdentityIndex:
		msg = "An active learner with this name and date of birth already exists. Check the learner list before adding the learner again."
	default:
		return false
	}
	c.JSON(http.StatusConflict, gin.H{"code": "LEARNER_ALREADY_EXISTS", "message": msg})
	return true
}

// nullIfEmpty converts an empty string to nil so optional columns (dates in
// particular) are inserted as NULL instead of failing PostgreSQL's cast.
func nullIfEmpty(s string) interface{} {
	if s == "" {
		return nil
	}
	return s
}

func (h *Handler) CreateLearner(c *gin.Context) {
	type GuardianInput struct {
		FullName     string `json:"full_name"`
		FirstName    string `json:"first_name"`
		LastName     string `json:"last_name"`
		PhoneNumber  string `json:"phone_number"`
		Email        string `json:"email"`
		Relationship string `json:"relationship"`
	}
	type CreateRequest struct {
		AdmissionNumber   string          `json:"admission_number" binding:"required"`
		UPINEMISNumber    string          `json:"upi_nemis_number"`
		FirstName         string          `json:"first_name" binding:"required"`
		MiddleName        string          `json:"middle_name"`
		LastName          string          `json:"last_name" binding:"required"`
		DateOfBirth       string          `json:"date_of_birth"`
		Gender            string          `json:"gender"`
		Status            string          `json:"status"`
		AdmittedOn        string          `json:"admitted_on"`
		BoardingType      string          `json:"boarding_type"`
		ResidenceType     string          `json:"residence_type"`
		KEMISUPI          string          `json:"kemis_upi"`
		KNECAssessmentNo  string          `json:"knec_assessment_no"`
		SNECategory       string          `json:"sne_category"`
		TransportZoneID   string          `json:"transport_zone_id"`
		TransportTripType string          `json:"transport_trip_type"`
		HouseDorm         string          `json:"house_dorm"`
		MedicalConditions string          `json:"medical_conditions"`
		PreviousSchool    string          `json:"previous_school"`
		REOption          string          `json:"re_option"`
		GradeLabel        string          `json:"grade_label"`
		StreamName        string          `json:"stream_name"`
		Guardians         []GuardianInput `json:"guardians"`
	}
	var req CreateRequest
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}

	tenantID := c.GetString("tenant_id")

	// Validate boarding_type before hitting the DB so the caller gets a
	// structured 400 instead of a constraint-violation error.
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	residence := strings.ToUpper(strings.TrimSpace(req.ResidenceType))
	if residence == "" {
		if strings.EqualFold(req.BoardingType, "BOARDING") {
			residence = "BOARDER_FULL"
		} else {
			residence = "DAY_SCHOLAR_WITH_LUNCH"
		}
	}
	if _, ok := validResidenceTypes[residence]; !ok {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "residence_type", Code: "INVALID_VALUE", Message: "'residence_type' must be DAY_SCHOLAR_NO_LUNCH, DAY_SCHOLAR_WITH_LUNCH, BOARDER_FULL or BOARDER_WEEKLY"},
		})
		return
	}
	boarding := boardingFromResidence(residence)

	trip := strings.ToUpper(strings.TrimSpace(req.TransportTripType))
	if trip == "" {
		trip = "NONE"
	}
	if _, ok := validTransportTrips[trip]; !ok {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "transport_trip_type", Code: "INVALID_VALUE", Message: "'transport_trip_type' must be NONE, ONE_WAY_AM, ONE_WAY_PM or TWO_WAY"},
		})
		return
	}
	transportZoneID := strings.TrimSpace(req.TransportZoneID)
	if trip != "NONE" && transportZoneID == "" {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "transport_zone_id", Code: "REQUIRED", Message: "'transport_zone_id' is required when a trip type is selected"},
		})
		return
	}
	if transportZoneID != "" {
		var exists bool
		if err := tx.QueryRow(
			`SELECT EXISTS(SELECT 1 FROM transport_zones WHERE id = $1 AND tenant_id = $2 AND is_active = true)`,
			transportZoneID, tenantID).Scan(&exists); err != nil || !exists {
			validation.BadRequest(c, "Invalid request", []validation.FieldError{
				{Field: "transport_zone_id", Code: "INVALID_VALUE", Message: "transport zone not found for this school"},
			})
			return
		}
	}

	sne := strings.ToUpper(strings.TrimSpace(req.SNECategory))
	if sne == "" {
		sne = "NONE"
	}
	if _, ok := validSNECategories[sne]; !ok {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "sne_category", Code: "INVALID_VALUE", Message: "unknown 'sne_category'"},
		})
		return
	}
	if knec := strings.TrimSpace(req.KNECAssessmentNo); knec != "" && !knecAssessmentPattern.MatchString(knec) {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "knec_assessment_no", Code: "INVALID_VALUE", Message: "'knec_assessment_no' must be at most 30 letters, digits, '/' or '-'"},
		})
		return
	}
	if kemis := strings.TrimSpace(req.KEMISUPI); kemis != "" && !nationalUPIPattern.MatchString(kemis) {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "kemis_upi", Code: "INVALID_VALUE", Message: "'kemis_upi' must be alphanumeric and at most 20 characters"},
		})
		return
	}
	reOption := strings.ToUpper(strings.TrimSpace(req.REOption))
	if reOption != "" {
		if _, ok := validREOptions[reOption]; !ok {
			validation.BadRequest(c, "Invalid request", []validation.FieldError{
				{Field: "re_option", Code: "INVALID_VALUE", Message: "'re_option' must be CRE, IRE or HRE"},
			})
			return
		}
	}

	// Guardians are optional only when no contact is supplied; when a phone
	// number exists a guardian card must be creatable (guardians.phone_number
	// is NOT NULL, and a name is required for first_name/last_name NOT NULL).
	guardianRows := make([]GuardianInput, 0)
	for _, g := range req.Guardians {
		phone := strings.TrimSpace(g.PhoneNumber)
		if phone == "" {
			continue
		}
		if strings.TrimSpace(g.FirstName) == "" && strings.TrimSpace(g.FullName) != "" {
			parts := strings.Fields(strings.TrimSpace(g.FullName))
			if len(parts) == 1 {
				g.FirstName = parts[0]
				g.LastName = parts[0]
			} else if len(parts) > 1 {
				g.FirstName = parts[0]
				g.LastName = strings.Join(parts[1:], " ")
			}
		}
		g.FirstName = strings.TrimSpace(g.FirstName)
		g.LastName = strings.TrimSpace(g.LastName)
		if g.FirstName == "" || g.LastName == "" {
			validation.BadRequest(c, "Invalid request", []validation.FieldError{
				{Field: "guardians", Code: "INVALID_VALUE", Message: "each guardian needs a full name and phone number"},
			})
			return
		}
		if g.Relationship == "" {
			g.Relationship = "GUARDIAN"
		}
		guardianRec := g
		guardianRec.PhoneNumber = phone
		guardianRows = append(guardianRows, guardianRec)
	}
	// Only an active learner takes a plan seat. Importing a historical or
	// archived record must still work at the limit.
	if status := strings.ToUpper(strings.TrimSpace(req.Status)); status == "" || status == "ACTIVE" {
		if err := entitlements.Check(c.Request.Context(), tx, tenantID, entitlements.ResourceLearner); err != nil {
			if entitlements.Respond(c, err) {
				return
			}
			validation.DBError(c, err)
			return
		}
	}

	var learnerID string
	err := tx.QueryRow(
		`INSERT INTO learners (tenant_id, admission_number, upi_nemis_number, first_name,
			middle_name, last_name, date_of_birth, gender, status, admitted_on, boarding_type,
			residence_type, kemis_upi, knec_assessment_no, sne_category,
			transport_zone_id, transport_trip_type, house_dorm, medical_conditions,
			previous_school, re_option)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, COALESCE($9, 'ACTIVE'), $10, $11,
			$12, $13, $14, $15, $16, $17, $18, $19, $20, $21)
		 RETURNING learner_id`,
		tenantID, req.AdmissionNumber, nullIfEmpty(req.UPINEMISNumber), req.FirstName, nullIfEmpty(req.MiddleName),
		req.LastName, nullIfEmpty(req.DateOfBirth), nullIfEmpty(req.Gender), nullIfEmpty(req.Status),
		nullIfEmpty(req.AdmittedOn), boarding, residence, nullIfEmpty(req.KEMISUPI),
		nullIfEmpty(req.KNECAssessmentNo), sne, nullIfEmpty(transportZoneID), trip,
		nullIfEmpty(strings.TrimSpace(req.HouseDorm)), nullIfEmpty(strings.TrimSpace(req.MedicalConditions)),
		nullIfEmpty(strings.TrimSpace(req.PreviousSchool)), nullIfEmpty(reOption),
	).Scan(&learnerID)
	if err != nil {
		if respondLearnerIdentityConflict(c, err) {
			return
		}
		validation.DBError(c, err)
		return
	}

	// Link guardians in the same transaction: upsert by tenant + phone so
	// repeat admissions reuse the existing guardian card.
	for i, g := range guardianRows {
		var guardianID string
		err := tx.QueryRow(
			`SELECT guardian_id FROM guardians WHERE tenant_id = $1 AND phone_number = $2
			 ORDER BY created_at LIMIT 1`,
			tenantID, g.PhoneNumber,
		).Scan(&guardianID)
		if errors.Is(err, sql.ErrNoRows) {
			err = tx.QueryRow(
				`INSERT INTO guardians (tenant_id, first_name, last_name, phone_number, email)
				 VALUES ($1, $2, $3, $4, NULLIF($5, '')) RETURNING guardian_id`,
				tenantID, g.FirstName, g.LastName, g.PhoneNumber, strings.TrimSpace(g.Email),
			).Scan(&guardianID)
		}
		if err != nil {
			validation.DBError(c, err)
			return
		}
		_, err = tx.Exec(
			`INSERT INTO learner_guardians
			 (learner_id, guardian_id, relationship, is_primary_payer, is_emergency_contact, can_collect, can_view_fees)
			 VALUES ($1, $2, $3, $4, $5, false, true)`,
			learnerID, guardianID, strings.ToUpper(strings.TrimSpace(g.Relationship)),
			i == 0, g.Relationship != "",
		)
		if err != nil {
			validation.DBError(c, err)
			return
		}
	}

	// Enrol into the current class group matching grade label + stream name
	// when both resolve; leave admission without enrolment otherwise (the
	// school can still adjust structure later).
	if strings.TrimSpace(req.GradeLabel) != "" && strings.TrimSpace(req.StreamName) != "" {
		var yearID string
		if err := tx.QueryRow(
			`SELECT COALESCE(
				(SELECT year_id FROM academic_years WHERE tenant_id = $1 AND is_current = true),
				(SELECT year_id FROM academic_years WHERE tenant_id = $1 ORDER BY start_date DESC LIMIT 1))
			 FROM tenants WHERE tenant_id = $1`,
			tenantID,
		).Scan(&yearID); err != nil {
			if !errors.Is(err, sql.ErrNoRows) {
				// The year lookup failing is not "no year yet": reporting the learner as
				// admitted without the enrolment it should have had hides the fault.
				validation.DBError(c, err)
				return
			}
		} else if yearID != "" {
			var classGroupID string
			row := tx.QueryRow(
				`SELECT cg.class_group_id
				 FROM class_groups cg
				 JOIN grades gr ON gr.grade_id = cg.grade_id
				 JOIN streams st ON st.stream_id = cg.stream_id
				 WHERE cg.tenant_id = $1 AND gr.grade_label = $2
				 AND st.stream_name = $3 AND cg.year_id = $4
				 ORDER BY cg.created_at LIMIT 1`,
				tenantID, strings.TrimSpace(req.GradeLabel), strings.TrimSpace(req.StreamName), yearID,
			)
			if err := row.Scan(&classGroupID); err != nil {
				if !errors.Is(err, sql.ErrNoRows) {
					validation.DBError(c, err)
					return
				}
			} else {
				startedOn := req.AdmittedOn
				if strings.TrimSpace(startedOn) == "" {
					startedOn = time.Now().Format("2006-01-02")
				}
				_, err = tx.Exec(
					`INSERT INTO enrolments (tenant_id, learner_id, class_group_id, year_id, status, started_on)
					 VALUES ($1, $2, $3, $4, 'ACTIVE', $5)`,
					tenantID, learnerID, classGroupID, yearID, startedOn,
				)
				if err != nil {
					validation.DBError(c, err)
					return
				}
			}
		}
	}

	c.JSON(http.StatusCreated, gin.H{"learner_id": learnerID})
}

// UpdateLearner applies inline grade/stream/status changes from the learners
// table. Changing grade or stream moves the learner's active enrolment to the
// matching class group, creating the stream and class group when the school has
// not set them up yet.
func (h *Handler) UpdateLearner(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	learnerID := c.Param("id")
	tenantID := c.GetString("tenant_id")

	var req struct {
		GradeLabel        string `json:"grade_label"`
		StreamName        string `json:"stream_name"`
		Status            string `json:"status"`
		ResidenceType     string `json:"residence_type"`
		KEMISUPI          string `json:"kemis_upi"`
		KNECAssessmentNo  string `json:"knec_assessment_no"`
		SNECategory       string `json:"sne_category"`
		TransportZoneID   string `json:"transport_zone_id"`
		TransportTripType string `json:"transport_trip_type"`
		HouseDorm         string `json:"house_dorm"`
		MedicalConditions string `json:"medical_conditions"`
		PreviousSchool    string `json:"previous_school"`
		REOption          string `json:"re_option"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	gradeLabel := strings.TrimSpace(req.GradeLabel)
	streamName := strings.TrimSpace(req.StreamName)
	status := strings.ToUpper(strings.TrimSpace(req.Status))
	residence := strings.ToUpper(strings.TrimSpace(req.ResidenceType))
	sne := strings.ToUpper(strings.TrimSpace(req.SNECategory))
	trip := strings.ToUpper(strings.TrimSpace(req.TransportTripType))
	transportZoneID := strings.TrimSpace(req.TransportZoneID)
	reOption := strings.ToUpper(strings.TrimSpace(req.REOption))
	if reOption != "" {
		if _, ok := validREOptions[reOption]; !ok {
			validation.BadRequest(c, "Invalid request", []validation.FieldError{
				{Field: "re_option", Code: "INVALID_VALUE", Message: "'re_option' must be CRE, IRE or HRE"},
			})
			return
		}
	}
	if residence != "" {
		if _, ok := validResidenceTypes[residence]; !ok {
			validation.BadRequest(c, "Invalid request", []validation.FieldError{
				{Field: "residence_type", Code: "INVALID_VALUE", Message: "unknown 'residence_type'"},
			})
			return
		}
	}
	if sne != "" {
		if _, ok := validSNECategories[sne]; !ok {
			validation.BadRequest(c, "Invalid request", []validation.FieldError{
				{Field: "sne_category", Code: "INVALID_VALUE", Message: "unknown 'sne_category'"},
			})
			return
		}
	}
	if trip != "" {
		if _, ok := validTransportTrips[trip]; !ok {
			validation.BadRequest(c, "Invalid request", []validation.FieldError{
				{Field: "transport_trip_type", Code: "INVALID_VALUE", Message: "unknown 'transport_trip_type'"},
			})
			return
		}
	}
	if transportZoneID != "" {
		var exists bool
		if err := tx.QueryRow(
			`SELECT EXISTS(SELECT 1 FROM transport_zones WHERE id = $1 AND tenant_id = $2)`,
			transportZoneID, tenantID).Scan(&exists); err != nil || !exists {
			validation.BadRequest(c, "Invalid request", []validation.FieldError{
				{Field: "transport_zone_id", Code: "INVALID_VALUE", Message: "transport zone not found for this school"},
			})
			return
		}
	}
	if knec := strings.TrimSpace(req.KNECAssessmentNo); knec != "" && !knecAssessmentPattern.MatchString(knec) {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "knec_assessment_no", Code: "INVALID_VALUE", Message: "'knec_assessment_no' must be at most 30 letters, digits, '/' or '-'"},
		})
		return
	}
	if gradeLabel == "" && streamName == "" && status == "" && residence == "" &&
		sne == "" && trip == "" && transportZoneID == "" &&
		strings.TrimSpace(req.KEMISUPI) == "" && strings.TrimSpace(req.KNECAssessmentNo) == "" &&
		strings.TrimSpace(req.HouseDorm) == "" && strings.TrimSpace(req.MedicalConditions) == "" &&
		strings.TrimSpace(req.PreviousSchool) == "" && reOption == "" {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "body", Code: "REQUIRED", Message: "provide at least one field to update"},
		})
		return
	}

	var currentGrade, currentStream, currentYear sql.NullString
	err := tx.QueryRow(
		`SELECT g.grade_label, s.stream_name, e.year_id
		 FROM learners l
		 LEFT JOIN enrolments e ON e.learner_id = l.learner_id AND e.status = 'ACTIVE'
		 LEFT JOIN class_groups cg ON cg.class_group_id = e.class_group_id
		 LEFT JOIN grades g ON g.grade_id = cg.grade_id
		 LEFT JOIN streams s ON s.stream_id = cg.stream_id
		 WHERE l.learner_id = $1 AND l.tenant_id = $2
		 ORDER BY e.started_on DESC NULLS LAST
		 LIMIT 1`, learnerID, tenantID).Scan(&currentGrade, &currentStream, &currentYear)
	if errors.Is(err, sql.ErrNoRows) {
		validation.NotFound(c, "Learner not found")
		return
	}
	if err != nil {
		validation.DBError(c, err)
		return
	}

	if residence != "" {
		if _, err := tx.Exec(
			`UPDATE learners SET residence_type = $1, boarding_type = $2, updated_at = now()
			 WHERE learner_id = $3 AND tenant_id = $4`,
			residence, boardingFromResidence(residence), learnerID, tenantID); err != nil {
			validation.DBError(c, err)
			return
		}
	}
	if sne != "" {
		if _, err := tx.Exec(
			`UPDATE learners SET sne_category = $1, updated_at = now()
			 WHERE learner_id = $2 AND tenant_id = $3`, sne, learnerID, tenantID); err != nil {
			validation.DBError(c, err)
			return
		}
	}
	if strings.TrimSpace(req.KEMISUPI) != "" || strings.TrimSpace(req.KNECAssessmentNo) != "" {
		if _, err := tx.Exec(
			`UPDATE learners SET
			   kemis_upi = COALESCE(NULLIF($1, ''), kemis_upi),
			   knec_assessment_no = COALESCE(NULLIF($2, ''), knec_assessment_no),
			   updated_at = now()
			 WHERE learner_id = $3 AND tenant_id = $4`,
			strings.TrimSpace(req.KEMISUPI), strings.TrimSpace(req.KNECAssessmentNo),
			learnerID, tenantID); err != nil {
			if respondLearnerIdentityConflict(c, err) {
				return
			}
			validation.DBError(c, err)
			return
		}
	}
	if trip != "" || transportZoneID != "" {
		if _, err := tx.Exec(
			`UPDATE learners SET
			   transport_zone_id = COALESCE($1, transport_zone_id),
			   transport_trip_type = COALESCE(NULLIF($2, ''), transport_trip_type),
			   updated_at = now()
			 WHERE learner_id = $3 AND tenant_id = $4`,
			nullIfEmpty(transportZoneID), trip, learnerID, tenantID); err != nil {
			validation.DBError(c, err)
			return
		}
	}
	if status != "" {
		if _, err := tx.Exec(
			`UPDATE learners SET status = $1 WHERE learner_id = $2 AND tenant_id = $3`,
			status, learnerID, tenantID); err != nil {
			if respondLearnerIdentityConflict(c, err) {
				return
			}
			validation.DBError(c, err)
			return
		}
	}
	if strings.TrimSpace(req.HouseDorm) != "" || strings.TrimSpace(req.PreviousSchool) != "" {
		if _, err := tx.Exec(
			`UPDATE learners SET
			   house_dorm = COALESCE(NULLIF($1, ''), house_dorm),
			   previous_school = COALESCE(NULLIF($2, ''), previous_school),
			   updated_at = now()
			 WHERE learner_id = $3 AND tenant_id = $4`,
			strings.TrimSpace(req.HouseDorm), strings.TrimSpace(req.PreviousSchool),
			learnerID, tenantID); err != nil {
			validation.DBError(c, err)
			return
		}
	}
	if reOption != "" {
		if _, err := tx.Exec(
			`UPDATE learners SET re_option = $1, updated_at = now()
			 WHERE learner_id = $2 AND tenant_id = $3`,
			reOption, learnerID, tenantID); err != nil {
			validation.DBError(c, err)
			return
		}
	}
	if strings.TrimSpace(req.MedicalConditions) != "" {
		if _, err := tx.Exec(
			`UPDATE learners SET medical_conditions = $1, updated_at = now()
			 WHERE learner_id = $2 AND tenant_id = $3`,
			strings.TrimSpace(req.MedicalConditions), learnerID, tenantID); err != nil {
			validation.DBError(c, err)
			return
		}
	}

	if gradeLabel != "" || streamName != "" {
		if gradeLabel == "" {
			gradeLabel = currentGrade.String
		}
		if streamName == "" {
			streamName = currentStream.String
		}
		if gradeLabel == "" {
			validation.BadRequest(c, "Invalid request", []validation.FieldError{
				{Field: "grade_label", Code: "REQUIRED", Message: "learner has no current grade; supply grade_label"},
			})
			return
		}
		if streamName == "" {
			streamName = "Main"
		}

		yearID := currentYear.String
		if yearID == "" {
			var y sql.NullString
			if err := tx.QueryRow(
				`SELECT COALESCE(
					(SELECT year_id FROM academic_years WHERE tenant_id = $1 AND is_current = true),
					(SELECT year_id FROM academic_years WHERE tenant_id = $1 ORDER BY start_date DESC LIMIT 1))`,
				tenantID).Scan(&y); err != nil {
				validation.DBError(c, err)
				return
			}
			if !y.Valid || y.String == "" {
				validation.BadRequest(c, "Invalid request", []validation.FieldError{
					{Field: "academic_year", Code: "REQUIRED", Message: "tenant has no academic year configured"},
				})
				return
			}
			yearID = y.String
		}

		var gradeID string
		if err := tx.QueryRow(
			`SELECT grade_id FROM grades WHERE lower(grade_label) = lower($1)`, gradeLabel).Scan(&gradeID); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				validation.BadRequest(c, "Invalid request", []validation.FieldError{
					{Field: "grade_label", Code: "INVALID_VALUE", Message: "unknown grade_label"},
				})
				return
			}
			validation.DBError(c, err)
			return
		}

		var streamID string
		err = tx.QueryRow(
			`SELECT stream_id FROM streams
			 WHERE tenant_id = $1 AND lower(stream_name) = lower($2) LIMIT 1`,
			tenantID, streamName).Scan(&streamID)
		if errors.Is(err, sql.ErrNoRows) {
			err = tx.QueryRow(
				`INSERT INTO streams (tenant_id, stream_name) VALUES ($1, $2) RETURNING stream_id`,
				tenantID, streamName).Scan(&streamID)
		}
		if err != nil {
			validation.DBError(c, err)
			return
		}

		var classGroupID string
		err = tx.QueryRow(
			`SELECT class_group_id FROM class_groups
			 WHERE tenant_id = $1 AND year_id = $2 AND grade_id = $3 AND stream_id = $4
			 LIMIT 1`, tenantID, yearID, gradeID, streamID).Scan(&classGroupID)
		if errors.Is(err, sql.ErrNoRows) {
			err = tx.QueryRow(
				`INSERT INTO class_groups (tenant_id, year_id, grade_id, stream_id)
				 VALUES ($1, $2, $3, $4) RETURNING class_group_id`,
				tenantID, yearID, gradeID, streamID).Scan(&classGroupID)
		}
		if err != nil {
			validation.DBError(c, err)
			return
		}

		var enrolmentID string
		err = tx.QueryRow(
			`SELECT enrolment_id FROM enrolments
			 WHERE tenant_id = $1 AND learner_id = $2 AND status = 'ACTIVE'
			 ORDER BY started_on DESC LIMIT 1`, tenantID, learnerID).Scan(&enrolmentID)
		if errors.Is(err, sql.ErrNoRows) {
			_, err = tx.Exec(
				`INSERT INTO enrolments (tenant_id, learner_id, class_group_id, year_id, status, started_on)
				 VALUES ($1, $2, $3, $4, 'ACTIVE', CURRENT_DATE)`,
				tenantID, learnerID, classGroupID, yearID)
		} else if err == nil {
			_, err = tx.Exec(
				`UPDATE enrolments SET class_group_id = $1, year_id = $2 WHERE enrolment_id = $3`,
				classGroupID, yearID, enrolmentID)
		}
		if err != nil {
			validation.DBError(c, err)
			return
		}
	}

	c.JSON(http.StatusOK, gin.H{
		"learner_id":  learnerID,
		"grade_label": gradeLabel,
		"stream_name": streamName,
		"status":      status,
	})
}

func (h *Handler) GetLearner(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	learnerID := c.Param("id")
	tenantID := c.GetString("tenant_id")

	var l Learner
	var upi, middle, dob, gender, photo, status, admittedOn, boarding sql.NullString
	var residence, kemis, knec, sne, transportZone, transportTrip sql.NullString
	var houseDorm, medicalConditions, previousSchool, reOption sql.NullString
	err := tx.QueryRow(
		`SELECT learner_id, tenant_id, admission_number, upi_nemis_number, first_name,
			middle_name, last_name, date_of_birth, gender, photo_ref, status,
			admitted_on, boarding_type, residence_type, kemis_upi,
			knec_assessment_no, sne_category, transport_zone_id, transport_trip_type,
			house_dorm, medical_conditions, previous_school, re_option
		 FROM learners WHERE learner_id = $1 AND tenant_id = $2`,
		learnerID, tenantID,
	).Scan(&l.LearnerID, &l.TenantID, &l.AdmissionNumber, &upi,
		&l.FirstName, &middle, &l.LastName, &dob, &gender,
		&photo, &status, &admittedOn, &boarding,
		&residence, &kemis, &knec, &sne, &transportZone, &transportTrip,
		&houseDorm, &medicalConditions, &previousSchool, &reOption)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"code": "LEARNER_NOT_FOUND", "message": "Learner not found"})
		return
	}
	l.UPINEMISNumber = upi.String
	l.MiddleName = middle.String
	l.DateOfBirth = dob.String
	l.Gender = gender.String
	l.PhotoRef = photo.String
	l.Status = status.String
	l.AdmittedOn = admittedOn.String
	l.BoardingType = boarding.String
	l.ResidenceType = residence.String
	l.KEMISUPI = kemis.String
	l.KNECAssessmentNo = knec.String
	l.SNECategory = sne.String
	l.TransportZoneID = transportZone.String
	l.TransportTripType = transportTrip.String
	l.HouseDorm = houseDorm.String
	l.MedicalConditions = medicalConditions.String
	l.PreviousSchool = previousSchool.String
	l.REOption = reOption.String
	c.JSON(http.StatusOK, l)
}

// LearnerTerminationRequest is the authenticated school-admin request to
// categorize and retain a learner record rather than remove it outright.
type LearnerTerminationRequest struct {
	LearnerIDs []string `json:"learner_ids" binding:"required,min=1"`
	Category   string   `json:"category" binding:"required"`
	Reason     string   `json:"reason" binding:"required"`
}

// Termination categories represent why a learner is no longer active in daily
// school life. The record is retained for audit, finance, attendance and
// reporting; only the active status changes.
var TerminationCategories = []string{
	"TRANSFERRED_OUT",
	"EXPELLED",
	"GRADUATED",
	"WITHDRAWN",
	"RELOCATED",
	"ARCHIVED",
}

func IsTerminationCategory(category string) bool {
	for _, c := range TerminationCategories {
		if strings.EqualFold(c, category) {
			return true
		}
	}
	return false
}

// TerminateLearners categorizes one or more learner records as no longer
// active. It requires a school-admin session, a valid termination category,
// and a documented reason, and it writes an audit trail entry for every
// affected learner.
//
// TerminateLearners is intentionally a status change, not a row purge.
// Learner records are retained for audit, finance, attendance and reporting;
// only the active status is changed and the action is recorded in
// learner_status_history.
func (h *Handler) TerminateLearners(c *gin.Context) {
	if !middleware.IsSchoolAdmin(c) {
		validation.Forbidden(c, "school admin access required")
		return
	}

	var req LearnerTerminationRequest
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}

	if !IsTerminationCategory(req.Category) {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "category", Code: "INVALID_VALUE", Message: "category must be a recognized termination category"},
		})
		return
	}

	if len(strings.TrimSpace(req.Reason)) < 10 {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "reason", Code: "TOO_SHORT", Message: "reason must be at least 10 characters"},
		})
		return
	}

	userID, _ := c.Get("user_id")
	userIDStr, _ := userID.(string)
	tenantID := c.GetString("tenant_id")
	if tenantID == "" {
		validation.Forbidden(c, "no tenant context")
		return
	}

	tx := middleware.TxFromGin(c)
	if tx == nil {
		validation.Internal(c, "no tenant transaction")
		return
	}

	var results []TerminationResult
	for _, learnerID := range req.LearnerIDs {
		row, err := h.service.terminateLearner(tx, tenantID, learnerID, req.Category, req.Reason, userIDStr)
		if err != nil {
			results = append(results, TerminationResult{
				LearnerID: learnerID,
				Error:     err.Error(),
			})
			continue
		}
		results = append(results, TerminationResult{
			LearnerID:       row.LearnerID,
			AdmissionNumber: row.AdmissionNumber,
			PreviousStatus:  row.PreviousStatus,
			NewStatus:       row.NewStatus,
			Category:        req.Category,
		})
	}

	c.JSON(http.StatusOK, gin.H{
		"terminated": results,
	})
}

// TerminationResult is one learner's termination response.
type TerminationResult struct {
	LearnerID       string `json:"learner_id"`
	AdmissionNumber string `json:"admission_number"`
	PreviousStatus  string `json:"previous_status"`
	NewStatus       string `json:"new_status"`
	Category        string `json:"category"`
	Error           string `json:"error,omitempty"`
}

// LearnerStatusChange is one row written to learner_status_history.
type LearnerStatusChange struct {
	LearnerID       string
	AdmissionNumber string
	PreviousStatus  string
	NewStatus       string
	Reason          string
	ChangedBy       string
	ChangedAt       time.Time
}

// terminateLearner changes a learner's status to a termination category and
// records the change in learner_status_history.
func (s *Service) terminateLearner(
	tx *sqlx.Tx,
	tenantID, learnerID, category, reason, userID string,
) (*LearnerStatusChange, error) {
	var l struct {
		LearnerID       string
		AdmissionNumber string
		FirstName       string
		LastName        string
	}
	var previousStatus sql.NullString
	err := tx.QueryRow(
		`SELECT learner_id, admission_number, status, first_name, last_name
		 FROM learners
		 WHERE learner_id = $1 AND tenant_id = $2`,
		learnerID, tenantID,
	).Scan(&l.LearnerID, &l.AdmissionNumber, &previousStatus, &l.FirstName, &l.LastName)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, fmt.Errorf("learner not found")
		}
		return nil, err
	}

	newStatus := strings.ToUpper(category)
	if !previousStatus.Valid || previousStatus.String == newStatus {
		if _, err := tx.Exec(
			`INSERT INTO learner_status_history
			 (learner_id, tenant_id, previous_status, new_status, reason, changed_by, changed_at)
			 VALUES ($1, $2, $3, $4, $5, $6, now())`,
			l.LearnerID, tenantID, previousStatus.String, newStatus, reason, userID,
		); err != nil {
			return nil, err
		}
		return &LearnerStatusChange{
			LearnerID:       l.LearnerID,
			AdmissionNumber: l.AdmissionNumber,
			PreviousStatus:  previousStatus.String,
			NewStatus:       newStatus,
			Reason:          reason,
			ChangedBy:       userID,
			ChangedAt:       time.Now(),
		}, nil
	}

	if _, err := tx.Exec(
		`UPDATE learners SET status = $1, updated_at = now()
		 WHERE learner_id = $2 AND tenant_id = $3`,
		newStatus, l.LearnerID, tenantID,
	); err != nil {
		return nil, err
	}

	if _, err := tx.Exec(
		`INSERT INTO learner_status_history
		 (learner_id, tenant_id, previous_status, new_status, reason, changed_by, changed_at)
		 VALUES ($1, $2, $3, $4, $5, $6, now())`,
		l.LearnerID, tenantID, previousStatus.String, newStatus, reason, userID,
	); err != nil {
		return nil, err
	}

	return &LearnerStatusChange{
		LearnerID:       l.LearnerID,
		AdmissionNumber: l.AdmissionNumber,
		PreviousStatus:  previousStatus.String,
		NewStatus:       newStatus,
		Reason:          reason,
		ChangedBy:       userID,
		ChangedAt:       time.Now(),
	}, nil
}

var _ = sql.ErrNoRows
