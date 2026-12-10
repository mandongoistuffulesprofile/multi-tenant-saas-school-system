package platform

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/jmoiron/sqlx"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

// ExportTenant produces a JSON dump of a tenant's school profile, setup data
// and learner/guardian records. It is meant to be downloaded before a purge.
func (h *Handler) ExportTenant(c *gin.Context) {
	tenantID := c.Param("id")

	tx, err := h.service.database.DB.BeginTxx(c.Request.Context(), nil)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(c.Request.Context(), `SELECT set_config('app.current_tenant_id', $1, true)`, tenantID); err != nil {
		validation.DBError(c, err)
		return
	}
	if _, err := tx.ExecContext(c.Request.Context(), `SELECT set_config('app.current_user_role', 'SAAS_ADMIN', true)`); err != nil {
		validation.DBError(c, err)
		return
	}

	dump := map[string]any{"tenant_id": tenantID}

	// School profile.
	var school map[string]any
	if row, err := queryRowMap(c.Request.Context(), tx, `SELECT * FROM schools WHERE tenant_id = $1`, tenantID); err == nil {
		school = row
	}
	dump["school"] = school

	// Setup tables.
	dump["academic_years"] = queryRows(c.Request.Context(), tx, `SELECT * FROM academic_years WHERE tenant_id = $1 ORDER BY year_label`, tenantID)
	dump["terms"] = queryRows(c.Request.Context(), tx, `SELECT t.* FROM terms t WHERE t.tenant_id = $1 ORDER BY t.term_number`, tenantID)
	dump["streams"] = queryRows(c.Request.Context(), tx, `SELECT * FROM streams WHERE tenant_id = $1 ORDER BY stream_name`, tenantID)
	dump["class_groups"] = queryRows(c.Request.Context(), tx, `SELECT * FROM class_groups WHERE tenant_id = $1`, tenantID)
	dump["fee_categories"] = queryRows(c.Request.Context(), tx, `SELECT * FROM fee_categories WHERE tenant_id = $1 ORDER BY code`, tenantID)
	dump["fee_structures"] = queryRows(c.Request.Context(), tx, `SELECT * FROM fee_structures WHERE tenant_id = $1`, tenantID)
	channels := queryRows(c.Request.Context(), tx, `SELECT * FROM school_payment_channels WHERE tenant_id = $1`, tenantID)
	for _, ch := range channels {
		delete(ch, "channel_token")
	}
	dump["payment_channels"] = channels

	// Learner data.
	dump["learners"] = queryRows(c.Request.Context(), tx, `SELECT * FROM learners WHERE tenant_id = $1 ORDER BY admission_number`, tenantID)
	dump["guardians"] = queryRows(c.Request.Context(), tx, `SELECT * FROM guardians WHERE tenant_id = $1`, tenantID)

	if err := tx.Commit(); err != nil {
		validation.DBError(c, err)
		return
	}

	c.Header("Content-Disposition", "attachment; filename=\"tenant-"+tenantID+".json\"")
	c.Data(http.StatusOK, "application/json", mustMarshal(dump))
}

func queryRows(ctx context.Context, tx *sqlx.Tx, query string, args ...any) []map[string]any {
	rows, err := tx.QueryxContext(ctx, query, args...)
	if err != nil {
		return nil
	}
	defer rows.Close()
	cols, _ := rows.Columns()
	out := []map[string]any{}
	for rows.Next() {
		vals := make([]any, len(cols))
		ptrs := make([]any, len(cols))
		for i := range vals {
			ptrs[i] = &vals[i]
		}
		if err := rows.Scan(ptrs...); err != nil {
			continue
		}
		m := map[string]any{}
		for i, col := range cols {
			m[col] = vals[i]
		}
		out = append(out, m)
	}
	return out
}

func queryRowMap(ctx context.Context, tx *sqlx.Tx, query string, args ...any) (map[string]any, error) {
	rows, err := tx.QueryxContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	if !rows.Next() {
		return nil, sql.ErrNoRows
	}
	cols, _ := rows.Columns()
	vals := make([]any, len(cols))
	ptrs := make([]any, len(cols))
	for i := range vals {
		ptrs[i] = &vals[i]
	}
	if err := rows.Scan(ptrs...); err != nil {
		return nil, err
	}
	m := map[string]any{}
	for i, col := range cols {
		m[col] = vals[i]
	}
	return m, nil
}

func mustMarshal(v any) []byte {
	b, _ := json.MarshalIndent(v, "", "  ")
	return b
}
