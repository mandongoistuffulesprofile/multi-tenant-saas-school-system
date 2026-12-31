import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { AlertCircle, Check, Circle } from "lucide-react";
import Card from "../../components/atoms/Card";
import Input from "../../components/atoms/Input";
import Button from "../../components/atoms/Button";
import Badge from "../../components/atoms/Badge";
import ViewState from "../../components/organisms/ViewState";
import ConfirmDialog from "../../components/dialog/ConfirmDialog";
import Dialog from "../../components/dialog/Dialog";
import { api } from "../../lib/api";
import { useBreadcrumbLabel } from "../../lib/breadcrumbLabels";
import { KENYA_COUNTY_NAMES, subCountiesFor } from "../../data/kenyaLocations";

type CheckStatus = "ok" | "warn" | "block";
type Check = { code: string; status: CheckStatus; message: string };
type Grade = { grade_id: string; grade_label: string; level_band: string; lessons_per_week: number };

const STEPS = [
  {
    key: "profile",
    title: "School profile",
    blurb: "The school's official identity, location and funding model.",
  },
  {
    key: "calendar",
    title: "Academic year & terms",
    blurb: "Kenya runs three terms a year. Set the dates the school actually uses.",
  },
  {
    key: "structure",
    title: "CBC curriculum & streams",
    blurb: "Pin the KICD CBC curriculum, select grades, and apply stream presets.",
  },
  {
    key: "finance",
    title: "Fee schedule baseline",
    blurb: "Configure Kenyan term fee categories across CBC bands plus M-PESA channels.",
  },
  {
    key: "seeds",
    title: "Staff & learner seeds",
    blurb:
      "Optional starter records so the school is not empty on day one. Seeded teachers get no password, so each needs an invite link before they can sign in.",
  },
  {
    key: "review",
    title: "Review & handoff",
    blurb: "Check everything, mark the school ready, then hand it over.",
  },
] as const;

type StepKey = (typeof STEPS)[number]["key"];

const STEP_CHECKS: Record<StepKey, string[]> = {
  profile: [],
  calendar: ["academic_year", "current_year", "terms"],
  structure: ["structure", "curriculum"],
  finance: ["finance", "payment_channels"],
  seeds: ["staff_signin"],
  review: ["school_admin"],
};

const CHECK_LABELS: Record<string, string> = {
  school_admin: "Assign an active school admin",
  academic_year: "Create the academic year",
  current_year: "Mark the academic year as current",
  terms: "Add at least one term",
  structure: "Create class groups",
  finance: "Create a fee structure",
  payment_channels: "Add an M-PESA payment channel (optional)",
  staff_signin: "Give every staff account an invite link or a password",
};

const ONBOARDING_LABELS: Record<string, string> = {
  PENDING_SETUP: "Pending setup",
  IN_PROGRESS: "Setup in progress",
  READY_FOR_HANDOFF: "Ready for handoff",
  HANDED_OFF: "Handed off",
};

const SCHOOL_TYPES = [
  { value: "PUBLIC", label: "Public" },
  { value: "PRIVATE", label: "Private" },
  { value: "SNE", label: "Special needs (SNE)" },
];

const FUNDING_MODES = [
  { value: "PUBLIC", label: "Public / government funded" },
  { value: "CAPITATION", label: "Capitation (FPE / FDSE)" },
  { value: "PRIVATE", label: "Private / fee paying" },
  { value: "CUSTOM", label: "Mixed or other" },
];

const OTHER_SUB_COUNTY = "__other__";

type StaffRow = {
  id: string;
  first_name: string;
  last_name: string;
  phone: string;
  email: string;
  role: string;
};

type LearnerRow = {
  id: string;
  first_name: string;
  last_name: string;
  admission_number: string;
};

type Term = { term_name: string; start_date: string; end_date: string };

type StaffAccessRow = {
  user_id: string;
  name: string;
  first_name?: string;
  last_name?: string;
  role: string;
  phone_number: string;
  email: string;
  invite_status: "CAN_SIGN_IN" | "INVITED" | "NO_INVITE";
  invite_expires_at?: string;
};

type Profile = {
  school_name: string;
  county: string;
  sub_county: string;
  school_type: string;
  funding_mode: string;
  address: string;
  nemis_code: string;
  kemis_code: string;
  knec_code: string;
  hosts_junior: string;
};

type Calendar = {
  year_label: string;
  start_date: string;
  end_date: string;
  set_current: boolean;
  terms: Term[];
};

type LevelBand = "ECDE" | "LOWER_PRIMARY" | "UPPER_PRIMARY" | "JUNIOR_SCHOOL";

const BAND_META: { key: LevelBand; label: string; shortLabel: string }[] = [
  { key: "ECDE", label: "Pre-Primary (PP1–PP2)", shortLabel: "PP1–PP2" },
  { key: "LOWER_PRIMARY", label: "Lower Primary (G1–G3)", shortLabel: "G1–G3" },
  { key: "UPPER_PRIMARY", label: "Upper Primary (G4–G6)", shortLabel: "G4–G6" },
  { key: "JUNIOR_SCHOOL", label: "Junior School (G7–G9)", shortLabel: "G7–G9" },
];

// grades.level_band in the database uses EYE (PP1–PP2) and JSS (G7–G9).
// Normalise those to the wizard's band keys so presets and fee columns match
// the selected grades instead of hiding the amount inputs.
const normalizeBand = (raw?: string): LevelBand => {
  const value = String(raw || "").trim().toUpperCase();
  if (value === "ECDE" || value === "EYE" || value === "PRE_PRIMARY" || value === "PRE-PRIMARY") {
    return "ECDE";
  }
  if (value === "JUNIOR_SCHOOL" || value === "JSS") return "JUNIOR_SCHOOL";
  if (value === "LOWER_PRIMARY") return "LOWER_PRIMARY";
  return "UPPER_PRIMARY";
};

const GRADING_MODES = [
  { value: "AUTO", label: "KICD Auto (4-level PP1–G3 · 8-level G4–G9)" },
  { value: "EIGHT_POINT", label: "8-Point Rubric (EE1–BE2 across all grades)" },
  { value: "FOUR_POINT", label: "4-Point Rubric (EE / ME / AE / BE)" },
];

const KENYA_CALENDAR_PRESETS: Record<
  "2026" | "2027",
  { year_label: string; start_date: string; end_date: string; terms: Term[] }
> = {
  "2026": {
    year_label: "2026",
    start_date: "06/01/2026",
    end_date: "30/10/2026",
    terms: [
      { term_name: "Term 1 2026", start_date: "06/01/2026", end_date: "03/04/2026" },
      { term_name: "Term 2 2026", start_date: "27/04/2026", end_date: "31/07/2026" },
      { term_name: "Term 3 2026", start_date: "24/08/2026", end_date: "30/10/2026" },
    ],
  },
  "2027": {
    year_label: "2027",
    start_date: "04/01/2027",
    end_date: "29/10/2027",
    terms: [
      { term_name: "Term 1 2027", start_date: "04/01/2027", end_date: "02/04/2027" },
      { term_name: "Term 2 2027", start_date: "26/04/2027", end_date: "30/07/2027" },
      { term_name: "Term 3 2027", start_date: "23/08/2027", end_date: "29/10/2027" },
    ],
  },
};

type FeeLineItem = {
  id: string;
  name: string;
  code: string;
  is_mandatory: boolean;
  amounts: Record<LevelBand, string>;
};

type Finance = {
  items: FeeLineItem[];
  grade_ids: string[];
  paybill: string;
  till: string;
};

const newId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

const makeFeeItem = (
  name: string,
  code: string,
  is_mandatory: boolean,
  amounts: Partial<Record<LevelBand, string | number>> = {},
): FeeLineItem => ({
  id: newId(),
  name,
  code,
  is_mandatory,
  amounts: {
    ECDE: String(amounts.ECDE ?? ""),
    LOWER_PRIMARY: String(amounts.LOWER_PRIMARY ?? ""),
    UPPER_PRIMARY: String(amounts.UPPER_PRIMARY ?? ""),
    JUNIOR_SCHOOL: String(amounts.JUNIOR_SCHOOL ?? ""),
  },
});

const defaultFinanceItems = (): FeeLineItem[] => [
  makeFeeItem("Tuition Fee", "TUITION", true, {
    ECDE: "14500",
    LOWER_PRIMARY: "18000",
    UPPER_PRIMARY: "21500",
    JUNIOR_SCHOOL: "26000",
  }),
  makeFeeItem("School Feeding / Lunch", "LUNCH", false, {
    ECDE: "5500",
    LOWER_PRIMARY: "6500",
    UPPER_PRIMARY: "6500",
    JUNIOR_SCHOOL: "7000",
  }),
  makeFeeItem("Assessment & KNEC Materials", "EXAM_FEE", true, {
    ECDE: "1000",
    LOWER_PRIMARY: "1200",
    UPPER_PRIMARY: "1500",
    JUNIOR_SCHOOL: "2000",
  }),
];

const todayIso = () => new Date().toISOString().slice(0, 10);

const defaultTerms = (): Term[] => [
  { term_name: "Term 1", start_date: "", end_date: "" },
  { term_name: "Term 2", start_date: "", end_date: "" },
  { term_name: "Term 3", start_date: "", end_date: "" },
];

const emptyStaffRow = (): StaffRow => ({
  id: newId(),
  first_name: "",
  last_name: "",
  phone: "",
  email: "",
  role: "TEACHER",
});

const emptyLearnerRow = (): LearnerRow => ({
  id: newId(),
  first_name: "",
  last_name: "",
  admission_number: "",
});

const isoToDmy = (iso: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
};

const parseDmy = (text: string): string | null => {
  const t = text.trim();
  if (!t) return "";
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t);
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  const year = Number(m[3]);
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
};

const nowTime = () =>
  new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

const normalizePhone = (raw: string) => raw.replace(/[\s()-]/g, "").replace(/^\+254/, "0");

const isValidPhone = (raw: string) => {
  const p = normalizePhone(raw);
  return /^0\d{9}$/.test(p) || /^254\d{9}$/.test(p);
};

const isValidEmail = (raw: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw.trim());

const labelOf = (options: { value: string; label: string }[], value: string) =>
  options.find((o) => o.value === value)?.label || value;

