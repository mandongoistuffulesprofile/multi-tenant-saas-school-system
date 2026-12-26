// Package entitlements enforces the learner and staff limits on a school's
// current subscription plan.
package entitlements

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

// Resource is a countable thing that a plan limits.
type Resource string

const (
	ResourceLearner Resource = "learner"
	ResourceStaff   Resource = "staff"
)

// LimitError means the school has reached its plan limit for a resource.
type LimitError struct {
	Resource Resource
	Plan     string
	Limit    int
	Current  int
}

func (e *LimitError) Error() string {
	plan := e.Plan
	if plan == "" {
		plan = "current"
	}
	if e.Resource == ResourceStaff {
		return fmt.Sprintf(
			"Your current plan (%s) allows up to %d active staff. You have %d. Deactivate a staff member or upgrade the plan to add more.",
			plan, e.Limit, e.Current,
		)
	}
	return fmt.Sprintf(
		"Your current plan (%s) allows up to %d active learners. You have %d. Upgrade the plan to add more learners.",
		plan, e.Limit, e.Current,
	)
}

// QueryRower is satisfied by *sql.Tx, *sqlx.Tx and *sql.DB.
type QueryRower interface {
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

type snapshot struct {
	plan        string
	maxLearners int
	maxStaff    int
	learners    int
	staff       int
	found       bool
}

// Check returns a *LimitError when adding one more resource would go over the
// school's current plan limit. A missing subscription or a zero limit means
// there is no enforced limit.
func Check(ctx context.Context, q QueryRower, tenantID string, resource Resource) error {
	var s snapshot
	err := q.QueryRowContext(ctx, `
		SELECT p.name, p.max_learners, p.max_staff,
		       (SELECT count(*) FROM learners l
		         WHERE l.tenant_id = $1 AND l.status = 'ACTIVE'),
		       (SELECT count(*) FROM tenant_memberships m
		         WHERE m.tenant_id = $1 AND m.status = 'ACTIVE')
		  FROM subscriptions s
		  JOIN plans p ON p.plan_id = s.plan_id
		 WHERE s.tenant_id = $1 AND s.status <> 'CANCELLED'
		 ORDER BY s.created_at DESC
		 LIMIT 1`, tenantID).Scan(&s.plan, &s.maxLearners, &s.maxStaff, &s.learners, &s.staff)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	s.found = true
	return s.check(resource)
}

func (s snapshot) check(resource Resource) error {
	if !s.found {
		return nil
	}
	switch resource {
	case ResourceLearner:
		if s.maxLearners > 0 && s.learners >= s.maxLearners {
			return &LimitError{Resource: resource, Plan: s.plan, Limit: s.maxLearners, Current: s.learners}
		}
	case ResourceStaff:
		if s.maxStaff > 0 && s.staff >= s.maxStaff {
			return &LimitError{Resource: resource, Plan: s.plan, Limit: s.maxStaff, Current: s.staff}
		}
	}
	return nil
}

// Respond writes a 409 PLAN_LIMIT_REACHED response for a limit error. It
// returns false for any other error so the caller can handle it separately.
func Respond(c *gin.Context, err error) bool {
	var limitErr *LimitError
	if !errors.As(err, &limitErr) {
		return false
	}
	validation.JSONError(c, "PLAN_LIMIT_REACHED", limitErr.Error(), http.StatusConflict, nil)
	return true
}
