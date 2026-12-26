package middleware

import "testing"

func TestPlanFeatureAllowed(t *testing.T) {
	t.Run("explicit true grants and false denies", func(t *testing.T) {
		raw := []byte(`{"cbc_assessment": true, "advanced_fees": false}`)
		if !planFeatureAllowed(raw, PlanFeatureCBCAssessment) {
			t.Fatal("expected cbc_assessment to be allowed")
		}
		if planFeatureAllowed(raw, PlanFeatureAdvancedFees) {
			t.Fatal("expected advanced_fees to be denied")
		}
	})

	t.Run("missing key is not included", func(t *testing.T) {
		raw := []byte(`{"grading": true}`)
		if planFeatureAllowed(raw, PlanFeatureCBCAssessment) {
			t.Fatal("a missing feature key should not be granted")
		}
	})

	t.Run("empty or broken document is permissive", func(t *testing.T) {
		if !planFeatureAllowed(nil, PlanFeatureGrading) {
			t.Fatal("no features document should be allowed")
		}
		if !planFeatureAllowed([]byte(`{broken`), PlanFeatureGrading) {
			t.Fatal("broken JSON should not lock a school out")
		}
	})
}
