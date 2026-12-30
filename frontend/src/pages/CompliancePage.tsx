import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import DataTable from "../components/organisms/DataTable";
import Skeleton from "../components/atoms/Skeleton";
import { ErrorBoundary } from "../components/organisms/ErrorBoundary";
import ComplianceTabs from "../components/organisms/ComplianceTabs";
import { ArrowRight } from "lucide-react";

export default function CompliancePage() {
  const [notices, setNotices] = useState<any[]>([]);
  const [records, setRecords] = useState<any[]>([]);
  const [logs, setLogs] = useState<any[]>([]);
  const [dsr, setDSR] = useState<any[]>([]);
  const [breaches, setBreaches] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      api.get("/compliance/consent-notices"),
      api.get("/compliance/consent-records"),
      api.get("/compliance/access-logs"),
      api.get("/compliance/dsr-requests"),
      api.get("/compliance/breach-register"),
    ])
      .then(([nRes, rRes, lRes, dRes, bRes]) => {
        setNotices(nRes.data || []);
        setRecords(rRes.data || []);
        setLogs(lRes.data || []);
        setDSR(dRes.data || []);
        setBreaches(bRes.data || []);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const cards = [
    { label: "Notices", count: notices.length, to: "/compliance/consent-notices", tone: "text-brand-800" },
    { label: "Consent records", count: records.length, to: "/compliance/consent-notices", tone: "text-emerald-700 dark:text-emerald-300" },
    { label: "Access logs", count: logs.length, to: "/compliance", tone: "text-slate-900 dark:text-slate-100 dark:text-slate-50" },
    { label: "DSR requests", count: dsr.length, to: "/compliance/dsr-requests", tone: "text-slate-900 dark:text-slate-100 dark:text-slate-50" },
    { label: "Breaches", count: breaches.length, to: "/compliance/breach-register", tone: breaches.length > 0 ? "text-red-700 dark:text-red-300" : "text-slate-900 dark:text-slate-100 dark:text-slate-50" },
  ];

  return (
    <ErrorBoundary>
      <div className="space-y-6">
        <div>
          <h1 className="text-display">Compliance (ODPC)</h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
            Kenya Data Protection Act governance, consent notices, subject requests, and access audit logs.
          </p>
        </div>

        <ComplianceTabs />

        {loading ? (
          <Skeleton rows={5} columns={4} />
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
              {cards.map((c) => (
                <Link
                  key={c.label}
                  to={c.to}
                  className="card p-5 transition-colors hover:border-brand-800/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-800 group"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium uppercase tracking-wide text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                      {c.label}
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 text-slate-400 dark:text-slate-400 group-hover:text-brand-800 transition-colors" aria-hidden="true" />
                  </div>
                  <p className={`mt-2 text-2xl font-bold tabular-nums ${c.tone}`}>{c.count}</p>
                </Link>
              ))}
            </div>

            <DataTable
              data={logs}
              searchable
              syncUrl
              searchPlaceholder="Filter access logs by action or resource…"
              emptyMessage="No access logs found"
              columns={[
                { key: "action", header: "Action" },
                { key: "resource_type", header: "Resource Type" },
                { key: "resource_id", header: "Resource ID" },
                { key: "accessed_at", header: "Accessed At" },
              ]}
            />
          </>
        )}
      </div>
    </ErrorBoundary>
  );
}