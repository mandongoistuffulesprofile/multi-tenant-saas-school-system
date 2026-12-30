import { useState, useEffect, useRef } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuthStore } from "../lib/authStore";
import { api } from "../lib/api";
import Card from "../components/atoms/Card";
import Badge from "../components/atoms/Badge";
import Button from "../components/atoms/Button";
import Input from "../components/atoms/Input";
import { FormField } from "../components/molecules/FormField";
import ViewState, { StaleBanner } from "../components/organisms/ViewState";
import DataTable from "../components/organisms/DataTable";
import Dialog from "../components/dialog/Dialog";
import ConfirmDialog from "../components/dialog/ConfirmDialog";
import { useToast } from "../components/toast/ToastProvider";
import { useCustomizationsStore } from "../lib/customizations";
import { Learner, FeeStructure, FeeCategory } from "../lib/types";
import { SCHOOL_ADMIN_ROLES } from "../lib/roles";
import { SponsorshipBadge } from "../components/learners/SponsorshipBadge";
import { FloatingBulkDock } from "../components/ui/FloatingBulkDock";
import { LearnerTerminationDialog } from "../components/learners";
import { formatStatus } from "../lib/status";

const GRADES = ["PP1", "PP2", "Grade 1", "Grade 2", "Grade 3", "Grade 4", "Grade 5", "Grade 6", "Grade 7", "Grade 8", "Grade 9"];
const STREAMS = ["East", "West", "North", "South"];

const EMPTY_LEARNER_FORM = {
  admission_number: "", upi_nemis_number: "", first_name: "", middle_name: "",
  last_name: "", date_of_birth: "", gender: "", status: "ACTIVE", admitted_on: "",
  boarding_type: "DAY", grade_label: "Grade 1", stream_name: "East",
  residence_type: "DAY_SCHOLAR_WITH_LUNCH", kemis_upi: "",
  knec_assessment_no: "", sne_category: "NONE",
  transport_zone_id: "", transport_trip_type: "NONE",
  house_dorm: "", medical_conditions: "", previous_school: "", re_option: "",
  fee_category: "TUITION", fee_agreed: true,
};
type LearnerForm = typeof EMPTY_LEARNER_FORM;

type GuardianDetail = {
  id_number?: string | null;
  alt_phone?: string | null;
  village?: string | null;
  occupation?: string | null;
  consent_photo?: boolean | null;
  consent_medical?: boolean | null;
  consent_data?: boolean | null;
};

type GradeRow = { grade_id: string; grade_label: string };
type StreamRow = { stream_name: string };

const RE_OPTIONS = [
  { value: "", label: "Not selected" },
  { value: "CRE", label: "Christian Religious Education (CRE)" },
  { value: "IRE", label: "Islamic Religious Education (IRE)" },
  { value: "HRE", label: "Hindu Religious Education (HRE)" },
];
const GENDERS = ["Male", "Female"];
const RESIDENCE_OPTIONS = [
  { value: "DAY_SCHOLAR_WITH_LUNCH", label: "Day Scholar (with lunch)" },
  { value: "DAY_SCHOLAR_NO_LUNCH", label: "Day Scholar (no lunch / own tiffin)" },
  { value: "BOARDER_FULL", label: "Full Boarder" },
  { value: "BOARDER_WEEKLY", label: "Weekly Boarder" },
];

const TRIP_OPTIONS = [
  { value: "NONE", label: "No transport" },
  { value: "TWO_WAY", label: "Two-way (morning & evening)" },
  { value: "ONE_WAY_AM", label: "One-way (morning pick-up)" },
  { value: "ONE_WAY_PM", label: "One-way (evening drop-off)" },
];

const SNE_OPTIONS = [
  { value: "NONE", label: "None (regular learner)" },
  { value: "GIFTED", label: "Gifted & talented" },
  { value: "VISUAL", label: "Visual impairment" },
  { value: "HEARING", label: "Hearing impairment" },
  { value: "PHYSICAL", label: "Physical disability" },
  { value: "NEURODIVERSE", label: "Neurodiverse (autism / ADHD)" },
  { value: "MULTIPLE", label: "Multiple needs" },
];

type TransportZone = {
  zone_id: string;
  zone_name: string;
  two_way_fee: number;
  one_way_fee: number;
};

// One learner_guardians row joined to its guardian card.
type GuardianLink = {
  guardian_id: string;
  full_name: string;
  phone_number: string;
  alt_phone?: string;
  email?: string;
  village?: string;
  occupation?: string;
  consent_photo?: boolean;
  consent_medical?: boolean;
  consent_data?: boolean;
  relationship: string;
  is_primary_payer: boolean;
  is_emergency_contact: boolean;
  can_collect: boolean;
  can_view_fees: boolean;
};

type GuardianDirectoryEntry = {
  guardian_id: string;
  full_name: string;
  phone_number: string;
  email?: string;
  learner_count: number;
};

const EMPTY_NEW_GUARDIAN = {
  first_name: "", last_name: "", phone_number: "", alt_phone: "", email: "",
  id_number: "", village: "", occupation: "",
  consent_photo: false, consent_medical: false, consent_data: false,
  relationship: "PARENT",
};

function apiErrorMessage(err: unknown, fallback: string): string {
  const e = err as { response?: { data?: { message?: string } }; message?: string };
  return e?.response?.data?.message || e?.message || fallback;
}

