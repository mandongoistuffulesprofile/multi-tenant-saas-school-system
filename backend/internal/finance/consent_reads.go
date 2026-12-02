package finance

import (
    "errors"
    "net/http"

    "github.com/gin-gonic/gin"
    "github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/middleware"
)

// ListConsentReceiptsForLearner returns the consent notices and consent
// records that the caller is authorized to see for one learner.
//
// This is the consented-read pattern for downstream modules such as sealing,
// ODPC erasure, and parent-facing exports. It must be authorized by the
// caller's role before it is called; it does not re-implement authorization.
func (h *Handler) ListConsentReceiptsForLearner(c *gin.Context) {
    learnerID := c.Param("learner_id")
    tenantID := c.GetString("tenant_id")

    tx := middleware.TxFromGin(c)
    if tx == nil {
        c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
        return
    }

    rows, err := tx.Query(
        `SELECT cr.consent_record_id, cr.notice_id, cn.title, cr.granted_by, cr.granted_at, cr.revoked_at, cr.scope
         FROM consent_records cr
         JOIN consent_notices cn ON cn.notice_id = cr.notice_id
         WHERE cr.tenant_id = $1 AND cr.learner_id = $2
         ORDER BY cn.title, cr.granted_at DESC`,
        tenantID, learnerID,
    )
    if err != nil {
        c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "failed to read consent records"})
        return
    }
    defer rows.Close()

    type receipt struct {
        ConsentRecordID string `json:"consent_record_id"`
        NoticeID        string `json:"notice_id"`
        Title           string `json:"title"`
        GrantedBy       string `json:"granted_by"`
        GrantedAt       string `json:"granted_at"`
        RevokedAt       string `json:"revoked_at,omitempty"`
        Scope           string `json:"scope"`
    }
    out := make([]receipt, 0)
    for rows.Next() {
        var r receipt
        if err := rows.Scan(&r.ConsentRecordID, &r.NoticeID, &r.Title, &r.GrantedBy, &r.GrantedAt, &r.RevokedAt, &r.Scope); err != nil {
            c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "failed to scan consent records"})
            return
        }
        out = append(out, r)
    }
    if err := rows.Err(); err != nil {
        c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "failed to read consent records"})
        return
    }

    c.JSON(http.StatusOK, gin.H{"learner_id": learnerID, "consent_receipts": out})
}

// GetFinanceExposureSummary returns the financial values a consented caller is
// allowed to see for one learner. It is used by sealed documents, parent-facing
// pages, and any downstream module that needs a money summary without loading
// the full statement.
//
// This endpoint requires the financial exposure session flag to be set by the
// caller's authorization path. It does not grant that authorization itself.
func (h *Handler) GetFinanceExposureSummary(c *gin.Context) {
    learnerID := c.Param("learner_id")
    tenantID := c.GetString("tenant_id")

    if !middleware.HasFinancialExposure(c) {
        c.JSON(http.StatusForbidden, gin.H{"code": "FORBIDDEN", "message": "financial exposure is not authorized for this request"})
        return
    }

    tx := middleware.TxFromGin(c)
    if tx == nil {
        c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
        return
    }

    var totalAmount, amountPaid, amountOutstanding string
    err := tx.QueryRow(
        `SELECT COALESCE(SUM(total_amount)::text, '0'), COALESCE(SUM(amount_paid)::text, '0'), COALESCE(SUM(amount_outstanding)::text, '0')
         FROM invoices WHERE tenant_id = $1 AND learner_id = $2`,
        tenantID, learnerID,
    ).Scan(&totalAmount, &amountPaid, &amountOutstanding)
    if err != nil {
        c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "failed to read finance exposure summary"})
        return
    }

    c.JSON(http.StatusOK, gin.H{
        "learner_id":         learnerID,
        "total_amount":       totalAmount,
        "amount_paid":        amountPaid,
        "amount_outstanding": amountOutstanding,
    })
}

// ResolveSuspensePayment returns an unallocated inbound payment for review by a
// consent-authorized finance caller. It is intentionally narrow: it does not
// allocate money, it only returns the inbox row and any suggested learners the
// reconciliation engine already attached.
//
// This endpoint will be wired once the payment inbox and vote-head tables exist.
// For now it is a route stub that validates the mount point and the consented
// path.
func (h *Handler) ResolveSuspensePayment(c *gin.Context) {
    tenantID := c.GetString("tenant_id")
    invoiceID := c.Param("id")

    if !middleware.HasFinancialExposure(c) {
        c.JSON(http.StatusForbidden, gin.H{"code": "FORBIDDEN", "message": "financial exposure is not authorized for this request"})
        return
    }

    tx := middleware.TxFromGin(c)
    if tx == nil {
        c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
        return
    }

    c.JSON(http.StatusOK, gin.H{
        "tenant_id": tenantID,
        "stub":      "ResolveSuspensePayment is not yet backed by the payment inbox schema",
        "path":     invoiceID,
    })
}

// Errors surfaced by the consented read path.

var (
    ErrLearnerNotConsented = errors.New("learner consent is not authorized for this request")
)
