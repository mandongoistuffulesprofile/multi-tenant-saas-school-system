import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { fetchPublicSealedDocument, PublicSealedDocument } from "../../lib/api";

export function PublicSealedDocument() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") ?? searchParams.get("t") ?? "";
  const [document, setDocument] = useState<PublicSealedDocument | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!token) {
      setDocument(null);
      return;
    }
    setLoading(true);
    fetchPublicSealedDocument(token).then((result) => {
      setDocument(result);
      setLoading(false);
    });
  }, [token]);

  if (!token) {
    return (
      <div className="public-sealed-document">
        <p>No document verification token was provided.</p>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="public-sealed-document">
        <p>Verifying document…</p>
      </div>
    );
  }

  if (document === null || document.kind === "not_found") {
    return (
      <div className="public-sealed-document">
        <p>This document could not be verified.</p>
        <p className="muted">It may not exist, or it may not be publicly verifiable yet.</p>
      </div>
    );
  }

  if (document.kind === "revoked") {
    return (
      <div className="public-sealed-document revoked">
        <h2>This document has been revoked</h2>
        <p>This document is no longer valid.</p>
        {document.data.revoked_at ? (
          <p>Revoked at: {document.data.revoked_at}</p>
        ) : null}
        {document.data.revocation_reason ? (
          <p>Reason: {document.data.revocation_reason}</p>
        ) : null}
      </div>
    );
  }

  return (
    <div className="public-sealed-document verified">
      <h2>Document verified</h2>
      <dl className="public-sealed-document__facts">
        <dt>Reference</dt>
        <dd>{document.human_ref_code}</dd>
        <dt>Document type</dt>
        <dd>{document.doc_type}</dd>
        <dt>Status</dt>
        <dd>{document.status}</dd>
        {document.sealed_at ? (
          <>
            <dt>Sealed at</dt>
            <dd>{document.sealed_at}</dd>
          </>
        ) : null}
      </dl>
      <p className="muted">
        This is a public verification summary. It does not include learner
        personal details or the original signatory image.
      </p>
    </div>
  );
}
