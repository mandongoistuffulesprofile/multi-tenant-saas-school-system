import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../lib/api";
import Skeleton from "../components/atoms/Skeleton";
import { ErrorBoundary } from "../components/organisms/ErrorBoundary";
import { useToast } from "../components/toast/ToastProvider";
import Dialog from "../components/dialog/Dialog";
import Button from "../components/atoms/Button";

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

export default function IntegrationsPage() {
  const [channels, setChannels] = useState<PaymentChannel[]>([]);
  const [financeSettings, setFinanceSettings] = useState<FinanceSettings | null>(null);
  const [channelModal, setChannelModal] = useState(false);
  const [channelForm, setChannelForm] = useState({
    channel_type: "PAYBILL",
    shortcode_or_account: "",
    label: "",
    environment: "SANDBOX",
    is_default: false,
    status: "ACTIVE",
    reference_format: "{INVOICE}-{LEARNER}-{DATE}",
  });
  const [savingChannel, setSavingChannel] = useState(false);
  const [savingFinance, setSavingFinance] = useState(false);
  const [loading, setLoading] = useState(true);
  const { t } = useTranslation();
  const { toast } = useToast();

  const load = () => {
    Promise.all([
      api.get("/school/integrations/channels"),
      api.get("/school/finance-settings"),
    ]).then(([channelsRes, financeRes]) => {
      setChannels(Array.isArray(channelsRes.data) ? channelsRes.data : []);
      setFinanceSettings(financeRes.data);
      setLoading(false);
    }).catch(() => setLoading(false));
  };

  useEffect(() => { load(); }, []);

  const saveFinanceSettings = async (patch: Partial<FinanceSettings>) => {
    setSavingFinance(true);
    try {
      const updated = { ...financeSettings, ...patch };
      await api.put("/school/finance-settings", updated);
      toast("Finance settings saved", { type: "success" });
      load();
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to save settings", { type: "error" });
    } finally {
      setSavingFinance(false);
    }
  };

  const createChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingChannel(true);
    try {
      await api.post("/school/integrations/channels", channelForm);
      toast("Payment channel created", { type: "success" });
      setChannelModal(false);
      setChannelForm({ channel_type: "PAYBILL", shortcode_or_account: "", label: "", environment: "SANDBOX", is_default: false, status: "ACTIVE", reference_format: "{INVOICE}-{LEARNER}-{DATE}" });
      load();
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to create channel", { type: "error" });
    } finally {
      setSavingChannel(false);
    }
  };

  const statusBadge = (status: string) => {
    const s = String(status || "").toLowerCase();
    const cls = s === "healthy" || s === "active"
      ? "bg-green-100 text-green-700"
      : s === "unconfigured" || s === "degraded"
        ? "bg-amber-100 text-amber-700"
        : "bg-gray-100 text-gray-600";
    return <span className={`px-2 py-1 rounded-full text-xs font-medium ${cls}`}>{status}</span>;
  };

  const presetOptions = [
    { value: "CUSTOM", label: "Custom" },
    { value: "PUBLIC_FREE", label: "Public Free (FPE/FDSE)" },
    { value: "PRIVATE_FEE", label: "Private Fee Paying" },
  ];

  return (
    <ErrorBoundary>
      <div className="min-h-screen bg-gray-50 p-4">
        <div className="max-w-4xl mx-auto">
          <h2 className="text-heading mb-6">Integrations</h2>
          {loading ? (
            <Skeleton rows={6} columns={3} />
          ) : (
            <>
              <div className="card p-6 mb-6">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-body font-semibold text-gray-900">Payment Channels</h3>
                  <Button size="sm" onClick={() => setChannelModal(true)}>
                    Add Channel
                  </Button>
                </div>
                {channels.length === 0 ? (
                  <div className="text-center py-8 text-gray-500">No payment channels configured</div>
                ) : (
                  <div className="space-y-3">
                    {channels.map((ch) => (
                      <div key={ch.channel_id} className="flex justify-between items-center p-4 border border-gray-200 rounded-xl">
                        <div>
                          <div className="font-medium text-gray-900">{ch.label || ch.channel_id}</div>
                          <div className="text-caption">{ch.channel_type} • {ch.shortcode_or_account}</div>
                          <div className="text-caption text-gray-500">Env: {ch.environment} | Ref: {ch.reference_format}</div>
                        </div>
                        <div className="flex items-center gap-2">
                          {statusBadge(ch.status)}
                          {ch.is_default && <span className="px-2 py-1 rounded-full text-xs font-medium bg-blue-100 text-blue-700">Default</span>}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="card p-6 mb-6">
                <h3 className="text-body font-semibold text-gray-900 mb-4">Finance Configuration</h3>
                <div className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={financeSettings?.tuition_invoicing}
                        onChange={(e) => saveFinanceSettings({ tuition_invoicing: e.target.checked })}
                        disabled={savingFinance}
                        className="w-4 h-4 rounded border-slate-300 text-brand-800 focus:ring-brand-800"
                      />
                      <span className="text-sm text-gray-700">Tuition Invoicing</span>
                    </label>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={financeSettings?.optional_services}
                        onChange={(e) => saveFinanceSettings({ optional_services: e.target.checked })}
                        disabled={savingFinance}
                        className="w-4 h-4 rounded border-slate-300 text-brand-800 focus:ring-brand-800"
                      />
                      <span className="text-sm text-gray-700">Optional Services</span>
                    </label>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={financeSettings?.capitation_tracking}
                        onChange={(e) => saveFinanceSettings({ capitation_tracking: e.target.checked })}
                        disabled={savingFinance}
                        className="w-4 h-4 rounded border-slate-300 text-brand-800 focus:ring-brand-800"
                      />
                      <span className="text-sm text-gray-700">Capitation Tracking</span>
                    </label>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={financeSettings?.arrears_reminders}
                        onChange={(e) => saveFinanceSettings({ arrears_reminders: e.target.checked })}
                        disabled={savingFinance}
                        className="w-4 h-4 rounded border-slate-300 text-brand-800 focus:ring-brand-800"
                      />
                      <span className="text-sm text-gray-700">Arrears Reminders</span>
                    </label>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={financeSettings?.report_withholding}
                        onChange={(e) => saveFinanceSettings({ report_withholding: e.target.checked })}
                        disabled={savingFinance}
                        className="w-4 h-4 rounded border-slate-300 text-brand-800 focus:ring-brand-800"
                      />
                      <span className="text-sm text-gray-700">Report Withholding</span>
                    </label>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={financeSettings?.gate_arrears_denial}
                        onChange={(e) => saveFinanceSettings({ gate_arrears_denial: e.target.checked })}
                        disabled={savingFinance}
                        className="w-4 h-4 rounded border-slate-300 text-brand-800 focus:ring-brand-800"
                      />
                      <span className="text-sm text-gray-700">Gate Arrears Denial</span>
                    </label>
                  </div>
                  <div>
                    <label className="label">Preset Label</label>
                    <select
                      value={financeSettings?.preset_label || "CUSTOM"}
                      onChange={(e) => saveFinanceSettings({ preset_label: e.target.value })}
                      disabled={savingFinance}
                      className="input-field max-w-xs"
                    >
                      {presetOptions.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="label">Allowed Fee Categories (comma-separated, empty = all)</label>
                    <input
                      type="text"
                      value={financeSettings?.allowed_fee_categories?.join(", ") || ""}
                      onChange={(e) => saveFinanceSettings({ allowed_fee_categories: e.target.value.split(",").map((s) => s.trim()).filter(Boolean) })}
                      disabled={savingFinance}
                      placeholder="e.g. TUITION, TRANSPORT, UNIFORM"
                      className="input-field max-w-md"
                    />
                  </div>
                </div>
              </div>

              <Dialog open={channelModal} onClose={() => setChannelModal(false)} title="Add Payment Channel" className="max-w-md">
                <form onSubmit={createChannel} className="space-y-4">
                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-slate-700">Channel Type *</span>
                    <select
                      required
                      className="input-field"
                      value={channelForm.channel_type}
                      onChange={(e) => setChannelForm({ ...channelForm, channel_type: e.target.value })}
                    >
                      <option value="PAYBILL">Paybill</option>
                      <option value="TILL">Till Number</option>
                      <option value="BANK">Bank</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-slate-700">Shortcode / Account *</span>
                    <input
                      type="text"
                      required
                      className="input-field font-mono"
                      placeholder="e.g. 522522"
                      value={channelForm.shortcode_or_account}
                      onChange={(e) => setChannelForm({ ...channelForm, shortcode_or_account: e.target.value })}
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-slate-700">Label *</span>
                    <input
                      type="text"
                      required
                      className="input-field"
                      placeholder="e.g. Main School Paybill"
                      value={channelForm.label}
                      onChange={(e) => setChannelForm({ ...channelForm, label: e.target.value })}
                    />
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="block">
                      <span className="mb-1 block text-xs font-medium text-slate-700">Environment *</span>
                      <select
                        required
                        className="input-field"
                        value={channelForm.environment}
                        onChange={(e) => setChannelForm({ ...channelForm, environment: e.target.value })}
                      >
                        <option value="SANDBOX">Sandbox</option>
                        <option value="PRODUCTION">Production</option>
                      </select>
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-xs font-medium text-slate-700">Status *</span>
                      <select
                        required
                        className="input-field"
                        value={channelForm.status}
                        onChange={(e) => setChannelForm({ ...channelForm, status: e.target.value })}
                      >
                        <option value="ACTIVE">Active</option>
                        <option value="INACTIVE">Inactive</option>
                        <option value="UNCONFIGURED">Unconfigured</option>
                      </select>
                    </label>
                  </div>
                  <label className="block">
                    <span className="mb-1 block text-xs font-medium text-slate-700">Reference Format</span>
                    <input
                      type="text"
                      className="input-field font-mono text-xs"
                      value={channelForm.reference_format}
                      onChange={(e) => setChannelForm({ ...channelForm, reference_format: e.target.value })}
                      placeholder="{INVOICE}-{LEARNER}-{DATE}"
                    />
                  </label>
                  <label className="inline-flex items-center gap-2 text-sm text-slate-700">
                    <input
                      type="checkbox"
                      className="h-4 w-4 rounded border-slate-300 text-brand-800 focus:ring-brand-800"
                      checked={channelForm.is_default}
                      onChange={(e) => setChannelForm({ ...channelForm, is_default: e.target.checked })}
                    />
                    <span>Set as Default</span>
                  </label>
                  <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                    <Button type="button" variant="secondary" onClick={() => setChannelModal(false)}>Cancel</Button>
                    <Button type="submit" loading={savingChannel}>
                      {savingChannel ? "Creating…" : "Create Channel"}
                    </Button>
                  </div>
                </form>
              </Dialog>
            </>
          )}
        </div>
      </div>
    </ErrorBoundary>
  );
}