function SelectField({
  label,
  value,
  onChange,
  options,
  placeholder = "Select…",
  helper,
  required,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  placeholder?: string;
  helper?: string;
  required?: boolean;
}) {
  return (
    <div>
      <label className="label">
        {label}
        {required && <span className="ml-0.5 text-danger-700">*</span>}
      </label>
      <select className="input-field" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{placeholder}</option>
        {value && !options.some((o) => o.value === value) && <option value={value}>{value}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {helper && <p className="mt-1 text-[13px] text-slate-600 dark:text-slate-300">{helper}</p>}
    </div>
  );
}

function DateField({
  label,
  value,
  onChange,
  error,
}: {
  label: string;
  value: string;
  onChange: (text: string) => void;
  error?: string;
}) {
  const invalid = !!value.trim() && parseDmy(value) === null;
  return (
    <div>
      <label className="label">{label}</label>
      <input
        className={`input-field ${invalid || error ? "border-danger-500" : ""}`}
        inputMode="numeric"
        placeholder="dd/mm/yyyy"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {(invalid || error) && (
        <p className="mt-1 text-xs text-danger-700">{error || "Use dd/mm/yyyy, e.g. 06/01/2027"}</p>
      )}
    </div>
  );
}

function SaveHint({ savedAt, dirty }: { savedAt?: string; dirty?: boolean }) {
  if (savedAt && dirty) {
    return <span className="text-[13px] font-medium text-warning-700">Unsaved changes</span>;
  }
  if (savedAt) {
    return <span className="text-[13px] font-medium text-success-700">Saved ✓ {savedAt}</span>;
  }
  return <span className="text-[13px] text-slate-500 dark:text-slate-400">Not saved yet</span>;
}

type SetupSchool = Record<string, string | null | undefined>;
type SetupPayload = {
  school?: SetupSchool;
  grades?: Grade[];
  readiness?: { checks?: Check[] };
  onboarding?: { draft?: Record<string, unknown>; steps?: Record<string, string>; status?: string; handed_off_at?: string };
  staff_access?: StaffAccessRow[];
  curriculum_versions?: { version_id: string; version_label: string }[];
  other_schools?: {
    tenant_id: string;
    school_name: string;
    county?: string;
    subdomain?: string;
    has_structure?: boolean;
    has_finance?: boolean;
    has_calendar?: boolean;
  }[];
} | null;

export default function TenantSetupPage() {
  const { tenantId = "" } = useParams();

  const [data, setData] = useState<SetupPayload>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [stepErrors, setStepErrors] = useState<Partial<Record<StepKey, string>>>({});
  const [savedAt, setSavedAt] = useState<Partial<Record<StepKey, string>>>({});
  const [dirty, setDirty] = useState<Partial<Record<StepKey, boolean>>>({});
  const [active, setActive] = useState<StepKey>("profile");

  const initializedRef = useRef(false);
  const loadedRef = useRef(false);
  const stepCardRef = useRef<HTMLDivElement | null>(null);

  const [profile, setProfile] = useState<Profile>({
    school_name: "",
    county: "",
    sub_county: "",
    school_type: "",
    funding_mode: "",
    address: "",
    nemis_code: "",
    kemis_code: "",
    knec_code: "",
    hosts_junior: "false",
  });

  // The crumb for /platform/tenants/:id otherwise reads "Details". Name it with
  // the school once the profile has loaded.
  useBreadcrumbLabel(profile.school_name, `/platform/tenants/${tenantId}`);
  const [calendar, setCalendar] = useState<Calendar>({
    year_label: `${new Date().getFullYear()}`,
    start_date: "",
    end_date: "",
    set_current: true,
    terms: defaultTerms(),
  });
  const [streams, setStreams] = useState<string[]>([]);
  const [streamInput, setStreamInput] = useState("");
  const [gradeStreams, setGradeStreams] = useState<Record<string, string[]>>({});
  const [curriculumVersionId, setCurriculumVersionId] = useState<string>("cv-kicd-2026");
  const [gradingMode, setGradingMode] = useState<string>("AUTO");
  const [finance, setFinance] = useState<Finance>({
    items: defaultFinanceItems(),
    grade_ids: [],
    paybill: "",
    till: "",
  });
  const [cloneSourceId, setCloneSourceId] = useState<string>("");
  const [cloning, setCloning] = useState(false);
  const [staffRows, setStaffRows] = useState<StaffRow[]>([emptyStaffRow()]);
  const [learnerRows, setLearnerRows] = useState<LearnerRow[]>([emptyLearnerRow()]);
  const [handoffAck, setHandoffAck] = useState(false);
  const [inviteBusy, setInviteBusy] = useState<string | null>(null);
  const [resetBusy, setResetBusy] = useState<string | null>(null);
  const [copiedReset, setCopiedReset] = useState<string | null>(null);
  const [manualReset, setManualReset] = useState<{ userId: string; url: string } | null>(null);
  const [revokeBusy, setRevokeBusy] = useState<string | null>(null);
  const [editStaff, setEditStaff] = useState<StaffAccessRow | null>(null);
  const [editForm, setEditForm] = useState<{ first_name: string; last_name: string; phone: string; email: string; role: string }>({
    first_name: "",
    last_name: "",
    phone: "",
    email: "",
    role: "TEACHER",
  });
  const [editBusy, setEditBusy] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState<{ userId: string; name: string } | null>(null);
  const [copiedInvite, setCopiedInvite] = useState<string | null>(null);
  const [manualInvite, setManualInvite] = useState<{ userId: string; url: string } | null>(null);

  const touch = (key: StepKey) => {
    setDirty((d) => ({ ...d, [key]: true }));
    setStepErrors((e) => ({ ...e, [key]: undefined }));
  };

  const hydrate = (payload: SetupPayload) => {
    const school = (payload?.school || {}) as SetupSchool;
    const gradeList: Grade[] = Array.isArray(payload?.grades) ? payload.grades : [];
    setProfile({
      school_name: school.school_name || "",
      county: school.county || "",
      sub_county: school.sub_county || "",
      school_type: school.school_type || "",
      funding_mode: school.funding_mode || "",
      address: school.address || "",
      nemis_code: school.nemis_code || "",
      kemis_code: school.kemis_code || "",
      knec_code: school.knec_code || "",
      hosts_junior: String(school.hosts_junior) === "true" ? "true" : "false",
    });

    const draft = (payload?.onboarding?.draft || {}) as Record<string, unknown>;

    const cal = draft.calendar as
      | {
          year_label?: string;
          start_date?: string;
          end_date?: string;
          set_current?: boolean;
          terms?: { term_name?: string; start_date?: string; end_date?: string }[];
        }
      | undefined;
    if (cal && typeof cal === "object") {
      setCalendar({
        year_label: cal.year_label || `${new Date().getFullYear()}`,
        start_date: isoToDmy(cal.start_date || ""),
        end_date: isoToDmy(cal.end_date || ""),
        set_current: cal.set_current !== false,
        terms:
          Array.isArray(cal.terms) && cal.terms.length > 0
            ? cal.terms.map((t) => ({
                term_name: t.term_name || "",
                start_date: isoToDmy(t.start_date || ""),
                end_date: isoToDmy(t.end_date || ""),
              }))
            : defaultTerms(),
      });
    }

    const structure = draft.structure as
      | {
          streams?: unknown[];
          class_groups?: { grade_id?: string; stream_name?: string }[];
          curriculum_version_id?: string;
          grading_mode?: string;
        }
      | undefined;
    if (structure && typeof structure === "object") {
      const savedStreams: string[] = Array.isArray(structure.streams)
        ? structure.streams.filter((s: unknown) => typeof s === "string" && s.trim()) as string[]
        : [];
      setStreams(savedStreams);
      const map: Record<string, string[]> = {};
      const groups = Array.isArray(structure.class_groups) ? structure.class_groups : [];
      for (const group of groups) {
        if (!group?.grade_id) continue;
        if (!(group.grade_id in map)) map[group.grade_id] = [];
        if (group.stream_name && !map[group.grade_id].includes(group.stream_name)) {
          map[group.grade_id].push(group.stream_name);
        }
      }
      setGradeStreams(map);
      if (structure.curriculum_version_id) setCurriculumVersionId(structure.curriculum_version_id);
      if (structure.grading_mode) setGradingMode(structure.grading_mode);
    }

    const curriculum = draft.curriculum as { version_id?: string; grading_mode?: string } | undefined;
    if (curriculum && typeof curriculum === "object") {
      if (curriculum.version_id) setCurriculumVersionId(curriculum.version_id);
      if (curriculum.grading_mode) setGradingMode(curriculum.grading_mode);
    }

    const fin = draft.finance as
      | {
          categories?: { code?: string; name?: string; is_mandatory?: boolean }[];
          structures?: { category_code?: string; grade_id?: string; amount?: unknown }[];
          channels?: { channel_type?: string; shortcode_or_account?: string }[];
          grade_ids?: unknown[];
        }
      | undefined;
    if (fin && typeof fin === "object") {
      const cats = Array.isArray(fin.categories) ? fin.categories : [];
      const structures = Array.isArray(fin.structures) ? fin.structures : [];
      const channels = Array.isArray(fin.channels) ? fin.channels : [];
      const paybill = channels.find((c) => String(c.channel_type).toUpperCase() === "PAYBILL");
      const till = channels.find((c) => String(c.channel_type).toUpperCase() === "TILL");

      const bandByGrade = new Map<string, LevelBand>();
      for (const g of gradeList) {
        if (g.grade_id && g.level_band) bandByGrade.set(g.grade_id, normalizeBand(g.level_band));
      }

      const items: FeeLineItem[] =
        cats.length > 0
          ? cats.map((cat) => {
              const code = String(cat.code || "TUITION").toUpperCase();
              const amounts: Record<LevelBand, string> = {
                ECDE: "",
                LOWER_PRIMARY: "",
                UPPER_PRIMARY: "",
                JUNIOR_SCHOOL: "",
              };
              for (const st of structures) {
                const stCode = String(st.category_code || cats[0]?.code || "TUITION").toUpperCase();
                if (stCode !== code) continue;
                const band = bandByGrade.get(st.grade_id || "");
                if (band && !amounts[band] && st.amount !== undefined && st.amount !== null) {
                  amounts[band] = String(st.amount);
                } else if (!band && st.amount !== undefined && !amounts.UPPER_PRIMARY) {
                  amounts.ECDE = String(st.amount);
                  amounts.LOWER_PRIMARY = String(st.amount);
                  amounts.UPPER_PRIMARY = String(st.amount);
                  amounts.JUNIOR_SCHOOL = String(st.amount);
                }
              }
              return makeFeeItem(cat.name || code, code, cat.is_mandatory !== false, amounts);
            })
          : defaultFinanceItems();

      const savedGradeIds = Array.isArray(fin.grade_ids)
        ? (fin.grade_ids.filter((id): id is string => typeof id === "string" && id.length > 0) as string[])
        : (Array.from(new Set(structures.map((s) => s.grade_id).filter(Boolean))) as string[]);
      setFinance({
        items,
        grade_ids: savedGradeIds,
        paybill: paybill?.shortcode_or_account || "",
        till: till?.shortcode_or_account || "",
      });
    }

    const seeds = draft.seeds as { staff?: { first_name?: string; last_name?: string; phone_number?: string; email?: string; role?: string }[]; learners?: { first_name?: string; last_name?: string; admission_number?: string }[] } | undefined;
    if (seeds && typeof seeds === "object") {
      const staff: StaffRow[] = (Array.isArray(seeds.staff) ? seeds.staff : []).map((s) => ({
        id: newId(),
        first_name: s.first_name || "",
        last_name: s.last_name || "",
        phone: s.phone_number || "",
        email: s.email || "",
        role: (s.role || "TEACHER").toUpperCase(),
      }));
      const learners: LearnerRow[] = (Array.isArray(seeds.learners) ? seeds.learners : []).map((l) => ({
        id: newId(),
        first_name: l.first_name || "",
        last_name: l.last_name || "",
        admission_number: l.admission_number || "",
      }));
      if (staff.length > 0) setStaffRows(staff);
      if (learners.length > 0) setLearnerRows(learners);
    }
  };

  const load = async () => {
    if (!tenantId) return;
    if (!loadedRef.current) setLoading(true);
    setError(null);
    try {
      const res = await api.get(`/platform/tenants/${encodeURIComponent(tenantId)}/setup`);
      setData(res.data);
      if (!initializedRef.current) {
        hydrate(res.data);
        initializedRef.current = true;
      }
      loadedRef.current = true;
    } catch (e) {
      const err = e as { response?: { data?: { message?: string } } };
      setError(err?.response?.data?.message || "Failed to load onboarding state");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId]);

  const school = (data?.school || {}) as SetupSchool;
  const grades: Grade[] = Array.isArray(data?.grades) ? data.grades : [];
  const checks: Check[] = (data?.readiness?.checks || []) as Check[];
  const draft = (data?.onboarding?.draft || {}) as Record<string, unknown>;
  const steps: Record<string, string> = (data?.onboarding?.steps || {}) as Record<string, string>;
  const onboardingStatus: string = data?.onboarding?.status || "PENDING_SETUP";
  const handedOff = onboardingStatus === "HANDED_OFF";
  const isReadyForHandoff = onboardingStatus === "READY_FOR_HANDOFF";

  const adminCheck = checks.find((c) => c.code === "school_admin");
  const staffCheck = checks.find((c) => c.code === "staff_signin");
  const blockers = checks.filter((c) => c.status === "block");
  const staffAccess: StaffAccessRow[] = Array.isArray(data?.staff_access) ? data.staff_access : [];

  const stepDone: Record<"profile" | "calendar" | "structure" | "finance", boolean> = {
    profile: steps.profile === "done" || (!!school.school_name && !!school.county),
    calendar:
      steps.calendar === "done" ||
      (checks.find((c) => c.code === "academic_year")?.status === "ok" &&
        checks.find((c) => c.code === "terms")?.status === "ok"),
    structure: steps.structure === "done" || checks.find((c) => c.code === "structure")?.status === "ok",
    finance: steps.finance === "done" || checks.find((c) => c.code === "finance")?.status === "ok",
  };
  const seedsDone = steps.seeds === "done";

  const requiredDone = [
    stepDone.profile,
    stepDone.calendar,
    stepDone.structure,
    stepDone.finance,
  ].filter(Boolean).length;

  const stepState = (key: StepKey): "done" | "blocked" | "pending" | "optional" => {
    if (key === "seeds") {
      if (checks.some((c) => c.code === "staff_signin" && c.status === "block")) return "blocked";
      return seedsDone ? "done" : "optional";
    }
    if (key === "review") return handedOff ? "done" : isReadyForHandoff ? "done" : "pending";
    const codes = STEP_CHECKS[key];
    const stepBlocked = checks.some((c) => codes.includes(c.code) && c.status === "block");
    if (stepBlocked) return "blocked";
    if (key === "profile" || key === "calendar" || key === "structure" || key === "finance") {
      return stepDone[key] ? "done" : "pending";
    }
    return "pending";
  };

  const stateLabel = (state: ReturnType<typeof stepState>, key: StepKey) => {
    switch (state) {
      case "done":
        return "Complete";
      case "blocked":
        return "Needs attention";
      case "optional":
        return "Optional";
      default:
        return key === "review" ? "Finish up" : "Not started";
    }
  };

  const stateIcon = (state: ReturnType<typeof stepState>) => {
    switch (state) {
      case "done":
        return <Check className="h-4 w-4" aria-hidden="true" />;
      case "blocked":
        return <AlertCircle className="h-4 w-4" aria-hidden="true" />;
      default:
        return <Circle className="h-3.5 w-3.5" aria-hidden="true" />;
    }
  };

  const stateColor = (state: ReturnType<typeof stepState>) => {
    switch (state) {
      case "done":
        return "text-success-700";
      case "blocked":
        return "text-danger-700";
      default:
        return "text-slate-600 dark:text-slate-400";
    }
  };

  const missing: string[] = [];
  if (stepState("profile") !== "done") missing.push("Save the school profile");
  if (stepState("calendar") !== "done") missing.push("Save the academic year and terms");
  if (stepState("structure") !== "done") missing.push("Save the academic structure");
  if (stepState("finance") !== "done") missing.push("Save the finance baseline");
  for (const b of blockers) missing.push(CHECK_LABELS[b.code] || b.message);
  const canMarkReady = requiredDone === 4 && blockers.length === 0 && !isReadyForHandoff && !handedOff;

  const subCountyOptions = useMemo(() => {
    const list = subCountiesFor(profile.county);
    return list.map((s) => ({ value: s, label: s }));
  }, [profile.county]);

  const subCountyIsOther = !!profile.sub_county && !subCountyOptions.some((o) => o.value === profile.sub_county);
  const subCountySelectValue = subCountyIsOther ? OTHER_SUB_COUNTY : profile.sub_county;

  const financeGradeIds = finance.grade_ids.length > 0 ? finance.grade_ids : Object.keys(gradeStreams);
  const gradeLabel = (id: string) => grades.find((g) => g.grade_id === id)?.grade_label || id;

  const selectedGrades = Object.keys(gradeStreams);

  const validStaffRows = staffRows.filter((r) => r.first_name.trim() || r.last_name.trim() || r.phone.trim() || r.email.trim());
  const validLearnerRows = learnerRows.filter(
    (r) => r.first_name.trim() || r.last_name.trim() || r.admission_number.trim()
  );

  const staffRowErrors = (row: StaffRow): string[] => {
    const errs: string[] = [];
    if (!row.first_name.trim() || !row.last_name.trim()) errs.push("First and last name are required");
    if (!row.phone.trim() && !row.email.trim()) errs.push("Add a phone number or an email");
    if (row.phone.trim() && !isValidPhone(row.phone)) errs.push("Phone should be 07XX XXX XXX");
    if (row.email.trim() && !isValidEmail(row.email)) errs.push("Email address looks invalid");
    return errs;
  };

  const learnerRowErrors = (row: LearnerRow): string[] => {
    if (!row.first_name.trim() || !row.last_name.trim()) return ["First and last name are required"];
    return [];
  };

  const staffHasErrors = validStaffRows.some((r) => staffRowErrors(r).length > 0);
  const learnerHasErrors = validLearnerRows.some((r) => learnerRowErrors(r).length > 0);

  const addStream = () => {
    const name = streamInput.trim();
    if (!name) return;
    if (streams.some((s) => s.toLowerCase() === name.toLowerCase())) {
      setStreamInput("");
      return;
    }
    if (streams.length >= 20) return;
    setStreams([...streams, name]);
    setGradeStreams((prev) => {
      const next: Record<string, string[]> = {};
      for (const [grade, names] of Object.entries(prev)) next[grade] = [...names, name];
      return next;
    });
    setStreamInput("");
    touch("structure");
  };

  const removeStream = (name: string) => {
    setStreams(streams.filter((s) => s !== name));
    setGradeStreams((prev) => {
      const next: Record<string, string[]> = {};
      for (const [grade, names] of Object.entries(prev)) next[grade] = names.filter((n) => n !== name);
      return next;
    });
    touch("structure");
  };

  const toggleGrade = (gradeId: string) => {
    setGradeStreams((prev) => {
      if (gradeId in prev) {
        const next = { ...prev };
        delete next[gradeId];
        return next;
      }
      return { ...prev, [gradeId]: [...streams] };
    });
    touch("structure");
  };

  const toggleGradeStream = (gradeId: string, streamName: string) => {
    setGradeStreams((prev) => {
      const current = prev[gradeId] || [];
      const next = current.includes(streamName)
        ? current.filter((s) => s !== streamName)
        : [...current, streamName];
      return { ...prev, [gradeId]: next };
    });
    touch("structure");
  };

  const toggleFinanceGrade = (gradeId: string) => {
    const next = financeGradeIds.includes(gradeId)
      ? financeGradeIds.filter((g) => g !== gradeId)
      : [...financeGradeIds, gradeId];
    setFinance({ ...finance, grade_ids: next });
    touch("finance");
  };

  const run = async (key: StepKey | "complete" | "handoff", fn: () => Promise<void>) => {
    setSaving(key);
    if (key !== "complete" && key !== "handoff") {
      setStepErrors((e) => ({ ...e, [key]: undefined }));
    }
    try {
      await fn();
      await load();
      if (key !== "complete" && key !== "handoff") {
        setSavedAt((s) => ({ ...s, [key]: nowTime() }));
        setDirty((d) => ({ ...d, [key]: false }));
      }
      return true;
    } catch (e) {
      const err = e as { response?: { data?: { message?: string; error?: string } } };
      const message = err?.response?.data?.message || err?.response?.data?.error || "Action failed";
      if (key === "complete" || key === "handoff") setError(message);
      else setStepErrors((prev) => ({ ...prev, [key]: message }));
      return false;
    } finally {
      setSaving(null);
    }
  };

  const goTo = (key: StepKey) => {
    setActive(key);
    setError(null);
    stepCardRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const nextStep = () => {
    const index = STEPS.findIndex((s) => s.key === active);
    const next = STEPS[index + 1];
    if (next) goTo(next.key);
  };

  const prevStep = () => {
    const index = STEPS.findIndex((s) => s.key === active);
    const prev = STEPS[index - 1];
    if (prev) goTo(prev.key);
  };

  const saveProfile = async () => {
    if (!profile.school_name.trim()) {
      setStepErrors((e) => ({ ...e, profile: "School name is required" }));
      return;
    }
    if (!profile.county) {
      setStepErrors((e) => ({ ...e, profile: "Select the county the school is in" }));
      return;
    }
    const ok = await run("profile", async () => {
      await api.patch(`/platform/tenants/${encodeURIComponent(tenantId)}/setup/profile`, {
        ...profile,
        sub_county: profile.sub_county.trim(),
      });
    });
    if (ok) nextStep();
  };

  const saveCalendar = async () => {
    if (!calendar.year_label.trim()) {
      setStepErrors((e) => ({ ...e, calendar: "Year label is required, e.g. 2027" }));
      return;
    }
    const yearStart = parseDmy(calendar.start_date);
    const yearEnd = parseDmy(calendar.end_date);
    if (!yearStart || !yearEnd) {
      setStepErrors((e) => ({ ...e, calendar: "Set the year start and end dates as dd/mm/yyyy" }));
      return;
    }
    if (calendar.terms.length === 0) {
      setStepErrors((e) => ({ ...e, calendar: "Add at least one term" }));
      return;
    }
    const incomplete = calendar.terms.find((t) => !t.term_name.trim() || !t.start_date || !t.end_date);
    if (incomplete) {
      setStepErrors((e) => ({ ...e, calendar: "Every term needs a name, start date and end date" }));
      return;
    }
    const termPayload = calendar.terms.map((t) => ({
      term_name: t.term_name.trim(),
      start_date: parseDmy(t.start_date) || "",
      end_date: parseDmy(t.end_date) || "",
    }));
    if (termPayload.some((t) => !t.start_date || !t.end_date)) {
      setStepErrors((e) => ({ ...e, calendar: "Term dates must be valid dd/mm/yyyy dates" }));
      return;
    }
    const ok = await run("calendar", async () => {
      await api.post(`/platform/tenants/${encodeURIComponent(tenantId)}/setup/calendar`, {
        year_label: calendar.year_label,
        start_date: yearStart,
        end_date: yearEnd,
        set_current: calendar.set_current,
        terms: termPayload,
      });
    });
    if (ok) nextStep();
  };

  const applyCalendarPreset = (yearKey: "2026" | "2027") => {
    const preset = KENYA_CALENDAR_PRESETS[yearKey];
    setCalendar({
      year_label: preset.year_label,
      start_date: preset.start_date,
      end_date: preset.end_date,
      set_current: true,
      terms: preset.terms.map((t) => ({ ...t })),
    });
    touch("calendar");
  };

  const applyStreamPreset = (presetStreams: string[]) => {
    setStreams([...presetStreams]);
    setGradeStreams((prev) => {
      const next: Record<string, string[]> = {};
      for (const gradeId of Object.keys(prev)) {
        next[gradeId] = [...presetStreams];
      }
      return next;
    });
    touch("structure");
  };

  const applyGradePreset = (bands: LevelBand[]) => {
    const targetGrades = grades.filter((g) => bands.includes(normalizeBand(g.level_band)));
    const next: Record<string, string[]> = {};
    for (const g of targetGrades) {
      next[g.grade_id] = [...streams];
    }
    setGradeStreams(next);
    touch("structure");
  };

  const applyFeePreset = (preset: "private_cbc" | "public_capitation" | "simple") => {
    if (preset === "private_cbc") {
      setFinance((prev) => ({
        ...prev,
        items: [
          makeFeeItem("Tuition Fee", "TUITION", true, {
            ECDE: "14500",
            LOWER_PRIMARY: "18000",
            UPPER_PRIMARY: "21500",
            JUNIOR_SCHOOL: "26000",
          }),
          makeFeeItem("School Feeding / Lunch", "LUNCH", false, {
            ECDE: "5500",
            LOWER_PRIMARY: "6500",
            UPPER_PRIMARY: "6500",
            JUNIOR_SCHOOL: "7000",
          }),
          makeFeeItem("Assessment & KNEC Materials", "EXAM_FEE", true, {
            ECDE: "1000",
            LOWER_PRIMARY: "1200",
            UPPER_PRIMARY: "1500",
            JUNIOR_SCHOOL: "2000",
          }),
          makeFeeItem("Co-Curricular & Activity", "ACTIVITY", true, {
            ECDE: "800",
            LOWER_PRIMARY: "1000",
            UPPER_PRIMARY: "1200",
            JUNIOR_SCHOOL: "1500",
          }),
        ],
      }));
    } else if (preset === "public_capitation") {
      setFinance((prev) => ({
        ...prev,
        items: [
          makeFeeItem("Tuition (FPE / Capitation)", "TUITION", true, {
            ECDE: "2500",
            LOWER_PRIMARY: "0",
            UPPER_PRIMARY: "0",
            JUNIOR_SCHOOL: "0",
          }),
          makeFeeItem("School Feeding Programme", "LUNCH", false, {
            ECDE: "3500",
            LOWER_PRIMARY: "4500",
            UPPER_PRIMARY: "4500",
            JUNIOR_SCHOOL: "5000",
          }),
          makeFeeItem("Assessment & KNEC SBA", "EXAM_FEE", true, {
            ECDE: "600",
            LOWER_PRIMARY: "800",
            UPPER_PRIMARY: "1000",
            JUNIOR_SCHOOL: "1500",
          }),
          makeFeeItem("Activity & Sports", "ACTIVITY", true, {
            ECDE: "500",
            LOWER_PRIMARY: "800",
            UPPER_PRIMARY: "1000",
            JUNIOR_SCHOOL: "1200",
          }),
        ],
      }));
    } else {
      setFinance((prev) => ({
        ...prev,
        items: [
          makeFeeItem("Tuition Fee", "TUITION", true, {
            ECDE: "12000",
            LOWER_PRIMARY: "12000",
            UPPER_PRIMARY: "12000",
            JUNIOR_SCHOOL: "15000",
          }),
        ],
      }));
    }
    touch("finance");
  };

  const cloneFromSchool = async () => {
    if (!cloneSourceId) return;
    setCloning(true);
    setError(null);
    try {
      const { data } = await api.post(`/platform/tenants/${encodeURIComponent(tenantId)}/setup/clone-from`, {
        source_tenant_id: cloneSourceId,
      });
      const jobId = data?.job_id;
      if (jobId) {
        let status = data?.status;
        while (status && status !== "done" && status !== "failed") {
          await new Promise((r) => setTimeout(r, 500));
          const poll = await api.get(`/platform/tenants/${encodeURIComponent(tenantId)}/setup/clone-jobs/${encodeURIComponent(jobId)}`);
          status = poll.data?.status;
          if (status === "failed") throw new Error(poll.data?.error || "Clone failed");
        }
      }
      initializedRef.current = false;
      await load();
      setSavedAt((s) => ({
        ...s,
        calendar: nowTime(),
        structure: nowTime(),
        finance: nowTime(),
      }));
      setDirty((d) => ({ ...d, calendar: false, structure: false, finance: false }));
    } catch (e) {
      const err = e as { response?: { data?: { message?: string } } };
      setError(err?.response?.data?.message || "Failed to copy configuration from selected school");
    } finally {
      setCloning(false);
    }
  };

  const saveStructure = async () => {
    if (selectedGrades.length === 0) {
      setStepErrors((e) => ({ ...e, structure: "Select at least one grade" }));
      return;
    }
    const class_groups = selectedGrades.flatMap((grade_id) => {
      const names = gradeStreams[grade_id] || [];
      if (names.length === 0) return [{ grade_id, stream_name: "" }];
      return names.map((stream_name) => ({ grade_id, stream_name }));
    });
    const ok = await run("structure", async () => {
      await api.post(`/platform/tenants/${encodeURIComponent(tenantId)}/setup/structure`, {
        streams,
        class_groups,
        curriculum_version_id: curriculumVersionId,
        grading_mode: gradingMode,
      });
    });
    if (ok) nextStep();
  };

  const saveFinance = async () => {
    const validItems = finance.items.filter((it) => it.name.trim() && it.code.trim());
    if (validItems.length === 0) {
      setStepErrors((e) => ({ ...e, finance: "Add at least one fee category with a name and code" }));
      return;
    }
    if (financeGradeIds.length === 0) {
      setStepErrors((e) => ({ ...e, finance: "Select at least one grade for this fee schedule" }));
      return;
    }
    if (finance.paybill.trim() && !/^\d{5,10}$/.test(finance.paybill.trim())) {
      setStepErrors((e) => ({ ...e, finance: "Paybill number should be digits only (5–10 digits)" }));
      return;
    }
    if (finance.till.trim() && !/^\d{5,10}$/.test(finance.till.trim())) {
      setStepErrors((e) => ({ ...e, finance: "Till number should be digits only (5–10 digits)" }));
      return;
    }
    const codes = validItems.map((it) => it.code.trim().toUpperCase());
    if (new Set(codes).size !== codes.length) {
      setStepErrors((e) => ({ ...e, finance: "Each fee category needs a unique code" }));
      return;
    }

    const gradeMap = new Map(grades.map((g) => [g.grade_id, g]));
    const structures: { grade_id: string; category_code: string; amount: number }[] = [];
    for (const item of validItems) {
      const code = item.code.trim().toUpperCase();
      for (const gradeId of financeGradeIds) {
        const gradeObj = gradeMap.get(gradeId);
        const band = normalizeBand(gradeObj?.level_band);
        const raw = item.amounts[band] ?? "";
        const amount = Number(raw);
        if (Number.isFinite(amount) && amount > 0) {
          structures.push({ grade_id: gradeId, category_code: code, amount });
        }
      }
    }

    if (structures.length === 0) {
      setStepErrors((e) => ({
        ...e,
        finance: "Enter at least one fee amount above zero for the selected grades",
      }));
      return;
    }

    const channels: { channel_type: string; shortcode_or_account: string; label: string; is_default: boolean }[] = [];
    if (finance.paybill.trim()) {
      channels.push({
        channel_type: "PAYBILL",
        shortcode_or_account: finance.paybill.trim(),
        label: "Main Paybill",
        is_default: true,
      });
    }
    if (finance.till.trim()) {
      channels.push({
        channel_type: "TILL",
        shortcode_or_account: finance.till.trim(),
        label: "Main Till",
        is_default: channels.length === 0,
      });
    }
    const ok = await run("finance", async () => {
      await api.post(`/platform/tenants/${encodeURIComponent(tenantId)}/setup/finance`, {
        categories: validItems.map((it) => ({
          name: it.name.trim(),
          code: it.code.trim().toUpperCase(),
          is_mandatory: it.is_mandatory,
        })),
        structures,
        channels,
        grade_ids: financeGradeIds,
      });
    });
    if (ok) nextStep();
  };

  const saveSeeds = async () => {
    if (staffHasErrors || learnerHasErrors) {
      setStepErrors((e) => ({ ...e, seeds: "Fix the highlighted rows before seeding" }));
      return;
    }
    const staff = validStaffRows.map((r) => ({
      first_name: r.first_name.trim(),
      last_name: r.last_name.trim(),
      phone_number: normalizePhone(r.phone),
      email: r.email.trim(),
      role: r.role || "TEACHER",
    }));
    const learners = validLearnerRows.map((r) => ({
      first_name: r.first_name.trim(),
      last_name: r.last_name.trim(),
      admission_number: r.admission_number.trim(),
    }));
    const ok = await run("seeds", async () => {
      await api.post(`/platform/tenants/${encodeURIComponent(tenantId)}/setup/seeds`, { staff, learners });
    });
    if (ok) nextStep();
  };

  const skipSeeds = () => nextStep();

  // Invite links are stored only as a hash, so copying means issuing a fresh
  // 7-day link. The clipboard may be unavailable (older browser, no permission),
  // in which case the link is shown once for a manual copy.
  const copyInviteLink = async (userId: string) => {
    setInviteBusy(userId);
    setError(null);
    try {
      const res = await api.post(
        `/platform/tenants/${encodeURIComponent(tenantId)}/setup/staff/${encodeURIComponent(userId)}/invite`
      );
      const url = String(res.data?.invite_url || "");
      if (!url) throw new Error("The server did not return an invite link");
      try {
        await navigator.clipboard.writeText(url);
        setCopiedInvite(userId);
        setManualInvite(null);
        setTimeout(() => setCopiedInvite((current) => (current === userId ? null : current)), 2000);
      } catch {
        setManualInvite({ userId, url });
      }
      await load();
    } catch (e) {
      const err = e as { response?: { data?: { message?: string } }; message?: string };
      setError(err?.response?.data?.message || err?.message || "Could not create an invite link");
    } finally {
      setInviteBusy(null);
    }
  };

  const openEditStaff = (row: StaffAccessRow) => {
    setEditError(null);
    setEditStaff(row);
    setEditForm({
      first_name: row.first_name || "",
      last_name: row.last_name || "",
      phone: row.phone_number || "",
      email: row.email || "",
      role: row.role || "TEACHER",
    });
  };

  const closeEditStaff = () => {
    setEditError(null);
    setEditStaff(null);
  };

  const saveEditStaff = async () => {
    if (!editStaff) return;
    const firstName = editForm.first_name.trim();
    const lastName = editForm.last_name.trim();
    const phone = editForm.phone.trim();
    const email = editForm.email.trim();
    if (!firstName || !lastName) {
      setEditError("First and last name are required");
      return;
    }
    if (!phone && !email) {
      setEditError("Add a phone number or an email");
      return;
    }
    if (email && !isValidEmail(email)) {
      setEditError("Email address looks invalid");
      return;
    }
    if (phone && !isValidPhone(phone)) {
      setEditError("Phone should be 07XX XXX XXX");
      return;
    }
    setEditBusy(editStaff.user_id);
    setEditError(null);
    try {
      await api.patch(
        `/platform/tenants/${encodeURIComponent(tenantId)}/setup/staff/${encodeURIComponent(editStaff.user_id)}`,
        {
          first_name: firstName,
          last_name: lastName,
          phone_number: normalizePhone(phone),
          email,
          role: editForm.role,
        }
      );
      setEditStaff(null);
      await load();
    } catch (e) {
      const err = e as { response?: { data?: { message?: string; code?: string } }; message?: string };
      setEditError(err?.response?.data?.message || err?.message || "Could not update this staff member");
    } finally {
      setEditBusy(null);
    }
  };

  const copyResetLink = async (userId: string) => {
    setResetBusy(userId);
    setError(null);
    try {
      const res = await api.post(
        `/platform/tenants/${encodeURIComponent(tenantId)}/setup/staff/${encodeURIComponent(userId)}/reset`
      );
      const url = String(res.data?.invite_url || "");
      if (!url) throw new Error("The server did not return a reset link");
      try {
        await navigator.clipboard.writeText(url);
        setCopiedReset(userId);
        setManualReset(null);
        setTimeout(() => setCopiedReset((current) => (current === userId ? null : current)), 2000);
      } catch {
        setManualReset({ userId, url });
      }
      await load();
    } catch (e) {
      const err = e as { response?: { data?: { message?: string } }; message?: string };
      setError(err?.response?.data?.message || err?.message || "Could not create a reset link");
    } finally {
      setResetBusy(null);
    }
  };

  const revokeStaff = (userId: string, name: string) => {
    setConfirmRevoke({ userId, name });
  };

  const performRevokeStaff = async () => {
    if (!confirmRevoke) return;
    const { userId } = confirmRevoke;
    setRevokeBusy(userId);
    setError(null);
    try {
      await api.delete(
        `/platform/tenants/${encodeURIComponent(tenantId)}/setup/staff/${encodeURIComponent(userId)}`
      );
      setConfirmRevoke(null);
      await load();
    } catch (e) {
      const err = e as { response?: { data?: { message?: string } }; message?: string };
      setError(err?.response?.data?.message || err?.message || "Could not remove this staff member");
    } finally {
      setRevokeBusy(null);
    }
  };

  const markReady = async () => {
    const ok = await run("complete", async () => {
      await api.post(`/platform/tenants/${encodeURIComponent(tenantId)}/setup/complete`);
    });
    if (ok) setActive("review");
  };

  const markHandedOff = async () => {
    const ok = await run("handoff", async () => {
      await api.post(`/platform/tenants/${encodeURIComponent(tenantId)}/setup/handoff`);
    });
    if (ok) setHandoffAck(true);
  };

  if (loading) return <ViewState state="loading" />;
  if (!tenantId) return <ViewState state="error" message="Missing tenant id" />;
  if (!data && error) return <ViewState state="error" message={error} onRetry={() => void load()} />;

  const activeIndex = STEPS.findIndex((s) => s.key === active);
  const activeStep = STEPS[activeIndex];
  const adminOk = adminCheck?.status === "ok";

  const renderStep = () => {
    switch (active) {
      case "profile":
        return (
          <div className="space-y-4">
            <Input
              label="School name"
              value={profile.school_name}
              placeholder="e.g. Mwangaza Primary School"
              onChange={(e) => {
                setProfile({ ...profile, school_name: e.target.value });
                touch("profile");
              }}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField
                label="County"
                required
                value={profile.county}
                placeholder="Select county"
                options={KENYA_COUNTY_NAMES.map((c) => ({ value: c, label: c }))}
                onChange={(county) => {
                  setProfile({ ...profile, county, sub_county: "" });
                  touch("profile");
                }}
              />
              <div>
                <SelectField
                  label="Sub-county"
                  value={subCountySelectValue}
                  placeholder={profile.county ? "Select sub-county" : "Select a county first"}
                  options={[...subCountyOptions, { value: OTHER_SUB_COUNTY, label: "Other (not listed)…" }]}
                  onChange={(value) => {
                    setProfile({
                      ...profile,
                      sub_county: value === OTHER_SUB_COUNTY ? "" : value,
                    });
                    touch("profile");
                  }}
                  helper="Pick “Other” if the sub-county is not in the list."
                />
                {(subCountySelectValue === OTHER_SUB_COUNTY || subCountyIsOther) && (
                  <Input
                    className="mt-2"
                    value={profile.sub_county}
                    placeholder="Type the sub-county"
                    onChange={(e) => {
                      setProfile({ ...profile, sub_county: e.target.value });
                      touch("profile");
                    }}
                  />
                )}
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField
                label="School type"
                value={profile.school_type}
                options={SCHOOL_TYPES}
                onChange={(value) => {
                  setProfile({ ...profile, school_type: value });
                  touch("profile");
                }}
              />
              <SelectField
                label="Funding mode"
                value={profile.funding_mode}
                options={FUNDING_MODES}
                onChange={(value) => {
                  setProfile({ ...profile, funding_mode: value });
                  touch("profile");
                }}
              />
            </div>
            <SelectField
              label="Hosts Junior School (G7–G9)"
              value={profile.hosts_junior}
              options={[
                { value: "true", label: "Yes — comprehensive school includes Grade 7 to 9" },
                { value: "false", label: "No — primary school only (PP1–G6)" },
              ]}
              onChange={(value) => {
                setProfile({ ...profile, hosts_junior: value });
                touch("profile");
              }}
              helper="Enable this if the school runs Grade 7–9 in the same institution."
            />

            <Input
              label="Physical address"
              value={profile.address}
              placeholder="e.g. Off Thika Road, Ruiru"
              onChange={(e) => {
                setProfile({ ...profile, address: e.target.value });
                touch("profile");
              }}
            />
            <div className="grid gap-4 sm:grid-cols-3">
              <Input
                label="NEMIS code"
                value={profile.nemis_code}
                placeholder="Optional"
                onChange={(e) => {
                  setProfile({ ...profile, nemis_code: e.target.value });
                  touch("profile");
                }}
              />
              <Input
                label="KEMIS code"
                value={profile.kemis_code}
                placeholder="Optional"
                onChange={(e) => {
                  setProfile({ ...profile, kemis_code: e.target.value });
                  touch("profile");
                }}
              />
              <Input
                label="KNEC code"
                value={profile.knec_code}
                placeholder="Optional"
                onChange={(e) => {
                  setProfile({ ...profile, knec_code: e.target.value });
                  touch("profile");
                }}
              />
            </div>
            <p className="text-[13px] text-slate-600 dark:text-slate-300">
              Government codes are optional for small and rural schools. You can add them after handoff.
            </p>
          </div>
        );

      case "calendar":
        return (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-3">
              <div className="text-xs text-slate-700 dark:text-slate-200">
                <span className="font-semibold text-slate-900 dark:text-slate-100">Kenya MoE calendar presets:</span>{" "}
                pre-fill official 3-term dates, then adjust if this school differs.
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => applyCalendarPreset("2026")}
                >
                  Apply 2026 3-Term Dates
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => applyCalendarPreset("2027")}
                >
                  Apply 2027 3-Term Dates
                </Button>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <Input
                label="Year label"
                value={calendar.year_label}
                placeholder={String(new Date().getFullYear() + 1)}
                onChange={(e) => {
                  setCalendar({ ...calendar, year_label: e.target.value });
                  touch("calendar");
                }}
              />
              <DateField
                label="Year starts"
                value={calendar.start_date}
                onChange={(iso) => {
                  setCalendar({ ...calendar, start_date: iso });
                  touch("calendar");
                }}
              />
              <DateField
                label="Year ends"
                value={calendar.end_date}
                onChange={(iso) => {
                  setCalendar({ ...calendar, end_date: iso });
                  touch("calendar");
                }}
              />
            </div>
            <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
              <input
                type="checkbox"
                checked={calendar.set_current}
                onChange={(e) => {
                  setCalendar({ ...calendar, set_current: e.target.checked });
                  touch("calendar");
                }}
              />
              Set as the current academic year
            </label>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Terms</h3>
                <span className="text-[13px] text-slate-500 dark:text-slate-400">Dates in dd/mm/yyyy</span>
              </div>
              {calendar.terms.map((term, index) => (
                <div key={index} className="rounded-xl border border-slate-200 dark:border-slate-700 p-3">
                  <div className="grid gap-3 sm:grid-cols-[1fr_1fr_1fr]">
                    <Input
                      label={`Term ${index + 1} name`}
                      value={term.term_name}
                      onChange={(e) => {
                        const terms = [...calendar.terms];
                        terms[index] = { ...terms[index], term_name: e.target.value };
                        setCalendar({ ...calendar, terms });
                        touch("calendar");
                      }}
                    />
                    <DateField
                      label="Starts"
                      value={term.start_date}
                      onChange={(iso) => {
                        const terms = [...calendar.terms];
                        terms[index] = { ...terms[index], start_date: iso };
                        setCalendar({ ...calendar, terms });
                        touch("calendar");
                      }}
                    />
                    <DateField
                      label="Ends"
                      value={term.end_date}
                      onChange={(iso) => {
                        const terms = [...calendar.terms];
                        terms[index] = { ...terms[index], end_date: iso };
                        setCalendar({ ...calendar, terms });
                        touch("calendar");
                      }}
                    />
                  </div>
                  <button
                    type="button"
                    className="mt-2 text-[13px] font-medium text-brand-800 hover:underline"
                    onClick={() => {
                      setCalendar({ ...calendar, terms: calendar.terms.filter((_, i) => i !== index) });
                      touch("calendar");
                    }}
                  >
                    Remove term
                  </button>
                </div>
              ))}
              {calendar.terms.length < 3 && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setCalendar({
                      ...calendar,
                      terms: [
                        ...calendar.terms,
                        { term_name: `Term ${calendar.terms.length + 1}`, start_date: "", end_date: "" },
                      ],
                    });
                    touch("calendar");
                  }}
                >
                  + Add term
                </Button>
              )}
              <p className="text-[13px] text-slate-500 dark:text-slate-400">A Kenyan academic year has three terms.</p>
            </div>
          </div>
        );

      case "structure": {
        const curriculumVersions: { version_id: string; version_label: string }[] = Array.isArray(
          data?.curriculum_versions,
        )
          ? data.curriculum_versions
          : [{ version_id: "cv-kicd-2026", version_label: "KICD CBC Rationalised 2024/2026" }];
        const classGroupTotal = selectedGrades.reduce(
          (sum, gid) => sum + Math.max(1, (gradeStreams[gid] || []).length),
          0,
        );
        return (
          <div className="space-y-5">
            <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">KICD CBC Curriculum & Grading</h3>
                <span className="text-xs font-medium text-brand-800">Pinned on save</span>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <SelectField
                  label="CBC Curriculum version"
                  value={curriculumVersionId}
                  options={curriculumVersions.map((cv) => ({
                    value: cv.version_id,
                    label: cv.version_label,
                  }))}
                  onChange={(v) => {
                    setCurriculumVersionId(v);
                    touch("structure");
                  }}
                />
                <SelectField
                  label="Assessment rubric scale"
                  value={gradingMode}
                  options={GRADING_MODES}
                  onChange={(v) => {
                    setGradingMode(v);
                    touch("structure");
                  }}
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="label mb-0">Quick school level &amp; stream presets</label>
                <span className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                  {selectedGrades.length} grade(s) · {classGroupTotal} class group(s)
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => applyGradePreset(["ECDE", "LOWER_PRIMARY", "UPPER_PRIMARY"])}
                >
                  Primary (PP1–G6)
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    applyGradePreset(["JUNIOR_SCHOOL"]);
                    setProfile((p) => ({ ...p, hosts_junior: "true" }));
                    touch("profile");
                  }}
                >
                  Junior School (G7–G9)
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    applyGradePreset(["ECDE", "LOWER_PRIMARY", "UPPER_PRIMARY", "JUNIOR_SCHOOL"]);
                    setProfile((p) => ({ ...p, hosts_junior: "true" }));
                    touch("profile");
                  }}
                >
                  Comprehensive (PP1–G9)
                </Button>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <Button variant="ghost" size="sm" onClick={() => applyStreamPreset([])}>
                  Single Stream
                </Button>
                <Button variant="ghost" size="sm" onClick={() => applyStreamPreset(["East", "West"])}>
                  Streams: East / West
                </Button>
                <Button variant="ghost" size="sm" onClick={() => applyStreamPreset(["North", "South"])}>
                  Streams: North / South
                </Button>
                <Button variant="ghost" size="sm" onClick={() => applyStreamPreset(["A", "B", "C"])}>
                  Streams: A / B / C
                </Button>
              </div>
            </div>

            <div>
              <label className="label">Streams</label>
              <p className="mb-2 text-[13px] text-slate-600 dark:text-slate-300">
                Add each stream once, e.g. East, West or A, B. Leave empty for single-stream grades.
              </p>
              <div className="flex flex-wrap gap-2">
                {streams.length === 0 && <span className="text-sm text-slate-500 dark:text-slate-400">Single stream per grade.</span>}
                {streams.map((stream) => (
                  <span
                    key={stream}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1 text-sm text-slate-800 dark:text-slate-100"
                  >
                    {stream}
                    <button
                      type="button"
                      aria-label={`Remove stream ${stream}`}
                      className="text-slate-500 dark:text-slate-400 hover:text-danger-700"
                      onClick={() => removeStream(stream)}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
              <div className="mt-3 flex gap-2">
                <input
                  className="input-field max-w-[220px]"
                  placeholder="e.g. Blue"
                  value={streamInput}
                  onChange={(e) => setStreamInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addStream();
                    }
                  }}
                />
                <Button variant="secondary" size="sm" onClick={addStream}>
                  Add stream
                </Button>
              </div>
            </div>

            <div>
              <label className="label">Grades the school teaches</label>
              {grades.length === 0 ? (
                <p className="text-sm text-slate-600 dark:text-slate-300">No grades are configured in the system yet.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {grades.map((grade) => {
                    const selected = grade.grade_id in gradeStreams;
                    return (
                      <button
                        key={grade.grade_id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => toggleGrade(grade.grade_id)}
                        className={`rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors ${
                          selected
                            ? "border-brand-800 bg-brand-50 text-brand-800"
                            : "border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50"
                        }`}
                      >
                        {selected ? "✓ " : ""}
                        {grade.grade_label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {selectedGrades.length > 0 && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-700">
                <div className="border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-[13px] font-medium text-slate-700 dark:text-slate-200">
                  Class groups to create ({classGroupTotal})
                </div>
                <div className="divide-y divide-slate-100">
                  {selectedGrades.map((gradeId) => (
                    <div key={gradeId} className="flex flex-wrap items-center gap-2 px-3 py-2.5">
                      <span className="w-28 shrink-0 text-sm font-medium text-slate-900 dark:text-slate-100">{gradeLabel(gradeId)}</span>
                      {streams.length === 0 ? (
                        <span className="text-[13px] text-slate-500 dark:text-slate-400">Single class (no stream)</span>
                      ) : (
                        <>
                          {streams.map((stream) => {
                            const on = (gradeStreams[gradeId] || []).includes(stream);
                            return (
                              <button
                                key={stream}
                                type="button"
                                aria-pressed={on}
                                onClick={() => toggleGradeStream(gradeId, stream)}
                                className={`rounded-md border px-2.5 py-1 text-[13px] ${
                                  on
                                    ? "border-slate-900 dark:border-slate-600 bg-slate-900 dark:bg-slate-950 text-white"
                                    : "border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                                }`}
                              >
                                {stream}
                              </button>
                            );
                          })}
                          {(gradeStreams[gradeId] || []).length === 0 && (
                            <span className="text-[13px] text-warning-700">No stream selected — one unstreamed class</span>
                          )}
                        </>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
            <p className="text-[13px] text-slate-600 dark:text-slate-300">
              Class groups and CBC learning areas attach to the current academic year.
            </p>
          </div>
        );
      }

      case "finance": {
        const activeBands = Array.from(
          new Set(
            financeGradeIds
              .map((gid) => grades.find((g) => g.grade_id === gid))
              .filter((g): g is Grade => !!g)
              .map((g) => normalizeBand(g.level_band)),
          ),
        );
        const visibleBands = BAND_META.filter(
          (b) => activeBands.length === 0 || activeBands.includes(b.key),
        );

        const totalByBand = (band: LevelBand, mandatoryOnly: boolean) =>
          finance.items.reduce((sum, item) => {
            if (mandatoryOnly && !item.is_mandatory) return sum;
            const n = Number(item.amounts[band] || 0);
            return sum + (Number.isFinite(n) && n > 0 ? n : 0);
          }, 0);

        return (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-3">
              <div className="text-xs text-slate-700 dark:text-slate-200">
                <span className="font-semibold text-slate-900 dark:text-slate-100">Kenyan fee schedule templates:</span>{" "}
                apply a baseline matrix and refine per band.
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" size="sm" onClick={() => applyFeePreset("private_cbc")}>
                  Private Day CBC
                </Button>
                <Button variant="secondary" size="sm" onClick={() => applyFeePreset("public_capitation")}>
                  Public / Capitation
                </Button>
                <Button variant="ghost" size="sm" onClick={() => applyFeePreset("simple")}>
                  Tuition Only
                </Button>
              </div>
            </div>

            <p className="text-sm font-medium text-slate-800 dark:text-slate-100">
              Enter the fee amount in KES for each grade band below. At least one non-zero value is required.
            </p>
            <div className={`overflow-x-auto rounded-xl border-2 ${stepErrors.finance ? "border-danger-500 bg-danger-50/40" : "border-slate-200 dark:border-slate-700"}`}>
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-sm">
                  <tr>
                    <th className="px-3 py-2.5 font-semibold">Category</th>
                    <th className="px-3 py-2.5 font-semibold">Code</th>
                    <th className="px-3 py-2.5 font-semibold">Type</th>
                    {visibleBands.map((b) => (
                      <th key={b.key} className="px-3 py-2.5 font-semibold text-right whitespace-nowrap">
                        {b.shortLabel} (KES)
                      </th>
                    ))}
                    <th className="px-2 py-2.5" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {finance.items.map((item, idx) => (
                    <tr key={item.id} className="bg-white dark:bg-slate-800">
                      <td className="px-3 py-2 min-w-[160px]">
                        <input
                          aria-label={`Category ${idx + 1} name`}
                          className="input-field py-1.5 text-xs"
                          value={item.name}
                          placeholder="e.g. Tuition Fee"
                          onChange={(e) => {
                            const items = [...finance.items];
                            items[idx] = { ...item, name: e.target.value };
                            setFinance({ ...finance, items });
                            touch("finance");
                          }}
                        />
                      </td>
                      <td className="px-3 py-2 min-w-[100px]">
                        <input
                          aria-label={`Category ${idx + 1} code`}
                          className="input-field py-1.5 text-xs font-mono uppercase"
                          value={item.code}
                          placeholder="TUITION"
                          onChange={(e) => {
                            const items = [...finance.items];
                            items[idx] = { ...item, code: e.target.value.toUpperCase() };
                            setFinance({ ...finance, items });
                            touch("finance");
                          }}
                        />
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => {
                            const items = [...finance.items];
                            items[idx] = { ...item, is_mandatory: !item.is_mandatory };
                            setFinance({ ...finance, items });
                            touch("finance");
                          }}
                          className={`rounded-md border px-2 py-1 text-xs font-medium ${
                            item.is_mandatory
                              ? "border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100"
                              : "border-warning-500/30 bg-warning-50 text-warning-700"
                          }`}
                        >
                          {item.is_mandatory ? "Mandatory" : "Optional"}
                        </button>
                      </td>
                      {visibleBands.map((b) => (
                        <td key={b.key} className="px-3 py-2 min-w-[104px]">
                          <input
                            aria-label={`${item.name || "Category"} ${b.shortLabel} amount`}
                            type="number"
                            min={0}
                            className="input-field py-2.5 text-base text-right font-mono tabular-nums bg-white dark:bg-slate-800 border-2 border-slate-300 dark:border-slate-700 focus:border-brand-500 focus:ring-2 focus:ring-brand-200"
                            value={item.amounts[b.key]}
                            placeholder="0 (e.g. 18000)"
                            onChange={(e) => {
                              const items = [...finance.items];
                              items[idx] = {
                                ...item,
                                amounts: { ...item.amounts, [b.key]: e.target.value },
                              };
                              setFinance({ ...finance, items });
                              touch("finance");
                            }}
                          />
                        </td>
                      ))}
                      <td className="px-2 py-2 text-right">
                        {finance.items.length > 1 && (
                          <button
                            type="button"
                            aria-label={`Remove ${item.name || "category"}`}
                            className="text-xs text-slate-500 dark:text-slate-400 hover:text-danger-700 px-1.5 py-1"
                            onClick={() => {
                              setFinance({
                                ...finance,
                                items: finance.items.filter((x) => x.id !== item.id),
                              });
                              touch("finance");
                            }}
                          >
                            ×
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-slate-50 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-700 text-sm">
                  <tr>
                    <td colSpan={3} className="px-3 py-2 font-semibold text-slate-700 dark:text-slate-200">
                      Mandatory total / term
                    </td>
                    {visibleBands.map((b) => (
                      <td key={b.key} className="px-3 py-2 text-right font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                        {totalByBand(b.key, true).toLocaleString("en-KE")}
                      </td>
                    ))}
                    <td />
                  </tr>
                  <tr className="border-t border-slate-100 dark:border-slate-700">
                    <td colSpan={3} className="px-3 py-2 font-medium text-slate-600 dark:text-slate-300">
                      Total incl. optional / term
                    </td>
                    {visibleBands.map((b) => (
                      <td key={b.key} className="px-3 py-2 text-right font-mono text-slate-700 dark:text-slate-200 tabular-nums">
                        {totalByBand(b.key, false).toLocaleString("en-KE")}
                      </td>
                    ))}
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>

            <div className="flex items-center justify-between gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setFinance({
                    ...finance,
                    items: [...finance.items, makeFeeItem("Uniform / Levies", "LEVY", false)],
                  });
                  touch("finance");
                }}
              >
                + Add fee category
              </Button>
              <span className="text-xs text-slate-500 dark:text-slate-400">All amounts per Kenyan academic term (KES)</span>
            </div>

            <div>
              <label className="label">Apply schedule to grades</label>
              {grades.length === 0 ? (
                <p className="text-sm text-slate-600 dark:text-slate-300">No grades configured.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {grades.map((grade) => {
                    const selected = financeGradeIds.includes(grade.grade_id);
                    return (
                      <button
                        key={grade.grade_id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => toggleFinanceGrade(grade.grade_id)}
                        className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${
                          selected
                            ? "border-brand-800 bg-brand-50 text-brand-800"
                            : "border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50"
                        }`}
                      >
                        {selected ? "✓ " : ""}
                        {grade.grade_label}
                      </button>
                    );
                  })}
                </div>
              )}
              <p className="mt-2 text-[13px] text-slate-600 dark:text-slate-300">
                Defaults to grades selected in Step 3. Band columns automatically filter to your selected grades.
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-3">
              <p className="text-sm font-medium text-slate-900 dark:text-slate-100">M-PESA collection (optional)</p>
              <p className="mt-1 text-[13px] text-slate-600 dark:text-slate-300">
                Add a Paybill or Till when the school is ready to collect fees by M-PESA. This never blocks handoff.
              </p>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <Input
                  label="Paybill number"
                  value={finance.paybill}
                  placeholder="Optional (e.g. 522522)"
                  inputMode="numeric"
                  onChange={(e) => {
                    setFinance({ ...finance, paybill: e.target.value });
                    touch("finance");
                  }}
                />
                <Input
                  label="Till number"
                  value={finance.till}
                  placeholder="Optional"
                  inputMode="numeric"
                  onChange={(e) => {
                    setFinance({ ...finance, till: e.target.value });
                    touch("finance");
                  }}
                />
              </div>
            </div>
          </div>
        );
      }

      case "seeds":
        return (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning-500/30 bg-warning-50 px-3 py-2.5">
              <p className="text-[13px] text-warning-700">
                Optional. Skip this and the school starts empty — everything here can be added after handoff.
              </p>
              <Badge variant="warning">Optional</Badge>
            </div>

            <section className="space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Staff</h3>
                  <p className="text-[13px] text-slate-600 dark:text-slate-300">
                    In Kenya most staff have no school email. A phone number alone is enough. Seeded staff are added
                    as teachers; roles can be adjusted after handoff.
                  </p>
                </div>
                <span className="text-[13px] text-slate-500 dark:text-slate-400">{validStaffRows.length} row(s)</span>
              </div>
              <div className="hidden gap-2 text-[13px] font-medium text-slate-600 dark:text-slate-300 sm:grid sm:grid-cols-[1fr_1fr_110px_1fr_1fr_auto]">
                <span>First name</span>
                <span>Last name</span>
                <span>Role</span>
                <span>Phone</span>
                <span>Email (optional)</span>
                <span />
              </div>
              {staffRows.map((row, index) => {
                const errs = staffRowErrors(row);
                const showErrors =
                  errs.length > 0 && (row.first_name || row.last_name || row.phone || row.email);
                return (
                  <div key={row.id} className="rounded-xl border border-slate-200 dark:border-slate-700 p-3">
                    <div className="grid gap-3 sm:grid-cols-[1fr_1fr_110px_1fr_1fr_auto] sm:items-center">
                      <Input
                        aria-label={`Staff ${index + 1} first name`}
                        value={row.first_name}
                        placeholder="Wanjiku"
                        onChange={(e) => {
                          const next = [...staffRows];
                          next[index] = { ...row, first_name: e.target.value };
                          setStaffRows(next);
                          touch("seeds");
                        }}
                      />
                      <Input
                        aria-label={`Staff ${index + 1} last name`}
                        value={row.last_name}
                        placeholder="Kamau"
                        onChange={(e) => {
                          const next = [...staffRows];
                          next[index] = { ...row, last_name: e.target.value };
                          setStaffRows(next);
                          touch("seeds");
                        }}
                      />
                      <select
                        aria-label={`Staff ${index + 1} role`}
                        className="input-field"
                        value={row.role || "TEACHER"}
                        onChange={(e) => {
                          const next = [...staffRows];
                          next[index] = { ...row, role: e.target.value };
                          setStaffRows(next);
                          touch("seeds");
                        }}
                      >
                        <option value="TEACHER">Teacher</option>
                        <option value="BURSAR">Bursar</option>
                        <option value="CLERK">Clerk</option>
                        <option value="DEPUTY">Deputy</option>
                        <option value="HEAD">Head</option>
                      </select>
                      <Input
                        aria-label={`Staff ${index + 1} phone`}
                        value={row.phone}
                        placeholder="0712 345 678"
                        inputMode="tel"
                        onChange={(e) => {
                          const next = [...staffRows];
                          next[index] = { ...row, phone: e.target.value };
                          setStaffRows(next);
                          touch("seeds");
                        }}
                      />
                      <Input
                        aria-label={`Staff ${index + 1} email`}
                        value={row.email}
                        placeholder="Optional"
                        type="email"
                        onChange={(e) => {
                          const next = [...staffRows];
                          next[index] = { ...row, email: e.target.value };
                          setStaffRows(next);
                          touch("seeds");
                        }}
                      />
                      <button
                        type="button"
                        aria-label={`Remove staff row ${index + 1}`}
                        className="justify-self-start text-sm text-slate-500 dark:text-slate-400 hover:text-danger-700 sm:justify-self-auto"
                        onClick={() => {
                          setStaffRows(staffRows.length === 1 ? [emptyStaffRow()] : staffRows.filter((r) => r.id !== row.id));
                          touch("seeds");
                        }}
                      >
                        Remove
                      </button>
                    </div>
                    {showErrors && (
                      <ul className="mt-2 space-y-0.5 text-[13px] text-danger-700">
                        {errs.map((err) => (
                          <li key={err}>{err}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              })}
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setStaffRows([...staffRows, emptyStaffRow()]);
                  touch("seeds");
                }}
              >
                + Add staff member
              </Button>
            </section>

            <section className="space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Learners</h3>
                  <p className="text-[13px] text-slate-600 dark:text-slate-300">
                    Admission numbers are optional — rural schools often do not have them yet. A temporary number is
                    generated when left blank.
                  </p>
                </div>
                <span className="text-[13px] text-slate-500 dark:text-slate-400">{validLearnerRows.length} row(s)</span>
              </div>
              <div className="hidden gap-2 text-[13px] font-medium text-slate-600 dark:text-slate-300 sm:grid sm:grid-cols-[1fr_1fr_1fr_auto]">
                <span>First name</span>
                <span>Last name</span>
                <span>Admission no. (optional)</span>
                <span />
              </div>
              {learnerRows.map((row, index) => {
                const errs = learnerRowErrors(row);
                const showErrors = errs.length > 0 && (row.first_name || row.last_name || row.admission_number);
                return (
                  <div key={row.id} className="rounded-xl border border-slate-200 dark:border-slate-700 p-3">
                    <div className="grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-center">
                      <Input
                        aria-label={`Learner ${index + 1} first name`}
                        value={row.first_name}
                        placeholder="Amani"
                        onChange={(e) => {
                          const next = [...learnerRows];
                          next[index] = { ...row, first_name: e.target.value };
                          setLearnerRows(next);
                          touch("seeds");
                        }}
                      />
                      <Input
                        aria-label={`Learner ${index + 1} last name`}
                        value={row.last_name}
                        placeholder="Otieno"
                        onChange={(e) => {
                          const next = [...learnerRows];
                          next[index] = { ...row, last_name: e.target.value };
                          setLearnerRows(next);
                          touch("seeds");
                        }}
                      />
                      <Input
                        aria-label={`Learner ${index + 1} admission number`}
                        value={row.admission_number}
                        placeholder="Optional"
                        onChange={(e) => {
                          const next = [...learnerRows];
                          next[index] = { ...row, admission_number: e.target.value };
                          setLearnerRows(next);
                          touch("seeds");
                        }}
                      />
                      <button
                        type="button"
                        aria-label={`Remove learner row ${index + 1}`}
                        className="justify-self-start text-sm text-slate-500 dark:text-slate-400 hover:text-danger-700 sm:justify-self-auto"
                        onClick={() => {
                          setLearnerRows(
                            learnerRows.length === 1 ? [emptyLearnerRow()] : learnerRows.filter((r) => r.id !== row.id)
                          );
                          touch("seeds");
                        }}
                      >
                        Remove
                      </button>
                    </div>
                    {showErrors && (
                      <ul className="mt-2 space-y-0.5 text-[13px] text-danger-700">
                        {errs.map((err) => (
                          <li key={err}>{err}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              })}
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setLearnerRows([...learnerRows, emptyLearnerRow()]);
                  touch("seeds");
                }}
              >
                + Add learner
              </Button>
              <p className="text-[13px] text-slate-600 dark:text-slate-300">
                Seeded learners are enrolled in the first class group; the school can move them afterwards.
              </p>
            </section>

            <section className="space-y-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Staff sign-in</h3>
                <p className="text-[13px] text-slate-600 dark:text-slate-300">
                  Seeded teachers are created without a password, so each one needs an invite link before they can sign
                  in. The school cannot be marked ready while a staff account has neither. The school administrator
                  account is created separately when the tenant is provisioned and cannot be removed here.
                </p>
              </div>

              {staffAccess.length === 0 ? (
                <p className="text-sm text-slate-600 dark:text-slate-300">No staff accounts yet. Save the staff rows above to create them.</p>
              ) : (
                <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 dark:border-slate-700">
                  {staffAccess.map((row) => {
                    const name = row.name || row.email || row.phone_number || "Unnamed staff";
                    const contact = [row.phone_number, row.email].filter(Boolean).join(" · ");
                    return (
                      <div
                        key={row.user_id}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-900 dark:text-slate-100">{name}</p>
                          <p className="text-[13px] text-slate-600 dark:text-slate-300">
                            {row.role}
                            {contact ? ` · ${contact}` : ""}
                            {row.invite_status === "INVITED" && row.invite_expires_at
                              ? ` · invite expires ${String(row.invite_expires_at).slice(0, 10)}`
                              : ""}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => openEditStaff(row)}
                          >
                            Edit
                          </Button>
                          <Badge
                            variant={
                              row.invite_status === "CAN_SIGN_IN"
                                ? "success"
                                : row.invite_status === "INVITED"
                                  ? "info"
                                  : "warning"
                            }
                          >
                            {row.invite_status === "CAN_SIGN_IN"
                              ? "Can sign in"
                              : row.invite_status === "INVITED"
                                ? "Invited"
                                : "No invite"}
                          </Badge>
                          {row.invite_status === "CAN_SIGN_IN" && (
                            <Button
                              variant="secondary"
                              size="sm"
                              loading={resetBusy === row.user_id}
                              onClick={() => copyResetLink(row.user_id)}
                            >
                              {copiedReset === row.user_id ? "Copied ✓" : "Reset password"}
                            </Button>
                          )}
                          {row.invite_status !== "CAN_SIGN_IN" && (
                            <Button
                              variant="secondary"
                              size="sm"
                              loading={inviteBusy === row.user_id}
                              onClick={() => copyInviteLink(row.user_id)}
                            >
                              {copiedInvite === row.user_id ? "Copied ✓" : "Copy invite link"}
                            </Button>
                          )}
                          {row.role !== "SCHOOL_ADMIN" && (
                            <Button
                              variant="danger"
                              size="sm"
                              loading={revokeBusy === row.user_id}
                              onClick={() => revokeStaff(row.user_id, row.name)}
                            >
                              Remove
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {manualInvite && (
                <div className="rounded-xl border border-warning-500/30 bg-warning-50 p-3">
                  <p className="text-[13px] text-warning-700">
                    Copy this link and send it to the staff member. It is not stored and cannot be shown again.
                  </p>
                  <input
                    className="input-field mt-2 font-mono text-[13px]"
                    readOnly
                    value={manualInvite.url}
                    onFocus={(e) => e.currentTarget.select()}
                  />
                </div>
              )}

              {manualReset && (
                <div className="rounded-xl border border-warning-500/30 bg-warning-50 p-3">
                  <p className="text-[13px] text-warning-700">
                    Copy this reset link and send it to the staff member. It is not stored and cannot be shown again.
                  </p>
                  <input
                    className="input-field mt-2 font-mono text-[13px]"
                    readOnly
                    value={manualReset.url}
                    onFocus={(e) => e.currentTarget.select()}
                  />
                </div>
              )}
            </section>
          </div>
        );

      case "review": {
        const calDraft = calendar;
        const termSummary =
          calDraft.terms.length > 0
            ? calDraft.terms
                .map((t) => `${t.term_name || "Untitled"}${t.start_date ? ` (${isoToDmy(t.start_date)})` : ""}`)
                .join(" · ")
            : "No terms saved";
        return (
          <div className="space-y-5">
            <div className="rounded-xl border border-brand-600/20 bg-brand-50 p-3">
              <p className="text-[13px] text-brand-900">
                <span className="font-semibold">Your Super Admin account stays platform-only.</span> It never becomes a
                member of this school. After handoff, the School Admin signs in and customizes school data; use the
                audited impersonation flow only for verification.
              </p>
            </div>

            {onboardingStatus === "READY_FOR_HANDOFF" && (
              <div className="rounded-xl border border-success-500/30 bg-success-50 p-3 text-[13px] text-success-700">
                Marked ready for handoff. Tick the confirmation below, then mark the school handed off.
              </div>
            )}
            {handedOff && (
              <div className="rounded-xl border border-success-500/30 bg-success-50 p-3 text-[13px] text-success-700">
                Handed off{data?.onboarding?.handed_off_at ? ` on ${String(data.onboarding.handed_off_at).slice(0, 10)}` : ""}.
                The school is now the owner of this tenant. The school admin finishes the rest of the setup: admissions and learner enrolment, fee structures and payment channels, staff assignments and roles, and parent/guardian linkage.
              </div>
            )}

            <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 dark:border-slate-700">
              <SummaryRow
                title="School profile"
                state={stepDone.profile ? "done" : "pending"}
                body={
                  <>
                    <span className="font-medium text-slate-900 dark:text-slate-100">{profile.school_name || "Not set"}</span>
                    {" · "}
                    {[profile.sub_county, profile.county].filter(Boolean).join(", ") || "Location not set"}
                    {" · "}
                    {labelOf(SCHOOL_TYPES, profile.school_type) || "Type not set"}
                    {" · "}
                    {labelOf(FUNDING_MODES, profile.funding_mode) || "Funding not set"}
                  </>
                }
              />
              <SummaryRow
                title="Academic year & terms"
                state={stepDone.calendar ? "done" : "pending"}
                body={
                  <>
                    {calDraft.year_label || "Year not set"}
                    {calDraft.start_date && calDraft.end_date
                      ? ` (${calDraft.start_date} – ${calDraft.end_date})`
                      : ""}
                    {" · "}
                    {termSummary}
                  </>
                }
              />
              <SummaryRow
                title="CBC curriculum & streams"
                state={stepDone.structure ? "done" : "pending"}
                body={
                  selectedGrades.length === 0
                    ? "No grades selected"
                    : `${curriculumVersionId} (${gradingMode}) · ${selectedGrades.length} grade(s), ${streams.length} stream(s) · ${selectedGrades
                        .map((g) => gradeLabel(g))
                        .join(", ")}`
                }
              />
              <SummaryRow
                title="Fee schedule baseline"
                state={stepDone.finance ? "done" : "pending"}
                body={
                  <>
                    {finance.items.map((it) => it.name || it.code).join(", ")} ({finance.items.length} categor
                    {finance.items.length === 1 ? "y" : "ies"}) · {financeGradeIds.length} grade(s) ·{" "}
                    {[finance.paybill ? `Paybill ${finance.paybill}` : "", finance.till ? `Till ${finance.till}` : ""]
                      .filter(Boolean)
                      .join(" + ") || "No M-PESA channel yet"}
                  </>
                }
              />
              <SummaryRow
                title="Staff & learner seeds"
                state={seedsDone ? "done" : "optional"}
                body={
                  seedsDone
                    ? `${validStaffRows.length} staff, ${validLearnerRows.length} learners seeded`
                    : "Skipped — the school starts empty"
                }
              />
              <SummaryRow
                title="Staff sign-in"
                state={
                  staffCheck?.status === "block"
                    ? "blocked"
                    : staffCheck?.status === "ok"
                      ? "done"
                      : "pending"
                }
                body={
                  <>
                    {staffCheck?.message || "No staff accounts yet"}
                    {" "}
                    {staffCheck?.status !== "ok" && (
                      <button
                        type="button"
                        className="font-medium text-brand-800 hover:underline"
                        onClick={() => goTo("seeds")}
                      >
                        Manage staff invites
                      </button>
                    )}
                  </>
                }
              />
              <SummaryRow
                title="School admin prerequisite"
                state={adminOk ? "done" : "blocked"}
                body={adminCheck?.message || "No active school admin membership"}
              />
            </div>

            <div className="space-y-3">
              <label className="flex items-start gap-2 text-sm text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={handoffAck}
                  onChange={(e) => setHandoffAck(e.target.checked)}
                  disabled={handedOff}
                />
                Credentials and handoff instructions have been communicated to the School Admin, and the school now owns this tenant.
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  loading={saving === "handoff"}
                  disabled={!handoffAck || handedOff || (!isReadyForHandoff && !handedOff)}
                  onClick={markHandedOff}
                >
                  Mark handed off
                </Button>
                <span className="text-[13px] text-slate-600 dark:text-slate-300">
                  {handedOff
                    ? "This school has been handed off."
                    : isReadyForHandoff
                      ? "Ready. Tick the box and hand off."
                      : "Unlocks after the setup is marked ready for handoff."}
                </span>
              </div>
            </div>
          </div>
        );
      }
    }
  };

  return (
    <div className="p-4 pb-0">
      <nav aria-label="Breadcrumb" className="text-sm">
        <Link to="/platform/tenants" className="font-medium text-brand-800 hover:underline">
          ← Tenant Registry
        </Link>
      </nav>

      <header className="mt-2 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-display font-display text-slate-900 dark:text-slate-100 break-words">{school.school_name || "School setup"}</h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
            {school.subdomain ? (
              <span className="font-mono text-[13px] text-slate-700 dark:text-slate-200">{school.subdomain}</span>
            ) : (
              <span className="font-mono text-[13px] text-slate-700 dark:text-slate-200">{tenantId.slice(0, 8)}</span>
            )}{" "}
            · platform setup is audited and resumable.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={handedOff ? "success" : isReadyForHandoff ? "info" : "warning"}>
            {ONBOARDING_LABELS[onboardingStatus] || "Pending setup"}
          </Badge>
          {school.status && (
            <Badge variant="default">
              {school.status.charAt(0) + school.status.slice(1).toLowerCase()}
            </Badge>
          )}
        </div>
      </header>

      {error && (
        <div className="mt-4 rounded-xl border border-danger-500/30 bg-danger-50 px-3 py-2 text-sm text-danger-700" role="alert">
          {error}
        </div>
      )}

      {Array.isArray(data?.other_schools) &&
        data.other_schools.some((s: { has_structure?: boolean; has_finance?: boolean }) => s.has_structure || s.has_finance) &&
        !handedOff && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">Bootstrap from an existing pilot school</p>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Copy 3-term dates, KICD CBC stream setup, and fee categories from a configured school, then adjust School-specific Paybill and fees.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Source school to copy from"
                className="input-field py-1.5 text-xs min-w-[220px]"
                value={cloneSourceId}
                onChange={(e) => setCloneSourceId(e.target.value)}
              >
                <option value="">Select source school…</option>
                {data.other_schools
                  .filter((s: { has_structure?: boolean; has_finance?: boolean; has_calendar?: boolean }) => s.has_structure || s.has_finance || s.has_calendar)
                  .map((s: { tenant_id: string; school_name: string; county?: string; subdomain?: string }) => (
                    <option key={s.tenant_id} value={s.tenant_id}>
                      {s.school_name} ({s.county || s.subdomain})
                    </option>
                  ))}
              </select>
              <Button
                variant="secondary"
                size="sm"
                loading={cloning}
                disabled={!cloneSourceId}
                onClick={cloneFromSchool}
              >
                Copy setup template
              </Button>
            </div>
          </div>
        )}

      <div className="mt-5 grid gap-6 pb-24 lg:grid-cols-[248px_minmax(0,1fr)] lg:items-start">
        <aside className="lg:sticky lg:top-4">
          <Card className="p-3">
            <p className="px-3 pb-2 pt-1 text-[12px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Setup progress
            </p>
            <ol className="space-y-1">
              {STEPS.map((step, index) => {
                const state = stepState(step.key);
                const isActive = step.key === active;
                return (
                  <li key={step.key}>
                    <button
                      type="button"
                      onClick={() => goTo(step.key)}
                      aria-current={isActive ? "step" : undefined}
                      className={`flex w-full items-start gap-2 rounded-xl px-3 py-2 text-left transition-colors ${
                        isActive
                          ? "bg-brand-100 text-brand-900 ring-1 ring-brand-200"
                          : "hover:bg-slate-50"
                      }`}
                    >
                      <span className={`mt-0.5 w-4 shrink-0 flex items-center justify-center ${stateColor(state)}`}>
                        {stateIcon(state)}
                      </span>
                      <span className="min-w-0">
                        <span className={`block text-sm ${isActive ? "font-bold text-brand-900" : "font-medium text-slate-800 dark:text-slate-100"}`}>
                          {index + 1}. {step.title}
                        </span>
                        <span className="block text-[12px] text-slate-500 dark:text-slate-400">{stateLabel(state, step.key)}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
            <div className="mt-3 border-t border-slate-200 dark:border-slate-700 px-3 pt-3 text-[13px] text-slate-600 dark:text-slate-300">
              School admin:{" "}
              <span className={adminOk ? "font-medium text-success-700 inline-flex items-center gap-1" : "font-medium text-danger-700 inline-flex items-center gap-1"}>
                {adminOk ? (
                  <>assigned <Check className="h-3.5 w-3.5" aria-hidden="true" /></>
                ) : (
                  <>missing <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" /></>
                )}
              </span>
              {" · "}After handoff the school admin finishes admissions, fee structures, staff assignments, and parent/guardian linkage.
            </div>
          </Card>
          <p className="mt-3 hidden px-1 text-[13px] text-slate-500 dark:text-slate-400 lg:block">
            Steps 1–4 are required. Seeds are optional, but every seeded staff account needs an invite link before
            handoff.
          </p>
        </aside>

        <div ref={stepCardRef} className="min-w-0 max-w-[760px] space-y-4 scroll-mt-4">
          <Card className="p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-[12px] font-semibold uppercase tracking-wider text-brand-700">
                  Step {activeIndex + 1} of {STEPS.length}
                </p>
                <h2 className="text-xl font-bold mt-1 text-slate-900 dark:text-slate-100">{activeStep.title}</h2>
                <p className="mt-1 max-w-lg text-sm text-slate-600 dark:text-slate-300">{activeStep.blurb}</p>
              </div>
              {active === "seeds" && <Badge variant="warning">Optional</Badge>}
            </div>

            <div className="mt-5">
              {stepErrors[active] && (
                <div
                  className="mb-4 flex items-start gap-2 rounded-xl border-2 border-danger-500/50 bg-danger-50 px-4 py-3 text-sm font-medium text-danger-700"
                  role="alert"
                >
                  <span className="mt-0.5 text-lg font-bold text-danger-700">!</span>
                  <span>{stepErrors[active]}</span>
                </div>
              )}
              {renderStep()}
            </div>

            {active !== "review" && (
              <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 dark:border-slate-700 pt-4">
                <SaveHint savedAt={savedAt[active]} dirty={dirty[active]} />
                <div className="flex flex-wrap items-center gap-2">
                  {activeIndex > 0 && (
                    <Button variant="secondary" size="sm" onClick={prevStep}>
                      Back
                    </Button>
                  )}
                  {active === "seeds" && (
                    <Button variant="ghost" size="sm" onClick={skipSeeds}>
                      Skip for now
                    </Button>
                  )}
                  {active === "profile" && (
                    <Button variant="primary" size="sm" loading={saving === "profile"} onClick={saveProfile}>
                      Save &amp; continue
                    </Button>
                  )}
                  {active === "calendar" && (
                    <Button variant="primary" size="sm" loading={saving === "calendar"} onClick={saveCalendar}>
                      Save &amp; continue
                    </Button>
                  )}
                  {active === "structure" && (
                    <Button variant="primary" size="sm" loading={saving === "structure"} onClick={saveStructure}>
                      Save &amp; continue
                    </Button>
                  )}
                  {active === "finance" && (
                    <Button variant="primary" size="sm" loading={saving === "finance"} onClick={saveFinance}>
                      Save &amp; continue
                    </Button>
                  )}
                  {active === "seeds" && (
                    <Button
                      variant="primary"
                      size="sm"
                      loading={saving === "seeds"}
                      disabled={staffHasErrors || learnerHasErrors}
                      title={staffHasErrors || learnerHasErrors ? "Fix the highlighted rows first" : undefined}
                      onClick={saveSeeds}
                    >
                      Save seeds &amp; continue
                    </Button>
                  )}
                </div>
              </div>
            )}
          </Card>

          {active === "review" && (
            <p className="text-[13px] text-slate-600 dark:text-slate-300">
                When the required steps are done, mark the school ready for handoff, then hand it over. After handoff the school admin owns this tenant and finishes admissions, fee structures, staff assignments, and parent/guardian linkage.
              </p>
          )}
        </div>
      </div>

      <div className="sticky bottom-0 -mx-4 mt-2 border-t border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/95 px-4 py-3 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
              {requiredDone} of 4 required steps complete
              <span className="font-normal text-slate-500 dark:text-slate-400"> · plus optional staff & review</span>
            </p>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5" aria-hidden>
              {STEPS.slice(0, 4).map((step) => (
                <span
                  key={step.key}
                  className={`h-1.5 w-10 rounded-full ${
                    stepState(step.key) === "done"
                      ? "bg-success-500"
                      : stepState(step.key) === "blocked"
                        ? "bg-danger-500"
                        : "bg-slate-200 dark:bg-slate-700"
                  }`}
                />
              ))}
              {school.subdomain && (
                <span className="ml-1 text-[13px] font-mono text-slate-500 dark:text-slate-400">/{school.subdomain}</span>
              )}
            </div>
            {!canMarkReady && !handedOff && (
              <p className="mt-1 max-w-xl text-[13px] text-warning-700">
                {missing.length > 0 ? `Still needed: ${Array.from(new Set(missing)).join("; ")}` : "Ready when you are."}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            {handedOff ? (
              <Badge variant="success">Handed off</Badge>
            ) : (
              <Button
                variant="primary"
                loading={saving === "complete"}
                disabled={!canMarkReady}
                title={canMarkReady ? undefined : `Still needed: ${Array.from(new Set(missing)).join("; ")}`}
                onClick={markReady}
              >
                {isReadyForHandoff ? "Ready for handoff" : "Mark ready for handoff"}
              </Button>
            )}
          </div>
        </div>
      </div>

      <Dialog
        open={editStaff !== null}
        onClose={closeEditStaff}
        title="Edit staff sign-in"
        className="max-w-md"
      >
        <div className="space-y-3">
          <Input
            label="First name"
            value={editForm.first_name}
            onChange={(e) => setEditForm({ ...editForm, first_name: e.target.value })}
          />
          <Input
            label="Last name"
            value={editForm.last_name}
            onChange={(e) => setEditForm({ ...editForm, last_name: e.target.value })}
          />
          <Input
            label="Phone number"
            value={editForm.phone}
            onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
          />
          <Input
            label="Email address"
            value={editForm.email}
            onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
          />
          <SelectField
            label="Role"
            value={editForm.role}
            options={[
              { value: "SCHOOL_ADMIN", label: "School admin" },
              { value: "HEAD", label: "Head teacher" },
              { value: "DEPUTY", label: "Deputy" },
              { value: "BURSAR", label: "Bursar" },
              { value: "CLERK", label: "Clerk" },
              { value: "TEACHER", label: "Teacher" },
            ]}
            onChange={(value) => setEditForm({ ...editForm, role: value })}
          />
          <p className="text-[13px] text-slate-600 dark:text-slate-300">
            Update the phone number or email this staff member uses to sign in. The school administrator account can be edited here but cannot be removed.
          </p>
          {editError && (
            <div className="rounded-lg border border-danger-500/30 bg-danger-50 px-3 py-2 text-sm text-danger-700" role="alert">
              {editError}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={closeEditStaff} disabled={editBusy !== null}>
              Cancel
            </Button>
            <Button variant="primary" loading={editBusy !== null} onClick={() => void saveEditStaff()}>
              Save changes
            </Button>
          </div>
        </div>
      </Dialog>

      <ConfirmDialog
        open={confirmRevoke !== null}
        onClose={() => setConfirmRevoke(null)}
        onConfirm={performRevokeStaff}
        title="Remove staff member"
        description={`Remove ${confirmRevoke?.name || "this staff member"} from this school?`}
        consequence="They will immediately lose access and will no longer be able to sign in to this school workspace."
        confirmLabel="Remove staff"
        variant="danger"
        loading={revokeBusy !== null}
      />
    </div>
  );
}

function SummaryRow({
  title,
  state,
  body,
}: {
  title: string;
  state: "done" | "pending" | "optional" | "blocked";
  body: ReactNode;
}) {
  const styles: Record<typeof state, string> = {
    done: "text-success-700",
    pending: "text-slate-600 dark:text-slate-400",
    optional: "text-slate-600 dark:text-slate-400",
    blocked: "text-danger-700",
  };
  return (
    <div className="flex items-start gap-3 px-3 py-3">
      <span className={`mt-0.5 w-4 shrink-0 flex items-center justify-center ${styles[state]}`}>
        {state === "done" ? (
          <Check className="h-4 w-4" aria-hidden="true" />
        ) : state === "blocked" ? (
          <AlertCircle className="h-4 w-4" aria-hidden="true" />
        ) : (
          <Circle className="h-3.5 w-3.5" aria-hidden="true" />
        )}
      </span>
      <div className="min-w-0">
        <p className="text-sm font-medium text-slate-900 dark:text-slate-100">{title}</p>
        <p className="mt-0.5 text-[13px] text-slate-600 dark:text-slate-300">{body}</p>
      </div>
    </div>
  );
}
