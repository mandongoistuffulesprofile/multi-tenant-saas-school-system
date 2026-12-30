import { useCallback, useEffect, useState } from "react";
import { api } from "../../lib/api";
import type { KNECTool, WeightingProfile } from "../../lib/types";
import Card from "../../components/atoms/Card";
import Badge from "../../components/atoms/Badge";
import Button from "../../components/atoms/Button";
import Dialog from "../../components/dialog/Dialog";
import { FormField } from "../../components/molecules/FormField";
import DataTable from "../../components/organisms/DataTable";
import ViewState from "../../components/organisms/ViewState";
import { useToast } from "../../components/toast/ToastProvider";

type Tab = "weighting" | "knec";

function apiErrorMessage(err: unknown, fallback: string): string {
  return (
    (err as { response?: { data?: { message?: string } } })?.response?.data?.message ||
    fallback
  );
}

const GRADE_OPTIONS = ["G1", "G2", "G3", "G4", "G5", "G6", "G7", "G8", "G9"];

function emptyWeights(): string {
  return JSON.stringify({ G4: 0.2, G5: 0.2, G6: 0.2, EXAM: 0.4 }, null, 2);
}

export default function PlatformReferenceDataPage() {
  const { toast } = useToast();
  const [tab, setTab] = useState<Tab>("weighting");
  const [state, setState] = useState<"loading" | "content" | "error">("loading");
  const [profiles, setProfiles] = useState<WeightingProfile[]>([]);
  const [tools, setTools] = useState<KNECTool[]>([]);

  const [profileOpen, setProfileOpen] = useState(false);
  const [profileEditing, setProfileEditing] = useState<WeightingProfile | null>(null);
  const [profileForm, setProfileForm] = useState({
    name: "",
    description: "",
    grade_id: "G6",
    weights: emptyWeights(),
    is_default: false,
  });

  const [toolOpen, setToolOpen] = useState(false);
  const [toolEditing, setToolEditing] = useState<KNECTool | null>(null);
  const [toolForm, setToolForm] = useState({
    tool_code: "",
    name: "",
    description: "",
    grade_id: "G6",
    assessment_year: new Date().getFullYear(),
    is_active: true,
  });

  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async (showSpinner = true) => {
    if (showSpinner) setState("loading");
    try {
      const [profileRes, toolRes] = await Promise.all([
        api.get<WeightingProfile[]>("/platform/weighting-profiles"),
        api.get<KNECTool[]>("/platform/knec/tools"),
      ]);
      setProfiles(Array.isArray(profileRes.data) ? profileRes.data : []);
      setTools(Array.isArray(toolRes.data) ? toolRes.data : []);
      setState("content");
    } catch {
      setState("error");
    }
  }, []);

  useEffect(() => {
    void load(true);
  }, [load]);

  const openNewProfile = () => {
    setProfileEditing(null);
    setFormError("");
    setProfileForm({
      name: "",
      description: "",
      grade_id: "G6",
      weights: emptyWeights(),
      is_default: false,
    });
    setProfileOpen(true);
  };

  const openEditProfile = (profile: WeightingProfile) => {
    setProfileEditing(profile);
    setFormError("");
    setProfileForm({
      name: profile.name,
      description: profile.description || "",
      grade_id: profile.grade_id,
      weights: JSON.stringify(profile.weights || {}, null, 2),
      is_default: profile.is_default,
    });
    setProfileOpen(true);
  };

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = profileForm.name.trim();
    if (!name) {
      setFormError("Enter a profile name.");
      return;
    }
    let weights: Record<string, number>;
    try {
      const parsed = JSON.parse(profileForm.weights);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("not an object");
      }
      weights = {};
      for (const [key, value] of Object.entries(parsed)) {
        const num = Number(value);
        if (!Number.isFinite(num) || num < 0) {
          throw new Error("bad weight");
        }
        weights[key.trim()] = num;
      }
      if (Object.keys(weights).length === 0) throw new Error("empty");
    } catch {
      setFormError("Weights must be a JSON object of bucket names and non-negative numbers, for example {\"G4\":0.2,\"G5\":0.2,\"G6\":0.2,\"EXAM\":0.4}.");
      return;
    }
    setFormError("");
    setSaving(true);
    try {
      if (profileEditing) {
        await api.patch(`/platform/weighting-profiles/${profileEditing.profile_id}`, {
          name,
          description: profileForm.description.trim(),
          weights,
          is_default: profileForm.is_default,
        });
        toast(`${name} updated.`, { title: "Weighting profile saved", type: "success" });
      } else {
        await api.post("/platform/weighting-profiles", {
          name,
          description: profileForm.description.trim(),
          grade_id: profileForm.grade_id,
          weights,
          is_default: profileForm.is_default,
        });
        toast(`${name} added for ${profileForm.grade_id}.`, {
          title: "Weighting profile created",
          type: "success",
        });
      }
      setProfileOpen(false);
      await load(false);
    } catch (err: unknown) {
      setFormError(apiErrorMessage(err, "Could not save the weighting profile."));
    } finally {
      setSaving(false);
    }
  };

  const openNewTool = () => {
    setToolEditing(null);
    setFormError("");
    setToolForm({
      tool_code: "",
      name: "",
      description: "",
      grade_id: "G6",
      assessment_year: new Date().getFullYear(),
      is_active: true,
    });
    setToolOpen(true);
  };

  const openEditTool = (tool: KNECTool) => {
    setToolEditing(tool);
    setFormError("");
    setToolForm({
      tool_code: tool.tool_code,
      name: tool.name,
      description: tool.description || "",
      grade_id: tool.grade_id,
      assessment_year: tool.assessment_year,
      is_active: tool.is_active,
    });
    setToolOpen(true);
  };

  const saveTool = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = toolForm.name.trim();
    const code = toolForm.tool_code.trim().toUpperCase();
    if (!name || !code || !toolForm.grade_id.trim()) {
      setFormError("Code, name and grade are required.");
      return;
    }
    if (!Number.isInteger(toolForm.assessment_year) || toolForm.assessment_year < 2000) {
      setFormError("Enter a valid assessment year.");
      return;
    }
    setFormError("");
    setSaving(true);
    try {
      if (toolEditing) {
        await api.patch(`/platform/knec/tools/${toolEditing.tool_id}`, {
          name,
          description: toolForm.description.trim(),
          assessment_year: toolForm.assessment_year,
          is_active: toolForm.is_active,
        });
        toast(`${name} updated.`, { title: "KNEC tool saved", type: "success" });
      } else {
        await api.post("/platform/knec/tools", {
          tool_code: code,
          name,
          description: toolForm.description.trim(),
          grade_id: toolForm.grade_id.trim().toUpperCase(),
          assessment_year: toolForm.assessment_year,
        });
        toast(`${name} added.`, { title: "KNEC tool created", type: "success" });
      }
      setToolOpen(false);
      await load(false);
    } catch (err: unknown) {
      setFormError(apiErrorMessage(err, "Could not save the KNEC tool."));
    } finally {
      setSaving(false);
    }
  };

  if (state === "loading") return <ViewState state="loading" />;
  if (state === "error") {
    return (
      <ViewState
        state="error"
        message="Failed to load platform reference data."
        onRetry={() => void load(true)}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-display">Reference data</h1>
          <p className="text-caption mt-1">
            National scoring weights and KNEC reporting tools shared by every school.
          </p>
        </div>
        <div role="tablist" aria-label="Reference data sections" className="segmented-control">
          {(
            [
              { id: "weighting", label: "Weighting profiles" },
              { id: "knec", label: "KNEC tools" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              role="tab"
              type="button"
              aria-selected={tab === item.id}
              onClick={() => setTab(item.id)}
              className={`segmented-tab ${tab === item.id ? "segmented-tab-active" : "segmented-tab-idle"}`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {tab === "weighting" && (
        <Card padded={false}>
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-b border-slate-200 dark:border-slate-700 dark:border-slate-600">
            <div>
              <h2 className="text-heading">Weighting profiles</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                How composite scores combine earlier grades and the final exam.
              </p>
            </div>
            <Button size="sm" onClick={openNewProfile}>
              New profile
            </Button>
          </div>
          <DataTable
            embedded
            pageSize={25}
            data={profiles}
            columns={[
              { key: "name", header: "Name" },
              { key: "grade_id", header: "Grade" },
              {
                key: "weights",
                header: "Weights",
                sortable: false,
                render: (row: WeightingProfile) => (
                  <span className="font-mono text-xs text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                    {Object.entries(row.weights || {})
                      .map(([key, value]) => `${key} ${value}`)
                      .join(" · ") || "—"}
                  </span>
                ),
              },
              {
                key: "is_default",
                header: "Default",
                render: (row: WeightingProfile) =>
                  row.is_default ? <Badge variant="success">Default</Badge> : <span className="text-xs text-slate-400 dark:text-slate-400">—</span>,
              },
              {
                key: "actions",
                header: "Actions",
                sortable: false,
                render: (row: WeightingProfile) => (
                  <Button size="sm" variant="secondary" onClick={() => openEditProfile(row)}>
                    Edit
                  </Button>
                ),
              },
            ]}
            emptyMessage="No weighting profiles yet."
            emptyDescription="Create a profile to define how composite scores are calculated."
            keyField="profile_id"
          />
        </Card>
      )}

      {tab === "knec" && (
        <Card padded={false}>
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-b border-slate-200 dark:border-slate-700 dark:border-slate-600">
            <div>
              <h2 className="text-heading">KNEC tools</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Reporting tools available for national assessment submissions.
              </p>
            </div>
            <Button size="sm" onClick={openNewTool}>
              New KNEC tool
            </Button>
          </div>
          <DataTable
            embedded
            pageSize={25}
            data={tools}
            columns={[
              {
                key: "tool_code",
                header: "Code",
                render: (row: KNECTool) => <span className="font-mono text-xs">{row.tool_code}</span>,
              },
              { key: "name", header: "Name" },
              { key: "grade_id", header: "Grade" },
              {
                key: "assessment_year",
                header: "Year",
                render: (row: KNECTool) => <span className="tabular-nums">{row.assessment_year}</span>,
              },
              {
                key: "is_active",
                header: "Status",
                render: (row: KNECTool) => (
                  <Badge variant={row.is_active ? "success" : "default"}>
                    {row.is_active ? "Active" : "Inactive"}
                  </Badge>
                ),
              },
              {
                key: "actions",
                header: "Actions",
                sortable: false,
                render: (row: KNECTool) => (
                  <Button size="sm" variant="secondary" onClick={() => openEditTool(row)}>
                    Edit
                  </Button>
                ),
              },
            ]}
            emptyMessage="No KNEC tools registered yet."
            emptyDescription="Add a tool when a new national reporting template is published."
            keyField="tool_id"
          />
        </Card>
      )}

      <Dialog
        open={profileOpen}
        onClose={() => !saving && setProfileOpen(false)}
        title={profileEditing ? "Edit weighting profile" : "New weighting profile"}
        className="max-w-lg"
      >
        <form onSubmit={saveProfile} className="space-y-4">
          {formError && (
            <p role="alert" className="text-sm text-danger">
              {formError}
            </p>
          )}
          <FormField label="Name" required>
            <input
              required
              className="input-field"
              value={profileForm.name}
              onChange={(e) => setProfileForm({ ...profileForm, name: e.target.value })}
            />
          </FormField>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField label="Grade" required>
              <input
                required
                list="weighting-grades"
                className="input-field uppercase"
                disabled={Boolean(profileEditing)}
                value={profileForm.grade_id}
                onChange={(e) => setProfileForm({ ...profileForm, grade_id: e.target.value.toUpperCase() })}
              />
              <datalist id="weighting-grades">
                {GRADE_OPTIONS.map((grade) => (
                  <option key={grade} value={grade} />
                ))}
              </datalist>
            </FormField>
            <FormField label="Description">
              <input
                className="input-field"
                value={profileForm.description}
                onChange={(e) => setProfileForm({ ...profileForm, description: e.target.value })}
              />
            </FormField>
          </div>
          <FormField
            label="Weights (JSON object)"
            required
            helper='Bucket names map to fractions. Example: {"G4":0.2,"G5":0.2,"G6":0.2,"EXAM":0.4}'
          >
            <textarea
              required
              rows={5}
              className="input-field font-mono text-xs"
              value={profileForm.weights}
              onChange={(e) => setProfileForm({ ...profileForm, weights: e.target.value })}
            />
          </FormField>
          <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 cursor-pointer">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 dark:border-slate-600 text-brand-800 focus:ring-brand-800"
              checked={profileForm.is_default}
              onChange={(e) => setProfileForm({ ...profileForm, is_default: e.target.checked })}
            />
            <span>Use as the default profile for this grade</span>
          </label>
          <div className="flex justify-end gap-2 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600 pt-3">
            <Button type="button" variant="secondary" onClick={() => setProfileOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              {profileEditing ? "Save profile" : "Create profile"}
            </Button>
          </div>
        </form>
      </Dialog>

      <Dialog
        open={toolOpen}
        onClose={() => !saving && setToolOpen(false)}
        title={toolEditing ? "Edit KNEC tool" : "New KNEC tool"}
        className="max-w-lg"
      >
        <form onSubmit={saveTool} className="space-y-4">
          {formError && (
            <p role="alert" className="text-sm text-danger">
              {formError}
            </p>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField label="Tool code" required helper={toolEditing ? "The code cannot be changed." : "For example KPSEA_2026."}>
              <input
                required
                disabled={Boolean(toolEditing)}
                className="input-field font-mono uppercase"
                value={toolForm.tool_code}
                onChange={(e) => setToolForm({ ...toolForm, tool_code: e.target.value })}
              />
            </FormField>
            <FormField label="Grade" required>
              <input
                required
                list="knec-grades"
                disabled={Boolean(toolEditing)}
                className="input-field uppercase"
                value={toolForm.grade_id}
                onChange={(e) => setToolForm({ ...toolForm, grade_id: e.target.value.toUpperCase() })}
              />
              <datalist id="knec-grades">
                {GRADE_OPTIONS.map((grade) => (
                  <option key={grade} value={grade} />
                ))}
              </datalist>
            </FormField>
          </div>
          <FormField label="Name" required>
            <input
              required
              className="input-field"
              value={toolForm.name}
              onChange={(e) => setToolForm({ ...toolForm, name: e.target.value })}
            />
          </FormField>
          <FormField label="Description">
            <textarea
              rows={2}
              className="input-field"
              value={toolForm.description}
              onChange={(e) => setToolForm({ ...toolForm, description: e.target.value })}
            />
          </FormField>
          <FormField label="Assessment year" required>
            <input
              required
              type="number"
              min={2000}
              max={2100}
              className="input-field tabular-nums"
              value={toolForm.assessment_year}
              onChange={(e) =>
                setToolForm({ ...toolForm, assessment_year: Number(e.target.value) || 0 })
              }
            />
          </FormField>
          {toolEditing && (
            <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 cursor-pointer">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 dark:border-slate-600 text-brand-800 focus:ring-brand-800"
                checked={toolForm.is_active}
                onChange={(e) => setToolForm({ ...toolForm, is_active: e.target.checked })}
              />
              <span>Tool is available to schools</span>
            </label>
          )}
          <div className="flex justify-end gap-2 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600 pt-3">
            <Button type="button" variant="secondary" onClick={() => setToolOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              {toolEditing ? "Save tool" : "Create tool"}
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
