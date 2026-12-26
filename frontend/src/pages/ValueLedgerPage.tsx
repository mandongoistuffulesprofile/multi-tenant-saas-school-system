import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import Skeleton from "../components/atoms/Skeleton";
import Button from "../components/atoms/Button";
import { ErrorBoundary } from "../components/organisms/ErrorBoundary";

/**
 * Value ledger: what the school owns and owes, in one place.
 * Revenue and expenses come from posted journal entries up to today, so the net
 * position is the school's actual surplus for the period rather than a cash
 * balance. Outstanding fees are open invoices and inventory value is remaining
 * stock at its recorded cost.
 */
type Metrics = {
  total_revenue: number;
  total_expenses: number;
  net_position: number;
  outstanding_fees: number;
  inventory_value: number;
  student_count: number;
};

type TrendPoint = {
  period: string; // YYYY-MM
  revenue: number;
  expenses: number;
  net: number;
  active_learners: number;
  sms_sent: number;
  payments_processed: number;
};

const monthLabel = (period: string) => {
  const [year, month] = period.split("-");
  const date = new Date(Number(year), Number(month) - 1, 1);
  return date.toLocaleDateString("en-KE", { month: "short", year: "2-digit" });
};

const RANGES = [3, 6, 12, 24] as const;

const compact = (value: number) =>
  Math.abs(value) >= 1000 ? `${Math.round(value / 1000)}k` : String(Math.round(value));

