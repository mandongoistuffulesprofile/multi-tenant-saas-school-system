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

// buildTenantExport produces a JSON dump of a tenant's school profile, setup
// data and learner/guardian records. It is used by both the synchronous export
// endpoint and the asynchronous export job runner.
func (h *Handler) buildTenantExport(ctx context.Context, tenantID string) ([]byte, error) {
	tx, err := h.service.database.DB.BeginTxx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `SELECT set_config('app.current_tenant_id', $1, true)`, tenantID); err != nil {
		return nil, err
	}
	if _, err := tx.ExecContext(ctx, `SELECT set_config('app.current_user_role', 'SAAS_ADMIN', true)`); err != nil {
		return nil, err
	}

	dump := map[string]any{"tenant_id": tenantID}

	var school map[string]any
	if row, err := queryRowMap(ctx, tx, `SELECT * FROM schools WHERE tenant_id = $1`, tenantID); err == nil {
		school = row
	}
	dump["school"] = school

	dump["academic_years"] = queryRows(ctx, tx, `SELECT * FROM academic_years WHERE tenant_id = $1 ORDER BY year_label`, tenantID)
	dump["terms"] = queryRows(ctx, tx, `SELECT t.* FROM terms t WHERE t.tenant_id = $1 ORDER BY t.term_number`, tenantID)
	dump["streams"] = queryRows(ctx, tx, `SELECT * FROM streams WHERE tenant_id = $1 ORDER BY stream_name`, tenantID)
	dump["class_groups"] = queryRows(ctx, tx, `SELECT * FROM class_groups WHERE tenant_id = $1`, tenantID)
	dump["fee_categories"] = queryRows(ctx, tx, `SELECT * FROM fee_categories WHERE tenant_id = $1 ORDER BY code`, tenantID)
	dump["fee_structures"] = queryRows(ctx, tx, `SELECT * FROM fee_structures WHERE tenant_id = $1`, tenantID)
	channels := queryRows(ctx, tx, `SELECT * FROM school_payment_channels WHERE tenant_id = $1`, tenantID)
	for _, ch := range channels {
		delete(ch, "channel_token")
	}
	dump["payment_channels"] = channels

	dump["learners"] = queryRows(ctx, tx, `SELECT * FROM learners WHERE tenant_id = $1 ORDER BY admission_number`, tenantID)
	dump["guardians"] = queryRows(ctx, tx, `SELECT * FROM guardians WHERE tenant_id = $1`, tenantID)

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return mustMarshal(dump), nil
}

// ExportTenant produces a JSON dump synchronously and returns it as a download.
func (h *Handler) ExportTenant(c *gin.Context) {
	tenantID := c.Param("id")
	var exists bool
	if err := h.q(c).QueryRow(`SELECT EXISTS(SELECT 1 FROM schools WHERE tenant_id = $1)`, tenantID).Scan(&exists); err != nil {
		validation.DBError(c, err)
		return
	}
	if !exists {
		validation.NotFound(c, "Tenant not found")
		return
	}
	data, err := h.buildTenantExport(c.Request.Context(), tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.Header("Content-Disposition", "attachment; filename=\"tenant-"+tenantID+".json\"")
	c.Data(http.StatusOK, "application/json", data)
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
