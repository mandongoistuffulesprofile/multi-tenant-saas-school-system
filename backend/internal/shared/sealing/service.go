package sealing

import (
	"context"
	"errors"
)

// ErrDocumentRevoked is returned by GetOrSealPDF when the requested document
// has already been revoked and must not be re-issued or re-streamed.
var ErrDocumentRevoked = errors.New("document has been revoked and cannot be issued")

// GetOrSealPDF is the lazy + background singleflight seal entry point. It
// streams an already-sealed PDF when one exists, seals an
// APPROVED_UNRENDERED document exactly once under a per-document singleflight
// key, and rejects revoked documents before any sealing or storage work.
//
// The doc argument carries the current issued_documents row so this helper can
// make the revoked/already-sealed decisions without a second fetch inside the
// singleflight group.
func GetOrSealPDF(ctx context.Context, tenantID, docID string, doc DocRecord, store ObjectStore, composer PDFComposer, singleflight singleflightGroup) ([]byte, error) {
	if doc.Status == "REVOKED" {
		return nil, ErrDocumentRevoked
	}

	if doc.Status == "SEALED" && doc.SealedPDFR2Key != "" {
		return store.GetBytes(ctx, doc.SealedPDFR2Key)
	}

	key := "seal:" + tenantID + ":" + docID
	res, err, _ := singleflight.Do(key, func() (any, error) {
		 latest, err := store.GetDocumentForSeal(ctx, docID)
		if err != nil {
			return nil, err
		}
		if latest.Status == "SEALED" && latest.SealedPDFR2Key != "" {
			return store.GetBytes(ctx, latest.SealedPDFR2Key)
		}

		primarySig, err := store.GetBytes(ctx, latest.PrimarySignatureR2Key)
		if err != nil {
			return nil, err
		}

		var secondarySig []byte
		if latest.SecondarySignatureR2Key != "" {
			secondarySig, err = store.GetBytes(ctx, latest.SecondarySignatureR2Key)
			if err != nil {
				return nil, err
			}
		}

		pdfBytes, err := composer.Compose(ctx, latest, primarySig, secondarySig)
		if err != nil {
			return nil, err
		}

		// IssuedAt is the raw RFC3339 timestamp from issued_documents; take its
		// year for the storage prefix without re-parsing (it may be zero-valued).
		year := "unknown"
		if len(latest.IssuedAt) >= 4 {
			year = latest.IssuedAt[:4]
		}
		r2Key := "tenants/" + tenantID + "/sealed/" + year + "/" + docID + ".pdf"
		if err := store.PutBytes(ctx, r2Key, "application/pdf", pdfBytes); err != nil {
			return nil, err
		}

		if err := store.MarkDocumentSealed(ctx, docID, r2Key); err != nil {
			return nil, err
		}
		return pdfBytes, nil
	})
	if err != nil {
		return nil, err
	}
	return res.([]byte), nil
}

// DocRecord is a minimal issued_documents row shape used by the sealing helper.
// It is intentionally small and only carries the fields the seal orchestrator
// needs to decide whether to fetch, seal, or reject a document.
type DocRecord struct {
	ID                     string
	TenantID               string
	Status                 string
	HumanRefCode           string
	QRVerifyToken          string
	GatePINCode            string
	DocumentType           string
	AdmissionNo            string
	PrimarySignatoryName   string
	PrimaryOfficeTitle     string
	PrimarySignatureR2Key  string
	SecondarySignatoryName string
	SecondarySignatureR2Key string
	FrozenSnapshot         []byte
	IssuedAt               string
	SealedPDFR2Key         string
}

// ObjectStore abstracts private R2/S3 blob access for signatory assets and
// sealed PDFs. It never exposes public or presigned URLs.
type ObjectStore interface {
	GetBytes(ctx context.Context, key string) ([]byte, error)
	PutBytes(ctx context.Context, key, contentType string, data []byte) error
	GetDocumentForSeal(ctx context.Context, docID string) (DocRecord, error)
	MarkDocumentSealed(ctx context.Context, docID, r2Key string) error
}

// PDFComposer renders a sealed PDF from a frozen document snapshot and the
// signatory PNG bytes.
type PDFComposer interface {
	Compose(ctx context.Context, doc DocRecord, primarySig, secondarySig []byte) ([]byte, error)
}

// singleflightGroup is a thin adapter over the app's singleflight usage so the
// sealing helper does not need to import the concrete singleflight package.
type singleflightGroup interface {
	Do(key string, fn func() (any, error)) (any, error, bool)
}
