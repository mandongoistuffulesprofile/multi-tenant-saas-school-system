package audit

import (
	"database/sql"
	"encoding/json"
	"fmt"

	"github.com/gin-gonic/gin"
)

// Execer is the minimal handle needed to insert an audit row. *sqlx.Tx and
// *sqlx.DB (and the platform handler's queryer) satisfy it.
type Execer interface {
	Exec(query string, args ...interface{}) (sql.Result, error)
}

// TenantAction records a tenant-scoped audit event inside the request
// transaction, attributed to the signed-in user.
//
// It writes the canonical audit_events columns (user_id, table_name,
// record_id, new_values, ip_address, request_id) that the tenant audit log and
// the platform console read, so a school administrator and a platform operator
// see the same event.
//
// Writes are best-effort: the business change has already succeeded, so an
// audit failure is reported to stderr instead of failing the response. Values
// are not printed on failure because they may contain PII.
//
// exec is normally the request transaction (*sqlx.Tx), but any handle exposing
// sqlx's Exec signature works — platform onboarding writes through its
// tenant-scoped queryer when no transaction is in the context.
// TenantChange records a correction, keeping both the prior and the new values
// in audit_events.old_values / new_values.
//
// Use this instead of TenantAction when an existing record is edited: for
// anything marks, invoices or reports hang off, "what did it say before" is the
// question an auditor actually asks, and new_values alone cannot answer it.
//
// Like TenantAction the write is best-effort and inside the request
// transaction, so a correction is never committed without its audit row
// succeeding first (or failing loudly to stderr).
func TenantChange(exec Execer, c *gin.Context, action, tableName, recordID string, before, after map[string]any) {
	if exec == nil || c == nil {
		return
	}
	if before == nil {
		before = map[string]any{}
	}
	if after == nil {
		after = map[string]any{}
	}
	beforePayload, err := json.Marshal(before)
	if err != nil {
		beforePayload = []byte("{}")
	}
	afterPayload, err := json.Marshal(after)
	if err != nil {
		afterPayload = []byte("{}")
	}
	if _, err := exec.Exec(
		`INSERT INTO audit_events
		    (tenant_id, user_id, action, table_name, record_id, old_values, new_values, ip_address, request_id)
		 VALUES ($1, NULLIF($2, '')::uuid, $3, $4, NULLIF($5, '')::uuid, $6::jsonb, $7::jsonb,
		         NULLIF($8, '')::inet, NULLIF($9, ''))`,
		c.GetString("tenant_id"), c.GetString("user_id"), action, tableName, recordID,
		string(beforePayload), string(afterPayload), c.ClientIP(), c.GetString("request_id"),
	); err != nil {
		fmt.Printf("audit write failed (%s): %v\n", action, err)
	}
}

func TenantAction(exec Execer, c *gin.Context, action, tableName, recordID string, details map[string]any) {
	if exec == nil || c == nil {
		return
	}
	if details == nil {
		details = map[string]any{}
	}
	payload, err := json.Marshal(details)
	if err != nil {
		payload = []byte("{}")
	}
	if _, err := exec.Exec(
		`INSERT INTO audit_events
		    (tenant_id, user_id, action, table_name, record_id, new_values, ip_address, request_id)
		 VALUES ($1, NULLIF($2, '')::uuid, $3, $4, NULLIF($5, '')::uuid, $6::jsonb,
		         NULLIF($7, '')::inet, NULLIF($8, ''))`,
		c.GetString("tenant_id"), c.GetString("user_id"), action, tableName, recordID,
		string(payload), c.ClientIP(), c.GetString("request_id"),
	); err != nil {
		fmt.Printf("audit write failed (%s): %v\n", action, err)
	}
}
