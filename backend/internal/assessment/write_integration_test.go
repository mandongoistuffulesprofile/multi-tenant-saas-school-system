package assessment

import (
	"os"
	"strconv"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/db"
)

// TestAssessmentEventRefsInTenant covers the reference checks used by
// CreateAssessmentEvent. Terms are tenant-scoped; grades and learning areas
// are global, so those checks only prove the row exists.
func TestAssessmentEventRefsInTenant(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	database, err := db.Connect(url)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer database.Close()

	suffix := time.Now().UnixNano()
	tenantA := "assessment-a-" + strconv.FormatInt(suffix, 10)
	tenantB := "assessment-b-" + strconv.FormatInt(suffix, 10)

	txA, err := database.BeginTenantTx(tenantA, "")
	if err != nil {
		t.Fatalf("begin tenant A: %v", err)
	}
	defer txA.Rollback()
	txB, err := database.BeginTenantTx(tenantB, "")
	if err != nil {
		t.Fatalf("begin tenant B: %v", err)
	}
	defer txB.Rollback()

	if _, err := txA.Exec(
		`INSERT INTO schools (tenant_id, school_name, subdomain) VALUES ($1, 'Assessment A', $1)`,
		tenantA); err != nil {
		t.Fatalf("school A: %v", err)
	}
	if _, err := txB.Exec(
		`INSERT INTO schools (tenant_id, school_name, subdomain) VALUES ($1, 'Assessment B', $1)`,
		tenantB); err != nil {
		t.Fatalf("school B: %v", err)
	}

	newTerm := func(tx *db.Tx, tenantID string) string {
		t.Helper()
		var yearID string
		if err := tx.QueryRow(
			`INSERT INTO academic_years (tenant_id, year_label, start_date, end_date)
			 VALUES ($1, '2026', '2026-01-01', '2026-12-31') RETURNING year_id::text`,
			tenantID).Scan(&yearID); err != nil {
			t.Fatalf("academic year for %s: %v", tenantID, err)
		}
		var termID string
		if err := tx.QueryRow(
			`INSERT INTO terms (tenant_id, year_id, term_number, term_label, start_date, end_date)
			 VALUES ($1, $2, 1, 'Term 1', '2026-01-05', '2026-04-05') RETURNING term_id::text`,
			tenantID, yearID).Scan(&termID); err != nil {
			t.Fatalf("term for %s: %v", tenantID, err)
		}
		return termID
	}
	termA := newTerm(txA, tenantA)
	termB := newTerm(txB, tenantB)

	gradeID := "G" + strconv.FormatInt(suffix%10000000000, 10)
	if _, err := txA.Exec(
		`INSERT INTO grades (grade_id, grade_label, level_band, lessons_per_week)
		 VALUES ($1, 'Test Grade', 'UPPER_PRIMARY', 35) ON CONFLICT (grade_id) DO NOTHING`,
		gradeID); err != nil {
		t.Fatalf("grade: %v", err)
	}
	var versionID, areaID string
	if err := txA.QueryRow(
		`INSERT INTO curriculum_versions (version_label, description, is_published)
		 VALUES ($1, 'assessment test', true) RETURNING version_id::text`,
		"V"+strconv.FormatInt(suffix%10000000000, 10)).Scan(&versionID); err != nil {
		t.Fatalf("curriculum version: %v", err)
	}
	if err := txA.QueryRow(
		`INSERT INTO learning_areas (version_id, code, name, grade_band, sort_order)
		 VALUES ($1, $2, 'Test Area', 'UPPER_PRIMARY', 1) RETURNING area_id::text`,
		versionID, "A"+strconv.FormatInt(suffix%10000000000, 10)).Scan(&areaID); err != nil {
		t.Fatalf("learning area: %v", err)
	}

	if ok, err := assessmentEventRefsInTenant(txA.Tx, tenantA, termA, gradeID, areaID); err != nil || !ok {
		t.Fatalf("own references = %v, %v; want true, nil", ok, err)
	}
	if ok, err := assessmentEventRefsInTenant(txA.Tx, tenantA, termB, gradeID, areaID); err != nil || ok {
		t.Fatalf("other tenant term = %v, %v; want false, nil", ok, err)
	}
	if ok, err := assessmentEventRefsInTenant(txA.Tx, tenantA, termA, "NO-SUCH-GRADE", areaID); err != nil || ok {
		t.Fatalf("missing grade = %v, %v; want false, nil", ok, err)
	}
	if ok, err := assessmentEventRefsInTenant(txA.Tx, tenantA, termA, gradeID, uuid.NewString()); err != nil || ok {
		t.Fatalf("missing learning area = %v, %v; want false, nil", ok, err)
	}
	if ok, err := assessmentEventRefsInTenant(txA.Tx, tenantA, "not-a-uuid", gradeID, areaID); err != nil || ok {
		t.Fatalf("malformed term = %v, %v; want false, nil", ok, err)
	}

	var hasProfiles bool
	if err := txA.QueryRow(`SELECT to_regclass('public.weighting_profiles') IS NOT NULL`).Scan(&hasProfiles); err != nil {
		t.Fatalf("weighting profile table check: %v", err)
	}
	if !hasProfiles {
		// The canonical schema does not create this table, so build the minimal
		// shape inside the rolled-back transaction to exercise the profile path.
		if _, err := txA.Exec(`CREATE TABLE weighting_profiles (
			profile_id uuid PRIMARY KEY,
			name text NOT NULL,
			description text,
			grade_id varchar(20) NOT NULL,
			weights jsonb NOT NULL DEFAULT '{}'::jsonb,
			is_default boolean DEFAULT false,
			created_by uuid,
			created_at timestamptz DEFAULT now(),
			updated_at timestamptz DEFAULT now()
		)`); err != nil {
			t.Fatalf("create weighting_profiles fixture: %v", err)
		}
	}

	profileID := uuid.NewString()
	if _, err := txA.Exec(
		`INSERT INTO weighting_profiles (profile_id, name, grade_id, weights)
		 VALUES ($1, 'Assessment Test', $2, '{}'::jsonb)`,
		profileID, gradeID); err != nil {
		t.Fatalf("weighting profile: %v", err)
	}
	if ok, err := weightingProfileExists(txA.Tx, profileID); err != nil || !ok {
		t.Fatalf("own weighting profile = %v, %v; want true, nil", ok, err)
	}
	if ok, err := weightingProfileExists(txA.Tx, uuid.NewString()); err != nil || ok {
		t.Fatalf("missing weighting profile = %v, %v; want false, nil", ok, err)
	}
	if ok, err := weightingProfileExists(txA.Tx, "not-a-uuid"); err != nil || ok {
		t.Fatalf("malformed weighting profile = %v, %v; want false, nil", ok, err)
	}
}
