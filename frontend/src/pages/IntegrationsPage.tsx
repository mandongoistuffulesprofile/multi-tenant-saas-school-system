import React, { useEffect, useState } from "react";
import { api } from "../lib/api";
import Skeleton from "../components/atoms/Skeleton";
import { ErrorBoundary } from "../components/organisms/ErrorBoundary";
import { useToast } from "../components/toast/ToastProvider";
import { formatStatus } from "../lib/status";
import Dialog from "../components/dialog/Dialog";
import ConfirmDialog from "../components/dialog/ConfirmDialog";
import Button from "../components/atoms/Button";
import Badge from "../components/atoms/Badge";
import { FormField } from "../components/molecules/FormField";
import { InstitutionalEmptyState } from "../components/ui/InstitutionalEmptyState";

type FinanceSettings = {
  tenant_id: string;
  tuition_invoicing: boolean;
  optional_services: boolean;
  capitation_tracking: boolean;
  allowed_fee_categories: string[];
  arrears_reminders: boolean;
  report_withholding: boolean;
  gate_arrears_denial: boolean;
  preset_label: string;
};

type PaymentChannel = {
  channel_id: string;
  channel_type: string;
  shortcode_or_account: string;
  label: string;
  environment: string;
  is_default: boolean;
  status: string;
  reference_format: string;
  routed_fee_categories: string[];
  c2b_registered: boolean;
  created_at: string;
};

const FINANCE_TOGGLES: Array<{
  key: keyof Pick<
    FinanceSettings,
    | "tuition_invoicing"
    | "optional_services"
    | "capitation_tracking"
    | "arrears_reminders"
    | "report_withholding"
    | "gate_arrears_denial"
  >;
  label: string;
  helper: string;
}> = [
  {
    key: "tuition_invoicing",
    label: "Termly Tuition Invoicing",
    helper: "Generate standard term tuition invoices from your grade fee structures.",
  },
  {
    key: "optional_services",
    label: "Optional Services (Lunch & Transport)",
    helper: "Allow billing optional boarding, hot lunch, and school bus fees per learner.",
  },
  {
    key: "capitation_tracking",
    label: "MoE Capitation Tracking",
    helper: "Record government FPE / Junior School capitation disbursements separately.",
  },
  {
    key: "arrears_reminders",
    label: "Automated Fee Arrears Reminders",
    helper: "Enable Bursar SMS reminders with Paybill details for overdue balances.",
  },
  {
    key: "report_withholding",
    label: "Hold Report Cards on Unpaid Balances",
    helper: "Only enable if Board policy requires fee clearance before parents download reports.",
  },
  {
    key: "gate_arrears_denial",
    label: "Flag Fee Arrears at Gate Check-In",
    helper: "Shows a discreet bursar notice on the gate tablet; never locks out learners automatically.",
  },
];