const money = (value: number | undefined) =>
  `KES ${Number(value || 0).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

type Series = { key: keyof TrendPoint; label: string; color: string };

function LineTrend({ points, series, format }: { points: TrendPoint[]; series: Series[]; format?: (value: number) => string }) {
  const width = 640;
  const height = 220;
  const pad = { top: 12, right: 12, bottom: 28, left: 48 };
  const values = points.flatMap((p) => series.map((s) => Number(p[s.key]) || 0));
  let min = Math.min(0, ...values);
  let max = Math.max(1, ...values);
  if (min === max) max = min + 1;
  const x = (i: number) => pad.left + (points.length <= 1 ? 0 : (i / (points.length - 1)) * (width - pad.left - pad.right));
  const y = (v: number) => pad.top + (1 - (v - min) / (max - min)) * (height - pad.top - pad.bottom);
  const fmt = format || compact;
  const labelEvery = Math.max(1, Math.ceil(points.length / 6));
  return (
    <div className="w-full overflow-x-auto">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-56 min-w-[480px]" role="img" aria-label={series.map((s) => s.label).join(", ")}>
        {[0, 0.5, 1].map((t) => {
          const value = min + (max - min) * t;
          return (
            <g key={t}>
              <line x1={pad.left} x2={width - pad.right} y1={y(value)} y2={y(value)} stroke="#e2e8f0" strokeDasharray="3 3" />
              <text x={pad.left - 6} y={y(value) + 4} textAnchor="end" fontSize="10" fill="#64748b">{fmt(value)}</text>
            </g>
          );
        })}
        {points.map((p, i) =>
          i % labelEvery === 0 || i === points.length - 1 ? (
            <text key={p.period} x={x(i)} y={height - 8} textAnchor="middle" fontSize="10" fill="#64748b">{monthLabel(p.period)}</text>
          ) : null,
        )}
        {series.map((s) => (
          <polyline
            key={s.key}
            fill="none"
            stroke={s.color}
            strokeWidth="2"
            points={points.map((p, i) => `${x(i)},${y(Number(p[s.key]) || 0)}`).join(" ")}
          />
        ))}
        {series.map((s) =>
          points.map((p, i) => (
            <circle key={`${s.key}-${p.period}`} cx={x(i)} cy={y(Number(p[s.key]) || 0)} r="3" fill={s.color}>
              <title>{`${monthLabel(p.period)} ${s.label}: ${fmt(Number(p[s.key]) || 0)}`}</title>
            </circle>
          )),
        )}
      </svg>
      <div className="flex flex-wrap gap-4 justify-center text-xs text-gray-600 mt-1">
        {series.map((s) => (
          <span key={s.key} className="inline-flex items-center gap-1.5">
            <span className="inline-block w-3 h-0.5" style={{ backgroundColor: s.color }} />
            {s.label}
          </span>
        ))}
      </div>
    </div>
  );
}

export default function ValueLedgerPage() {
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [trend, setTrend] = useState<TrendPoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [months, setMonths] = useState<number>(12);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    api
      .get("/value-ledger/metrics")
      .then((res) => setMetrics(res.data))
      .catch((err) => {
        // A visible failure is better than a confident 0.
        setError(err?.response?.data?.message || "Could not load the value ledger");
      })
      .finally(() => setLoading(false));
  }, []);

  // The trend is fetched separately so changing the range redraws the chart
  // without reloading the totals or flashing the whole page.
  const loadTrend = useCallback((range: number) => {
    api
      .get("/value-ledger/trend", { params: { months: range } })
      .then((res) => setTrend(Array.isArray(res.data?.points) ? res.data.points : []))
      .catch(() => setTrend([]));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    loadTrend(months);
  }, [loadTrend, months]);

  const refresh = useCallback(() => {
    load();
    loadTrend(months);
  }, [load, loadTrend, months]);

  const surplus = Number(metrics?.net_position || 0) >= 0;
  const hasHistory = trend.some((p) => Number(p.revenue) !== 0 || Number(p.expenses) !== 0);
  const hasUsage = trend.some(
    (p) => Number(p.sms_sent) !== 0 || Number(p.payments_processed) !== 0 || Number(p.active_learners) !== 0,
  );
  const currentLearners = [...trend].reverse().find((p) => Number(p.active_learners) !== 0)?.active_learners ?? 0;

  const cards: { label: string; value: string; hint: string; tone?: string }[] = [
    { label: "Revenue", value: money(metrics?.total_revenue), hint: "Credits posted to the ledger up to today" },
    { label: "Expenses", value: money(metrics?.total_expenses), hint: "Debits posted to the ledger up to today" },
    {
      label: "Net position",
      value: money(metrics?.net_position),
      hint: surplus ? "Surplus for the period" : "Deficit for the period",
      tone: surplus ? "text-green-700" : "text-kenyan-red",
    },
    { label: "Outstanding fees", value: money(metrics?.outstanding_fees), hint: "Open balances on unpaid invoices" },
    { label: "Inventory value", value: money(metrics?.inventory_value), hint: "Remaining stock at its recorded unit cost" },
    { label: "Active learners", value: Number(metrics?.student_count || 0).toLocaleString("en-KE"), hint: "Learners currently on the roll" },
  ];

  return (
    <ErrorBoundary>
      <div className="min-h-screen bg-gray-50 p-4">
        <div className="max-w-6xl mx-auto">
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-heading">Value Ledger</h2>
            <Button variant="secondary" size="sm" onClick={refresh} disabled={loading}>
              Refresh
            </Button>
          </div>
          <p className="text-sm text-gray-500 mb-6">
            What the school has earned, spent and is still owed. Figures cover this school only
            and are taken from posted entries up to today.
          </p>

          {loading && <Skeleton rows={3} columns={3} />}

          {!loading && error && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-4">
              <p className="text-sm font-medium text-kenyan-red">{error}</p>
              <p className="text-xs text-gray-600 mt-1">
                The ledger could not be read. Nothing is shown rather than showing zeros.
              </p>
              <div className="mt-3">
                <Button variant="secondary" size="sm" onClick={refresh}>
                  Try again
                </Button>
              </div>
            </div>
          )}

          {!loading && !error && metrics && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {cards.map((card) => (
                  <div key={card.label} className="bg-white rounded-lg border border-gray-200 p-5">
                    <p className="text-xs uppercase tracking-wide text-gray-500">{card.label}</p>
                    <p className={`mt-2 text-2xl font-semibold ${card.tone || "text-gray-900"}`}>{card.value}</p>
                    <p className="mt-1 text-xs text-gray-500">{card.hint}</p>
                  </div>
                ))}
              </div>

              <section className="mt-8 bg-white rounded-lg border border-gray-200 p-5">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                  <div>
                    <h3 className="text-sm font-semibold text-gray-900">Monthly trend</h3>
                    <span className="text-xs text-gray-500">Posted entries, last {months} months</span>
                  </div>
                  <div className="flex gap-1" role="group" aria-label="Trend range">
                    {RANGES.map((range) => (
                      <button
                        key={range}
                        type="button"
                        onClick={() => setMonths(range)}
                        aria-pressed={months === range}
                        className={`px-2.5 py-1 text-xs rounded-md border transition-colors ${
                          months === range
                            ? "bg-gray-900 text-white border-gray-900"
                            : "bg-white text-gray-700 border-gray-300 hover:bg-gray-50"
                        }`}
                      >
                        {range}m
                      </button>
                    ))}
                  </div>
                </div>
                {hasHistory ? (
                  <LineTrend
                    points={trend}
                    format={(v) => money(v)}
                    series={[
                      { key: "revenue", label: "Revenue", color: "#2563eb" },
                      { key: "expenses", label: "Expenses", color: "#d97706" },
                      { key: "net", label: "Net", color: "#15803d" },
                    ]}
                  />
                ) : (
                  <p className="text-sm text-gray-500">
                    No posted ledger entries in the last {months} months yet, so there is no trend to draw.
                  </p>
                )}
                <p className="mt-3 text-xs text-gray-500">
                  Paid and void invoices are excluded from outstanding fees, and prepayments are not netted off.
                </p>
              </section>

              <section className="mt-4 bg-white rounded-lg border border-gray-200 p-5">
                <div className="mb-4">
                  <h3 className="text-sm font-semibold text-gray-900">
                    Monthly activity{currentLearners ? ` — ${currentLearners.toLocaleString("en-KE")} learners on the roll` : ""}
                  </h3>
                  <span className="text-xs text-gray-500">SMS sent and completed payments, last {months} months</span>
                </div>
                {hasUsage ? (
                  <LineTrend
                    points={trend}
                    format={(v) => String(Math.round(v))}
                    series={[
                      { key: "sms_sent", label: "SMS sent", color: "#7c3aed" },
                      { key: "payments_processed", label: "Payments", color: "#0891b2" },
                    ]}
                  />
                ) : (
                  <p className="text-sm text-gray-500">
                    No monthly usage snapshot covers these months yet. The snapshot runs daily and writes once per month.
                  </p>
                )}
              </section>
            </>
          )}
        </div>
      </div>
    </ErrorBoundary>
  );
}
