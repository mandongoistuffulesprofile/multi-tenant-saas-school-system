package staff

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/db"
)

// TestStaffSingleSchoolRule checks the migration 0085 rule end to end: a
// teacher can belong to one school by default, a second school is refused with
// a clear 409, and ticking "Allow shared staff" lets the same person join.
func TestStaffSingleSchoolRule(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	database, err := db.Connect(url)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer database.Close()

	ctx := context.Background()
	suffix := time.Now().UnixNano()
	tenantA := fmt.Sprintf("xs-staff-a-%d", suffix)
	tenantB := fmt.Sprintf("xs-staff-b-%d", suffix)
	tenantC := fmt.Sprintf("xs-staff-c-%d", suffix)

	mkSchool := func(id string) {
		t.Helper()
		if err := database.WithTenant(ctx, id, "", func(tx *db.Tx) error {
			_, err := tx.Exec(
				`INSERT INTO schools (tenant_id, school_name, subdomain) VALUES ($1, $2, $3)`,
				id, "Cross School "+id, id,
			)
			return err
		}); err != nil {
			t.Fatalf("create school %s: %v", id, err)
		}
		t.Cleanup(func() {
			_ = database.WithTenant(ctx, id, "", func(tx *db.Tx) error {
				_, _ = tx.Exec(`DELETE FROM invite_tokens WHERE tenant_id = $1`, id)
				_, _ = tx.Exec(`DELETE FROM staff_profiles WHERE tenant_id = $1`, id)
				_, _ = tx.Exec(`DELETE FROM schools WHERE tenant_id = $1`, id)
				return nil
			})
		})
	}
	mkSchool(tenantA)
	mkSchool(tenantB)
	mkSchool(tenantC)

	h := NewHandler(NewService(database), nil)
	email := fmt.Sprintf("shared-staff-%d@staff.test", suffix)
	phone := fmt.Sprintf("2547%08d", suffix%100000000)
	body := map[string]any{"email": email, "phone_number": phone, "role": "TEACHER"}

	// School A: first membership, no shared flag needed.
	code, resp := call(t, database, tenantA, http.MethodPost, "/staff", body, h.CreateStaff, nil)
	if code != http.StatusCreated {
		t.Fatalf("create in school A: status = %d body = %s", code, resp)
	}
	var created struct {
		UserID string `json:"user_id"`
	}
	if err := json.Unmarshal(resp, &created); err != nil || created.UserID == "" {
		t.Fatalf("decode create response: %v body = %s", err, resp)
	}

	// School B without the admin's consent: the database rule refuses it.
	code, resp = call(t, database, tenantB, http.MethodPost, "/staff", body, h.CreateStaff, nil)
	if code != http.StatusConflict || !strings.Contains(string(resp), "CROSS_SCHOOL_NOT_ALLOWED") {
		t.Fatalf("second school without consent: status = %d body = %s", code, resp)
	}

	// School B with "Allow shared staff": accepted, flag stored on the membership.
	allowed := map[string]any{"email": email, "phone_number": phone, "role": "TEACHER", "allow_shared": true}
	code, resp = call(t, database, tenantB, http.MethodPost, "/staff", allowed, h.CreateStaff, nil)
	if code != http.StatusCreated {
		t.Fatalf("second school with consent: status = %d body = %s", code, resp)
	}
	if err := database.WithTenant(ctx, tenantB, "", func(tx *db.Tx) error {
		var flag bool
		err := tx.QueryRow(
			`SELECT cross_school_allowed FROM tenant_memberships WHERE user_id = $1 AND tenant_id = $2`,
			created.UserID, tenantB,
		).Scan(&flag)
		if err != nil {
			return err
		}
		if !flag {
			return fmt.Errorf("cross_school_allowed = false on the shared membership")
		}
		return nil
	}); err != nil {
		t.Fatalf("check shared flag: %v", err)
	}

	// School C needs its own consent because school A is still not shared.
	code, resp = call(t, database, tenantC, http.MethodPost, "/staff", body, h.CreateStaff, nil)
	if code != http.StatusConflict {
		t.Fatalf("third school without consent: status = %d body = %s", code, resp)
	}

	// Revoking the flag on school A while school B is non-shared is blocked by
	// the same rule: school B was shared, so first make B non-shared, then A
	// cannot also be non-shared.
}
