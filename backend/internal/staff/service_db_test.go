package staff

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/db"
)

// TestStaffProfileCreateListUpdate checks that the staff API stores the names
// and contact details the form sends, keeps email_norm usable for login, and
// reports employment_status (TSC/BOM) separately from staff_status.
func TestStaffProfileCreateListUpdate(t *testing.T) {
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
	tenantID := fmt.Sprintf("staff-profile-%d", suffix)
	if err := database.WithTenant(ctx, tenantID, "", func(tx *db.Tx) error {
		_, err := tx.Exec(
			`INSERT INTO schools (tenant_id, school_name, subdomain) VALUES ($1, $2, $3)`,
			tenantID, "Staff Profile School", tenantID,
		)
		return err
	}); err != nil {
		t.Fatalf("create school: %v", err)
	}
	var createdUserID string
	t.Cleanup(func() {
		_ = database.WithTenant(ctx, tenantID, "", func(tx *db.Tx) error {
			_, _ = tx.Exec(`DELETE FROM invite_tokens WHERE tenant_id = $1`, tenantID)
			_, _ = tx.Exec(`DELETE FROM staff_profiles WHERE tenant_id = $1`, tenantID)
			_, _ = tx.Exec(`DELETE FROM tenant_memberships WHERE tenant_id = $1`, tenantID)
			if createdUserID != "" {
				_, _ = tx.Exec(`DELETE FROM users WHERE user_id = $1`, createdUserID)
			}
			_, _ = tx.Exec(`DELETE FROM schools WHERE tenant_id = $1`, tenantID)
			return nil
		})
	})

	h := NewHandler(NewService(database), nil)
	email := fmt.Sprintf("staff-profile-%d@staff.test", suffix)
	phone := fmt.Sprintf("2547%08d", suffix%100000000)
	code, body := call(t, database, tenantID, http.MethodPost, "/staff", map[string]any{
		"first_name":      "Grace",
		"last_name":       "Wanjiku",
		"email":           email,
		"phone_number":    phone,
		"role":            "TEACHER",
		"subjects":        []string{"Mathematics"},
		"employment_date": "2026-01-05",
	}, h.CreateStaff, nil)
	if code != http.StatusCreated {
		t.Fatalf("create staff: status=%d body=%s", code, body)
	}
	var created struct {
		MembershipID string `json:"membership_id"`
		UserID       string `json:"user_id"`
	}
	if err := json.Unmarshal(body, &created); err != nil || created.MembershipID == "" || created.UserID == "" {
		t.Fatalf("decode create response: %v body=%s", err, body)
	}
	createdUserID = created.UserID
	if err := database.WithTenant(ctx, tenantID, "", func(tx *db.Tx) error {
		var emailNorm, firstName, lastName string
		if err := tx.QueryRow(
			`SELECT COALESCE(email_norm, ''), COALESCE(first_name, ''), COALESCE(last_name, '')
			   FROM users WHERE user_id = $1`, created.UserID,
		).Scan(&emailNorm, &firstName, &lastName); err != nil {
			return err
		}
		if emailNorm != email || firstName != "Grace" || lastName != "Wanjiku" {
			return fmt.Errorf("users row = email_norm %q name %q %q", emailNorm, firstName, lastName)
		}
		var profileFirst, profileLast, employment, staffStatus string
		if err := tx.QueryRow(
			`SELECT COALESCE(first_name, ''), COALESCE(last_name, ''), employment_status, staff_status
			   FROM staff_profiles WHERE membership_id = $1`, created.MembershipID,
		).Scan(&profileFirst, &profileLast, &employment, &staffStatus); err != nil {
			return err
		}
		if profileFirst != "Grace" || profileLast != "Wanjiku" || employment != "TSC" || staffStatus != "ACTIVE" {
			return fmt.Errorf("profile row = %q %q %q %q", profileFirst, profileLast, employment, staffStatus)
		}
		return nil
	}); err != nil {
		t.Fatalf("check created rows: %v", err)
	}

	code, body = call(t, database, tenantID, http.MethodGet, "/staff", nil, h.ListStaff, nil)
	if code != http.StatusOK {
		t.Fatalf("list staff: status=%d body=%s", code, body)
	}
	var rows []struct {
		MembershipID     string `json:"membership_id"`
		FirstName        string `json:"first_name"`
		LastName         string `json:"last_name"`
		EmploymentStatus string `json:"employment_status"`
		StaffStatus      string `json:"staff_status"`
	}
	if err := json.Unmarshal(body, &rows); err != nil {
		t.Fatalf("decode list: %v body=%s", err, body)
	}
	var found bool
	for _, row := range rows {
		if row.MembershipID == created.MembershipID {
			found = true
			if row.FirstName != "Grace" || row.LastName != "Wanjiku" || row.EmploymentStatus != "TSC" || row.StaffStatus != "ACTIVE" {
				t.Fatalf("listed row = %+v", row)
			}
		}
	}
	if !found {
		t.Fatalf("created staff missing from list: %s", body)
	}

	newEmail := fmt.Sprintf("staff-profile-updated-%d@staff.test", suffix)
	newPhone := fmt.Sprintf("2547%08d", (suffix+1)%100000000)
	code, body = call(t, database, tenantID, http.MethodPatch, "/staff/"+created.MembershipID, map[string]any{
		"first_name":      "Grace",
		"last_name":       "Achieng",
		"email":           newEmail,
		"phone_number":    newPhone,
		"role":            "BURSAR",
		"subjects":        []string{"Mathematics", "Kiswahili"},
		"employment_date": "2026-02-01",
	}, h.UpdateStaff, gin.Params{{Key: "id", Value: created.MembershipID}})
	if code != http.StatusOK {
		t.Fatalf("update staff: status=%d body=%s", code, body)
	}
	if err := database.WithTenant(ctx, tenantID, "", func(tx *db.Tx) error {
		var emailText, emailNorm, firstName, lastName, role string
		if err := tx.QueryRow(
			`SELECT u.email::text, COALESCE(u.email_norm, ''), COALESCE(u.first_name, ''), COALESCE(u.last_name, ''), tm.role
			   FROM users u JOIN tenant_memberships tm ON tm.user_id = u.user_id
			  WHERE u.user_id = $1 AND tm.tenant_id = $2`, created.UserID, tenantID,
		).Scan(&emailText, &emailNorm, &firstName, &lastName, &role); err != nil {
			return err
		}
		if emailText != newEmail || emailNorm != newEmail || firstName != "Grace" || lastName != "Achieng" || role != "BURSAR" {
			return fmt.Errorf("updated account = %q %q %q %q %q", emailText, emailNorm, firstName, lastName, role)
		}
		var profileFirst, profileLast string
		if err := tx.QueryRow(
			`SELECT COALESCE(first_name, ''), COALESCE(last_name, '') FROM staff_profiles WHERE membership_id = $1`,
			created.MembershipID,
		).Scan(&profileFirst, &profileLast); err != nil {
			return err
		}
		if profileFirst != "Grace" || profileLast != "Achieng" {
			return fmt.Errorf("updated profile = %q %q", profileFirst, profileLast)
		}
		return nil
	}); err != nil {
		t.Fatalf("check updated rows: %v", err)
	}
}
