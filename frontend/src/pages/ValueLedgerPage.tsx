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
      <div className="flex flex-wrap gap-4 justify-center text-xs text-gray-600 dark:text-slate-300 mt-1">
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
  const [ledgerTab, setLedgerTab] = useState<"accounts" | "journal" | "trial">("accounts");
  const [ledgerAccounts, setLedgerAccounts] = useState<any[]>([]);
  const [journalEntries, setJournalEntries] = useState<any[]>([]);
  const [trialBalance, setTrialBalance] = useState<any | null>(null);
  const [ledgerVerify, setLedgerVerify] = useState<any | null>(null);
  const [ledgerError, setLedgerError] = useState<string | null>(null);
  const [newAccount, setNewAccount] = useState({ code: "", name: "", type: "ASSET" });
  const [savingAccount, setSavingAccount] = useState(false);
  const [adjustment, setAdjustment] = useState({
    entry_date: new Date().toISOString().slice(0, 10),
    memo: "",
    debit_account: "1000",
    credit_account: "5900",
    amount: "",
  });
  const [postingAdjustment, setPostingAdjustment] = useState(false);

  const loadLedger = useCallback(() => {
    setLedgerError(null);
    Promise.all([
      api.get("/finance/ledger/accounts"),
      api.get("/finance/ledger/journal", { params: { limit: 50 } }),
      api.get("/finance/ledger/trial-balance"),
      api.get("/finance/ledger/verify"),
    ])
      .then(([accountsRes, journalRes, trialRes, verifyRes]) => {
        setLedgerAccounts(Array.isArray(accountsRes.data) ? accountsRes.data : []);
        setJournalEntries(Array.isArray(journalRes.data) ? journalRes.data : []);
        setTrialBalance(trialRes.data || null);
        setLedgerVerify(verifyRes.data || null);
      })
      .catch(() => {
        setLedgerError("Could not load the chart of accounts and journal.");
      });
  }, []);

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

  useEffect(() => {
    loadLedger();
  }, [loadLedger]);

  const refresh = useCallback(() => {
    load();
    loadTrend(months);
    loadLedger();
  }, [load, loadTrend, loadLedger, months]);

  const createAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAccount.code.trim() || !newAccount.name.trim()) return;
    setSavingAccount(true);
    try {
      await api.post("/finance/ledger/accounts", newAccount);
      setNewAccount({ code: "", name: "", type: "ASSET" });
      loadLedger();
    } catch (err: any) {
      setLedgerError(err?.response?.data?.message || "Could not add the account.");
    } finally {
      setSavingAccount(false);
    }
  };

  const postAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = parseFloat(adjustment.amount);
    if (!adjustment.memo.trim() || !Number.isFinite(amount) || amount <= 0) {
      setLedgerError("Enter a memo and an amount greater than zero.");
      return;
    }
    if (adjustment.debit_account === adjustment.credit_account) {
      setLedgerError("Debit and credit must use different accounts.");
      return;
    }
    setPostingAdjustment(true);
    try {
      await api.post("/finance/ledger/journal", {
        entry_date: adjustment.entry_date || undefined,
        memo: adjustment.memo.trim(),
        lines: [
          { account_code: adjustment.debit_account, debit: amount },
          { account_code: adjustment.credit_account, credit: amount },
        ],
      });
      setAdjustment({ ...adjustment, memo: "", amount: "" });
      setLedgerTab("journal");
      refresh();
    } catch (err: any) {
      setLedgerError(err?.response?.data?.message || "Could not post the journal entry.");
    } finally {
      setPostingAdjustment(false);
    }
  };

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
      tone: surplus ? "text-success" : "text-danger",
    },
    { label: "Outstanding fees", value: money(metrics?.outstanding_fees), hint: "Open balances on unpaid invoices" },
    { label: "Inventory value", value: money(metrics?.inventory_value), hint: "Remaining stock at its recorded unit cost" },
    { label: "Active learners", value: Number(metrics?.student_count || 0).toLocaleString("en-KE"), hint: "Learners currently on the roll" },
  ];

  return (
    <ErrorBoundary>
      <div className="min-h-screen bg-slate-50 dark:bg-slate-900 p-4">
        <div className="max-w-6xl mx-auto">
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-heading">Value Ledger</h2>
            <Button variant="secondary" size="sm" onClick={refresh} disabled={loading}>
              Refresh
            </Button>
          </div>
          <p className="text-sm text-slate-500 dark:text-slate-400 mb-6">
            What the school has earned, spent and is still owed. Figures cover this school only
            and are taken from posted entries up to today.
          </p>

          {loading && <Skeleton rows={3} columns={3} />}

          {!loading && error && (
            <div className="rounded-lg border border-danger/25 bg-danger-50 p-4">
              <p className="text-sm font-medium text-danger">{error}</p>
              <p className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mt-1">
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
                  <div key={card.label} className="bg-white dark:bg-slate-800 rounded-lg border border-gray-200 dark:border-slate-700 p-5">
                    <p className="text-xs uppercase tracking-wide text-gray-500 dark:text-slate-400">{card.label}</p>
                    <p className={`mt-2 text-2xl font-semibold ${card.tone || "text-gray-900 dark:text-slate-100"}`}>{card.value}</p>
                    <p className="mt-1 text-xs text-gray-500 dark:text-slate-400">{card.hint}</p>
                  </div>
                ))}
              </div>

              <section className="mt-8 bg-white dark:bg-slate-800 rounded-lg border border-gray-200 dark:border-slate-700 p-5">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <div>
                    <h3 className="text-sm font-semibold text-gray-900 dark:text-slate-100">Chart of accounts and journal</h3>
                    <span className="text-xs text-gray-500 dark:text-slate-400">
                      Accounts, automatic double-entry postings and the school trial balance.
                    </span>
                  </div>
                  {ledgerVerify && (
                    <span
                      className={`text-xs font-medium px-2.5 py-1 rounded-full ${
                        ledgerVerify.valid ? "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300" : "bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300"
                      }`}
                    >
                      {ledgerVerify.valid
                        ? `Ledger balanced · ${ledgerVerify.entries} entries`
                        : `Check ledger · ${ledgerVerify.unbalanced_entries} unbalanced, ${ledgerVerify.orphan_lines} orphan lines`}
                    </span>
                  )}
                </div>
                {ledgerError && (
                  <div className="mb-3 rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-900 dark:text-amber-300">
                    {ledgerError}
                  </div>
                )}
                <div className="flex gap-1 mb-4" role="tablist" aria-label="Ledger views">
                  {([
                    ["accounts", "Chart of accounts"],
                    ["journal", "Journal"],
                    ["trial", "Trial balance"],
                  ] as const).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      role="tab"
                      aria-selected={ledgerTab === key}
                      onClick={() => setLedgerTab(key)}
                      className={`px-3 py-1.5 text-xs rounded-md border ${
                        ledgerTab === key
                          ? "bg-gray-900 dark:bg-slate-950 text-white border-gray-900"
                          : "bg-white dark:bg-slate-800 text-gray-700 dark:text-slate-200 border-gray-300 dark:border-slate-700 hover:bg-gray-50 dark:bg-slate-900"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {ledgerTab === "accounts" && (
                  <>
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b border-gray-200 dark:border-slate-700 text-left text-xs uppercase text-gray-500 dark:text-slate-400">
                            <th className="py-2 pr-3">Code</th>
                            <th className="py-2 pr-3">Account</th>
                            <th className="py-2 pr-3">Type</th>
                            <th className="py-2 text-right">Debit − credit</th>
                          </tr>
                        </thead>
                        <tbody>
                          {ledgerAccounts.map((a) => (
                            <tr key={a.id} className="border-b border-gray-100 dark:border-slate-700">
                              <td className="py-1.5 pr-3 font-mono text-xs">{a.code}</td>
                              <td className="py-1.5 pr-3">{a.name}</td>
                              <td className="py-1.5 pr-3 text-xs text-gray-500 dark:text-slate-400">{a.type}</td>
                              <td className="py-1.5 text-right tabular-nums">{money(Number(a.balance || 0))}</td>
                            </tr>
                          ))}
                          {ledgerAccounts.length === 0 && (
                            <tr><td colSpan={4} className="py-4 text-sm text-gray-500 dark:text-slate-400">No accounts yet.</td></tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                    <form onSubmit={createAccount} className="mt-4 flex flex-wrap items-end gap-2 border-t border-gray-100 dark:border-slate-700 pt-4">
                      <label className="text-xs text-gray-600 dark:text-slate-300 space-y-1">
                        <span>Code</span>
                        <input
                          className="input-field w-28"
                          value={newAccount.code}
                          onChange={(e) => setNewAccount({ ...newAccount, code: e.target.value })}
                          placeholder="e.g. 4910"
                          required
                        />
                      </label>
                      <label className="text-xs text-gray-600 dark:text-slate-300 space-y-1 flex-1 min-w-[180px]">
                        <span>Account name</span>
                        <input
                          className="input-field w-full"
                          value={newAccount.name}
                          onChange={(e) => setNewAccount({ ...newAccount, name: e.target.value })}
                          placeholder="e.g. Alumni donations"
                          required
                        />
                      </label>
                      <label className="text-xs text-gray-600 dark:text-slate-300 space-y-1">
                        <span>Type</span>
                        <select
                          className="input-field"
                          value={newAccount.type}
                          onChange={(e) => setNewAccount({ ...newAccount, type: e.target.value })}
                        >
                          <option value="ASSET">Asset</option>
                          <option value="LIABILITY">Liability</option>
                          <option value="EQUITY">Equity</option>
                          <option value="INCOME">Income</option>
                          <option value="EXPENSE">Expense</option>
                        </select>
                      </label>
                      <Button type="submit" variant="secondary" size="sm" loading={savingAccount}>
                        Add account
                      </Button>
                    </form>
                  </>
                )}

                {ledgerTab === "journal" && (
                  <>
                    <form onSubmit={postAdjustment} className="mb-4 rounded-lg border border-gray-200 dark:border-slate-700 p-3 space-y-2">
                      <div className="text-xs font-semibold text-gray-700 dark:text-slate-200">Post a journal adjustment</div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                        <input
                          type="date"
                          className="input-field"
                          value={adjustment.entry_date}
                          onChange={(e) => setAdjustment({ ...adjustment, entry_date: e.target.value })}
                          aria-label="Entry date"
                        />
                        <input
                          className="input-field lg:col-span-2"
                          placeholder="Memo, e.g. bank charges"
                          value={adjustment.memo}
                          onChange={(e) => setAdjustment({ ...adjustment, memo: e.target.value })}
                          required
                        />
                        <select
                          className="input-field"
                          value={adjustment.debit_account}
                          onChange={(e) => setAdjustment({ ...adjustment, debit_account: e.target.value })}
                          aria-label="Debit account"
                        >
                          {ledgerAccounts.map((a) => <option key={a.id} value={a.code}>Dr {a.code} — {a.name}</option>)}
                        </select>
                        <select
                          className="input-field"
                          value={adjustment.credit_account}
                          onChange={(e) => setAdjustment({ ...adjustment, credit_account: e.target.value })}
                          aria-label="Credit account"
                        >
                          {ledgerAccounts.map((a) => <option key={a.id} value={a.code}>Cr {a.code} — {a.name}</option>)}
                        </select>
                      </div>
                      <div className="flex items-end gap-2">
                        <input
                          type="number"
                          min="0.01"
                          step="0.01"
                          className="input-field w-40"
                          placeholder="Amount (KES)"
                          value={adjustment.amount}
                          onChange={(e) => setAdjustment({ ...adjustment, amount: e.target.value })}
                          required
                        />
                        <Button type="submit" variant="secondary" size="sm" loading={postingAdjustment}>
                          Post balanced entry
                        </Button>
                      </div>
                    </form>
                    <div className="space-y-3 max-h-[520px] overflow-y-auto pr-1">
                      {journalEntries.map((entry) => (
                        <div key={entry.entry_id} className="rounded-lg border border-gray-200 dark:border-slate-700">
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 dark:border-slate-700 bg-gray-50 dark:bg-slate-900 px-3 py-2 text-xs">
                            <div>
                              <span className="font-semibold text-gray-800">{entry.memo || entry.source_type}</span>
                              <span className="ml-2 text-gray-500 dark:text-slate-400">{String(entry.entry_date || "").slice(0, 10)}</span>
                            </div>
                            <span className="font-mono text-gray-500 dark:text-slate-400">{entry.source_type}</span>
                          </div>
                          <table className="w-full text-xs">
                            <tbody>
                              {(entry.lines || []).map((line: any, idx: number) => (
                                <tr key={`${entry.entry_id}-${idx}`} className="border-b border-gray-50 last:border-0">
                                  <td className="py-1.5 px-3 font-mono">{line.account_code}</td>
                                  <td className="py-1.5 px-3">{line.account_name}</td>
                                  <td className="py-1.5 px-3 text-right tabular-nums">
                                    {Number(line.debit || 0) > 0 ? `Dr ${money(Number(line.debit))}` : ""}
                                  </td>
                                  <td className="py-1.5 px-3 text-right tabular-nums">
                                    {Number(line.credit || 0) > 0 ? `Cr ${money(Number(line.credit))}` : ""}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ))}
                      {journalEntries.length === 0 && (
                        <p className="text-sm text-gray-500 dark:text-slate-400">
                          No journal entries yet. Issuing invoices and recording fee payments will post here automatically.
                        </p>
                      )}
                    </div>
                  </>
                )}

                {ledgerTab === "trial" && trialBalance && (
                  <>
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b border-gray-200 dark:border-slate-700 text-left text-xs uppercase text-gray-500 dark:text-slate-400">
                            <th className="py-2 pr-3">Code</th>
                            <th className="py-2 pr-3">Account</th>
                            <th className="py-2 pr-3">Type</th>
                            <th className="py-2 text-right pr-3">Debit</th>
                            <th className="py-2 text-right">Credit</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(trialBalance.accounts || [])
                            .filter((a: any) => Number(a.total_debit || 0) !== 0 || Number(a.total_credit || 0) !== 0)
                            .map((a: any) => (
                              <tr key={a.code} className="border-b border-gray-100 dark:border-slate-700">
                                <td className="py-1.5 pr-3 font-mono text-xs">{a.code}</td>
                                <td className="py-1.5 pr-3">{a.name}</td>
                                <td className="py-1.5 pr-3 text-xs text-gray-500 dark:text-slate-400">{a.type}</td>
                                <td className="py-1.5 pr-3 text-right tabular-nums">{money(Number(a.total_debit || 0))}</td>
                                <td className="py-1.5 text-right tabular-nums">{money(Number(a.total_credit || 0))}</td>
                              </tr>
                            ))}
                        </tbody>
                        <tfoot>
                          <tr className="border-t-2 border-gray-300 dark:border-slate-700 font-semibold">
                            <td colSpan={3} className="py-2 pr-3">Total</td>
                            <td className="py-2 pr-3 text-right tabular-nums">{money(Number(trialBalance.total_debit || 0))}</td>
                            <td className="py-2 text-right tabular-nums">{money(Number(trialBalance.total_credit || 0))}</td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                    <p className={`mt-2 text-xs ${trialBalance.balanced ? "text-emerald-700 dark:text-emerald-300" : "text-red-700 dark:text-red-300"}`}>
                      {trialBalance.balanced ? "Debits equal credits." : "Debits and credits do not match. Check the journal."}
                    </p>
                  </>
                )}
              </section>

              <section className="mt-8 bg-white dark:bg-slate-800 rounded-lg border border-gray-200 dark:border-slate-700 p-5">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                  <div>
                    <h3 className="text-sm font-semibold text-gray-900 dark:text-slate-100">Monthly trend</h3>
                    <span className="text-xs text-gray-500 dark:text-slate-400">Posted entries, last {months} months</span>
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
                            ? "bg-gray-900 dark:bg-slate-950 text-white border-gray-900"
                            : "bg-white dark:bg-slate-800 text-gray-700 dark:text-slate-200 border-gray-300 dark:border-slate-700 hover:bg-gray-50 dark:bg-slate-900"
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
                      { key: "revenue", label: "Revenue", color: "#16283A" },
                      { key: "expenses", label: "Expenses", color: "#A67C52" },
                      { key: "net", label: "Net", color: "#2E6B57" },
                    ]}
                  />
                ) : (
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    No posted ledger entries in the last {months} months yet, so there is no trend to draw.
                  </p>
                )}
                <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                  Paid and void invoices are excluded from outstanding fees, and prepayments are not netted off.
                </p>
              </section>

              <section className="mt-4 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 dark:border-slate-600 p-5 shadow-card">
                <div className="mb-4">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 dark:text-slate-50">
                    Monthly activity{currentLearners ? ` — ${currentLearners.toLocaleString("en-KE")} learners on the roll` : ""}
                  </h3>
                  <span className="text-xs text-slate-500 dark:text-slate-400">SMS sent and completed payments, last {months} months</span>
                </div>
                {hasUsage ? (
                  <LineTrend
                    points={trend}
                    format={(v) => String(Math.round(v))}
                    series={[
                      { key: "sms_sent", label: "SMS sent", color: "#274764" },
                      { key: "payments_processed", label: "Payments", color: "#8F5A17" },
                    ]}
                  />
                ) : (
                  <p className="text-sm text-slate-500 dark:text-slate-400">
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
