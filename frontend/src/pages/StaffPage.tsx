import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useAuthStore } from "../lib/authStore";
import { api } from "../lib/api";
import { formatStatus } from "../lib/status";
import Card from "../components/atoms/Card";
import Badge from "../components/atoms/Badge";
import Button from "../components/atoms/Button";
import Input from "../components/atoms/Input";
import { FormField } from "../components/molecules/FormField";
import ViewState from "../components/organisms/ViewState";
import DataTable from "../components/organisms/DataTable";
import Dialog from "../components/dialog/Dialog";
import ConfirmDialog from "../components/dialog/ConfirmDialog";
import { StaffRow, StaffCreateRequest } from "../lib/types";
import { SCHOOL_ADMIN_ROLES } from "../lib/roles";
import { CONFIGURABLE_ROLES } from "../lib/customizations";
import { useToast } from "../components/toast/ToastProvider";
import StaffLoadPanel from "../components/organisms/StaffLoadPanel";

export default function StaffPage() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { roles: userRoles } = useAuthStore();
  const canManageStaff = userRoles.some((r) => (SCHOOL_ADMIN_ROLES as string[]).includes(r));
  const [state, setState] = useState<"loading" | "content" | "error">("loading");
  const [staff, setStaff] = useState<StaffRow[]>([]);
  const [open, setOpen] = useState(false);
  const [editingStaff, setEditingStaff] = useState<StaffRow | null>(null);
  const [form, setForm] = useState<
    StaffCreateRequest & { first_name: string; last_name: string; membership_id?: string }
  >({
    email: "",
    phone_number: "",
    role: "TEACHER",
    subjects: [],
    employment_date: "",
    first_name: "",
    last_name: "",
    allow_shared: false,
  });
  const [saving, setSaving] = useState(false);
  const [invite, setInvite] = useState<{ link: string; name: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [deactivateTarget, setDeactivateTarget] = useState<StaffRow | null>(null);
  const [deactivating, setDeactivating] = useState(false);

  const loadStaff = async () => {
    const r = await api.get<StaffRow[]>("/staff");
    setStaff(Array.isArray(r.data) ? r.data : []);
    setState("content");
  };

  useEffect(() => {
    loadStaff().catch(() => setState("error"));
  }, []);

  const selectedRoleInfo = CONFIGURABLE_ROLES.find((r) => r.code === form.role);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const fullName = `${form.first_name} ${form.last_name}`.trim();
      if (editingStaff) {
        await api.patch(`/staff/${editingStaff.membership_id}`, form);
        toast(`Updated ${fullName || editingStaff.email} (${selectedRoleInfo?.label || form.role}).`, {
          title: "Staff profile updated",
          type: "success",
        });
      } else {
        const res = await api.post<{ invite_token?: string; invite_url?: string }>("/staff", form);
        const token = res.data?.invite_token;
        const link =
          res.data?.invite_url ||
          (token ? `${window.location.origin}/invite/accept?token=${token}` : "");
        if (link) {
          setInvite({ link, name: fullName });
        }
        toast(
          link
            ? `${fullName || "Staff member"} has been added. Copy and share their sign-in link from the dialog.`
            : "Staff member added, but no invite link was returned. Ask them to use Forgot Password on the login screen.",
          {
            title: link ? "Staff invite ready" : "Staff added without invite link",
            type: link ? "success" : "info",
          },
        );
      }
      setOpen(false);
      setEditingStaff(null);
      await loadStaff();
    } catch (err: any) {
      toast(err.response?.data?.message || "Could not save this staff member. Check email/phone and try again.", {
        title: "Save failed",
        type: "error",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDeactivate = async () => {
    if (!deactivateTarget) return;
    setDeactivating(true);
    try {
      await api.delete(`/staff/${deactivateTarget.membership_id}`);
      const fullName =
        `${deactivateTarget.first_name || ""} ${deactivateTarget.last_name || ""}`.trim() ||
        deactivateTarget.email;
      toast(`${fullName} can no longer sign in to this school.`, {
        title: "Staff member deactivated",
        type: "success",
      });
      setDeactivateTarget(null);
      await loadStaff();
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to deactivate staff member.", {
        title: "Deactivation failed",
        type: "error",
      });
    } finally {
      setDeactivating(false);
    }
  };

  const copyInvite = async () => {
    if (!invite) return;
    try {
      await navigator.clipboard.writeText(invite.link);
      setCopied(true);
      toast("Paste the link into WhatsApp or SMS for the staff member.", {
        title: "Invite link copied",
        type: "success",
      });
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast("Select the text box and press Ctrl+C / Cmd+C to copy the invite link.", {
        title: "Clipboard blocked",
        type: "info",
      });
    }
  };

  const openCreate = () => {
    setEditingStaff(null);
    setForm({
      email: "",
      phone_number: "",
      role: "TEACHER",
      subjects: [],
      employment_date: "",
      first_name: "",
      last_name: "",
      allow_shared: false,
    });
    setOpen(true);
  };

  const openEdit = (s: StaffRow) => {
    setEditingStaff(s);
    setForm({
      membership_id: s.membership_id,
      email: s.email,
      phone_number: s.phone_number,
      role: s.role,
      tsc_number: s.tsc_number || "",
      subjects: s.subjects || [],
      employment_date: s.employment_date || "",
      first_name: s.first_name || "",
      last_name: s.last_name || "",
      allow_shared: s.cross_school_allowed === true,
    });
    setOpen(true);
  };

  if (state === "loading") return <ViewState state="loading" />;
  if (state === "error") return <ViewState state="error" onRetry={() => loadStaff()} />;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-display">{t("staff")}</h1>
          <p className="text-body">
            Manage teachers, bursars, and office clerks. Fine-grained role permissions can be adjusted under School Settings.
          </p>
        </div>
        {canManageStaff && (
          <Button variant="primary" onClick={openCreate}>
            {t("add_staff")}
          </Button>
        )}
      </div>

      <Card>
        <DataTable
          data={staff}
          loading={false}
          columns={[
            {
              key: "first_name",
              header: "Name",
              render: (row) => `${row.first_name || ""} ${row.last_name || ""}`.trim() || "—",
              sortable: true,
            },
            { key: "email", header: t("email"), sortable: true },
            { key: "phone_number", header: t("phone"), sortable: true },
            {
              key: "role",
              header: t("role"),
              render: (row) => CONFIGURABLE_ROLES.find((r) => r.code === row.role)?.label || row.role,
              sortable: true,
            },
            {
              key: "status",
              header: t("status"),
              render: (row) => (
                <Badge variant={row.status === "ACTIVE" ? "success" : "warning"}>
                  {formatStatus(row.status)}
                </Badge>
              ),
              sortable: true,
            },
            { key: "tsc_number", header: "TSC No.", render: (row) => row.tsc_number || "—", sortable: true },
            {
              key: "actions",
              header: "Actions",
              sortable: false,
              render: (row) =>
                canManageStaff ? (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className="px-2.5 py-1 text-sm font-medium text-brand-800 hover:underline"
                      onClick={() => openEdit(row)}
                    >
                      Edit
                    </button>
                    {row.status === "ACTIVE" && (
                      <button
                        type="button"
                        className="px-2.5 py-1 text-sm font-medium text-red-700 dark:text-red-300 hover:underline"
                        onClick={() => setDeactivateTarget(row)}
                      >
                        Deactivate
                      </button>
                    )}
                  </div>
                ) : (
                  "—"
                ),
            },
          ]}
          emptyMessage={t("no_staff")}
        />
      </Card>

      <StaffLoadPanel canManage={canManageStaff} />

      <Dialog
        open={open}
        onClose={() => {
          setOpen(false);
          setEditingStaff(null);
        }}
        title={editingStaff ? "Edit Staff Member" : t("add_staff")}
        className="max-w-lg"
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField label={t("first_name")} required>
              <Input
                id="first_name"
                placeholder="e.g. Wanjiku"
                value={form.first_name}
                onChange={(e) => setForm({ ...form, first_name: e.target.value })}
                required
              />
            </FormField>
            <FormField label={t("last_name")} required>
              <Input
                id="last_name"
                placeholder="e.g. Kamau"
                value={form.last_name}
                onChange={(e) => setForm({ ...form, last_name: e.target.value })}
                required
              />
            </FormField>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField label={t("email")} required helper="Used for sign-in and password resets.">
              <Input
                id="email"
                type="email"
                placeholder="teacher@school.sc.ke"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                required
              />
            </FormField>
            <FormField label="Phone Number" required helper="Kenyan mobile number (07XX or 01XX).">
              <Input
                id="phone"
                type="tel"
                placeholder="0712 345 678"
                value={form.phone_number}
                onChange={(e) => setForm({ ...form, phone_number: e.target.value })}
                required
              />
            </FormField>
          </div>
          <FormField
            label={t("role")}
            required
            helper={
              selectedRoleInfo?.summary ||
              "Select the workspace role. Admins can customise exact capabilities per role in School Settings."
            }
          >
            <select
              id="role"
              className="input-field"
              value={form.role}
              onChange={(e) => setForm({ ...form, role: e.target.value as any })}
            >
              {CONFIGURABLE_ROLES.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.label} ({r.code})
                </option>
              ))}
            </select>
          </FormField>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField label="TSC Number" helper="Leave blank for BOM or support staff.">
              <Input
                id="tsc"
                placeholder="e.g. 542190"
                value={form.tsc_number || ""}
                onChange={(e) => setForm({ ...form, tsc_number: e.target.value })}
              />
            </FormField>
            <FormField label="Employment Date">
              <Input
                id="employment_date"
                type="date"
                value={form.employment_date}
                onChange={(e) => setForm({ ...form, employment_date: e.target.value })}
              />
            </FormField>
          </div>
          <FormField
            label="Teaching Subjects / Learning Areas"
            helper="Comma-separated list for staffroom load reference (e.g. Mathematics, Integrated Science)."
          >
            <Input
              id="subjects"
              placeholder="e.g. Mathematics, Kiswahili"
              value={(form.subjects || []).join(", ")}
              onChange={(e) =>
                setForm({
                  ...form,
                  subjects: e.target.value
                    .split(",")
                    .map((s) => s.trim())
                    .filter(Boolean),
                })
              }
            />
          </FormField>
          <label className="flex items-start gap-3 rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 p-3 cursor-pointer">
            <input
              id="allow_shared"
              type="checkbox"
              className="mt-0.5 h-4 w-4"
              checked={form.allow_shared === true}
              onChange={(e) => setForm({ ...form, allow_shared: e.target.checked })}
            />
            <span>
              <span className="block text-sm font-medium text-slate-900 dark:text-slate-100 dark:text-slate-50">
                Allow shared staff (this person also belongs to another school)
              </span>
              <span className="block text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mt-0.5">
                A teacher or staff member belongs to one school by default. Tick this only when you allow them to keep an active role at another school too.
              </span>
            </span>
          </label>
          <div className="flex justify-end gap-2 pt-4 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
            <Button
              variant="secondary"
              onClick={() => {
                setOpen(false);
                setEditingStaff(null);
              }}
            >
              {t("cancel")}
            </Button>
            <Button variant="primary" type="submit" loading={saving}>
              {editingStaff ? "Update Staff" : "Save & Generate Invite"}
            </Button>
          </div>
        </form>
      </Dialog>

      <Dialog open={invite !== null} onClose={() => setInvite(null)} title="Share Staff Invite Link" className="max-w-lg">
        <p className="mb-3 text-sm text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
          Send this one-time onboarding link to <strong>{invite?.name || "the new staff member"}</strong> via WhatsApp or SMS so they can set their password. It expires in 7 days.
        </p>
        <input
          readOnly
          className="input-field font-mono text-xs"
          value={invite?.link || ""}
          onFocus={(e) => e.currentTarget.select()}
        />
        <div className="flex justify-end gap-2 pt-4">
          <Button variant="secondary" onClick={() => setInvite(null)}>
            Close
          </Button>
          <Button variant="primary" onClick={copyInvite}>
            {copied ? "Copied" : "Copy Invite Link"}
          </Button>
        </div>
      </Dialog>

      <ConfirmDialog
        open={deactivateTarget !== null}
        onClose={() => setDeactivateTarget(null)}
        onConfirm={handleConfirmDeactivate}
        loading={deactivating}
        variant="danger"
        tier={2}
        diff={[{ label: "Portal access", before: "Active", after: "Deactivated" }]}
        title={
          deactivateTarget
            ? `Deactivate ${`${deactivateTarget.first_name || ""} ${deactivateTarget.last_name || ""}`.trim() || deactivateTarget.email}?`
            : "Deactivate staff member?"
        }
        description="This staff member will lose access to this school's portal."
        consequence="They will immediately be signed out and blocked from opening registers, markbooks, or fee screens. Historical marks and audit logs remain intact."
        confirmLabel="Deactivate Access"
      />
    </div>
  );
}