package entitlements

import (
	"errors"
	"strings"
	"testing"
)

func TestSnapshotCheck(t *testing.T) {
	atLimit := snapshot{found: true, plan: "STANDARD", maxLearners: 500, maxStaff: 50, learners: 500, staff: 50}

	if err := atLimit.check(ResourceLearner); err == nil {
		t.Fatal("expected learner limit error")
	} else {
		var limitErr *LimitError
		if !errors.As(err, &limitErr) || limitErr.Resource != ResourceLearner || limitErr.Limit != 500 {
			t.Fatalf("unexpected error: %v", err)
		}
		if !strings.Contains(limitErr.Error(), "STANDARD") {
			t.Fatalf("message should name the plan: %s", limitErr.Error())
		}
	}

	if err := atLimit.check(ResourceStaff); err == nil {
		t.Fatal("expected staff limit error")
	}

	below := snapshot{found: true, plan: "STANDARD", maxLearners: 500, maxStaff: 50, learners: 499, staff: 49}
	if below.check(ResourceLearner) != nil || below.check(ResourceStaff) != nil {
		t.Fatal("expected below-limit checks to pass")
	}

	unlimited := snapshot{found: true, plan: "CUSTOM", maxLearners: 0, maxStaff: 0, learners: 10000, staff: 5000}
	if unlimited.check(ResourceLearner) != nil || unlimited.check(ResourceStaff) != nil {
		t.Fatal("zero limits should mean unlimited")
	}

	noPlan := snapshot{}
	if noPlan.check(ResourceLearner) != nil {
		t.Fatal("missing subscription should not block")
	}
}
