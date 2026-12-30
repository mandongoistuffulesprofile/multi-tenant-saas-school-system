import { useState, useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { api } from "../lib/api";
import { useAuthStore } from "../lib/authStore";
import { useCustomizationsStore } from "../lib/customizations";
import DataTable from "../components/organisms/DataTable";
import Dialog from "../components/dialog/Dialog";
import ConfirmDialog from "../components/dialog/ConfirmDialog";
import Button from "../components/atoms/Button";
import Badge from "../components/atoms/Badge";
import Input from "../components/atoms/Input";
import { FormField } from "../components/molecules/FormField";
import Skeleton from "../components/atoms/Skeleton";
import { ErrorBoundary } from "../components/organisms/ErrorBoundary";
import { useToast } from "../components/toast/ToastProvider";

type Template = {
  template_id: string;
  tenant_id: string;
  template_name: string;
  channel: string;
  subject: string | null;
  body_text: string;
  body_html: string | null;
  is_active: boolean;
  is_default: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

type Message = {
  message_id: string;
  tenant_id: string;
  template_id: string | null;
  recipient_type: string;
  recipient_id: string;
  channel: string;
  recipient_address: string;
  subject: string | null;
  body_text: string;
  status: string;
  provider_message_id: string | null;
  sent_at: string | null;
  delivered_at: string | null;
  read_at: string | null;
  error_message: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

type Broadcast = {
  broadcast_id: string;
  tenant_id: string;
  broadcast_name: string;
  channel: string;
  target_audience: string;
  target_grade_ids: string | null;
  subject: string | null;
  body_text: string;
  status: string;
  scheduled_at: string | null;
  sent_at: string | null;
  completed_at: string | null;
  total_recipients: number;
  sent_count: number;
  failed_count: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

type OptOut = {
  opt_out_id: string;
  tenant_id: string;
  user_id: string;
  channel: string;
  reason: string | null;
  opted_out_at: string;
  opted_back_in_at: string | null;
  is_active: boolean;
};

type Grade = {
  grade_id: string;
  grade_label: string;
};

type ContactOption = {
  id: string;
  label: string;
};

const CHANNEL_OPTIONS = ["SMS", "WHATSAPP", "EMAIL"];
const AUDIENCE_OPTIONS = [
  { value: "ALL", label: "All Parents & Guardians" },
  { value: "GRADE", label: "Specific Grade(s)" },
  { value: "STREAM", label: "Specific Stream" },
  { value: "ARREARS", label: "Parents with Fee Balances" },
];
const PLACEHOLDERS = ["{{learner_name}}", "{{guardian_name}}", "{{balance_kes}}", "{{school_name}}"];

export default function CommsPage() {
  const { tenantId } = useAuthStore();
  const smsSender = useCustomizationsStore((s) => s.data.school_preferences.default_sms_sender);
  const loadCustomizations = useCustomizationsStore((s) => s.load);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [grades, setGrades] = useState<Grade[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [broadcasts, setBroadcasts] = useState<Broadcast[]>([]);
  const [optOuts, setOptOuts] = useState<OptOut[]>([]);
  const [contacts, setContacts] = useState<ContactOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [moduleDisabled, setModuleDisabled] = useState(false);
  const [activeTab, setActiveTab] = useState<"templates" | "messages" | "broadcasts" | "optouts">("messages");
  const { t } = useTranslation();
  const { toast } = useToast();
  const navigate = useNavigate();

  // Template modal
  const [templateModal, setTemplateModal] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<Template | null>(null);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [templateForm, setTemplateForm] = useState({
    template_name: "",
    channel: "SMS",
    subject: "",
    body_text: "",
    is_default: false,
  });

  // Broadcast modal
  const [broadcastModal, setBroadcastModal] = useState(false);
  const [savingBroadcast, setSavingBroadcast] = useState(false);
  const [broadcastForm, setBroadcastForm] = useState({
    broadcast_name: "",
    channel: "SMS",
    subject: "",
    body_text: "",
    template_id: "",
    audience_mode: "ALL",
    grade_ids: [] as string[],
    arrears_over: "",
  });

  // Opt-out modal
  const [optOutModal, setOptOutModal] = useState(false);
  const [savingOptOut, setSavingOptOut] = useState(false);
  const [optOutForm, setOptOutForm] = useState({
    user_id: "",
    channel: "SMS",
    reason: "",
    opt_out: true,
  });

  // Confirm dialogs
  const [deleteTemplateTarget, setDeleteTemplateTarget] = useState<Template | null>(null);
  const [sendBroadcastTarget, setSendBroadcastTarget] = useState<Broadcast | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  useEffect(() => {
    void loadCustomizations(tenantId);
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId]);

  const loadAll = () => {
    Promise.all([
      api.get("/comms/templates"),
      api.get("/comms/messages"),
      api.get("/comms/broadcasts"),
      api.get("/comms/opt-outs"),
      api.get("/structure/grades").catch(() => ({ data: [] })),
      api.get("/guardians").catch(() => ({ data: [] })),
      api.get("/staff").catch(() => ({ data: [] })),
    ])
      .then(([tRes, mRes, bRes, oRes, gRes, guarRes, staffRes]) => {
        setTemplates(Array.isArray(tRes.data) ? tRes.data : []);
        setGrades(Array.isArray(gRes.data) ? gRes.data : []);
        setMessages(Array.isArray(mRes.data) ? mRes.data : []);
        setBroadcasts(Array.isArray(bRes.data) ? bRes.data : []);
        setOptOuts(Array.isArray(oRes.data) ? oRes.data : []);
        const guardianOpts: ContactOption[] = (Array.isArray(guarRes.data) ? guarRes.data : []).map((g: any) => ({
          id: g.user_id || g.guardian_id,
          label: `${g.full_name || "Guardian"} · ${g.phone_number || g.email || "Parent"}`,
        }));
        const staffOpts: ContactOption[] = (Array.isArray(staffRes.data) ? staffRes.data : []).map((s: any) => ({
          id: s.user_id || s.membership_id,
          label: `${`${s.first_name || ""} ${s.last_name || ""}`.trim() || s.email} (${s.role})`,
        }));
        setContacts([...guardianOpts, ...staffOpts]);
        setLoading(false);
      })
      .catch((err: any) => {
        if (err?.response?.data?.code === "MODULE_DISABLED" || err?.response?.status === 403) {
          setModuleDisabled(true);
        }
        setLoading(false);
      });
  };

  const contactLabelFor = (userId: string) =>
    contacts.find((c) => c.id === userId)?.label || `${userId.slice(0, 8)}…`;

  // Template CRUD
  const resetTemplateForm = () => {
    setTemplateForm({ template_name: "", channel: "SMS", subject: "", body_text: "", is_default: false });
    setEditingTemplate(null);
  };

  const handleTemplateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingTemplate(true);
    try {
      if (editingTemplate) {
        await api.patch(`/comms/templates/${editingTemplate.template_id}`, {
          template_name: templateForm.template_name,
          subject: templateForm.subject || undefined,
          body_text: templateForm.body_text,
          is_active: true,
          is_default: templateForm.is_default,
        });
        toast(`Updated "${templateForm.template_name}" template.`, { title: "Template saved", type: "success" });
      } else {
        await api.post("/comms/templates", {
          template_name: templateForm.template_name,
          channel: templateForm.channel,
          subject: templateForm.subject || undefined,
          body_text: templateForm.body_text,
          is_default: templateForm.is_default,
        });
        toast(`Created "${templateForm.template_name}" for ${templateForm.channel}.`, {
          title: "Template created",
          type: "success",
        });
      }
      setTemplateModal(false);
      resetTemplateForm();
      api.get("/comms/templates").then((res) => setTemplates(Array.isArray(res.data) ? res.data : []));
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to save template.", { type: "error" });
    } finally {
      setSavingTemplate(false);
    }
  };

  const openCreateTemplate = () => {
    resetTemplateForm();
    setTemplateModal(true);
  };

  const openEditTemplate = (template: Template) => {
    setTemplateForm({
      template_name: template.template_name,
      channel: template.channel,
      subject: template.subject || "",
      body_text: template.body_text,
      is_default: template.is_default,
    });
    setEditingTemplate(template);
    setTemplateModal(true);
  };

  const handleConfirmDeleteTemplate = async () => {
    if (!deleteTemplateTarget) return;
    setConfirmBusy(true);
    try {
      await api.delete(`/comms/templates/${deleteTemplateTarget.template_id}`);
      toast(`Removed template "${deleteTemplateTarget.template_name}".`, {
        title: "Template deleted",
        type: "success",
      });
      setDeleteTemplateTarget(null);
      api.get("/comms/templates").then((res) => setTemplates(Array.isArray(res.data) ? res.data : []));
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to delete template.", { type: "error" });
    } finally {
      setConfirmBusy(false);
    }
  };

  // Broadcast CRUD
  const resetBroadcastForm = () => {
    setBroadcastForm({
      broadcast_name: "",
      channel: "SMS",
      subject: "",
      body_text: "",
      template_id: "",
      audience_mode: "ALL",
      grade_ids: [],
      arrears_over: "",
    });
  };

  const handleBroadcastSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingBroadcast(true);
    try {
      const audience: any = { target_audience: broadcastForm.audience_mode };
      if (broadcastForm.audience_mode === "GRADE" || broadcastForm.audience_mode === "STREAM") {
        audience.target_grade_ids = broadcastForm.grade_ids;
      }
      if (broadcastForm.audience_mode === "ARREARS") {
        audience.arrears_over = parseFloat(broadcastForm.arrears_over) || 0;
      }

      await api.post("/comms/broadcasts", {
        broadcast_name: broadcastForm.broadcast_name,
        channel: broadcastForm.channel,
        subject: broadcastForm.subject || undefined,
        body_text: broadcastForm.body_text,
        template_id: broadcastForm.template_id || undefined,
        audience,
      });
      toast(`Saved draft "${broadcastForm.broadcast_name}". Review and click Send when ready to dispatch.`, {
        title: "Broadcast saved as draft",
        type: "success",
      });
      setBroadcastModal(false);
      resetBroadcastForm();
      api.get("/comms/broadcasts").then((res) => setBroadcasts(Array.isArray(res.data) ? res.data : []));
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to create broadcast.", { type: "error" });
    } finally {
      setSavingBroadcast(false);
    }
  };

  const openCreateBroadcast = () => {
    resetBroadcastForm();
    setBroadcastModal(true);
  };

  const handleConfirmSendBroadcast = async () => {
    if (!sendBroadcastTarget) return;
    setConfirmBusy(true);
    try {
      await api.post(`/comms/broadcasts/${sendBroadcastTarget.broadcast_id}/send`);
      toast(
        `Queued "${sendBroadcastTarget.broadcast_name}" via ${sendBroadcastTarget.channel}. Track individual delivery under the Messages tab.`,
        {
          title: "Broadcast queued",
          type: "success",
        },
      );
      setSendBroadcastTarget(null);
      api.get("/comms/broadcasts").then((res) => setBroadcasts(Array.isArray(res.data) ? res.data : []));
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to send broadcast.", { type: "error" });
    } finally {
      setConfirmBusy(false);
    }
  };

  // Message retry
  const retryMessage = async (messageId: string) => {
    try {
      await api.post(`/comms/messages/${messageId}/retry`);
      toast("Message placed back in the delivery queue.", { title: "Re-queued", type: "success" });
      api.get("/comms/messages").then((res) => setMessages(Array.isArray(res.data) ? res.data : []));
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to retry message.", { type: "error" });
    }
  };

  // Opt-out CRUD
  const resetOptOutForm = () => {
    setOptOutForm({ user_id: "", channel: "SMS", reason: "", opt_out: true });
  };

  const handleOptOutSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingOptOut(true);
    try {
      await api.post("/comms/opt-outs", {
        user_id: optOutForm.user_id,
        channel: optOutForm.channel,
        reason: optOutForm.reason || undefined,
        opt_out: optOutForm.opt_out,
      });
      toast(
        optOutForm.opt_out
          ? "Contact will no longer receive bulk messages on this channel."
          : "Opt-out lifted; contact can receive messages again.",
        {
          title: optOutForm.opt_out ? "Opt-out recorded" : "Opt-out lifted",
          type: "success",
        },
      );
      setOptOutModal(false);
      resetOptOutForm();
      api.get("/comms/opt-outs").then((res) => setOptOuts(Array.isArray(res.data) ? res.data : []));
    } catch (err: any) {
      toast(err.response?.data?.message || "Failed to save opt-out.", { type: "error" });
    } finally {
      setSavingOptOut(false);
    }
  };

  const openCreateOptOut = () => {
    resetOptOutForm();
    setOptOutModal(true);
  };

  const statusBadge = (status: string) => {
    const variant =
      status === "SENT" || status === "DELIVERED"
        ? "success"
        : status === "QUEUED"
          ? "info"
          : status === "FAILED"
            ? "danger"
            : status === "DRAFT"
              ? "default"
              : "warning";
    return <Badge variant={variant}>{status}</Badge>;
  };

  const fmtDate = (d: string | null) => {
    if (!d) return "—";
    const dt = new Date(d);
    return isNaN(dt.getTime())
      ? d
      : dt.toLocaleDateString(undefined, {
          day: "2-digit",
          month: "short",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        });
  };

  const smsStats = (text: string) => {
    const len = text.length;
    const segments = len === 0 ? 0 : Math.ceil(len / 160);
    return `${len} chars · ${segments} SMS segment${segments === 1 ? "" : "s"}`;
  };

  return (
    <ErrorBoundary>
      <div className="space-y-6 max-w-6xl mx-auto">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-display">Communications</h1>
            <p className="text-body">
              Send announcements and fee reminders via SMS, WhatsApp, or email. Default sender ID:{" "}
              <span className="font-mono font-medium text-slate-900 dark:text-slate-100 dark:text-slate-50">{smsSender || "SHULEYETU"}</span>.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {activeTab === "templates" && (
              <Button variant="primary" onClick={openCreateTemplate}>
                Add Template
              </Button>
            )}
            {activeTab === "broadcasts" && (
              <Button variant="primary" onClick={openCreateBroadcast}>
                Create Broadcast
              </Button>
            )}
            {activeTab === "optouts" && (
              <Button variant="primary" onClick={openCreateOptOut}>
                Record Opt-out
              </Button>
            )}
            <Link to="/comms/compose" className="btn-secondary inline-flex items-center">
              Compose Individual Message
            </Link>
          </div>
        </div>

        <div className="border-b border-slate-200 dark:border-slate-700 dark:border-slate-600">
          <nav className="flex flex-wrap gap-6" aria-label="Communications tabs">
            {[
              { id: "messages", label: `Delivery Log (${messages.length})` },
              { id: "broadcasts", label: `Broadcasts (${broadcasts.length})` },
              { id: "templates", label: `Templates (${templates.length})` },
              { id: "optouts", label: `Opt-outs (${optOuts.length})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={`py-3 px-1 border-b-2 font-medium text-sm ${
                  activeTab === tab.id
                    ? "border-brand-800 text-brand-800"
                    : "border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:text-slate-100 dark:text-slate-50"
                }`}
                onClick={() => setActiveTab(tab.id as any)}
              >
                {tab.label}
              </button>
            ))}
          </nav>
        </div>

        {loading ? (
          <Skeleton rows={5} columns={4} />
        ) : moduleDisabled ? (
          <div className="card p-8 text-center space-y-2">
            <h2 className="text-subheading text-slate-900 dark:text-slate-100 dark:text-slate-50">Communications module is disabled</h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
              This school has turned off the Communications module. Turn it back on under Module Settings to use templates, broadcasts, and notices.
            </p>
          </div>
        ) : (
          <>
            {activeTab === "templates" && (
              <DataTable
                data={templates}
                emptyMessage="No message templates yet."
                columns={[
                  { key: "template_name", header: "Template Name" },
                  { key: "channel", header: "Channel" },
                  { key: "subject", header: "Subject", render: (r) => r.subject || "—" },
                  {
                    key: "is_active",
                    header: "Status",
                    render: (r) => (
                      <Badge variant={r.is_active ? "success" : "default"}>
                        {r.is_active ? "Active" : "Inactive"}
                      </Badge>
                    ),
                  },
                  { key: "is_default", header: "Default", render: (r) => (r.is_default ? "Yes" : "No") },
                  {
                    key: "actions",
                    header: "Actions",
                    render: (r) => (
                      <div className="flex gap-2">
                        <button
                          type="button"
                          className="px-2 py-1 text-sm font-medium text-brand-800 hover:underline"
                          onClick={() => openEditTemplate(r)}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="px-2 py-1 text-sm font-medium text-red-700 dark:text-red-300 hover:underline"
                          onClick={() => setDeleteTemplateTarget(r)}
                        >
                          Delete
                        </button>
                      </div>
                    ),
                  },
                ]}
              />
            )}

            {activeTab === "broadcasts" && (
              <DataTable
                data={broadcasts}
                emptyMessage="No broadcasts created yet."
                columns={[
                  { key: "broadcast_name", header: "Campaign Name" },
                  { key: "channel", header: "Channel" },
                  { key: "target_audience", header: "Audience" },
                  { key: "status", header: "Status", render: (r) => statusBadge(r.status) },
                  {
                    key: "total_recipients",
                    header: "Recipients",
                    render: (r) => <span className="tabular-nums">{r.total_recipients ?? 0}</span>,
                  },
                  {
                    key: "sent_count",
                    header: "Sent",
                    render: (r) => <span className="tabular-nums">{r.sent_count ?? 0}</span>,
                  },
                  { key: "created_at", header: "Created", render: (r) => fmtDate(r.created_at) },
                  {
                    key: "actions",
                    header: "Actions",
                    render: (r) => (
                      <div className="flex gap-2">
                        {r.status === "DRAFT" && (
                          <button
                            type="button"
                            className="px-2 py-1 text-sm font-medium text-brand-800 hover:underline"
                            onClick={() => setSendBroadcastTarget(r)}
                          >
                            Send Now
                          </button>
                        )}
                        <button
                          type="button"
                          className="px-2 py-1 text-sm font-medium text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:underline"
                          onClick={() => navigate(`/comms/compose?broadcast=${r.broadcast_id}`)}
                        >
                          View
                        </button>
                      </div>
                    ),
                  },
                ]}
              />
            )}

            {activeTab === "messages" && (
              <DataTable
                data={messages}
                emptyMessage="No messages dispatched yet."
                columns={[
                  { key: "channel", header: "Channel" },
                  { key: "recipient_type", header: "Recipient Type" },
                  { key: "recipient_address", header: "Phone / Email" },
                  { key: "status", header: "Status", render: (r) => statusBadge(r.status) },
                  { key: "error_message", header: "Delivery Note", render: (r) => r.error_message || "—" },
                  { key: "created_at", header: "Queued At", render: (r) => fmtDate(r.created_at) },
                  {
                    key: "actions",
                    header: "Actions",
                    render: (r) =>
                      r.status === "FAILED" ? (
                        <button
                          type="button"
                          className="px-2 py-1 text-sm font-medium text-brand-800 hover:underline"
                          onClick={() => retryMessage(r.message_id)}
                        >
                          Retry
                        </button>
                      ) : (
                        <span className="text-slate-400 dark:text-slate-400">—</span>
                      ),
                  },
                ]}
              />
            )}

            {activeTab === "optouts" && (
              <DataTable
                data={optOuts}
                emptyMessage="No opt-outs recorded"
                columns={[
                  { key: "user_id", header: "Contact", render: (r) => contactLabelFor(r.user_id) },
                  { key: "channel", header: "Channel" },
                  { key: "reason", header: "Reason", render: (r) => r.reason || "—" },
                  { key: "opted_out_at", header: "Opted Out", render: (r) => fmtDate(r.opted_out_at) },
                  {
                    key: "is_active",
                    header: "Blocked",
                    render: (r) => (
                      <Badge variant={r.is_active ? "danger" : "success"}>
                        {r.is_active ? "Opted Out" : "Active"}
                      </Badge>
                    ),
                  },
                  {
                    key: "actions",
                    header: "Actions",
                    render: (r) =>
                      r.is_active ? (
                        <button
                          type="button"
                          className="px-2 py-1 text-sm font-medium text-brand-800 hover:underline"
                          onClick={() => {
                            api
                              .post("/comms/opt-outs", { user_id: r.user_id, channel: r.channel, opt_out: false })
                              .then(() => {
                                toast("Contact can receive announcements on this channel again.", {
                                  title: "Opt-out lifted",
                                  type: "success",
                                });
                                api
                                  .get("/comms/opt-outs")
                                  .then((res) => setOptOuts(Array.isArray(res.data) ? res.data : []));
                              })
                              .catch((err: any) =>
                                toast(err.response?.data?.message || "Failed to lift opt-out.", { type: "error" }),
                              );
                          }}
                        >
                          Restore Messaging
                        </button>
                      ) : (
                        <span className="text-slate-400 dark:text-slate-400">—</span>
                      ),
                  },
                ]}
              />
            )}
          </>
        )}

        <Dialog
          open={templateModal}
          onClose={() => {
            setTemplateModal(false);
            resetTemplateForm();
          }}
          title={editingTemplate ? "Edit Message Template" : "Add Message Template"}
          className="max-w-2xl"
        >
          <form onSubmit={handleTemplateSubmit} className="space-y-4">
            <FormField label="Template Name" required>
              <Input
                id="tpl-name"
                required
                placeholder="e.g. Term 1 Fee Reminder"
                value={templateForm.template_name}
                onChange={(e) => setTemplateForm({ ...templateForm, template_name: e.target.value })}
              />
            </FormField>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label="Channel" required>
                <select
                  id="tpl-channel"
                  required
                  className="input-field"
                  value={templateForm.channel}
                  onChange={(e) => setTemplateForm({ ...templateForm, channel: e.target.value })}
                >
                  {CHANNEL_OPTIONS.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </FormField>
              <FormField label="Subject (Email / WhatsApp)" helper="Ignored for SMS.">
                <Input
                  id="tpl-subject"
                  placeholder="Optional subject line"
                  value={templateForm.subject}
                  onChange={(e) => setTemplateForm({ ...templateForm, subject: e.target.value })}
                />
              </FormField>
            </div>
            <FormField
              label="Message Body"
              required
              helper={
                templateForm.channel === "SMS"
                  ? `${smsStats(templateForm.body_text)}. Click a placeholder below to insert it.`
                  : "Click a placeholder below to insert it into the message."
              }
            >
              <textarea
                id="tpl-body"
                required
                rows={5}
                className="input-field text-sm"
                placeholder="Dear {{guardian_name}}, kindly note {{learner_name}}'s fee balance is KES {{balance_kes}}."
                value={templateForm.body_text}
                onChange={(e) => setTemplateForm({ ...templateForm, body_text: e.target.value })}
              />
            </FormField>
            <div className="flex flex-wrap gap-1.5">
              {PLACEHOLDERS.map((token) => (
                <button
                  key={token}
                  type="button"
                  onClick={() =>
                    setTemplateForm((prev) => ({
                      ...prev,
                      body_text: `${prev.body_text}${prev.body_text && !prev.body_text.endsWith(" ") ? " " : ""}${token}`,
                    }))
                  }
                  className="rounded-md border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 px-2 py-1 text-xs font-mono text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:border-brand-700 hover:text-brand-800"
                >
                  + {token}
                </button>
              ))}
            </div>
            <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 cursor-pointer">
              <input
                type="checkbox"
                checked={templateForm.is_default}
                onChange={(e) => setTemplateForm({ ...templateForm, is_default: e.target.checked })}
              />
              <span>Set as default template for {templateForm.channel}</span>
            </label>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
              <Button
                variant="secondary"
                onClick={() => {
                  setTemplateModal(false);
                  resetTemplateForm();
                }}
              >
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={savingTemplate}>
                {editingTemplate ? "Update Template" : "Create Template"}
              </Button>
            </div>
          </form>
        </Dialog>

        <Dialog
          open={broadcastModal}
          onClose={() => {
            setBroadcastModal(false);
            resetBroadcastForm();
          }}
          title="Create Broadcast Campaign"
          className="max-w-2xl"
        >
          <form onSubmit={handleBroadcastSubmit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label="Campaign Name" required>
                <Input
                  required
                  value={broadcastForm.broadcast_name}
                  onChange={(e) => setBroadcastForm({ ...broadcastForm, broadcast_name: e.target.value })}
                  placeholder="e.g. Term 2 Closing Notice"
                />
              </FormField>
              <FormField label="Channel" required>
                <select
                  className="input-field"
                  value={broadcastForm.channel}
                  onChange={(e) => setBroadcastForm({ ...broadcastForm, channel: e.target.value })}
                >
                  {CHANNEL_OPTIONS.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </FormField>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label="Prefill from Template (optional)">
                <select
                  className="input-field"
                  value={broadcastForm.template_id}
                  onChange={(e) => {
                    const tplId = e.target.value;
                    const tpl = templates.find((item) => item.template_id === tplId);
                    setBroadcastForm({
                      ...broadcastForm,
                      template_id: tplId,
                      subject: tpl?.subject ?? broadcastForm.subject,
                      body_text: tpl?.body_text ?? broadcastForm.body_text,
                    });
                  }}
                >
                  <option value="">Write a fresh message</option>
                  {templates
                    .filter((t) => t.channel === broadcastForm.channel)
                    .map((t) => (
                      <option key={t.template_id} value={t.template_id}>
                        {t.template_name}
                      </option>
                    ))}
                </select>
              </FormField>
              <FormField label="Subject (Email / WhatsApp)">
                <Input
                  value={broadcastForm.subject}
                  onChange={(e) => setBroadcastForm({ ...broadcastForm, subject: e.target.value })}
                  placeholder="Optional subject"
                />
              </FormField>
            </div>
            <FormField label="Audience" required>
              <select
                className="input-field"
                value={broadcastForm.audience_mode}
                onChange={(e) => setBroadcastForm({ ...broadcastForm, audience_mode: e.target.value })}
              >
                {AUDIENCE_OPTIONS.map((a) => (
                  <option key={a.value} value={a.value}>
                    {a.label}
                  </option>
                ))}
              </select>
            </FormField>
            {(broadcastForm.audience_mode === "GRADE" || broadcastForm.audience_mode === "STREAM") && (
              <div className="space-y-1.5">
                <label className="label">Target Grades</label>
                <div className="flex flex-wrap gap-2">
                  {grades.length === 0 && <p className="text-xs text-slate-500 dark:text-slate-400">No grades configured yet.</p>}
                  {grades.map((g) => (
                    <button
                      key={g.grade_id}
                      type="button"
                      onClick={() =>
                        setBroadcastForm({
                          ...broadcastForm,
                          grade_ids: broadcastForm.grade_ids.includes(g.grade_id)
                            ? broadcastForm.grade_ids.filter((id) => id !== g.grade_id)
                            : [...broadcastForm.grade_ids, g.grade_id],
                        })
                      }
                      className={`px-3 py-1.5 text-xs rounded-md border transition ${
                        broadcastForm.grade_ids.includes(g.grade_id)
                          ? "bg-brand-800 text-white border-brand-800"
                          : "bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 border-slate-300 dark:border-slate-700 dark:border-slate-600 hover:border-brand-800"
                      }`}
                    >
                      {g.grade_label}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {broadcastForm.audience_mode === "ARREARS" && (
              <FormField label="Minimum Fee Balance (KES)" helper="Only parents owing at least this amount receive the reminder.">
                <Input
                  type="number"
                  min="0"
                  placeholder="e.g. 1000"
                  value={broadcastForm.arrears_over}
                  onChange={(e) => setBroadcastForm({ ...broadcastForm, arrears_over: e.target.value })}
                />
              </FormField>
            )}
            <FormField
              label="Message Body"
              required
              helper={
                broadcastForm.channel === "SMS"
                  ? `${smsStats(broadcastForm.body_text)} · 160 characters per SMS credit.`
                  : "Saved as a draft first so you can review before dispatching."
              }
            >
              <textarea
                className="input-field min-h-[140px] resize-y"
                required
                value={broadcastForm.body_text}
                onChange={(e) => setBroadcastForm({ ...broadcastForm, body_text: e.target.value })}
                placeholder="Type your announcement to parents…"
              />
            </FormField>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
              <Button
                variant="secondary"
                onClick={() => {
                  setBroadcastModal(false);
                  resetBroadcastForm();
                }}
              >
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={savingBroadcast}>
                Save Draft Broadcast
              </Button>
            </div>
          </form>
        </Dialog>

        <Dialog
          open={optOutModal}
          onClose={() => {
            setOptOutModal(false);
            resetOptOutForm();
          }}
          title="Record Messaging Opt-out"
          className="max-w-md"
        >
          <form onSubmit={handleOptOutSubmit} className="space-y-4">
            <FormField label="Parent / Staff Contact" required helper="Choose from directory or paste contact ID if external.">
              {contacts.length > 0 ? (
                <select
                  required
                  className="input-field"
                  value={optOutForm.user_id}
                  onChange={(e) => setOptOutForm({ ...optOutForm, user_id: e.target.value })}
                >
                  <option value="">Select guardian or staff member…</option>
                  {contacts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              ) : (
                <Input
                  id="opt-user"
                  required
                  placeholder="Guardian or staff ID"
                  value={optOutForm.user_id}
                  onChange={(e) => setOptOutForm({ ...optOutForm, user_id: e.target.value })}
                />
              )}
            </FormField>
            <FormField label="Channel" required>
              <select
                id="opt-channel"
                required
                className="input-field"
                value={optOutForm.channel}
                onChange={(e) => setOptOutForm({ ...optOutForm, channel: e.target.value })}
              >
                {CHANNEL_OPTIONS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label="Reason">
              <textarea
                id="opt-reason"
                rows={2}
                className="input-field"
                placeholder="e.g. Parent requested email-only notices"
                value={optOutForm.reason}
                onChange={(e) => setOptOutForm({ ...optOutForm, reason: e.target.value })}
              />
            </FormField>
            <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 cursor-pointer">
              <input
                type="checkbox"
                checked={optOutForm.opt_out}
                onChange={(e) => setOptOutForm({ ...optOutForm, opt_out: e.target.checked })}
              />
              <span>Block bulk messages on this channel (uncheck to restore)</span>
            </label>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
              <Button
                variant="secondary"
                onClick={() => {
                  setOptOutModal(false);
                  resetOptOutForm();
                }}
              >
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={savingOptOut}>
                Save Opt-out
              </Button>
            </div>
          </form>
        </Dialog>

        <ConfirmDialog
          open={deleteTemplateTarget !== null}
          onClose={() => setDeleteTemplateTarget(null)}
          onConfirm={handleConfirmDeleteTemplate}
          loading={confirmBusy}
          variant="danger"
          // Deleting a template cannot be undone and every staff member loses it
          // from the picker, so the operator types the word to confirm.
          tier={3}
          requireTypedMatch="DELETE"
          title={
            deleteTemplateTarget
              ? `Delete template "${deleteTemplateTarget.template_name}"?`
              : "Delete template?"
          }
          description="Staff will no longer be able to pick this template when sending broadcasts."
          consequence="Messages already sent with this template remain in the delivery log."
          confirmLabel="Delete Template"
        />

        <ConfirmDialog
          open={sendBroadcastTarget !== null}
          onClose={() => setSendBroadcastTarget(null)}
          onConfirm={handleConfirmSendBroadcast}
          loading={confirmBusy}
          variant="warning"
          title={
            sendBroadcastTarget
              ? `Send "${sendBroadcastTarget.broadcast_name}" now?`
              : "Send broadcast now?"
          }
          description={
            sendBroadcastTarget
              ? `Channel: ${sendBroadcastTarget.channel} · Audience: ${sendBroadcastTarget.target_audience}.`
              : ""
          }
          consequence="Messages will be queued immediately to all matched parents and cannot be recalled once dispatched."
          confirmLabel="Send Broadcast"
        />
      </div>
    </ErrorBoundary>
  );
}