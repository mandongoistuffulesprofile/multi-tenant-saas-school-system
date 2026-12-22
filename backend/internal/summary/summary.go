package summary

import (
	"database/sql"

	"github.com/jmoiron/sqlx"
)

// RefreshLearnerFeeBalance recomputes one learner's fee totals from invoices
// and upserts them into learner_fee_balance_summary. Call it inside the same
// transaction that changed an invoice or payment so the summary never drifts
// from the source rows.
func RefreshLearnerFeeBalance(tx *sqlx.Tx, tenantID, learnerID string) error {
	_, err := tx.Exec(`
		INSERT INTO learner_fee_balance_summary
			(tenant_id, learner_id, total_invoiced, total_paid, outstanding, invoice_count, updated_at)
		SELECT $1::varchar, $2::uuid,
			COALESCE(SUM(total_amount), 0),
			COALESCE(SUM(amount_paid), 0),
			COALESCE(SUM(amount_outstanding), 0),
			COUNT(*),
			now()
		FROM invoices
		WHERE tenant_id = $1::varchar AND learner_id = $2::uuid
		ON CONFLICT (tenant_id, learner_id) DO UPDATE SET
			total_invoiced = EXCLUDED.total_invoiced,
			total_paid = EXCLUDED.total_paid,
			outstanding = EXCLUDED.outstanding,
			invoice_count = EXCLUDED.invoice_count,
			updated_at = now()`,
		tenantID, learnerID)
	return err
}

// RefreshLearnerFeeBalances recomputes fee totals for every learner that has
// invoices in the tenant. Use it for bulk refreshes (for example after a
// migration or a backfill).
func RefreshLearnerFeeBalances(tx *sqlx.Tx, tenantID string) error {
	learners, err := tx.Query(`SELECT DISTINCT learner_id FROM invoices WHERE tenant_id = $1`, tenantID)
	if err != nil {
		return err
	}
	defer func() { _ = learners.Close() }()
	var ids []string
	for learners.Next() {
		var id string
		if err := learners.Scan(&id); err != nil {
			return err
		}
		ids = append(ids, id)
	}
	if err := learners.Err(); err != nil {
		return err
	}
	for _, id := range ids {
		if err := RefreshLearnerFeeBalance(tx, tenantID, id); err != nil {
			return err
		}
	}
	return nil
}

// RefreshClassRankings rebuilds the ranking summary for one report run from
// the published report_cards rows. Call it after a run is published.
func RefreshClassRankings(tx *sqlx.Tx, tenantID, runID string) error {
	if _, err := tx.Exec(
		`DELETE FROM class_ranking_summary WHERE tenant_id = $1 AND run_id = $2`,
		tenantID, runID); err != nil {
		return err
	}
	_, err := tx.Exec(`
		INSERT INTO class_ranking_summary
			(tenant_id, run_id, card_id, learner_id, grade_id, position,
			 total_score, max_score, percentage, published_at, updated_at)
		SELECT tenant_id, run_id, card_id, learner_id, grade_id,
			COALESCE(position, 0),
			COALESCE(total_score, 0),
			COALESCE(max_score, 0),
			COALESCE(percentage, 0),
			published_at,
			now()
		FROM report_cards
		WHERE tenant_id = $1 AND run_id = $2`,
		tenantID, runID)
	return err
}

var _ = sql.ErrNoRows