export default function LearnersPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { toast } = useToast();
  const { roles, tenantId } = useAuthStore();
  const customizations = useCustomizationsStore((s) => s.data);
  const loadCustomizations = useCustomizationsStore((s) => s.load);
  const admissionPrefix = customizations.school_preferences.admissions_prefix || "ADM";
  // Teachers and clerks may read the register, but POST /learners (and the
  // CSV import) are restricted to school administrators.
  const canManageLearners = roles.some((r) => (SCHOOL_ADMIN_ROLES as string[]).includes(r));
  const [state, setState] = useState<"loading" | "content" | "error" | "forbidden">("loading");
  const [learners, setLearners] = useState<Learner[]>([]);
  const [open, setOpen] = useState(false);
  const [isEditMode, setIsEditMode] = useState(false);
  const [editingLearner, setEditingLearner] = useState<Learner | null>(null);
  const [step, setStep] = useState(0);
  const [form, setForm] = useState<LearnerForm>({ ...EMPTY_LEARNER_FORM });
  const resetWizard = () => {
    setForm({ ...EMPTY_LEARNER_FORM });
    setFeeChecks({});
    setGuardianLinks([]);
    setGuardianMode("search");
    setGuardianQuery("");
    setGuardianResults([]);
    setNewGuardian({ ...EMPTY_NEW_GUARDIAN });
    setStep(0);
  };
  const [zones, setZones] = useState<TransportZone[]>([]);
  const [categories, setCategories] = useState<{ category_id: string; name: string; is_tuition?: boolean }[]>([]);
  const [structures, setStructures] = useState<FeeStructure[]>([]);
  const [gradeOptions, setGradeOptions] = useState<string[]>(GRADES);
  const [streamOptions, setStreamOptions] = useState<string[]>(STREAMS);
  const [gradeIdByLabel, setGradeIdByLabel] = useState<Record<string, string>>({});
  const [feeChecks, setFeeChecks] = useState<Record<string, boolean>>({});
  const [guardianLinks, setGuardianLinks] = useState<GuardianLink[]>([]);
  const [guardianMode, setGuardianMode] = useState<"search" | "new">("search");
  const [guardianQuery, setGuardianQuery] = useState("");
  const [guardianResults, setGuardianResults] = useState<GuardianDirectoryEntry[]>([]);
  const [guardianSearching, setGuardianSearching] = useState(false);
  const [guardianBusy, setGuardianBusy] = useState(false);
  const [newGuardian, setNewGuardian] = useState({ ...EMPTY_NEW_GUARDIAN });
  const [editingGuardian, setEditingGuardian] = useState<GuardianLink | null>(null);
  const [editGuardianForm, setEditGuardianForm] = useState({
    id_number: "",
    alt_phone: "",
    village: "",
    occupation: "",
    consent_photo: false,
    consent_medical: false,
    consent_data: false,
  });
  const [savingGuardian, setSavingGuardian] = useState(false);
  const [saving, setSaving] = useState(false);
  const [q, setQ] = useState("");
  const [gradeFilter, setGradeFilter] = useState("");
  const [streamFilter, setStreamFilter] = useState("");
  const [activeStatusFilter, setActiveStatusFilter] = useState<"ACTIVE" | "INACTIVE" | "terminated" | "">("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [terminationOpen, setTerminationOpen] = useState(false);
  const [terminationTarget, setTerminationTarget] = useState<string[]>([]);
  const [terminationLoading, setTerminationLoading] = useState(false);
  const [deactivateTarget, setDeactivateTarget] = useState<Learner | null>(null);
  const [deactivating, setDeactivating] = useState(false);
  const terminationConfirmRef = useRef<HTMLTextAreaElement | null>(null);
  // The last good rows. A failed refresh keeps them on screen and says so.
  const learnersRef = useRef<Learner[]>([]);
  const [stale, setStale] = useState(false);
  const PAGE_SIZE = 50;
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);

  // Filters and paging run on the server. A school with thousands of learners
  // must not download the whole register to show the first fifty rows.
  const loadLearners = async (pageNumber: number) => {
    const params: Record<string, string | number> = {
      limit: PAGE_SIZE,
      offset: (pageNumber - 1) * PAGE_SIZE,
    };
    if (q.trim()) params.q = q.trim();
    if (gradeFilter) params.grade = gradeFilter;
    if (streamFilter) params.stream = streamFilter;
    if (activeStatusFilter === "INACTIVE" || activeStatusFilter === "terminated") {
      params.status = "INACTIVE";
    } else if (activeStatusFilter) {
      params.status = activeStatusFilter;
    }
    const r = await api.get<Learner[]>("/learners", { params });
    const rows = Array.isArray(r.data) ? r.data : [];
    const headerTotal = Number(r.headers?.["x-total-count"]);
    const count = Number.isFinite(headerTotal) && headerTotal >= 0 ? headerTotal : rows.length;
    learnersRef.current = rows;
    setLearners(rows);
    setTotal(count);
    setStale(false);
    setState("content");
  };

  useEffect(() => {
    void loadCustomizations(tenantId);
    const safety = setTimeout(() => setState((s) => (s === "loading" ? "content" : s)), 2500);
    return () => clearTimeout(safety);
  }, [tenantId, loadCustomizations]);

  // Reload from page 1 when a filter changes, or the requested page when the
  // pager moves. Debounced so typing in the search box does not fire per key.
  useEffect(() => {
    const timer = setTimeout(() => {
      loadLearners(page).catch((err: { response?: { status?: number } }) => {
        const status = err?.response?.status;
        // A role that may not read learners must be told, not shown an error.
        if (status === 401 || status === 403) {
          setState("forbidden");
          return;
        }
        if (learnersRef.current.length > 0) {
          setStale(true);
          setState("content");
          return;
        }
        setState("error");
      });
    }, 250);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId, q, gradeFilter, streamFilter, activeStatusFilter, page]);

  useEffect(() => {
    setPage(1);
  }, [q, gradeFilter, streamFilter, activeStatusFilter]);

  // Load the school's real structure + fee categories so the wizard offers
  // only the categories that actually have a fee structure for the selected
  // grade. The fee-option API stores a structure_id, not just a category.
  useEffect(() => {
    const safe = (p: string) => api.get(p).then((r) => r.data).catch(() => null);
    Promise.all([
      safe("/finance/fee-categories"),
      safe("/finance/fee-structures"),
      safe("/structure/grades"),
      safe("/structure/streams"),
      safe("/transport/zones"),
    ]).then(([cats, structs, grades, streams, transportZones]) => {
      if (Array.isArray(transportZones)) setZones(transportZones);
      const list = Array.isArray(cats) ? cats : [];
      setCategories(list.map((c: FeeCategory) => ({ category_id: c.category_id, name: c.name || c.code, is_tuition: c.is_tuition })));
      const defaults: Record<string, boolean> = {};
      list.forEach((c: FeeCategory) => { defaults[c.category_id] = Boolean(c.is_tuition); });
      setFeeChecks(defaults);
      if (Array.isArray(structs)) setStructures(structs);
      if (Array.isArray(grades) && grades.length > 0) {
        const labels = (grades as GradeRow[]).map((g) => g.grade_label).filter(Boolean);
        const map: Record<string, string> = {};
        (grades as GradeRow[]).forEach((g) => { if (g.grade_label && g.grade_id) map[g.grade_label] = g.grade_id; });
        setGradeIdByLabel(map);
        if (labels.length) {
          setGradeOptions(labels);
          const nextGrade = labels[0];
          const gradeId = map[nextGrade];
          const applicable = new Set(
            Array.isArray(structs)
              ? (structs as any[]).filter((s) => !gradeId || s.grade_id === gradeId).map((s: any) => s.category_id)
              : [],
          );
          const nextChecks: Record<string, boolean> = {};
          list.forEach((c: FeeCategory) => {
            if (applicable.size === 0 || applicable.has(c.category_id)) {
              nextChecks[c.category_id] = Boolean(c.is_tuition);
            }
          });
          setFeeChecks(nextChecks);
          setForm((f) => (labels.includes(f.grade_label) ? f : { ...f, grade_label: labels[0] }));
        }
      }
      if (Array.isArray(streams) && streams.length > 0) {
        const names = (streams as StreamRow[]).map((s) => s.stream_name).filter(Boolean);
        if (names.length) {
          setStreamOptions(names);
          setForm((f) => (names.includes(f.stream_name) ? f : { ...f, stream_name: names[0] }));
        }
      }
    });
  }, []);

  const setSelectedForTermination = () => {
    if (selected.size === 0) return;
    setTerminationTarget(Array.from(selected));
    setTerminationOpen(true);
  };

  const toggleSelect = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selected.size === filtered.length) {
      setSelected(new Set());
    } else {
      setSelected(new Set(filtered.map((l) => l.learner_id)));
    }
  };

  const isSelected = (id: string) => selected.has(id);

  // Rows are already filtered and paged by the API.
  const filtered = learners;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const departedLearners = learners.filter((l) => l.status !== "ACTIVE");

  const isLastStep = step === 2;
  const nextStep = () => {
    if (step === 0) {
      const missing = [
        !form.admission_number.trim() && t("admission_number"),
        !form.first_name.trim() && t("first_name"),
        !form.last_name.trim() && t("last_name"),
      ].filter(Boolean);
      if (missing.length > 0) {
        toast(`Enter ${missing.join(", ")} before continuing`, { type: "error" });
        return;
      }
    }
    // New admissions must arrive with a contact; an existing learner may have
    // been recorded before guardian links existed, and blocking the wizard would
    // stop the school from fixing that record.
    if (step === 1 && guardianLinks.length === 0 && !isEditMode) {
      toast("Add at least one guardian before continuing", { type: "error" });
      return;
    }
    setStep((s) => (s < 2 ? s + 1 : s));
  };

  const refreshGuardianLinks = async (learnerId: string) => {
    const r = await api.get<GuardianLink[]>(`/learners/${learnerId}/guardians`).catch(() => null);
    if (r) setGuardianLinks(Array.isArray(r.data) ? r.data : []);
  };

  const openEditGuardian = async (g: GuardianLink) => {
    // Load the full card so the form starts from the saved onboarding values,
    // which the joined learner-guardian row may not carry.
    try {
      const r = await api.get<GuardianDetail>(`/guardians/${g.guardian_id}`);
      const data = r?.data || {};
      setEditGuardianForm({
        id_number: data.id_number || "",
        alt_phone: data.alt_phone || "",
        village: data.village || "",
        occupation: data.occupation || "",
        consent_photo: Boolean(data.consent_photo),
        consent_medical: Boolean(data.consent_medical),
        consent_data: Boolean(data.consent_data),
      });
    } catch {
      setEditGuardianForm({
        id_number: "",
        alt_phone: g.alt_phone || "",
        village: g.village || "",
        occupation: g.occupation || "",
        consent_photo: Boolean(g.consent_photo),
        consent_medical: Boolean(g.consent_medical),
        consent_data: Boolean(g.consent_data),
      });
    }
    setEditingGuardian(g);
  };

  const saveGuardianOnboarding = async () => {
    if (!editingGuardian) return;
    setSavingGuardian(true);
    try {
      await api.patch(`/guardians/${editingGuardian.guardian_id}`, {
        id_number: editGuardianForm.id_number,
        alt_phone: editGuardianForm.alt_phone,
        village: editGuardianForm.village,
        occupation: editGuardianForm.occupation,
        consent_photo: editGuardianForm.consent_photo,
        consent_medical: editGuardianForm.consent_medical,
        consent_data: editGuardianForm.consent_data,
      });
      toast("Guardian updated", { type: "success" });
      setEditingGuardian(null);
      if (editingLearner) {
        await refreshGuardianLinks(editingLearner.learner_id);
      } else {
        // Keep the in-memory linked list in sync when editing before admission.
        setGuardianLinks((prev) =>
          prev.map((g) =>
            g.guardian_id === editingGuardian.guardian_id
              ? {
                  ...g,
                  alt_phone: editGuardianForm.alt_phone,
                  village: editGuardianForm.village,
                  occupation: editGuardianForm.occupation,
                  consent_photo: editGuardianForm.consent_photo,
                  consent_medical: editGuardianForm.consent_medical,
                  consent_data: editGuardianForm.consent_data,
                }
              : g,
          ),
        );
      }
    } catch (err) {
      toast(apiErrorMessage(err, "Failed to update guardian"), { type: "error" });
    } finally {
      setSavingGuardian(false);
    }
  };

  // Linking goes through the guardian endpoints rather than the learner payload,
  // so the same guardian card can be reused by siblings and the link's
  // relationship and permissions are explicit.
  const linkGuardian = async (
    guardian: { guardian_id: string; full_name: string; phone_number: string; email?: string },
    relationship: string,
  ) => {
    if (guardianLinks.some((g) => g.guardian_id === guardian.guardian_id)) {
      toast("That guardian is already linked to this learner", { type: "info" });
      return;
    }
    const rel = (relationship || "PARENT").toUpperCase();
    if (isEditMode && editingLearner) {
      setGuardianBusy(true);
      try {
        await api.post(`/learners/${editingLearner.learner_id}/guardians`, {
          guardian_id: guardian.guardian_id,
          relationship: rel,
          is_emergency_contact: true,
          can_view_fees: true,
        });
        await refreshGuardianLinks(editingLearner.learner_id);
        loadLearners(page).catch(() => undefined);
        toast("Guardian linked", { type: "success" });
      } catch (err) {
        toast(apiErrorMessage(err, "Failed to link guardian"), { type: "error" });
      } finally {
        setGuardianBusy(false);
      }
      return;
    }
    setGuardianLinks((prev) => [
      ...prev,
      {
        guardian_id: guardian.guardian_id,
        full_name: guardian.full_name,
        phone_number: guardian.phone_number,
        email: guardian.email || "",
        relationship: rel,
        is_primary_payer: prev.length === 0,
        is_emergency_contact: true,
        can_collect: false,
        can_view_fees: true,
      },
    ]);
    setGuardianResults((prev) => prev.filter((g) => g.guardian_id !== guardian.guardian_id));
    toast("Guardian added to this admission", { type: "success" });
  };

  const removeGuardian = async (guardian: GuardianLink) => {
    // The backend refuses too; checking here keeps the button honest and avoids
    // a round trip that can only fail.
    if (guardianLinks.length <= 1) {
      toast("A learner must keep at least one guardian", { type: "error" });
      return;
    }
    if (isEditMode && editingLearner) {
      setGuardianBusy(true);
      try {
        await api.delete(`/learners/${editingLearner.learner_id}/guardians/${guardian.guardian_id}`);
        await refreshGuardianLinks(editingLearner.learner_id);
        loadLearners(page).catch(() => undefined);
        toast("Guardian unlinked", { type: "success" });
      } catch (err) {
        toast(apiErrorMessage(err, "Failed to unlink guardian"), { type: "error" });
      } finally {
        setGuardianBusy(false);
      }
      return;
    }
    setGuardianLinks((prev) => prev.filter((g) => g.guardian_id !== guardian.guardian_id));
  };

  const searchGuardians = async () => {
    const query = guardianQuery.trim();
    if (!query) {
      toast("Enter a phone number or email to search", { type: "info" });
      return;
    }
    setGuardianSearching(true);
    try {
      const r = await api.get<GuardianDirectoryEntry[]>("/guardians", { params: { q: query } });
      const found = Array.isArray(r.data) ? r.data : [];
      setGuardianResults(found.filter((g) => !guardianLinks.some((l) => l.guardian_id === g.guardian_id)));
      if (found.length === 0) toast("No guardian matched that phone or email", { type: "info" });
    } catch (err) {
      toast(apiErrorMessage(err, "Guardian search failed"), { type: "error" });
    } finally {
      setGuardianSearching(false);
    }
  };

  const addGuardian = async () => {
    const draft = newGuardian;
    if (!draft.first_name.trim() || !draft.last_name.trim() || !draft.phone_number.trim()) {
      toast("Guardian first name, last name and phone are required", { type: "error" });
      return;
    }
    setGuardianBusy(true);
    try {
      const r = await api.post("/guardians", {
        first_name: draft.first_name.trim(),
        last_name: draft.last_name.trim(),
        phone_number: draft.phone_number.trim(),
        alt_phone: draft.alt_phone.trim(),
        email: draft.email.trim(),
        id_number: draft.id_number.trim(),
        village: draft.village.trim(),
        occupation: draft.occupation.trim(),
        consent_photo: draft.consent_photo,
        consent_medical: draft.consent_medical,
        consent_data: draft.consent_data,
      });
      await linkGuardian(
        {
          guardian_id: r.data.guardian_id,
          full_name: r.data.full_name || `${draft.first_name.trim()} ${draft.last_name.trim()}`,
          phone_number: r.data.phone_number || draft.phone_number.trim(),
          email: r.data.email || draft.email.trim(),
        },
        draft.relationship,
      );
      setNewGuardian({ ...EMPTY_NEW_GUARDIAN });
      setGuardianMode("search");
    } catch (err) {
      const e = err as { response?: { status?: number; data?: { guardian_id?: string; message?: string } } };
      if (e.response?.status === 409 && e.response.data?.guardian_id) {
        // The phone already belongs to a guardian card. Link that card rather
        // than creating a duplicate person for the same family.
        await linkGuardian(
          {
            guardian_id: e.response?.data?.guardian_id || "",
            full_name: `${draft.first_name.trim()} ${draft.last_name.trim()}`,
            phone_number: draft.phone_number.trim(),
            email: draft.email.trim(),
          },
          draft.relationship,
        );
        setNewGuardian({ ...EMPTY_NEW_GUARDIAN });
        setGuardianMode("search");
      } else {
        toast(e.response?.data?.message || "Failed to add guardian", { type: "error" });
      }
    } finally {
      setGuardianBusy(false);
    }
  };
  const prevStep = () => setStep((s) => (s > 0 ? s - 1 : s));

  const structureForCategory = (categoryId: string) => {
    const gradeId = gradeIdByLabel[form.grade_label];
    if (!gradeId) return null;
    return structures.find((s) => s.category_id === categoryId && s.grade_id === gradeId) || null;
  };
  const availableCategories = categories.filter((c) => Boolean(structureForCategory(c.category_id)));

  // Auto-fetch the fee categories that actually have a fee structure for the
  // selected grade, so the wizard never offers (or silently skips) options
  // that cannot be saved for that grade.
  const defaultFeeChecksForGrade = (gradeLabel: string): Record<string, boolean> => {
    const gradeId = gradeIdByLabel[gradeLabel];
    const applicable = new Set(
      structures.filter((s) => !gradeId || s.grade_id === gradeId).map((s) => s.category_id),
    );
    const next: Record<string, boolean> = {};
    categories.forEach((c) => {
      if (applicable.has(c.category_id) || !gradeId) {
        next[c.category_id] = Boolean(c.is_tuition);
      }
    });
    return next;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const payload = {
      admission_number: form.admission_number,
      upi_nemis_number: form.upi_nemis_number,
      first_name: form.first_name,
      middle_name: form.middle_name,
      last_name: form.last_name,
      date_of_birth: form.date_of_birth,
      gender: form.gender,
      status: form.status,
      admitted_on: form.admitted_on,
      boarding_type: form.boarding_type,
      residence_type: form.residence_type,
      kemis_upi: form.kemis_upi,
      knec_assessment_no: form.knec_assessment_no,
      sne_category: form.sne_category,
      transport_zone_id: form.transport_zone_id,
      transport_trip_type: form.transport_trip_type,
      house_dorm: form.house_dorm,
      medical_conditions: form.medical_conditions,
      previous_school: form.previous_school,
      re_option: form.re_option,
      grade_label: form.grade_label,
      stream_name: form.stream_name,
    };
    try {
      if (isEditMode && editingLearner) {
        await api.patch(`/learners/${editingLearner.learner_id}`, payload);
        // Persist any fee-option changes made while editing.
        let savedOpts = 0;
        for (const [categoryId, checked] of Object.entries(feeChecks)) {
          if (!checked) continue;
          const structure = structureForCategory(categoryId);
          if (!structure) continue;
          try {
            await api.post(`/finance/learners/${editingLearner.learner_id}/fee-options`, {
              category_id: categoryId,
              structure_id: structure.structure_id,
              opted_in: true,
            });
            savedOpts++;
          } catch {
            /* ignore */
          }
        }
        toast(savedOpts ? `Learner updated with ${savedOpts} fee option(s)` : "Learner updated", { type: "success" });
      } else {
        const res = await api.post("/learners", payload);
        const learnerId = res?.data?.learner_id;
        let guardianFailures = 0;
        if (learnerId) {
          for (const g of guardianLinks) {
            try {
              await api.post(`/learners/${learnerId}/guardians`, {
                guardian_id: g.guardian_id,
                relationship: g.relationship,
                is_primary_payer: g.is_primary_payer,
                is_emergency_contact: g.is_emergency_contact,
                can_view_fees: g.can_view_fees,
              });
            } catch {
              guardianFailures++;
            }
          }
        }
        let savedOptions = 0;
        let skippedOptions = 0;
        if (learnerId) {
          for (const [categoryId, checked] of Object.entries(feeChecks)) {
            if (!checked) continue;
            const structure = structureForCategory(categoryId);
            if (!structure) { skippedOptions++; continue; }
            try {
              await api.post(`/finance/learners/${learnerId}/fee-options`, {
                category_id: categoryId,
                structure_id: structure.structure_id,
                opted_in: true,
              });
              savedOptions++;
            } catch {
              skippedOptions++;
            }
          }
        }
        const skippedNote = skippedOptions ? ` · ${skippedOptions} fee option(s) skipped (no fee structure configured)` : "";
        const guardianNote = guardianFailures
          ? ` · ${guardianFailures} guardian link(s) could not be saved; add them from the learner's edit form`
          : "";
        toast(
          `Learner admitted${savedOptions ? ` with ${savedOptions} fee category(ies)` : ""}${skippedNote}${guardianNote}`,
          { type: skippedOptions || guardianFailures ? "info" : "success" },
        );
      }
      setOpen(false);
      setIsEditMode(false);
      setEditingLearner(null);
      resetWizard();
      setPage(1);
      loadLearners(1).catch(() => undefined);
    } catch (err) {
      toast(apiErrorMessage(err, "Failed to save learner"), { type: "error" });
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDeactivate = async () => {
    if (!deactivateTarget) return;
    setDeactivating(true);
    try {
      await api.patch(`/learners/${deactivateTarget.learner_id}`, { status: "INACTIVE" });
      toast(`${deactivateTarget.first_name} ${deactivateTarget.last_name} is now inactive and hidden from active roll calls.`, {
        title: "Learner deactivated",
        type: "success",
      });
      setDeactivateTarget(null);
      await loadLearners(page);
    } catch (err) {
      toast(apiErrorMessage(err, "Could not update the learner's status right now."), {
        title: "Deactivation failed",
        type: "error",
      });
    } finally {
      setDeactivating(false);
    }
  };

  const openCreate = () => {
    setIsEditMode(false);
    setEditingLearner(null);
    resetWizard();
    setOpen(true);
  };

  const openEdit = (l: Learner) => {
    setIsEditMode(true);
    setEditingLearner(l);
    setStep(0);
    setForm({
      admission_number: l.admission_number,
      upi_nemis_number: l.upi_nemis_number || "",
      first_name: l.first_name,
      middle_name: l.middle_name || "",
      last_name: l.last_name,
      date_of_birth: l.date_of_birth || "",
      gender: l.gender || "",
      status: l.status || "ACTIVE",
      admitted_on: l.admitted_on || "",
      boarding_type: l.residence_type?.startsWith("BOARDER") ? "BOARDING" : "DAY",
      residence_type: l.residence_type || "DAY_SCHOLAR_WITH_LUNCH",
      kemis_upi: l.kemis_upi || "",
      knec_assessment_no: l.knec_assessment_no || "",
      sne_category: l.sne_category || "NONE",
      transport_zone_id: l.transport_zone_id || "",
      transport_trip_type: l.transport_trip_type || "NONE",
      house_dorm: l.house_dorm || "",
      medical_conditions: l.medical_conditions || "",
      previous_school: l.previous_school || "",
      re_option: l.re_option || "",
      grade_label: l.grade_label || "",
      stream_name: l.stream_name || "",
      fee_category: "TUITION",
      fee_agreed: true,
    });
    setGuardianLinks([]);
    setGuardianResults([]);
    setGuardianQuery("");
    // Auto-fetch the learner's existing fee options so the wizard reflects
    // what is already opted in instead of resetting to defaults. Keep the
    // previous feeChecks on failure so a flaky fetch does not wipe selections.
    api.get(`/finance/learners/${l.learner_id}/fee-options`)
      .then((r) => {
        const opts = Array.isArray(r.data) ? r.data : [];
        const next: Record<string, boolean> = {};
        opts.forEach((o: any) => {
          if (o?.category_id) next[o.category_id] = Boolean(o.opted_in);
        });
        // Keep categories with no saved option at their tuition default.
        categories.forEach((c) => {
          if (!(c.category_id in next)) next[c.category_id] = Boolean(c.is_tuition);
        });
        setFeeChecks(next);
      })
      .catch(() => undefined);
    refreshGuardianLinks(l.learner_id).catch(() => undefined);
    setOpen(true);
  };

  const handleBatchInvoice = () => {
    if (selected.size === 0) return;
    const ids = Array.from(selected).join(",");
    setSelected(new Set());
    navigate(`/finance/invoices?learners=${encodeURIComponent(ids)}`);
  };

  const handleTerminateLearners = async (category: string, reason: string) => {
    if (terminationTarget.length === 0) return;
    setTerminationLoading(true);
    try {
      await api.post("/learners/termination", {
        learner_ids: terminationTarget,
        category,
        reason,
      });
      toast(
        `${terminationTarget.length} learner record(s) marked as ${category.toLowerCase()}`,
        { type: "success" },
      );
      const r = await api.get<Learner[]>("/learners").catch(() => null);
      if (r) setLearners(Array.isArray(r.data) ? r.data : []);
      setTerminationOpen(false);
      setTerminationTarget([]);
    } catch (err) {
      toast(apiErrorMessage(err, "Failed to terminate learner record(s)"), { type: "error" });
    } finally {
      setTerminationLoading(false);
    }
  };

  const handleExportCsv = () => {
    const ids = Array.from(selected).join(",");
    const url = `/exports/learners?ids=${encodeURIComponent(ids)}&format=csv`;
    api.get(url, { responseType: "blob" }).then((r) => {
      const blob = new Blob([r.data], { type: "text/csv" });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = "learners.csv";
      link.click();
      URL.revokeObjectURL(link.href);
    }).catch(() => toast("Export failed", { type: "error" }));
    setSelected(new Set());
  };

  if (state === "loading") return <ViewState state="loading" />;
  if (state === "error") return <ViewState state="error" onRetry={() => loadLearners(page)} />;
  if (state === "forbidden") return <ViewState state="forbidden" onDismiss={() => history.back()} />;

  return (
    <div className="space-y-6">
      {stale && <StaleBanner onRetry={() => void loadLearners(page)} />}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-display">{t("learners")}</h1>
          <p className="text-body">{t("learner_registry")}</p>
        </div>
        <div className="flex items-center gap-3">
          <Link to="/imports/learners" className="text-sm font-medium text-brand-800 hover:underline">
            Import CSV
          </Link>
          <Button
            variant="ghost"
            disabled={selected.size === 0}
            onClick={() => setSelectedForTermination()}
          >
            {t("terminate_learner")} • {selected.size > 0 ? `${selected.size} selected` : "select learner(s)"}
          </Button>
          <Button variant="primary" onClick={openCreate}>
            {t("add_learner")}
          </Button>
        </div>
        {terminationOpen && (
          <LearnerTerminationDialog
            open={terminationOpen}
            onClose={() => { setTerminationOpen(false); setTerminationTarget([]); }}
            learnerIds={terminationTarget}
            onConfirm={handleTerminateLearners}
            loading={terminationLoading}
            selectedCount={terminationTarget.length}
            firstConfirmRef={terminationConfirmRef}
          />
        )}
      </div>

      <Card>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-4">
          <div className="relative">
            <Input placeholder={t("search_learners")} value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div>
            <label className="label">{t("grade")}</label>
            <select className="input-field" value={gradeFilter} onChange={(e) => setGradeFilter(e.target.value)}>
              <option value="">{t("all_grades")}</option>
              {gradeOptions.map((g) => <option key={g} value={g}>{g}</option>)}
            </select>
          </div>
          <div>
            <label className="label">{t("stream")}</label>
            <select className="input-field" value={streamFilter} onChange={(e) => setStreamFilter(e.target.value)}>
              <option value="">{t("all_streams")}</option>
              {streamOptions.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 mb-4">
          <span className="text-sm text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">Show:</span>
          <button
            type="button"
            className={`rounded-lg border px-3 py-1 text-sm transition-colors ${activeStatusFilter === "ACTIVE" ? "border-success bg-success-50 text-success font-medium" : "border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:border-slate-300 dark:border-slate-700 dark:border-slate-600"}`}
            onClick={() => setActiveStatusFilter(activeStatusFilter === "ACTIVE" ? "" : "ACTIVE")}
          >
            Active
          </button>
          <button
            type="button"
            className={`rounded-lg border px-3 py-1 text-sm transition-colors ${activeStatusFilter === "INACTIVE" ? "border-warning bg-warning-50 text-warning-700 font-medium" : "border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:border-slate-300 dark:border-slate-700 dark:border-slate-600"}`}
            onClick={() => setActiveStatusFilter(activeStatusFilter === "INACTIVE" ? "" : "INACTIVE")}
          >
            Inactive
          </button>
          <button
            type="button"
            className={`rounded-lg border px-3 py-1 text-sm transition-colors ${activeStatusFilter === "terminated" ? "border-danger bg-danger-50 text-danger font-medium" : "border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:border-slate-300 dark:border-slate-700 dark:border-slate-600"}`}
            onClick={() => setActiveStatusFilter(activeStatusFilter === "terminated" ? "" : "terminated")}
          >
            Terminated / departed
          </button>
          <button
            type="button"
            className="rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 px-3 py-1 text-sm text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:border-slate-300 dark:border-slate-700 dark:border-slate-600"
            onClick={() => setActiveStatusFilter("")}
          >
            All
          </button>
        </div>
      </Card>

      <Card>
        <DataTable
          data={filtered}
          loading={false}
          columns={[
            { key: "admission_number", header: t("admission_number"), sortable: true },
            { key: "first_name", header: t("first_name"), sortable: true },
            { key: "last_name", header: t("last_name"), sortable: true },
            { key: "grade_label", header: t("grade"), sortable: true },
            { key: "stream_name", header: t("stream"), sortable: true },
            {
              key: "residence_type",
              header: "Residence",
              render: (row) => RESIDENCE_OPTIONS.find((o) => o.value === row.residence_type)?.label ?? "—",
            },
            { key: "guardian_phone", header: t("phone"), sortable: true },
            {
              key: "sponsorship",
              header: t("sponsorship"),
              sortable: false,
              render: (row) => (
                <SponsorshipBadge
                  sponsorName={row.sponsor_name}
                  grantCode={row.grant_code}
                  splitRatio={row.split_ratio ?? undefined}
                />
              ),
            },
            { key: "__select", header: "", sortable: false, className: "w-10", render: (row) => (
              <input
                type="checkbox"
                checked={isSelected(row.learner_id)}
                onChange={() => toggleSelect(row.learner_id)}
                aria-label={`Select ${row.first_name} ${row.last_name}`}
                className="rounded border-gray-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 dark:text-slate-50 focus:ring-slate-900"
              />
            )},
            { key: "status", header: t("status"), render: (row) => (
              <Badge variant={row.status === "ACTIVE" ? "success" : row.status === "terminated" ? "danger" : "warning"}>{formatStatus(row.status, "learner")}</Badge>
            )},
            { key: "actions", header: "Actions", sortable: false, className: "w-10", render: (row) => canManageLearners ? (
              <div className="flex gap-2">
                <button type="button" className="px-2.5 py-1 text-sm font-medium text-brand-800 hover:underline" onClick={() => openEdit(row)}>Edit</button>
                {row.status === "ACTIVE" && (
                  <button type="button" className="px-2.5 py-1 text-sm font-medium text-red-700 dark:text-red-300 hover:underline" onClick={() => setDeactivateTarget(row)}>
                    Deactivate
                  </button>
                )}
              </div>
            ) : (
              "—"
            )},
          ]}
          emptyMessage={t("no_learners")}
          emptyKind={(q || gradeFilter || streamFilter || activeStatusFilter) ? "no-results" : "first-use"}
          keyField="learner_id"
        />
        {total > PAGE_SIZE && (
          <div className="mt-3 flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
            <span className="tabular-nums">
              Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} of {total}
            </span>
            <div className="flex items-center gap-1.5">
              <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                Previous
              </Button>
              <span className="px-2 tabular-nums">Page {page} of {totalPages}</span>
              <Button variant="secondary" size="sm" disabled={page >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
                Next
              </Button>
            </div>
          </div>
        )}
        <div className="mt-4 flex gap-2 flex-wrap">
          <Button variant="secondary" size="sm" onClick={toggleSelectAll}>
            {selected.size > 0 ? t("clear_selection") : t("select_all")}
          </Button>
          {canManageLearners && (
            <Button variant="secondary" size="sm" onClick={() => navigate("/imports/learners")}>
              {t("bulk_import")}
            </Button>
          )}
          <Button variant="ghost" size="sm" disabled={selected.size === 0} onClick={handleExportCsv}>
            {t("export")}
          </Button>
          {selected.size > 0 && (
            <Button variant="ghost" size="sm" onClick={() => setSelectedForTermination()}>
              {t("terminate_selected")} • {selected.size}
            </Button>
          )}
        </div>
      </Card>

      <ConfirmDialog
        open={deactivateTarget !== null}
        onClose={() => setDeactivateTarget(null)}
        onConfirm={handleConfirmDeactivate}
        loading={deactivating}
        variant="warning"
        tier={2}
        diff={[{ label: "Enrolment status", before: "Active", after: "Deactivated" }]}
        title={deactivateTarget ? `Deactivate ${deactivateTarget.first_name} ${deactivateTarget.last_name}?` : "Deactivate learner?"}
        description={
          deactivateTarget
            ? `Admission ${deactivateTarget.admission_number} (${deactivateTarget.grade_label || ""} ${deactivateTarget.stream_name || ""}) will be moved out of the active register.`
            : ""
        }
        consequence="They will no longer appear in daily attendance registers or active class lists, while fee statements, past assessments, and attendance history remain preserved for audit."
        confirmLabel="Deactivate Learner"
      />

      <Dialog open={Boolean(editingGuardian)} onClose={() => setEditingGuardian(null)} title="Edit Guardian" className="max-w-md">
        {editingGuardian && (
          <div className="space-y-4">
            <p className="text-sm text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
              {editingGuardian.full_name} · {editingGuardian.phone_number}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label="Guardian ID No.">
                <Input
                  placeholder="National ID / passport"
                  value={editGuardianForm.id_number}
                  onChange={(e) => setEditGuardianForm({ ...editGuardianForm, id_number: e.target.value })}
                />
              </FormField>
              <FormField label="Secondary Phone">
                <Input
                  type="tel"
                  placeholder="07XXXXXXXX"
                  value={editGuardianForm.alt_phone}
                  onChange={(e) => setEditGuardianForm({ ...editGuardianForm, alt_phone: e.target.value })}
                />
              </FormField>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label="Village / Estate">
                <Input
                  placeholder="e.g. Kapsabet"
                  value={editGuardianForm.village}
                  onChange={(e) => setEditGuardianForm({ ...editGuardianForm, village: e.target.value })}
                />
              </FormField>
              <FormField label="Occupation">
                <Input
                  placeholder="e.g. Farmer"
                  value={editGuardianForm.occupation}
                  onChange={(e) => setEditGuardianForm({ ...editGuardianForm, occupation: e.target.value })}
                />
              </FormField>
            </div>
            <div className="space-y-2 rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 p-3">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">Consent</div>
              <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                <input
                  type="checkbox"
                  checked={editGuardianForm.consent_photo}
                  onChange={(e) => setEditGuardianForm({ ...editGuardianForm, consent_photo: e.target.checked })}
                />
                Photo and media consent
              </label>
              <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                <input
                  type="checkbox"
                  checked={editGuardianForm.consent_medical}
                  onChange={(e) => setEditGuardianForm({ ...editGuardianForm, consent_medical: e.target.checked })}
                />
                Emergency medical consent
              </label>
              <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                <input
                  type="checkbox"
                  checked={editGuardianForm.consent_data}
                  onChange={(e) => setEditGuardianForm({ ...editGuardianForm, consent_data: e.target.checked })}
                />
                Data processing consent
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-700 dark:border-slate-600">
              <Button variant="secondary" onClick={() => setEditingGuardian(null)}>Cancel</Button>
              <Button variant="primary" loading={savingGuardian} onClick={saveGuardianOnboarding}>Save</Button>
            </div>
          </div>
        )}
      </Dialog>

      {selected.size > 0 && (
        <FloatingBulkDock
          selectedCount={selected.size}
          onClear={() => setSelected(new Set())}
          onBatchInvoice={handleBatchInvoice}
          onExportCsv={handleExportCsv}
          onTerminate={() => { if (selected.size > 0) setSelectedForTermination(); }}
        />
      )}

      <Dialog open={open} onClose={() => { setOpen(false); setIsEditMode(false); setEditingLearner(null); resetWizard(); }} title={isEditMode ? "Edit Learner" : t("add_learner")} className="max-w-2xl">
        <form onSubmit={handleSubmit} className="space-y-6">
          {step === 0 && (
            <>
              <div className="text-caption text-muted">{t("wizard.step_personal")}</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <FormField
                  label={t("admission_number")}
                  required
                  helper={`School prefix is '${admissionPrefix}' (editable in School Settings).`}
                >
                  <Input
                    required
                    placeholder={`e.g. ${admissionPrefix}-2026-042`}
                    value={form.admission_number}
                    onChange={(e) => setForm({ ...form, admission_number: e.target.value })}
                  />
                </FormField>
                <FormField label="UPI / NEMIS No." helper="Ministry of Education Unique Personal Identifier.">
                  <Input
                    placeholder="e.g. M7X9K2P1"
                    className="font-mono uppercase"
                    value={form.upi_nemis_number}
                    onChange={(e) => setForm({ ...form, upi_nemis_number: e.target.value.toUpperCase() })}
                  />
                </FormField>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <FormField label={t("first_name")} required>
                  <Input required value={form.first_name} onChange={(e) => setForm({ ...form, first_name: e.target.value })} />
                </FormField>
                <FormField label={t("last_name")} required>
                  <Input required value={form.last_name} onChange={(e) => setForm({ ...form, last_name: e.target.value })} />
                </FormField>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <FormField label={t("date_of_birth")}>
                  <Input type="date" value={form.date_of_birth} onChange={(e) => setForm({ ...form, date_of_birth: e.target.value })} />
                </FormField>
                <FormField label={t("gender")}>
                  <select className="input-field" value={form.gender} onChange={(e) => setForm({ ...form, gender: e.target.value })}>
                    <option value="">{t("select_gender")}</option>
                    {GENDERS.map((g) => <option key={g} value={g}>{g}</option>)}
                  </select>
                </FormField>
                <FormField label={t("status")}>
                  <select className="input-field" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                    <option value="ACTIVE">Active</option>
                    <option value="INACTIVE">Inactive</option>
                    <option value="TRANSFERRED">Transferred</option>
                  </select>
                </FormField>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <FormField label="Learner Mode / Residence" required>
                  <select
                    className="input-field"
                    value={form.residence_type}
                    onChange={(e) => {
                      const residence = e.target.value;
                      setForm({
                        ...form,
                        residence_type: residence,
                        boarding_type: residence.startsWith("BOARDER") ? "BOARDING" : "DAY",
                        transport_trip_type: residence.startsWith("DAY_SCHOLAR") ? form.transport_trip_type : "NONE",
                        transport_zone_id: residence.startsWith("DAY_SCHOLAR") ? form.transport_zone_id : "",
                      });
                    }}
                  >
                    {RESIDENCE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </FormField>
                <FormField label="Special Needs (SNE)">
                  <select className="input-field" value={form.sne_category} onChange={(e) => setForm({ ...form, sne_category: e.target.value })}>
                    {SNE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </FormField>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <FormField label={t("grade")}>
                  <select
                    className="input-field"
                    value={form.grade_label}
                    onChange={(e) => {
                      const nextGrade = e.target.value;
                      setForm({ ...form, grade_label: nextGrade });
                      setFeeChecks(defaultFeeChecksForGrade(nextGrade));
                    }}
                  >
                    {gradeOptions.map((g) => <option key={g} value={g}>{g}</option>)}
                  </select>
                </FormField>
                <FormField label={t("stream")}>
                  <select className="input-field" value={form.stream_name} onChange={(e) => setForm({ ...form, stream_name: e.target.value })}>
                    {streamOptions.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </FormField>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <FormField label="House / Dorm">
                  <Input
                    placeholder="e.g. Nyati House / Dorm B"
                    value={form.house_dorm}
                    onChange={(e) => setForm({ ...form, house_dorm: e.target.value })}
                  />
                </FormField>
                <FormField label="RE Option">
                  <select
                    className="input-field"
                    value={form.re_option}
                    onChange={(e) => setForm({ ...form, re_option: e.target.value })}
                  >
                    {RE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </FormField>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <FormField label="Previous School">
                  <Input
                    placeholder="e.g. Moi Primary School"
                    value={form.previous_school}
                    onChange={(e) => setForm({ ...form, previous_school: e.target.value })}
                  />
                </FormField>
                <FormField label="Medical Conditions" helper="Allergies, asthma, ongoing medication or other health needs.">
                  <Input
                    placeholder="e.g. Asthma (inhaler)"
                    value={form.medical_conditions}
                    onChange={(e) => setForm({ ...form, medical_conditions: e.target.value })}
                  />
                </FormField>
              </div>

              <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40/50 p-4 space-y-4">
                <div>
                  <div className="text-caption font-semibold uppercase tracking-wide text-emerald-800 dark:text-emerald-300">
                    Ministry of Education & National Examination IDs
                  </div>
                  <p className="text-xs text-emerald-900 dark:text-emerald-300/80 mt-0.5">
                    Optional at intake — required later for MOE capitation returns and KNEC Grade 6 (KPSEA) / Grade 9 (KJSEA) uploads.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <FormField label="NEMIS UPI">
                    <Input
                      placeholder="e.g. M7X9K2P1"
                      className="font-mono uppercase"
                      value={form.upi_nemis_number}
                      onChange={(e) => setForm({ ...form, upi_nemis_number: e.target.value.toUpperCase() })}
                    />
                  </FormField>
                  <FormField label="KEMIS UPI">
                    <Input
                      placeholder="e.g. K3M8S2P4"
                      className="font-mono uppercase"
                      value={form.kemis_upi}
                      onChange={(e) => setForm({ ...form, kemis_upi: e.target.value.toUpperCase() })}
                    />
                  </FormField>
                </div>
                <FormField label="KNEC Assessment No (KPSEA / KJSEA)">
                  <Input
                    placeholder="e.g. 20401021/045"
                    className="font-mono"
                    value={form.knec_assessment_no}
                    onChange={(e) => setForm({ ...form, knec_assessment_no: e.target.value })}
                  />
                </FormField>
              </div>

              {String(form.residence_type).startsWith("DAY_SCHOLAR") && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-700 dark:border-slate-600 p-4 space-y-4">
                  <div className="text-caption font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                    Transport (zoned day-scholar routes)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <FormField label="Route / Zone">
                      <select
                        className="input-field"
                        value={form.transport_zone_id}
                        onChange={(e) => setForm({ ...form, transport_zone_id: e.target.value })}
                      >
                        <option value="">No transport required</option>
                        {zones.map((z) => (
                          <option key={z.zone_id} value={z.zone_id}>
                            {z.zone_name} (KES {Number(z.two_way_fee).toLocaleString()})
                          </option>
                        ))}
                      </select>
                    </FormField>
                    <FormField label="Trip Pattern">
                      <select
                        className="input-field"
                        disabled={!form.transport_zone_id}
                        value={form.transport_trip_type}
                        onChange={(e) => setForm({ ...form, transport_trip_type: e.target.value })}
                      >
                        {TRIP_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                      </select>
                    </FormField>
                  </div>
                  {zones.length === 0 && (
                    <p className="text-xs text-gray-500 dark:text-slate-400">
                      No transport zones configured yet. Add them via the transport zones API before assigning a route.
                    </p>
                  )}
                </div>
              )}
              <div className="sticky bottom-0 flex justify-end gap-2 border-t border-gray-100 dark:border-slate-700 bg-white dark:bg-slate-800 pt-4 pb-1">
                <Button variant="secondary" onClick={() => { setOpen(false); setIsEditMode(false); setEditingLearner(null); resetWizard(); }}>{t("cancel")}</Button>
                <Button variant="primary" onClick={nextStep}>{t("next")} →</Button>
              </div>
            </>
          )}
          {step === 1 && (
            <>
              <div className="text-caption text-muted">{t("wizard.step_guardian")}</div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium text-slate-800 dark:text-slate-100 dark:text-slate-50">Linked guardians</span>
                  <span className="text-xs text-slate-500 dark:text-slate-400">{guardianLinks.length} linked</span>
                </div>
                {guardianLinks.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-slate-300 dark:border-slate-700 dark:border-slate-600 p-3 text-sm text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                    No guardian linked yet. Search the school's guardian directory or add a new one below.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600">
                    {guardianLinks.map((g) => (
                      <li key={g.guardian_id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                        <div>
                          <div className="text-sm font-medium text-slate-900 dark:text-slate-100 dark:text-slate-50">
                            {g.full_name}
                            {g.is_primary_payer && (
                              <span className="ml-2 rounded bg-emerald-100 dark:bg-emerald-950/60 px-2 py-0.5 text-xs text-emerald-800 dark:text-emerald-300">Primary payer</span>
                            )}
                            {g.is_emergency_contact && (
                              <span className="ml-2 rounded bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-xs text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">Emergency contact</span>
                            )}
                          </div>
                          <div className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                            {g.relationship} · {g.phone_number}{g.email ? ` · ${g.email}` : ""}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="text-sm text-brand-800 hover:underline"
                          onClick={() => openEditGuardian(g)}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="text-sm text-red-600 dark:text-red-300 hover:underline disabled:cursor-not-allowed disabled:text-slate-400 dark:text-slate-400"
                          disabled={guardianLinks.length <= 1 || guardianBusy}
                          title={guardianLinks.length <= 1 ? "A learner must keep at least one guardian" : "Unlink this guardian"}
                          onClick={() => removeGuardian(g)}
                        >
                          Remove
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {guardianLinks.length === 1 && (
                  <p className="text-xs text-amber-700 dark:text-amber-300">
                    This is the learner's only guardian — link another one before removing them.
                  </p>
                )}
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-700 dark:border-slate-600 p-4 space-y-4">
                <div className="flex gap-2">
                  <button
                    type="button"
                    className={`rounded-lg border px-3 py-1.5 text-sm transition-colors ${guardianMode === "search" ? "border-brand-800 bg-brand-800/10 text-brand-800 font-medium" : "border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:border-slate-300 dark:border-slate-700 dark:border-slate-600"}`}
                    onClick={() => setGuardianMode("search")}
                  >
                    Find existing guardian
                  </button>
                  <button
                    type="button"
                    className={`rounded-lg border px-3 py-1.5 text-sm transition-colors ${guardianMode === "new" ? "border-brand-800 bg-brand-800/10 text-brand-800 font-medium" : "border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:border-slate-300 dark:border-slate-700 dark:border-slate-600"}`}
                    onClick={() => setGuardianMode("new")}
                  >
                    Add a new guardian
                  </button>
                </div>

                {guardianMode === "search" ? (
                  <div className="space-y-3">
                    <div className="flex flex-col sm:flex-row gap-2 sm:items-end">
                      <div className="flex-1">
                        <FormField label="Search by phone or email">
                          <Input
                            type="search"
                            placeholder="07XXXXXXXX or guardian@example.ke"
                            value={guardianQuery}
                            onChange={(e) => setGuardianQuery(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                searchGuardians();
                              }
                            }}
                          />
                        </FormField>
                      </div>
                      <Button variant="secondary" onClick={searchGuardians} loading={guardianSearching}>
                        Search
                      </Button>
                    </div>
                    {guardianResults.length > 0 && (
                      <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600">
                        {guardianResults.map((g) => (
                          <li key={g.guardian_id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                            <div>
                              <div className="text-sm font-medium text-slate-900 dark:text-slate-100 dark:text-slate-50">{g.full_name}</div>
                              <div className="text-xs text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                                {g.phone_number}{g.email ? ` · ${g.email}` : ""} · {g.learner_count} learner(s)
                              </div>
                            </div>
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={guardianBusy}
                              onClick={() => linkGuardian(
                                { guardian_id: g.guardian_id, full_name: g.full_name, phone_number: g.phone_number, email: g.email },
                                newGuardian.relationship,
                              )}
                            >
                              Link
                            </Button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <FormField label={t("first_name")} required>
                        <Input
                          value={newGuardian.first_name}
                          onChange={(e) => setNewGuardian({ ...newGuardian, first_name: e.target.value })}
                        />
                      </FormField>
                      <FormField label={t("last_name")} required>
                        <Input
                          value={newGuardian.last_name}
                          onChange={(e) => setNewGuardian({ ...newGuardian, last_name: e.target.value })}
                        />
                      </FormField>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <FormField label={t("guardian_phone")} required>
                        <Input
                          type="tel"
                          placeholder="07XXXXXXXX"
                          value={newGuardian.phone_number}
                          onChange={(e) => setNewGuardian({ ...newGuardian, phone_number: e.target.value })}
                        />
                      </FormField>
                      <FormField label={t("guardian_email")}>
                        <Input
                          type="email"
                          placeholder="guardian@example.ke"
                          value={newGuardian.email}
                          onChange={(e) => setNewGuardian({ ...newGuardian, email: e.target.value })}
                        />
                      </FormField>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <FormField label="Secondary Phone">
                        <Input
                          type="tel"
                          placeholder="07XXXXXXXX"
                          value={newGuardian.alt_phone}
                          onChange={(e) => setNewGuardian({ ...newGuardian, alt_phone: e.target.value })}
                        />
                      </FormField>
                      <FormField label="Guardian ID No.">
                        <Input
                          placeholder="National ID / passport"
                          value={newGuardian.id_number}
                          onChange={(e) => setNewGuardian({ ...newGuardian, id_number: e.target.value })}
                        />
                      </FormField>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <FormField label="Village / Estate">
                        <Input
                          placeholder="e.g. Kapsabet"
                          value={newGuardian.village}
                          onChange={(e) => setNewGuardian({ ...newGuardian, village: e.target.value })}
                        />
                      </FormField>
                      <FormField label="Occupation">
                        <Input
                          placeholder="e.g. Farmer"
                          value={newGuardian.occupation}
                          onChange={(e) => setNewGuardian({ ...newGuardian, occupation: e.target.value })}
                        />
                      </FormField>
                    </div>
                    <FormField label="Relationship">
                      <select
                        className="input-field"
                        value={newGuardian.relationship}
                        onChange={(e) => setNewGuardian({ ...newGuardian, relationship: e.target.value })}
                      >
                        <option value="PARENT">Parent</option>
                        <option value="MOTHER">Mother</option>
                        <option value="FATHER">Father</option>
                        <option value="GUARDIAN">Guardian</option>
                        <option value="SIBLING">Sibling</option>
                        <option value="OTHER">Other</option>
                      </select>
                    </FormField>
                    <div className="space-y-2 rounded-lg border border-slate-200 dark:border-slate-700 dark:border-slate-600 p-3">
                      <div className="text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">Consent</div>
                      <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                        <input
                          type="checkbox"
                          checked={newGuardian.consent_photo}
                          onChange={(e) => setNewGuardian({ ...newGuardian, consent_photo: e.target.checked })}
                        />
                        I consent to use of the learner's photo and media
                      </label>
                      <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                        <input
                          type="checkbox"
                          checked={newGuardian.consent_medical}
                          onChange={(e) => setNewGuardian({ ...newGuardian, consent_medical: e.target.checked })}
                        />
                        I consent to emergency medical treatment
                      </label>
                      <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
                        <input
                          type="checkbox"
                          checked={newGuardian.consent_data}
                          onChange={(e) => setNewGuardian({ ...newGuardian, consent_data: e.target.checked })}
                        />
                        I consent to processing of the learner's data
                      </label>
                    </div>
                    <Button variant="secondary" onClick={addGuardian} loading={guardianBusy}>
                      Add guardian
                    </Button>
                  </div>
                )}
              </div>

              <div className="sticky bottom-0 flex justify-end gap-2 border-t border-gray-100 dark:border-slate-700 bg-white dark:bg-slate-800 pt-4 pb-1">
                <Button variant="secondary" onClick={prevStep}>← {t("back")}</Button>
                <Button variant="primary" onClick={nextStep}>{t("next")} →</Button>
              </div>
            </>
          )}
          {step === 2 && (
            <>
              <div className="text-caption text-muted">{t("wizard.step_fees")}</div>
              <Card className="p-4 border-dashed">
                <p className="text-body">{t("wizard.assign_fee_categories")}</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
                  {categories.length === 0 ? (
                    <p className="text-xs text-gray-500 dark:text-slate-400">
                      No fee categories configured yet — fees can be assigned after admission via Finance → Fee Categories.
                    </p>
                  ) : availableCategories.length === 0 ? (
                    <p className="text-xs text-gray-500 dark:text-slate-400">
                      No fee structure is configured for {form.grade_label} yet. Add one via Finance → Fee Structures, or admit the learner now and assign fees later.
                    </p>
                  ) : (
                    availableCategories.map((c) => (
                      <label key={c.category_id} className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(feeChecks[c.category_id])}
                          onChange={(e) => setFeeChecks((fc) => ({ ...fc, [c.category_id]: e.target.checked }))}
                        /> {c.name}
                      </label>
                    ))
                  )}
                </div>
              </Card>
              <div className="flex justify-between pt-4">
                <Button variant="secondary" onClick={prevStep}>← {t("back")}</Button>
                <Button variant="primary" type="submit" loading={saving}>{isEditMode ? t("update_learner") : t("save_learner")}</Button>
              </div>
            </>
          )}
        </form>
      </Dialog>

      <div className="text-caption text-muted">
        {t("learner_count", { count: total })}
        {selected.size > 0 && ` · ${selected.size} selected`}
        {departedLearners.length > 0 && (
          <div className="mt-2 text-sm text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
            {departedLearners.length} learner record(s) are no longer active and are retained for audit and recordkeeping.
          </div>
        )}
      </div>
    </div>
  );
}