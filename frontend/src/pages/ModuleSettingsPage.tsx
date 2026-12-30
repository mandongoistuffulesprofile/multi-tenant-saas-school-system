import React, { useEffect, useState } from "react";
import { api } from "../lib/api";
import { useAuthStore } from "../lib/authStore";
import { ErrorBoundary } from "../components/organisms/ErrorBoundary";
import { useToast } from "../components/toast/ToastProvider";
import Button from "../components/atoms/Button";
import Badge from "../components/atoms/Badge";
import Skeleton from "../components/atoms/Skeleton";

const MODULE_META: Record<string, { label: string; helper: string }> = {
  IN_KIND: {
    label: "In-kind & Value Ledger",
    helper: "Goods, services, and barter credits accepted as fee payment, plus the value ledger.",
  },
  TRANSPORT: {
    label: "Transport",
    helper: "Transport zones, routes, and school bus fee billing.",
  },
  BOARDING: {
    label: "Boarding",
    helper: "Boarding arrangements and boarding fee management.",
  },
  TIMETABLE: {
    label: "Timetable",
    helper: "Class timetables and teaching allocation.",
  },
  PARENT_PORTAL: {
    label: "Parent Portal",
    helper: "Parent and guardian self-service portal, including fee statements and notices.",
  },
  COMMS: {
    label: "Communications",
    helper: "SMS, WhatsApp, and email broadcasts, templates, and notices.",
  },
};

const MODULE_ORDER = ["IN_KIND", "TRANSPORT", "BOARDING", "TIMETABLE", "PARENT_PORTAL", "COMMS"];

export default function ModuleSettingsPage() {
  const { tenantId } = useAuthStore();
  const { toast } = useToast();
  const [modules, setModules] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const res = await api.get("/admin/modules");
      setModules(res.data?.modules ?? res.data ?? {});
    } catch (err: any) {
      toast(err?.response?.data?.message || "Could not load module settings.", { type: "error" });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId]);

  const toggle = async (key: string, value: boolean) => {
    setSavingKey(key);
    const previous = modules[key];
    setModules((prev) => ({ ...prev, [key]: value }));
    try {
      const res = await api.put("/admin/modules", { modules: { [key]: value } });
      setModules(res.data?.modules ?? res.data ?? modules);
      toast(`${MODULE_META[key]?.label || key} is now ${value ? "enabled" : "disabled"}.`, {
        title: "Module updated",
        type: "success",
      });
    } catch (err: any) {
      setModules((prev) => ({ ...prev, [key]: previous }));
      toast(err?.response?.data?.message || "Could not update module.", { type: "error" });
    } finally {
      setSavingKey(null);
    }
  };

  return (
    <ErrorBoundary>
      <div className="max-w-3xl mx-auto space-y-6">
        <div>
          <h1 className="text-heading text-slate-900 dark:text-slate-100 dark:text-slate-50">Module Settings</h1>
          <p className="text-caption mt-1">
            Turn school features on or off. A disabled module hides its menus and blocks its screens.
          </p>
        </div>

        {loading ? (
          <Skeleton rows={6} columns={2} />
        ) : (
          <div className="card p-6 space-y-3">
            {MODULE_ORDER.map((key) => {
              const meta = MODULE_META[key];
              const enabled = modules[key] !== false;
              const busy = savingKey === key;
              return (
                <div
                  key={key}
                  className="flex flex-wrap items-start justify-between gap-3 p-4 border border-slate-200 dark:border-slate-700 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-800"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-sm text-slate-900 dark:text-slate-100 dark:text-slate-50">{meta.label}</span>
                      <Badge variant={enabled ? "success" : "default"}>{enabled ? "Enabled" : "Disabled"}</Badge>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 mt-1 leading-relaxed">{meta.helper}</p>
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={enabled}
                      disabled={busy}
                      onChange={(e) => toggle(key, e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 dark:border-slate-600 text-brand-800 focus:ring-brand-800"
                      aria-label={`Toggle ${meta.label}`}
                    />
                    <span className="text-sm text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{busy ? "Saving…" : enabled ? "On" : "Off"}</span>
                  </label>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </ErrorBoundary>
  );
}