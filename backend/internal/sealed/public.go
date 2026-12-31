package sealed

import (
	"context"
	"database/sql"
	"errors"
	"encoding/json"
	"fmt"
	"net/http"

	"github.com/gin-gonic/gin"
)

// PublicDocument is the only shape returned by the public verification route.
// It is deliberately zero PII and contains no signatory or PDF storage keys.
type PublicDocument struct {
	DocID           string `json:"doc_id"`
	TenantID        string `json:"tenant_id"`
	DocumentType    string `json:"doc_type"`
	HumanRefCode    string `json:"human_ref_code"`
	Status          string `json:"status"`
	SealedAt        string `json:"sealed_at,omitempty"`
	RevokedAt       string `json:"revoked_at,omitempty"`
	RevocationReason string `json:"revocation_reason,omitempty"`
}

// Service provides the public verification read path.
type Service struct {
	db *sql.DB
}

// NewService creates a public verification service bound to the app database.
func NewService(db *sql.DB) *Service {
	return &Service{db: db}
}

// VerifyDocument looks up a sealed document by its QR verification token.
// It returns the public document when the token is known and the document is
// publicly verifiable, a RevokedDocumentError when the document has been
// revoked, and a non-nil error for database or malformed-token failures.
func (s *Service) VerifyDocument(ctx context.Context, token string) (*PublicDocument, error) {
	if token == "" {
		return nil, fmt.Errorf("verify_public_document: token missing")
	}

	row := s.db.QueryRowContext(ctx, `
		SELECT
			doc_id,
			tenant_id,
			doc_type,
			human_ref_code,
			status,
			COALESCE(to_char(sealed_at, 'YYYY-MM-DD"T"HH24:MI:SSZ'), ''),
			COALESCE(to_char(revoked_at, 'YYYY-MM-DD"T"HH24:MI:SSZ'), ''),
			revocation_reason
		FROM public.verify_public_document($1)
	`, token)

	var doc PublicDocument
	var sealedAt, revokedAt sql.NullString

	err := row.Scan(
		&doc.DocID,
		&doc.TenantID,
		&doc.DocumentType,
		&doc.HumanRefCode,
		&doc.Status,
		&sealedAt,
		&revokedAt,
		&doc.RevocationReason,
	)
	if err != nil {
		if err == sql.ErrNoRows {
			return nil, nil
		}
		return nil, fmt.Errorf("verify_public_document: query failed: %w", err)
	}

	if sealedAt.Valid {
		doc.SealedAt = sealedAt.String
	}
	if revokedAt.Valid {
		doc.RevokedAt = revokedAt.String
	}

	if doc.Status == "REVOKED" {
		return &doc, &RevokedDocumentError{Doc: &doc}
	}

	return &doc, nil
}

// RevokedDocumentError indicates the requested document has been revoked and must
// be represented as 410 Gone by the HTTP layer.
type RevokedDocumentError struct {
	Doc *PublicDocument
}

func (e *RevokedDocumentError) Error() string {
	b, _ := json.Marshal(e.Doc)
	return fmt.Sprintf("document revoked: %s", string(b))
}

// Handler handles the public document verification route.
type Handler struct {
	service *Service
}

// NewHandler creates a public verification handler.
func NewHandler(service *Service) *Handler {
	return &Handler{service: service}
}

// VerifyDocument is the GET /v/:token entrypoint.
func (h *Handler) VerifyDocument(c *gin.Context) {
	token := c.Param("token")
	if token == "" {
		c.JSON(http.StatusBadRequest, gin.H{
			"code":    "INVALID_REQUEST",
			"message": "Missing document verification token",
		})
		return
	}

	doc, err := h.service.VerifyDocument(c.Request.Context(), token)
	var revoked *RevokedDocumentError
	if errors.As(err, &revoked) {
		c.JSON(http.StatusGone, gin.H{
			"code":             "DOCUMENT_REVOKED",
			"message":          "This document has been revoked and is no longer valid",
			"doc_id":          revoked.Doc.DocID,
			"status":          revoked.Doc.Status,
			"revoked_at":      revoked.Doc.RevokedAt,
			"revocation_reason": revoked.Doc.RevocationReason,
		})
		return
	}
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"code":    "VERIFICATION_ERROR",
			"message": "Failed to verify document",
		})
		return
	}

	if doc == nil {
		c.JSON(http.StatusNotFound, gin.H{
			"code":    "DOCUMENT_NOT_FOUND",
			"message": "Document not found or not yet publicly verifiable",
		})
		return
	}

	c.Header("Cache-Control", "public, max-age=30, s-maxage=30")
	c.JSON(http.StatusOK, gin.H{
		"doc_id":            doc.DocID,
		"tenant_id":        doc.TenantID,
		"doc_type":         doc.DocumentType,
		"human_ref_code":   doc.HumanRefCode,
		"status":           doc.Status,
		"sealed_at":        doc.SealedAt,
		"revoked_at":       doc.RevokedAt,
		"revocation_reason": doc.RevocationReason,
	})
}