export default function IntegrationsPage() {
  const [channels, setChannels] = useState<PaymentChannel[]>([]);
  const [financeDraft, setFinanceDraft] = useState<FinanceSettings | null>(null);
  const [financeDirty, setFinanceDirty] = useState(false);
  const [categoriesText, setCategoriesText] = useState("");
  const [channelModal, setChannelModal] = useState(false);
  const [channelForm, setChannelForm] = useState({
    channel_type: "PAYBILL",
    shortcode_or_account: "",
    label: "",
    environment: "SANDBOX",
    is_default: false,
    status: "ACTIVE",
    reference_format: "ADMISSION_NO",
  });
  const [savingChannel, setSavingChannel] = useState(false);
  const [savingFinance, setSavingFinance] = useState(false);
  const [loading, setLoading] = useState(true);
  const [pendingAction, setPendingAction] = useState<{
    type: "default" | "toggle" | "delete";
    channel: PaymentChannel;
  } | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const { toast } = useToast();

  const load = () => {
    setLoading(true);
    Promise.all([api.get("/school/integrations/channels"), api.get("/school/finance-settings")])
      .then(([channelsRes, financeRes]) => {
        setChannels(Array.isArray(channelsRes.data) ? channelsRes.data : []);
        const fs = financeRes.data as FinanceSettings;
        setFinanceDraft(fs);
        setCategoriesText(Array.isArray(fs?.allowed_fee_categories) ? fs.allowed_fee_categories.join(", ") : "");
        setFinanceDirty(false);
      })
      .catch(() => {
        toast("Could not load M-Pesa channels or finance configuration.", { type: "error" });
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const updateFinanceField = <K extends keyof FinanceSettings>(key: K, value: FinanceSettings[K]) => {
    setFinanceDraft((prev) => (prev ? { ...prev, [key]: value } : prev));
    setFinanceDirty(true);
  };

  const saveFinanceSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!financeDraft) return;
    setSavingFinance(true);
    try {
      const allowedCats = categoriesText
        .split(",")
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);
      const payload = { ...financeDraft, allowed_fee_categories: allowedCats };
      const res = await api.put("/school/finance-settings", payload);
      setFinanceDraft(res.data);
      setFinanceDirty(false);
      toast("Your billing rules and M-Pesa automation settings are saved and active for the Bursar.", {
        title: "Finance rules saved",
        type: "success",
      });
    } catch (err: any) {
      toast(err?.response?.data?.message || "Failed to save finance configuration.", { type: "error" });
    } finally {
      setSavingFinance(false);
    }
  };

  const createChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingChannel(true);
    try {
      await api.post("/school/integrations/channels", channelForm);
      toast(`${channelForm.label} (${channelForm.shortcode_or_account}) is now linked for M-Pesa fee collection.`, {
        title: "Payment channel added",
        type: "success",
      });
      setChannelModal(false);
      setChannelForm({
        channel_type: "PAYBILL",
        shortcode_or_account: "",
        label: "",
        environment: "SANDBOX",
        is_default: false,
        status: "ACTIVE",
        reference_format: "ADMISSION_NO",
      });
      load();
    } catch (err: any) {
      toast(err?.response?.data?.message || "Failed to add payment channel.", { type: "error" });
    } finally {
      setSavingChannel(false);
    }
  };

  const executeChannelAction = async () => {
    if (!pendingAction) return;
    const { type, channel } = pendingAction;
    setActionBusy(true);
    try {
      if (type === "default") {
        await api.patch(`/school/integrations/channels/${channel.channel_id}`, { is_default: true });
        toast(`${channel.label} is now the default channel for parent STK Push fee requests.`, {
          title: "Default channel updated",
          type: "success",
        });
      } else if (type === "toggle") {
        const nextStatus = channel.status === "ACTIVE" ? "INACTIVE" : "ACTIVE";
        await api.patch(`/school/integrations/channels/${channel.channel_id}`, { status: nextStatus });
        toast(`${channel.label} is now ${nextStatus === "ACTIVE" ? "Active" : "Paused"}.`, {
          title: "Channel status updated",
          type: "info",
        });
      } else if (type === "delete") {
        await api.delete(`/school/integrations/channels/${channel.channel_id}`);
        toast(`${channel.label} has been removed from payment channels.`, {
          title: "Channel removed",
          type: "info",
        });
      }
      setPendingAction(null);
      load();
    } catch (err: any) {
      toast(err?.response?.data?.message || "Could not update payment channel.", { type: "error" });
    } finally {
      setActionBusy(false);
    }
  };

  const presetOptions = [
    { value: "PRIVATE_FEE", label: "Private / Academy Fee-Paying" },
    { value: "PUBLIC_FREE", label: "Public School (MoE FPE/Capitation)" },
    { value: "CUSTOM", label: "Custom Mixed Rules" },
  ];

  return (
    <ErrorBoundary>
      <div className="max-w-5xl mx-auto space-y-6">
        <div>
          <h1 className="text-heading text-slate-900 dark:text-slate-100 dark:text-slate-50">M-Pesa Channels & Billing Rules</h1>
          <p className="text-caption mt-1">
            Connect Safaricom Paybill, Till, or school bank accounts and set school-wide invoicing behaviour.
          </p>
        </div>

        {loading ? (
          <Skeleton rows={6} columns={3} />
        ) : (
          <>
            {/* Payment Channels Card */}
            <div className="card p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-subheading text-slate-900 dark:text-slate-100 dark:text-slate-50">Payment Channels</h2>
                  <p className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mt-0.5">
                    Parents paying via M-Pesa STK Push are routed through the Default active channel below.
                  </p>
                </div>
                <Button size="sm" onClick={() => setChannelModal(true)}>
                  Add Payment Channel
                </Button>
              </div>

              {channels.length === 0 ? (
                <InstitutionalEmptyState
                  title="No payment channels configured"
                  description="Add a Safaricom Paybill or Till number so M-Pesa fee payments reconcile automatically."
                />
              ) : (
                <div className="space-y-3">
                  {channels.map((ch) => (
                    <div
                      key={ch.channel_id}
                      className="flex flex-wrap justify-between items-center gap-3 p-4 border border-slate-200 dark:border-slate-700 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-800"
                    >
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-sm text-slate-900 dark:text-slate-100 dark:text-slate-50">{ch.label || ch.channel_id}</span>
                          <Badge variant={ch.status === "ACTIVE" ? "success" : "warning"}>{formatStatus(ch.status)}</Badge>
                          {ch.is_default && <Badge variant="info">Default STK</Badge>}
                        </div>
                        <div className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mt-1 font-mono tabular-nums">
                          {ch.channel_type} • {ch.shortcode_or_account} • {ch.environment}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          Reference format: <span className="font-mono">{ch.reference_format}</span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {!ch.is_default && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => setPendingAction({ type: "default", channel: ch })}
                          >
                            Set Default
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => setPendingAction({ type: "toggle", channel: ch })}
                        >
                          {ch.status === "ACTIVE" ? "Pause" : "Activate"}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setPendingAction({ type: "delete", channel: ch })}
                        >
                          Remove
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Finance Configuration Form (Draft + Explicit Save) */}
            <form onSubmit={saveFinanceSettings} className="card p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-subheading text-slate-900 dark:text-slate-100 dark:text-slate-50">Finance & Billing Automation</h2>
                  <p className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mt-0.5">
                    Adjust switches below and click Save Finance Rules when ready.
                  </p>
                </div>
                {financeDirty && <Badge variant="warning">Unsaved changes</Badge>}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {FINANCE_TOGGLES.map((item) => (
                  <label
                    key={item.key}
                    className="flex items-start gap-3 p-3.5 rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 cursor-pointer hover:border-slate-300 dark:border-slate-700 dark:border-slate-600"
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(financeDraft?.[item.key])}
                      onChange={(e) => updateFinanceField(item.key, e.target.checked)}
                      disabled={savingFinance}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-700 dark:border-slate-600 text-brand-800 focus:ring-brand-800"
                    />
                    <div>
                      <span className="text-sm font-medium text-slate-900 dark:text-slate-100 dark:text-slate-50 block">{item.label}</span>
                      <span className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 block mt-0.5 leading-relaxed">{item.helper}</span>
                    </div>
                  </label>
                ))}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                <FormField
                  label="School Funding Preset"
                  helper="Helps align terminology across Bursar statements and MoE reports."
                >
                  <select
                    value={financeDraft?.preset_label || "CUSTOM"}
                    onChange={(e) => updateFinanceField("preset_label", e.target.value)}
                    disabled={savingFinance}
                    className="input-field"
                  >
                    {presetOptions.map((p) => (
                      <option key={p.value} value={p.value}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </FormField>

                <FormField
                  label="Allowed Fee Category Codes"
                  helper="Comma-separated codes (e.g. TUITION, LUNCH, TRANSPORT). Leave blank to allow all active categories."
                >
                  <input
                    type="text"
                    value={categoriesText}
                    onChange={(e) => {
                      setCategoriesText(e.target.value);
                      setFinanceDirty(true);
                    }}
                    disabled={savingFinance}
                    placeholder="e.g. TUITION, LUNCH, TRANSPORT, EXAM_FEE"
                    className="input-field font-mono"
                  />
                </FormField>
              </div>

              <div className="flex justify-end pt-3 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
                <Button type="submit" variant="primary" loading={savingFinance} disabled={!financeDirty && !savingFinance}>
                  Save Finance Rules
                </Button>
              </div>
            </form>
          </>
        )}

        {/* Add Payment Channel Dialog */}
        <Dialog open={channelModal} onClose={() => setChannelModal(false)} title="Add Payment Channel" className="max-w-md">
          <form onSubmit={createChannel} className="space-y-4">
            <FormField label="Channel Type" required>
              <select
                required
                className="input-field"
                value={channelForm.channel_type}
                onChange={(e) => setChannelForm({ ...channelForm, channel_type: e.target.value })}
              >
                <option value="PAYBILL">Safaricom Paybill</option>
                <option value="TILL">M-Pesa Buy Goods Till</option>
                <option value="BANK">Direct Bank Account</option>
              </select>
            </FormField>

            <FormField label="Shortcode / Account Number" required helper="Enter the Paybill business number or Till number.">
              <input
                type="text"
                required
                className="input-field font-mono"
                placeholder="e.g. 522522"
                value={channelForm.shortcode_or_account}
                onChange={(e) => setChannelForm({ ...channelForm, shortcode_or_account: e.target.value })}
              />
            </FormField>

            <FormField label="Friendly Label" required helper="Shown to parents on fee reminders and STK receipts.">
              <input
                type="text"
                required
                className="input-field"
                placeholder="e.g. KCB Paybill — School Fees"
                value={channelForm.label}
                onChange={(e) => setChannelForm({ ...channelForm, label: e.target.value })}
              />
            </FormField>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FormField label="Environment" required>
                <select
                  required
                  className="input-field"
                  value={channelForm.environment}
                  onChange={(e) => setChannelForm({ ...channelForm, environment: e.target.value })}
                >
                  <option value="SANDBOX">Sandbox (Testing)</option>
                  <option value="PRODUCTION">Production (Live)</option>
                </select>
              </FormField>

              <FormField label="Status" required>
                <select
                  required
                  className="input-field"
                  value={channelForm.status}
                  onChange={(e) => setChannelForm({ ...channelForm, status: e.target.value })}
                >
                  <option value="ACTIVE">Active</option>
                  <option value="INACTIVE">Paused</option>
                  <option value="UNCONFIGURED">Draft</option>
                </select>
              </FormField>
            </div>

            <FormField label="Account Reference Format" helper="What parents enter when paying at the M-Pesa menu.">
              <select
                className="input-field font-mono text-xs"
                value={channelForm.reference_format}
                onChange={(e) => setChannelForm({ ...channelForm, reference_format: e.target.value })}
              >
                <option value="ADMISSION_NO">ADMISSION_NO (Recommended)</option>
                <option value="{INVOICE}-{LEARNER}">INVOICE-LEARNER</option>
                <option value="NEMIS_UPI">NEMIS_UPI</option>
              </select>
            </FormField>

            <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 cursor-pointer">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 dark:border-slate-600 text-brand-800 focus:ring-brand-800"
                checked={channelForm.is_default}
                onChange={(e) => setChannelForm({ ...channelForm, is_default: e.target.checked })}
              />
              <span>Use as default STK Push channel</span>
            </label>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
              <Button type="button" variant="secondary" onClick={() => setChannelModal(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={savingChannel}>
                {savingChannel ? "Adding…" : "Add Channel"}
              </Button>
            </div>
          </form>
        </Dialog>

        <ConfirmDialog
          open={Boolean(pendingAction)}
          onClose={() => setPendingAction(null)}
          onConfirm={executeChannelAction}
          loading={actionBusy}
          variant={pendingAction?.type === "delete" ? "danger" : pendingAction?.type === "toggle" ? "warning" : "primary"}
          title={
            pendingAction?.type === "delete"
              ? `Remove ${pendingAction.channel.label}?`
              : pendingAction?.type === "default"
                ? `Set ${pendingAction.channel.label} as default?`
                : `${pendingAction?.channel.status === "ACTIVE" ? "Pause" : "Activate"} ${pendingAction?.channel.label}?`
          }
          description={
            pendingAction?.type === "delete"
              ? `Shortcode ${pendingAction.channel.shortcode_or_account} will be removed from this school.`
              : pendingAction?.type === "default"
                ? `All new Bursar and Parent Portal STK Push requests will use ${pendingAction.channel.shortcode_or_account}.`
                : pendingAction?.channel.status === "ACTIVE"
                  ? "Pausing stops new STK fee prompts on this shortcode while keeping past receipts intact."
                  : "Activating enables this shortcode for new fee collections."
          }
          consequence={
            pendingAction?.type === "delete"
              ? "Historical M-Pesa ledger receipts remain untouched, but staff can no longer send STK prompts through this channel."
              : undefined
          }
          confirmLabel={
            pendingAction?.type === "delete"
              ? "Remove Channel"
              : pendingAction?.type === "default"
                ? "Set Default"
                : pendingAction?.channel.status === "ACTIVE"
                  ? "Pause Channel"
                  : "Activate Channel"
          }
        />
      </div>
    </ErrorBoundary>
  );
}