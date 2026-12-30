import { Link } from "react-router-dom";
import { ArrowRight, Smartphone, TriangleAlert, Wallet } from "lucide-react";
import { formatKES } from "../../utils/currency";

/**
 * The 7:30am briefing: three sentences that say where the money stands and
 * what needs a decision today, instead of asking the head teacher to read
 * four tiles and work it out.
 *
 * Everything here is derived from figures the dashboard already loaded
 * (`/finance/dashboard`, `/finance/arrears`, `/finance/mpesa/events`).
 * When there is nothing to derive from, it says so rather than showing a zero
 * that looks like a real result.
 */
export interface MorningBriefingProps {
  collected: number | string;
  outstanding: number | string;
  collectionRate: number;
  invoiceCount: number;
  unmatchedCount: number;
  unmatchedValue: number;
  learnerCount: number;
  overdueCount: number;
  oldestOverdueDays: number;
  loadingErrors: boolean;
}

export function MorningBriefing({
  collected,
  outstanding,
  collectionRate,
  invoiceCount,
  unmatchedCount,
  unmatchedValue,
  learnerCount,
  overdueCount,
  oldestOverdueDays,
  loadingErrors,
}: MorningBriefingProps) {
  if (loadingErrors) {
    // The page already shows a banner naming the failed panels; a briefing
    // built on partial figures would be worse than none.
    return null;
  }

  const billed = Number(collected) + Number(outstanding);

  if (invoiceCount === 0) {
    return (
      <section className="card p-5" aria-labelledby="briefing-heading">
        <h2 id="briefing-heading" className="text-heading">
          Morning briefing
        </h2>
        <p className="mt-1 text-body">
          No invoices have been issued yet, so there is no fee position to report. Balances appear
          here once the first invoice run has been posted.
        </p>
        <Link
          to="/finance/fee-structures"
          className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-brand-800 hover:underline"
        >
          Set up fee structures <ArrowRight className="h-4 w-4" />
        </Link>
      </section>
    );
  }

  const rateLabel = `${Math.round(collectionRate)}%`;
  const hasArrears = learnerCount > 0;

  return (
    <section className="card p-5" aria-labelledby="briefing-heading">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="briefing-heading" className="text-heading">
            Morning briefing
          </h2>
          <p className="mt-0.5 text-caption text-muted">
            Live totals from invoices and M-Pesa receipts. Nothing here is estimated.
          </p>
        </div>
        <span className="rounded-md border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 px-2.5 py-1 text-caption financial-data text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
          {formatKES(billed)} billed
        </span>
      </div>

      <div className="mt-4 grid gap-4 md:grid-cols-3">
        <div className="flex items-start gap-3">
          <Wallet className="mt-0.5 h-4 w-4 shrink-0 text-brand-800" aria-hidden="true" />
          <div>
            <p className="text-body font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">
              <span className="financial-data">{formatKES(Number(collected))}</span> collected
            </p>
            <p className="text-caption text-muted">
              {rateLabel} of what has been billed is in.
            </p>
          </div>
        </div>

        <div className="flex items-start gap-3">
          <TriangleAlert
            className={`mt-0.5 h-4 w-4 shrink-0 ${hasArrears ? "text-warning" : "text-slate-500 dark:text-slate-400"}`}
            aria-hidden="true"
          />
          <div>
            <p className="text-body font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">
              {hasArrears ? (
                <>
                  <span className="financial-data">{formatKES(Number(outstanding))}</span> outstanding
                </>
              ) : (
                "No fee balances outstanding"
              )}
            </p>
            <p className="text-caption text-muted">
              {hasArrears
                ? `${learnerCount} learner${learnerCount === 1 ? "" : "s"} in arrears${
                    overdueCount > 0
                      ? `; ${overdueCount} overdue by more than 30 days (oldest ${oldestOverdueDays} days)`
                      : ""
                  }.`
                : "Every invoice is fully paid."}
            </p>
          </div>
        </div>

        <div className="flex items-start gap-3">
          <Smartphone
            className={`mt-0.5 h-4 w-4 shrink-0 ${unmatchedCount > 0 ? "text-warning" : "text-slate-500 dark:text-slate-400"}`}
            aria-hidden="true"
          />
          <div>
            <p className="text-body font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">
              {unmatchedCount > 0
                ? `${unmatchedCount} receipt${unmatchedCount === 1 ? "" : "s"} to match`
                : "No unmatched receipts"}
            </p>
            <p className="text-caption text-muted">
              {unmatchedCount > 0
                ? `${formatKES(unmatchedValue)} waiting in reconciliation.`
                : "M-Pesa payments are matched to invoices."}
            </p>
          </div>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 border-t border-slate-200 dark:border-slate-700 dark:border-slate-600 pt-3">
        {unmatchedCount > 0 && (
          <Link
            to="/finance/reconciliation"
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-800 hover:underline"
          >
            Match unmatched receipts <ArrowRight className="h-4 w-4" />
          </Link>
        )}
        {hasArrears && (
          <Link
            to="/finance/invoices"
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-800 hover:underline"
          >
            Review fee balances <ArrowRight className="h-4 w-4" />
          </Link>
        )}
        <Link
          to="/finance/payments?action=record"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-800 hover:underline"
        >
          Record a payment <ArrowRight className="h-4 w-4" />
        </Link>
      </div>
    </section>
  );
}

export default MorningBriefing;
