import React, { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Theater } from "lucide-react";
import { api } from "../../lib/api";
import { useAuthStore } from "../../lib/authStore";
import { beginImpersonation, finishImpersonation } from "../../lib/impersonationSession";
import { schoolHost } from "../../lib/platformDomain";
import {
  formatShortDateTime,
  isPlatformInternalTenant,
  platformStatusLabel,
  platformStatusTone,
} from "../../lib/platform";
import { useToast } from "../../components/toast/ToastProvider";
import Card from "../../components/atoms/Card";
import Button from "../../components/atoms/Button";
import Badge from "../../components/atoms/Badge";
import DataTable from "../../components/organisms/DataTable";
import ViewState from "../../components/organisms/ViewState";
import type { Tenant } from "../../lib/types";
import { FormField } from "../../components/molecules/FormField";
import ConfirmDialog from "../../components/dialog/ConfirmDialog";

interface ImpersonationRecord {
  session_id: string;
  sessionId?: string;
  admin_user_id?: string;
  tenant_id: string;
  school_name?: string;
  reason: string;
  started_at: string;
  expires_at?: string;
  ended_at?: string | null;
  status: string;
}

function apiErrorMessage(err: unknown, fallback: string): string {
  const e = err as { response?: { data?: { message?: string } } };
  return e?.response?.data?.message || fallback;
}

