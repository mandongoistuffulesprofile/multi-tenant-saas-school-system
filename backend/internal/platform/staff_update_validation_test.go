package platform

import (
	"testing"

	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

func TestValidateStaffUpdate(t *testing.T) {
	cases := []struct {
		name      string
		first     string
		last      string
		phone     string
		email     string
		wantField string
	}{
		{"valid phone only", "Kasamba", "Kitheka", "0704416897", "", ""},
		{"valid email only", "Kasamba", "Kitheka", "", "patrick@example.com", ""},
		{"missing both contacts", "Kasamba", "Kitheka", "", "", "phone_number"},
		{"missing first name", "", "Kitheka", "0704416897", "", "first_name"},
		{"missing last name", "Kasamba", "", "0704416897", "", "last_name"},
		{"invalid phone prefix", "Kasamba", "Kitheka", "0604416897", "", "phone_number"},
		{"invalid phone length", "Kasamba", "Kitheka", "070441689", "", "phone_number"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			errs := validateStaffUpdate(tc.first, tc.last, tc.phone, tc.email)
			if tc.wantField == "" {
				if len(errs) != 0 {
					t.Fatalf("expected no errors, got %+v", errs)
				}
				return
			}
			found := false
			for _, e := range errs {
				if e.Field == tc.wantField {
					found = true
				}
			}
			if !found {
				t.Fatalf("expected error for %s, got %+v", tc.wantField, errs)
			}
		})
	}
}

// Keep the import used even if future refactors change the helper signature.
var _ = validation.FieldError{}
