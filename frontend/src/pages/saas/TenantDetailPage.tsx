import React, { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Building2, CreditCard, ShieldCheck, Theater, Users, Wrench } from "lucide-react";
import { api } from "../../lib/api";
import { schoolHost } from "../../lib/platformDomain";
import {
  describeOnboardingProgress,
  formatKESCompact,
  formatShortDate,
  formatShortDateTime,
  platformStatusLabel,
  platformStatusTone,
} from "../../lib/platform";
import { formatAuditNarrative } from "../../lib/auditNarrative";
import Card, { KPIStatCard, KPIStrip } from "../../components/atoms/Card";
import Badge from "../../components/atoms/Badge";
import Button from "../../components/atoms/Button";
import ConfirmDialog from "../../components/dialog/ConfirmDialog";
import Dialog from "../../components/dialog/Dialog";
import { FormField } from "../../components/molecules/FormField";
import ViewState from "../../components/organisms/ViewState";
import { useToast } from "../../components/toast/ToastProvider";
import type { EventRow } from "../../components/organisms/EventsLog";
import type { Plan, Subscription, Tenant } from "../../lib/types";

export default function TenantDetailPage() {
  const { tenantId } = useParams<{ tenantId: string }>();
  const navigate = useNavigate();
  const { toast } = useToast();

  const [state, setState] = useState<"loading" | "content" | "error" | "not_found">("loading");
  const [tenant, setTenant] = useState<Tenant | null>(null);
  const [subscription, setSubscription] = useState<Subscription | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [auditRows, setAuditRows] = useState<EventRow[]>([]);
  const [confirmToggle, setConfirmToggle] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [editForm, setEditForm] = useState({
    school_name: "",
    county: "",
    school_type: "PUBLIC",
    funding_mode: "CAPITATION",
    license_tier: "",
  });
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState("");
  const [confirmExport, setConfirmExport] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [confirmPurge, setConfirmPurge] = useState(false);
  const [purging, setPurging] = useState(false);

  const load = useCallback(async () => {
    if (!tenantId) return;
    setState("loading");
    try {
      const [tRes, sRes, pRes, aRes] = await Promise.all([
        api.get<Tenant[]>("/platform/tenants"),
        api.get<Subscription[]>("/platform/subscriptions").catch(() => ({ data: [] as Subscription[] })),
        api.get<Plan[]>("/platform/plans").catch(() => ({ data: [] as Plan[] })),
        api.get<EventRow[]>("/platform/audit").catch(() => ({ data: [] as EventRow[] })),
      ]);

      const tenants = Array.isArray(tRes.data) ? tRes.data : [];
      const found = tenants.find((item) => item.tenant_id === tenantId);
      if (!found) {
        setState("not_found");
        return;
      }

      const subs = Array.isArray(sRes.data) ? sRes.data : [];
      const plans = Array.isArray(pRes.data) ? pRes.data : [];
      const audits = Array.isArray(aRes.data) ? aRes.data : [];
      const tenantSubs = subs.filter((s) => s.tenant_id === tenantId);
      const subDate = (s: Subscription) =>
        new Date(s.updated_at || s.ends_at || s.started_at || s.created_at || 0).getTime();
      const activeOrLatest = [...tenantSubs].sort((a, b) => {
        const aCancelled = String(a.status || "").toUpperCase() === "CANCELLED" ? 1 : 0;
        const bCancelled = String(b.status || "").toUpperCase() === "CANCELLED" ? 1 : 0;
        if (aCancelled !== bCancelled) return aCancelled - bCancelled;
        return subDate(b) - subDate(a);
      });
      const sub = activeOrLatest[0] ?? null;
      const matchedPlan = sub ? plans.find((p) => p.plan_id === sub.plan_id) ?? null : null;

      setTenant(found);
      setSubscription(sub);
      setPlan(matchedPlan);
      setAuditRows(
        audits.filter((row) => String(row.tenant_id || "") === tenantId).slice(0, 8),
      );
      setState("content");
    } catch {
      setState("error");
    }
  }, [tenantId]);

  useEffect(() => {
    void load();
  }, [load]);

  const openEdit = () => {
    if (!tenant) return;
    setEditError("");
    setEditForm({
      school_name: tenant.school_name || "",
      county: tenant.county || "",
      school_type: String(tenant.school_type || "PUBLIC").toUpperCase(),
      funding_mode: String(tenant.funding_mode || "CAPITATION").toUpperCase(),
      license_tier: tenant.license_tier || tenant.plan_code || "",
    });
    setEditOpen(true);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tenant) return;
    const name = editForm.school_name.trim();
    if (!name) {
      setEditError("Enter the school name.");
      return;
    }
    setEditError("");
    setEditBusy(true);
    try {
      await api.patch(`/platform/tenants/${tenant.tenant_id}`, {
        school_name: name,
        county: editForm.county.trim(),
        school_type: editForm.school_type,
        funding_mode: editForm.funding_mode,
        license_tier: editForm.license_tier.trim(),
      });
      toast(`${name} details updated.`, { title: "School updated", type: "success" });
      setEditOpen(false);
      await load();
    } catch (err: unknown) {
      setEditError(
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
          "Could not update the school.",
      );
    } finally {
      setEditBusy(false);
    }
  };

  const handleExport = async () => {
    if (!tenant) return;
    setExporting(true);
    try {
      const res = await api.get(`/platform/tenants/${tenant.tenant_id}/export`, {
        responseType: "blob",
      });
      const url = URL.createObjectURL(new Blob([res.data], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `tenant-${tenant.tenant_id}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setConfirmExport(false);
      toast("School data export downloaded. Store it securely; it contains personal data.", {
        title: "Export ready",
        type: "success",
      });
    } catch (err: unknown) {
      toast(
        (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
          "Could not export the school data.",
        { type: "error" },
      );
    } finally {
      setExporting(false);
    }
  };

  const applyStatus = async (nextStatus: "ACTIVE" | "SUSPENDED" | "ARCHIVED") => {
    if (!tenant) return;
    const currentStatus = String(tenant.status || "ACTIVE").toUpperCase();
    setUpdating(true);
    try {
      await api.put(`/platform/tenants/${tenant.tenant_id}/status`, {
        status: nextStatus,
        expected_status: currentStatus,
      });
      const messages: Record<string, { title: string; body: string; type: "success" | "warning" | "info" }> = {
        SUSPENDED: {
          title: "School suspended",
          body: `${tenant.school_name} has been suspended.`,
          type: "warning",
        },
        ARCHIVED: {
          title: "School archived",
          body: `${tenant.school_name} is archived. It can now be restored or purged.`,
          type: "warning",
        },
        ACTIVE: {
          title: "School activated",
          body: `${tenant.school_name} is now active.`,
          type: "success",
        },
      };
      const msg = messages[nextStatus];
      toast(msg.body, { title: msg.title, type: msg.type });
      setConfirmToggle(false);
      setConfirmArchive(false);
      await load();
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } } };
      toast(e?.response?.data?.message || "Failed to update school status.", { type: "error" });
    } finally {
      setUpdating(false);
    }
  };

  const handleToggleStatus = async () => {
    if (!tenant) return;
    const currentStatus = String(tenant.status || "ACTIVE").toUpperCase();
    await applyStatus(currentStatus === "SUSPENDED" ? "ACTIVE" : "SUSPENDED");
  };

  const handlePurge = async () => {
    if (!tenant) return;
    const name = tenant.school_name;
    setPurging(true);
    try {
      await api.delete(`/platform/tenants/${tenant.tenant_id}`);
      toast(`${name} and its school data were permanently deleted.`, {
        title: "School purged",
        type: "warning",
      });
      setConfirmPurge(false);
      navigate("/platform/tenants", { replace: true });
    } catch (err: unknown) {
      const e = err as { response?: { data?: { message?: string } } };
      toast(e?.response?.data?.message || "Could not purge the school.", { type: "error" });
    } finally {
      setPurging(false);
    }
  };

  if (state === "loading") return <ViewState state="loading" />;
  if (state === "error") {
    return (
      <ViewState
        state="error"
        message="Unable to load school overview."
        onRetry={() => void load()}
      />
    );
  }
  if (state === "not_found" || !tenant) {
    return (
      <div className="space-y-4">
        <Link to="/platform/tenants" className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:text-slate-900 dark:text-slate-100 dark:text-slate-50">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to schools
        </Link>
        <ViewState
          state="empty"
          message="School not found. It may have been removed or the link may be out of date."
        />
      </div>
    );
  }

  const currentStatus = String(tenant.status || "ACTIVE").toUpperCase();
  const isSuspended = currentStatus === "SUSPENDED";
  const isArchived = currentStatus === "ARCHIVED";
  const prog = describeOnboardingProgress(tenant.onboarding_status, tenant.onboarding_step);
  const schoolSlug = tenant.subdomain || tenant.tenant_id;

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <Link
          to="/platform/tenants"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:text-slate-100 dark:text-slate-50 transition-colors"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Schools
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-display">{tenant.school_name}</h1>
              <Badge variant={platformStatusTone(currentStatus)}>
                {platformStatusLabel(currentStatus)}
              </Badge>
            </div>
            <p className="text-caption mt-1 font-mono">
              {schoolHost(tenant.subdomain)}
              {tenant.county ? ` · ${tenant.county}` : ""}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => navigate(`/platform/tenants/${tenant.tenant_id}/setup`)}
            >
              <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
              Open setup
            </Button>
            <Button size="sm" variant="secondary" onClick={openEdit}>
              Edit school
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setConfirmExport(true)}>
              Export data
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => navigate(`/platform/impersonate?tenant_id=${encodeURIComponent(tenant.tenant_id)}`)}
            >
              <Theater className="h-3.5 w-3.5" aria-hidden="true" />
              Support access
            </Button>
            {isArchived ? (
              <>
                <Button size="sm" variant="primary" onClick={() => void applyStatus("ACTIVE")} loading={updating}>
                  Restore school
                </Button>
                <Button size="sm" variant="danger" onClick={() => setConfirmPurge(true)}>
                  Purge permanently
                </Button>
              </>
            ) : (
              <>
                <Button
                  size="sm"
                  variant={isSuspended ? "primary" : "danger-outline"}
                  onClick={() => setConfirmToggle(true)}
                >
                  {isSuspended ? "Activate school" : "Suspend school"}
                </Button>
                <Button size="sm" variant="danger-outline" onClick={() => setConfirmArchive(true)}>
                  Archive school
                </Button>
              </>
            )}
          </div>
        </div>
      </div>

      <KPIStrip columns={4}>
        <KPIStatCard
          bare
          title="Learners"
          value={Number(tenant.learners ?? 0).toLocaleString()}
          icon={Users}
        />
        <KPIStatCard
          bare
          title="Setup progress"
          value={`${prog.percent}%`}
          progress={prog.percent}
          footnote={prog.label}
          tone={prog.variant === "success" ? "success" : prog.variant === "warning" ? "warning" : "default"}
          icon={Building2}
          to={`/platform/tenants/${tenant.tenant_id}/setup`}
        />
        <KPIStatCard
          bare
          title="Plan"
          value={plan?.name || subscription?.plan_id || "—"}
          footnote={
            subscription?.status
              ? platformStatusLabel(subscription.status)
              : "No subscription"
          }
          tone={subscription?.status === "PAST_DUE" ? "warning" : subscription?.status === "ACTIVE" ? "success" : "default"}
          icon={CreditCard}
          to="/platform/subscriptions"
        />
        <KPIStatCard
          bare
          title="Termly fee"
          value={plan?.price_termly != null ? formatKESCompact(Number(plan.price_termly)) : "—"}
          subtitle={plan?.price_termly != null ? "/term" : undefined}
          footnote={subscription?.ends_at ? `Ends ${formatShortDate(subscription.ends_at)}` : undefined}
          icon={ShieldCheck}
        />
      </KPIStrip>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card padded={false} className="lg:col-span-2">
          <div className="flex items-center justify-between gap-2 px-5 py-3.5 border-b border-slate-200 dark:border-slate-700 dark:border-slate-600">
            <h2 className="text-heading">Recent school activity</h2>
            <Link to="/platform/audit" className="text-xs font-medium text-brand-800 hover:underline">
              Full audit log
            </Link>
          </div>
          {auditRows.length === 0 ? (
            <div className="px-5 py-8 text-center text-sm text-slate-500 dark:text-slate-400">
              No operator audit events recorded for this school yet.
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {auditRows.map((row) => (
                <li key={row.log_id} className="px-5 py-3 flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm text-slate-900 dark:text-slate-100 dark:text-slate-50">{formatAuditNarrative(row)}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono">
                      {row.user_id || "Operator"}
                    </p>
                  </div>
                  <span className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">
                    {formatShortDateTime(row.accessed_at)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card padded={false}>
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-700 dark:border-slate-600">
            <h2 className="text-heading">Workspace details</h2>
          </div>
          <dl className="divide-y divide-slate-100 text-sm">
            <div className="px-5 py-3 flex justify-between gap-4">
              <dt className="text-slate-500 dark:text-slate-400">Subdomain</dt>
              <dd className="font-mono text-xs text-slate-900 dark:text-slate-100 dark:text-slate-50 truncate">{schoolHost(tenant.subdomain)}</dd>
            </div>
            <div className="px-5 py-3 flex justify-between gap-4">
              <dt className="text-slate-500 dark:text-slate-400">County</dt>
              <dd className="text-slate-900 dark:text-slate-100 dark:text-slate-50">{tenant.county || "—"}</dd>
            </div>
            <div className="px-5 py-3 flex justify-between gap-4">
              <dt className="text-slate-500 dark:text-slate-400">School type</dt>
              <dd className="text-slate-900 dark:text-slate-100 dark:text-slate-50">{tenant.school_type ? platformStatusLabel(tenant.school_type) : "—"}</dd>
            </div>
            <div className="px-5 py-3 flex justify-between gap-4">
              <dt className="text-slate-500 dark:text-slate-400">Auto-renew</dt>
              <dd className="text-slate-900 dark:text-slate-100 dark:text-slate-50">
                {subscription ? (subscription.auto_renew ? "Enabled" : "Off") : "—"}
              </dd>
            </div>
            <div className="px-5 py-3 flex justify-between gap-4">
              <dt className="text-slate-500 dark:text-slate-400">Onboarding</dt>
              <dd className="text-slate-900 dark:text-slate-100 dark:text-slate-50 tabular-nums">{prog.percent}%</dd>
            </div>
          </dl>
          <div className="px-5 pb-4 pt-1">
            <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  prog.variant === "success"
                    ? "bg-success"
                    : prog.variant === "info"
                      ? "bg-brand-800"
                      : prog.variant === "warning"
                        ? "bg-warning"
                        : "bg-slate-300 dark:bg-slate-600"
                }`}
                style={{ width: `${prog.percent}%` }}
              />
            </div>
          </div>
        </Card>
      </div>

      <Dialog open={editOpen} onClose={() => !editBusy && setEditOpen(false)} title="Edit school details" className="max-w-lg">
        <form onSubmit={handleSaveEdit} className="space-y-4">
          {editError && (
            <p role="alert" className="text-sm text-danger">
              {editError}
            </p>
          )}
          <FormField label="School name" required>
            <input
              required
              className="input-field"
              value={editForm.school_name}
              onChange={(e) => setEditForm({ ...editForm, school_name: e.target.value })}
            />
          </FormField>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField label="County">
              <input
                className="input-field"
                value={editForm.county}
                onChange={(e) => setEditForm({ ...editForm, county: e.target.value })}
              />
            </FormField>
            <FormField label="Licence tier">
              <input
                className="input-field uppercase"
                value={editForm.license_tier}
                onChange={(e) => setEditForm({ ...editForm, license_tier: e.target.value })}
              />
            </FormField>
            <FormField label="School type">
              <select
                className="input-field"
                value={editForm.school_type}
                onChange={(e) => setEditForm({ ...editForm, school_type: e.target.value })}
              >
                <option value="PUBLIC">Public</option>
                <option value="PRIVATE">Private</option>
                <option value="SNE">Special needs (SNE)</option>
              </select>
            </FormField>
            <FormField label="Funding model">
              <select
                className="input-field"
                value={editForm.funding_mode}
                onChange={(e) => setEditForm({ ...editForm, funding_mode: e.target.value })}
              >
                <option value="CAPITATION">Government capitation</option>
                <option value="PUBLIC">Public fees and grants</option>
                <option value="PRIVATE">Private fees</option>
                <option value="CUSTOM">Mixed or custom</option>
              </select>
            </FormField>
          </div>
          <div className="flex justify-end gap-2 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600 pt-3">
            <Button type="button" variant="secondary" onClick={() => setEditOpen(false)} disabled={editBusy}>
              Cancel
            </Button>
            <Button type="submit" loading={editBusy}>
              Save school
            </Button>
          </div>
        </form>
      </Dialog>

      <ConfirmDialog
        open={confirmExport}
        onClose={() => setConfirmExport(false)}
        onConfirm={handleExport}
        loading={exporting}
        variant="warning"
        title={`Export ${tenant.school_name} data?`}
        description="This downloads a JSON file with the school profile, calendar, fee setup, learners and guardians."
        consequence="The file contains personal data. Store it securely and share it only through an agreed handover channel."
        confirmLabel="Download Export"
      />

      <ConfirmDialog
        open={confirmArchive}
        onClose={() => setConfirmArchive(false)}
        onConfirm={() => void applyStatus("ARCHIVED")}
        loading={updating}
        variant="danger"
        tier={3}
        requireTypedMatch={schoolSlug}
        title={`Archive ${tenant.school_name}?`}
        description="Archiving closes the school workspace. Staff and parents cannot sign in, and the school appears under the Archived filter."
        consequence="The school and its records stay in the database. Restore the school later, or purge it permanently from this page."
        confirmLabel="Archive School"
      />

      <ConfirmDialog
        open={confirmPurge}
        onClose={() => setConfirmPurge(false)}
        onConfirm={handlePurge}
        loading={purging}
        variant="danger"
        tier={3}
        requireTypedMatch={schoolSlug}
        title={`Permanently purge ${tenant.school_name}?`}
        description={`This deletes the school workspace and all of its learners, guardians, fees, assessments and attendance records. Type ${schoolSlug} to confirm.`}
        consequence="This cannot be undone. Download an export first if you need a copy of the school data."
        confirmLabel="Purge Permanently"
      />

      <ConfirmDialog
        open={confirmToggle}
        onClose={() => setConfirmToggle(false)}
        onConfirm={handleToggleStatus}
        loading={updating}
        variant={isSuspended ? "primary" : "danger"}
        requireTypedMatch={isSuspended ? undefined : schoolSlug}
        title={isSuspended ? `Activate ${tenant.school_name}?` : `Suspend ${tenant.school_name}?`}
        description={
          isSuspended
            ? "This restores sign-in access for all staff and parents at this school."
            : `Every user at this school (${Number(tenant.learners ?? 0).toLocaleString()} learners' parents and staff) will be locked out until reactivated.`
        }
        consequence={
          isSuspended
            ? undefined
            : "Existing learner, fee, and assessment records remain safely stored."
        }
        confirmLabel={isSuspended ? "Activate School" : "Suspend School"}
      />
    </div>
  );
}
