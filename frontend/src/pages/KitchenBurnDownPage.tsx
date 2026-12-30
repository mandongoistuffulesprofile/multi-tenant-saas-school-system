import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import Card from "../components/atoms/Card";
import Badge from "../components/atoms/Badge";
import ViewState from "../components/organisms/ViewState";

// Kitchen burn-down: how many days of each food item are left at the rate the
// store has actually been issuing it. The server returns the working as text so
// the screen shows the same sentence a bursar can redo with a pen.

type MealConsumption = { meal_type: string; consumed_qty: number };

type BurnDownItem = {
  inventory_item_id: string;
  code: string;
  name: string;
  unit: string;
  on_hand_qty: number;
  consumed_qty: number;
  average_daily_qty: number;
  runway_days: number | null;
  reorder_level: number;
  below_reorder_level: boolean;
  alert: boolean;
  reason: string;
  calculation: {
    window_days: number;
    average_daily: string;
    runway: string;
    reorder_rule: string;
  };
  by_meal_type: MealConsumption[];
};

type BurnDownReport = {
  window_days: number;
  alert_days: number;
  generated_at: string;
  alerts: number;
  items: BurnDownItem[];
};

const WINDOWS = [7, 14, 30];

function qty(v: number): string {
  return v.toLocaleString(undefined, { maximumFractionDigits: 3 });
}

export default function KitchenBurnDownPage() {
  const [state, setState] = useState<"loading" | "content" | "error">("loading");
  const [report, setReport] = useState<BurnDownReport | null>(null);
  const [days, setDays] = useState(14);
  const [alertDays, setAlertDays] = useState(7);

  const load = useCallback(async () => {
    setState("loading");
    try {
      const res = await api.get<BurnDownReport>("/kitchen/burn-down", {
        params: { days, alert_days: alertDays },
      });
      setReport(res.data);
      setState("content");
    } catch {
      setState("error");
    }
  }, [days, alertDays]);

  useEffect(() => {
    load();
  }, [load]);

  if (state === "loading") return <ViewState state="loading" />;
  if (state === "error") return <ViewState state="error" onRetry={load} />;

  const items = report?.items ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-display">Kitchen burn-down</h1>
          <p className="text-body">
            Days of stock left per food item, from what the store actually issued. Runway = stock on hand ÷
            (issued over the window ÷ window days).
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-sm">
            <span className="label block">Issued over</span>
            <select className="input-field" value={days} onChange={(e) => setDays(Number(e.target.value))}>
              {WINDOWS.map((d) => (
                <option key={d} value={d}>
                  Last {d} days
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            <span className="label block">Alert under (days)</span>
            <input
              type="number"
              min={1}
              max={90}
              className="input-field w-24"
              value={alertDays}
              onChange={(e) => setAlertDays(Number(e.target.value) || 1)}
            />
          </label>
        </div>
      </div>

      {report && report.alerts > 0 && (
        <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 text-sm text-amber-900 dark:text-amber-300">
          {report.alerts} item{report.alerts === 1 ? "" : "s"} need reordering: stock will not last {alertDays} days at
          the current rate, or is already at the reorder level.
        </div>
      )}

      <Card>
        {items.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">No food items yet. Add them in the store before tracking the burn-down.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-700 dark:border-slate-600 text-left text-xs uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-3">Item</th>
                  <th className="py-2 pr-3">On hand</th>
                  <th className="py-2 pr-3">Issued ({report?.window_days}d)</th>
                  <th className="py-2 pr-3">Per day</th>
                  <th className="py-2 pr-3">Runway</th>
                  <th className="py-2 pr-3">Status</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.inventory_item_id} className="border-b border-slate-100 dark:border-slate-700 dark:border-slate-600 align-top">
                    <td className="py-3 pr-3">
                      <p className="font-medium">
                        {item.name} <span className="text-slate-400 dark:text-slate-400">({item.code})</span>
                      </p>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        {item.calculation.average_daily}
                        {item.by_meal_type.length > 0 && (
                          <>
                            {" · "}
                            {item.by_meal_type
                              .map((m) => `${m.meal_type.toLowerCase()} ${qty(m.consumed_qty)} ${item.unit}`)
                              .join(", ")}
                          </>
                        )}
                      </p>
                    </td>
                    <td className="py-3 pr-3 financial-data">
                      {qty(item.on_hand_qty)} {item.unit}
                    </td>
                    <td className="py-3 pr-3 financial-data">
                      {qty(item.consumed_qty)} {item.unit}
                    </td>
                    <td className="py-3 pr-3 financial-data">
                      {qty(item.average_daily_qty)} {item.unit}
                    </td>
                    <td className="py-3 pr-3">
                      <p className={`financial-data ${item.alert ? "font-semibold text-red-600 dark:text-red-300" : ""}`}>
                        {item.runway_days === null ? "—" : `${item.runway_days.toFixed(1)} days`}
                      </p>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{item.calculation.runway}</p>
                    </td>
                    <td className="py-3 pr-3">
                      {item.alert ? <Badge variant="danger">Reorder</Badge> : <Badge variant="success">Covered</Badge>}
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{item.reason}</p>
                      {item.reorder_level > 0 && (
                        <p className="mt-1 text-xs text-slate-400 dark:text-slate-400">
                          Reorder level: {qty(item.reorder_level)} {item.unit}
                        </p>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
