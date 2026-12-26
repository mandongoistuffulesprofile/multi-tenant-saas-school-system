package middleware

import "testing"

func TestCapabilityAllowed(t *testing.T) {
	t.Run("defaults apply when no matrix is saved", func(t *testing.T) {
		if !capabilityAllowed(nil, []string{RoleTeacher}, CapMarkAttendance) {
			t.Fatal("teacher should default to allowed")
		}
		if capabilityAllowed(nil, []string{RoleTeacher}, CapManageFees) {
			t.Fatal("teacher should default to denied for finance")
		}
	})

	t.Run("school admin is never blocked", func(t *testing.T) {
		raw := []byte(`{"role_permissions":{"TEACHER":{"mark_attendance":false}}}`)
		if !capabilityAllowed(raw, []string{RoleSchoolAdmin}, CapMarkAttendance) {
			t.Fatal("school admin must bypass the matrix")
		}
	})

	t.Run("saved value overrides the default", func(t *testing.T) {
		raw := []byte(`{"role_permissions":{"TEACHER":{"mark_attendance":false}}}`)
		if capabilityAllowed(raw, []string{RoleTeacher}, CapMarkAttendance) {
			t.Fatal("teacher should be blocked when the school turned it off")
		}
		raw = []byte(`{"role_permissions":{"DEPUTY":{"manage_fees_and_invoices":true}}}`)
		if !capabilityAllowed(raw, []string{RoleDeputy}, CapManageFees) {
			t.Fatal("deputy should be allowed when the school turned it on")
		}
	})

	t.Run("multiple roles use any allowed role", func(t *testing.T) {
		raw := []byte(`{"role_permissions":{"TEACHER":{"mark_attendance":false}}}`)
		if !capabilityAllowed(raw, []string{RoleTeacher, RoleClerk}, CapMarkAttendance) {
			t.Fatal("clerk role should still allow attendance")
		}
	})

	t.Run("broken JSON falls back to defaults", func(t *testing.T) {
		if !capabilityAllowed([]byte(`{broken`), []string{RoleTeacher}, CapMarkAttendance) {
			t.Fatal("invalid saved document should not lock staff out")
		}
	})
}