function formatRemaining(expiresAt: string | undefined, nowMs: number): string {
  if (!expiresAt) return "60:00";
  const diffSec = Math.max(0, Math.floor((new Date(expiresAt).getTime() - nowMs) / 1000));
  const m = Math.floor(diffSec / 60);
  const s = diffSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export default function ImpersonationPage() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const navigate = useNavigate();
  const currentUserId = useAuthStore((s) => s.userId);
  const [searchParams] = useSearchParams();
  const requestedTenantId = searchParams.get("tenant_id") || "";

  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [sessions, setSessions] = useState<ImpersonationRecord[]>([]);
  const [selectedTenantId, setSelectedTenantId] = useState("");
  const [reason, setReason] = useState("");
  const [duration, setDuration] = useState("30");
  const [processing, setProcessing] = useState(false);
  const [activeSession, setActiveSession] = useState<ImpersonationRecord | null>(null);
  const [view, setView] = useState<"loading" | "content" | "error" | "forbidden">("loading");
  // Stable notifier: a provider that returns a new function each render would
  // otherwise restart the loader without end.
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const [confirmEnd, setConfirmEnd] = useState<ImpersonationRecord | null>(null);
  const [ending, setEnding] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const loadData = useCallback(async () => {
    try {
      const [tenRes, impRes] = await Promise.all([
        api.get<Tenant[]>("/platform/tenants"),
        api.get<ImpersonationRecord[]>("/platform/impersonations"),
      ]);
      const tList = (Array.isArray(tenRes.data) ? tenRes.data : []).filter(
        (ten) => !isPlatformInternalTenant(ten),
      );
      const sList = Array.isArray(impRes.data) ? impRes.data : [];
      setTenants(tList);
      setSessions(sList);
      setSelectedTenantId((prev) =>
        prev && tList.some((ten) => ten.tenant_id === prev)
          ? prev
          : requestedTenantId && tList.some((ten) => ten.tenant_id === requestedTenantId)
            ? requestedTenantId
            : tList[0]?.tenant_id || "",
      );
      const live = sList.find(
        (item: ImpersonationRecord) =>
          item.status === "ACTIVE" &&
          (!item.admin_user_id || !currentUserId || item.admin_user_id === currentUserId),
      );
      setActiveSession(live ?? null);
      setView("content");
    } catch (err) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      setView(status === 401 || status === 403 ? "forbidden" : "error");
      toastRef.current("Could not load school list or active support sessions.", { type: "error" });
    }
  }, [currentUserId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    const iv = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(iv);
  }, []);

  const handleStart = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTenantId) {
      toast("Select a target school first.", { type: "warning" });
      return;
    }
    if (reason.trim().length < 10) {
      toast("Provide at least 10 characters explaining the audit or support ticket.", {
        title: "Audit reason required",
        type: "warning",
      });
      return;
    }
    setProcessing(true);
    try {
      const started = await beginImpersonation({
        tenantId: selectedTenantId,
        reason: reason.trim(),
        durationMinutes: Math.min(60, Math.max(5, Number(duration) || 30)),
      });
      setReason("");
      toast(`Support session started for ${started.schoolName}. All actions are recorded in the audit log.`, {
        title: "Impersonation active",
        type: "info",
      });
      navigate("/dashboard");
    } catch (err: unknown) {
      toast(apiErrorMessage(err, "Failed to start support session."), { type: "error" });
    } finally {
      setProcessing(false);
    }
  };

  const handleEndSession = async () => {
    if (!confirmEnd) return;
    const sid = confirmEnd.session_id || confirmEnd.sessionId || "";
    setEnding(true);
    try {
      await finishImpersonation(sid);
      setActiveSession(null);
      setConfirmEnd(null);
      toast("Support session ended and closed in the audit trail.", { title: "Session ended", type: "success" });
      navigate("/platform/operations");
    } catch (err: unknown) {
      const e = err as { response?: { status?: number } };
      if (e?.response?.status === 404) {
        setConfirmEnd(null);
        navigate("/platform/operations");
      } else {
        toast("Failed to close impersonation session.", { type: "error" });
      }
    } finally {
      setEnding(false);
    }
  };

  if (view === "loading") return <ViewState state="loading" />;
  if (view === "forbidden") return <ViewState state="forbidden" onDismiss={() => history.back()} />;
  if (view === "error") return <ViewState state="error" onRetry={() => void loadData()} />;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-display">{t("saas.impersonate")}</h1>
        <p className="text-caption mt-1">
          Open a time-boxed support window into a school workspace. Every action is attributed to your operator ID.
        </p>
      </div>

      {activeSession && (
        <div className="card p-5 border-brand-100 bg-brand-50/50">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <Theater className="w-5 h-5 text-brand-700 shrink-0 mt-0.5" strokeWidth={1.75} aria-hidden="true" />
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-heading">{activeSession.school_name || activeSession.tenant_id}</h2>
                  <Badge variant="info">Active session</Badge>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mt-1">Reason: {activeSession.reason}</p>
                <p className="text-xs text-brand-800 font-medium mt-1 font-mono tabular-nums">
                  Time remaining: {formatRemaining(activeSession.expires_at, nowMs)}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" size="sm" onClick={() => navigate("/dashboard")}>
                Open school dashboard
              </Button>
              <Button variant="danger-outline" size="sm" onClick={() => setConfirmEnd(activeSession)}>
                End session
              </Button>
            </div>
          </div>
        </div>
      )}

      {!activeSession && (
      <Card className="p-6 max-w-2xl">
        <h2 className="text-subheading text-slate-900 dark:text-slate-100 dark:text-slate-50 mb-1">Start Audited Support Session</h2>
        <p className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mb-4">Maximum duration is 60 minutes. Sessions auto-expire when time runs out.</p>
        <form onSubmit={handleStart} className="space-y-4">
          <FormField label="Target School" required helper="Pick the school that requested assistance.">
            <select
              className="input-field"
              value={selectedTenantId}
              onChange={(e) => setSelectedTenantId(e.target.value)}
              required
            >
              <option value="">Select school…</option>
              {tenants.map((ten) => (
                <option key={ten.tenant_id} value={ten.tenant_id}>
                  {ten.school_name} ({schoolHost(ten.subdomain)})
                </option>
              ))}
            </select>
          </FormField>

          <FormField
            label={t("reason")}
            required
            helper="Recorded permanently in Platform Audit (minimum 10 characters)."
          >
            <input
              className="input-field"
              placeholder="e.g. Ticket #412 — Verify Grade 5 term fee allocation"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              required
            />
          </FormField>

          <FormField label="Duration (Minutes, max 60)">
            <input
              type="number"
              min={5}
              max={60}
              className="input-field max-w-[140px] tabular-nums"
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
            />
          </FormField>

          <Button variant="primary" type="submit" loading={processing} disabled={processing}>
            {t("saas.start_session")}
          </Button>
        </form>
      </Card>
      )}

      <Card padded={false}>
        <div className="px-5 py-3.5">
          <h2 className="text-heading">Recent support sessions</h2>
        </div>
        <DataTable
          embedded
          pageSize={25}
          data={sessions}
          columns={[
            {
              key: "school_name",
              header: "School",
              render: (row: ImpersonationRecord) => row.school_name || row.tenant_id,
            },
            { key: "reason", header: "Audit Reason" },
            {
              key: "started_at",
              header: "Started",
              render: (row: ImpersonationRecord) => formatShortDateTime(row.started_at),
            },
            {
              key: "status",
              header: "Status",
              render: (row: ImpersonationRecord) => (
                <Badge variant={platformStatusTone(row.status)}>{platformStatusLabel(row.status)}</Badge>
              ),
            },
            {
              key: "action",
              header: "",
              sortable: false,
              render: (row: ImpersonationRecord) =>
                row.status === "ACTIVE" ? (
                  <Button size="sm" variant="secondary" onClick={() => setConfirmEnd(row)}>
                    End Session
                  </Button>
                ) : (
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    {row.ended_at ? `Closed ${formatShortDateTime(row.ended_at)}` : "Closed"}
                  </span>
                ),
            },
          ]}
          emptyMessage="No support sessions recorded yet."
          emptyDescription="Started support windows appear here with their audit reason and duration."
          keyField="session_id"
        />
      </Card>

      <ConfirmDialog
        open={Boolean(confirmEnd)}
        onClose={() => setConfirmEnd(null)}
        onConfirm={handleEndSession}
        loading={ending}
        variant="warning"
        title="End support session now?"
        description={`This closes your impersonation session for ${confirmEnd?.school_name || confirmEnd?.tenant_id}.`}
        confirmLabel="End Session"
      />
    </div>
  );
}
