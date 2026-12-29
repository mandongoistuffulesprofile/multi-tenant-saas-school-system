package school

import "testing"

func TestValidateBrandingUpdates(t *testing.T) {
	t.Run("accepts a small image data URL", func(t *testing.T) {
		errs := validateBrandingUpdates(map[string]interface{}{
			"logo_ref": "data:image/png;base64,AAAA",
		})
		if len(errs) != 0 {
			t.Fatalf("expected no errors, got %v", errs)
		}
	})

	t.Run("rejects a non-image data URL", func(t *testing.T) {
		errs := validateBrandingUpdates(map[string]interface{}{
			"stamp_ref": "data:text/html;base64,AAAA",
		})
		if len(errs) != 1 || errs[0].Code != "INVALID_VALUE" {
			t.Fatalf("expected INVALID_VALUE, got %v", errs)
		}
	})

	t.Run("rejects an oversized image", func(t *testing.T) {
		big := "data:image/png;base64," + string(make([]byte, maxBrandingDataURLLen))
		errs := validateBrandingUpdates(map[string]interface{}{
			"head_signature_ref": big,
		})
		if len(errs) != 1 || errs[0].Code != "TOO_LARGE" {
			t.Fatalf("expected TOO_LARGE, got %v", errs)
		}
	})

	t.Run("ignores unrelated fields", func(t *testing.T) {
		errs := validateBrandingUpdates(map[string]interface{}{"school_name": "Test School"})
		if len(errs) != 0 {
			t.Fatalf("expected no errors, got %v", errs)
		}
	})
}

func TestValidatePrimaryColor(t *testing.T) {
	t.Run("accepts a dark readable colour", func(t *testing.T) {
		if errs := validateBrandingUpdates(map[string]interface{}{"primary_color": "#16283A"}); len(errs) != 0 {
			t.Fatalf("expected no errors, got %v", errs)
		}
	})
	t.Run("rejects a pale colour", func(t *testing.T) {
		errs := validateBrandingUpdates(map[string]interface{}{"primary_color": "#FFFF00"})
		if len(errs) != 1 || errs[0].Code != "TOO_LIGHT" {
			t.Fatalf("expected TOO_LIGHT, got %v", errs)
		}
	})
	t.Run("rejects a malformed colour", func(t *testing.T) {
		errs := validateBrandingUpdates(map[string]interface{}{"primary_color": "blue"})
		if len(errs) != 1 || errs[0].Code != "INVALID_VALUE" {
			t.Fatalf("expected INVALID_VALUE, got %v", errs)
		}
	})
}
