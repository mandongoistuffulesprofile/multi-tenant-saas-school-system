import { create } from "zustand";
import { api } from "./api";

export type ConfigurableRole = "HEAD" | "DEPUTY" | "BURSAR" | "CLERK" | "TEACHER";

export const CONFIGURABLE_ROLES: {
  code: ConfigurableRole;
  label: string;
  summary: string;
}[] = [
  {
    code: "HEAD",
    label: "Head Teacher",
    summary: "Overall school sign-off, reports publishing, staff & policy governance.",
  },
  {
    code: "DEPUTY",
    label: "Deputy Head",
    summary: "Daily academics, timetable cover, discipline, attendance, and learner placement.",
  },
  {
    code: "BURSAR",
    label: "Bursar / Accounts",
    summary: "Fee structures, invoicing, M-Pesa reconciliation, capitation, and arrears follow-up.",
  },
  {
    code: "CLERK",
    label: "Front-Office Clerk",
    summary: "Admissions, guardian contacts, gate RFID badges, and termly notices.",
  },
  {
    code: "TEACHER",
    label: "Class / Subject Teacher",
    summary: "Daily roll call, CBC rubric scoring, learner comments, and markbook sheets.",
  },
];

export type RoleCapabilityKey =
  | "view_learners"
  | "edit_learners"
  | "mark_attendance"
  | "enter_marks"
  | "publish_reports"
  | "manage_fees_and_invoices"
  | "send_fee_reminders"
  | "view_learner_fee_status"
  | "export_markbooks_csv"
  | "manage_gate_tags"
  | "manage_staff"
  | "customize_school_settings";

export interface CapabilityDefinition {
  key: RoleCapabilityKey;
  label: string;
  helper: string;
  category: "Academics & Class" | "Finance & Bursary" | "Administration & Security";
}

export const CAPABILITY_CATALOG: CapabilityDefinition[] = [
  {
    key: "view_learners",
    label: "View Learner Directory",
    helper: "Look up admission numbers, NEMIS/KEMIS UPIs, streams, and parent phone contacts.",
    category: "Academics & Class",
  },
  {
    key: "edit_learners",
    label: "Admit & Edit Learners",
    helper: "Register new learners, update stream placement, or mark transfers.",
    category: "Academics & Class",
  },
  {
    key: "mark_attendance",
    label: "Take Daily Roll Call",
    helper: "Open morning/afternoon registers and mark learners Present, Absent, or Late.",
    category: "Academics & Class",
  },
  {
    key: "enter_marks",
    label: "Record CBC Marks & Remarks",
    helper: "Enter formative/summative rubric scores (EE/ME/AE/BE) and termly comments.",
    category: "Academics & Class",
  },
  {
    key: "publish_reports",
    label: "Generate & Publish Report Cards",
    helper: "Run end-of-term report batches and release signed cards to the Parent Portal.",
    category: "Academics & Class",
  },
  {
    key: "export_markbooks_csv",
    label: "Export Markbooks & KNEC Sheets",
    helper: "Download spreadsheet markbooks for staffroom moderation or KNEC portal upload.",
    category: "Academics & Class",
  },
  {
    key: "view_learner_fee_status",
    label: "See Fee Balance Status Badges",
    helper: "Display Cleared / Balance indicators next to learners (e.g. for gate/report checks).",
    category: "Finance & Bursary",
  },
  {
    key: "manage_fees_and_invoices",
    label: "Manage Fees, Invoices & M-Pesa",
    helper: "Create fee structures, post receipts, reconcile suspense transactions, and issue credits.",
    category: "Finance & Bursary",
  },
  {
    key: "send_fee_reminders",
    label: "Send Fee Arrears SMS",
    helper: "Trigger bulk M-Pesa Paybill reminder messages to parents with balances.",
    category: "Finance & Bursary",
  },
  {
    key: "manage_gate_tags",
    label: "Issue Gate RFID Tags & Devices",
    helper: "Pair gate check-in tablets and issue or deactivate learner/staff RFID badges.",
    category: "Administration & Security",
  },
  {
    key: "manage_staff",
    label: "Manage Staff & Teaching Load",
    helper: "Invite teachers, record TSC/BOM status, and assign subjects to classes.",
    category: "Administration & Security",
  },
  {
    key: "customize_school_settings",
    label: "Edit School Branding & Permissions",
    helper: "Change school stamp/logo, default daily workflow presets, and this role matrix.",
    category: "Administration & Security",
  },
];

export type RolePermissionsMap = Record<ConfigurableRole, Record<RoleCapabilityKey, boolean>>;

export interface SchoolPreferences {
  default_attendance_session: "MORNING" | "AFTERNOON";
  late_cutoff_minutes: number;
  auto_sms_absence: boolean;
  default_term_label_prefix: string;
  admissions_prefix: string;
  receipt_prefix: string;
  fee_reminder_threshold_kes: number;
  default_sms_sender: string;
}

export interface ReportPreferences {
  default_scale: "AUTO" | "FOUR_BAND" | "EIGHT_POINT";
  show_aggregate: boolean;
  show_position: boolean;
  auto_teacher_remarks: boolean;
  show_fee_balance_on_report: boolean;
  default_closing_note: string;
}

export interface SchoolCustomizations {
  school_preferences: SchoolPreferences;
  report_preferences: ReportPreferences;
  role_permissions: RolePermissionsMap;
  updated_at?: string;
  version?: number;
}

export const DEFAULT_ROLE_PERMISSIONS: RolePermissionsMap = {
  HEAD: {
    view_learners: true,
    edit_learners: true,
    mark_attendance: true,
    enter_marks: true,
    publish_reports: true,
    manage_fees_and_invoices: true,
    send_fee_reminders: true,
    view_learner_fee_status: true,
    export_markbooks_csv: true,
    manage_gate_tags: true,
    manage_staff: true,
    customize_school_settings: true,
  },
  DEPUTY: {
    view_learners: true,
    edit_learners: true,
    mark_attendance: true,
    enter_marks: true,
    publish_reports: true,
    manage_fees_and_invoices: false,
    send_fee_reminders: false,
    view_learner_fee_status: true,
    export_markbooks_csv: true,
    manage_gate_tags: true,
    manage_staff: true,
    customize_school_settings: false,
  },
  BURSAR: {
    view_learners: true,
    edit_learners: false,
    mark_attendance: false,
    enter_marks: false,
    publish_reports: false,
    manage_fees_and_invoices: true,
    send_fee_reminders: true,
    view_learner_fee_status: true,
    export_markbooks_csv: false,
    manage_gate_tags: false,
    manage_staff: false,
    customize_school_settings: false,
  },
  CLERK: {
    view_learners: true,
    edit_learners: true,
    mark_attendance: true,
    enter_marks: false,
    publish_reports: false,
    manage_fees_and_invoices: false,
    send_fee_reminders: false,
    view_learner_fee_status: true,
    export_markbooks_csv: false,
    manage_gate_tags: true,
    manage_staff: false,
    customize_school_settings: false,
  },
  TEACHER: {
    view_learners: true,
    edit_learners: false,
    mark_attendance: true,
    enter_marks: true,
    publish_reports: false,
    manage_fees_and_invoices: false,
    send_fee_reminders: false,
    view_learner_fee_status: false,
    export_markbooks_csv: true,
    manage_gate_tags: false,
    manage_staff: false,
    customize_school_settings: false,
  },
};

export const DEFAULT_CUSTOMIZATIONS: SchoolCustomizations = {
  school_preferences: {
    default_attendance_session: "MORNING",
    late_cutoff_minutes: 15,
    auto_sms_absence: false,
    default_term_label_prefix: "Term",
    admissions_prefix: "ADM",
    receipt_prefix: "RCP-2026-",
    fee_reminder_threshold_kes: 1000,
    default_sms_sender: "SHULEYETU",
  },
  report_preferences: {
    default_scale: "AUTO",
    show_aggregate: true,
    show_position: false,
    auto_teacher_remarks: true,
    show_fee_balance_on_report: false,
    default_closing_note: "School closes on schedule. Thank you for partnering with us in your child's CBC journey.",
  },
  role_permissions: DEFAULT_ROLE_PERMISSIONS,
};

function mergeCustomizations(raw: Partial<SchoolCustomizations> | null | undefined): SchoolCustomizations {
  const r = raw ?? {};
  const mergedRoles: RolePermissionsMap = {
    HEAD: { ...DEFAULT_ROLE_PERMISSIONS.HEAD, ...(r.role_permissions?.HEAD ?? {}) },
    DEPUTY: { ...DEFAULT_ROLE_PERMISSIONS.DEPUTY, ...(r.role_permissions?.DEPUTY ?? {}) },
    BURSAR: { ...DEFAULT_ROLE_PERMISSIONS.BURSAR, ...(r.role_permissions?.BURSAR ?? {}) },
    CLERK: { ...DEFAULT_ROLE_PERMISSIONS.CLERK, ...(r.role_permissions?.CLERK ?? {}) },
    TEACHER: { ...DEFAULT_ROLE_PERMISSIONS.TEACHER, ...(r.role_permissions?.TEACHER ?? {}) },
  };
  return {
    school_preferences: { ...DEFAULT_CUSTOMIZATIONS.school_preferences, ...(r.school_preferences ?? {}) },
    report_preferences: { ...DEFAULT_CUSTOMIZATIONS.report_preferences, ...(r.report_preferences ?? {}) },
    role_permissions: mergedRoles,
    updated_at: r.updated_at,
    version: typeof r.version === "number" ? r.version : undefined,
  };
}

interface CustomizationsState {
  data: SchoolCustomizations;
  loadedForTenant: string | null;
  loading: boolean;
  load: (tenantId?: string | null, force?: boolean) => Promise<SchoolCustomizations>;
  save: (next: SchoolCustomizations) => Promise<SchoolCustomizations>;
}

export const useCustomizationsStore = create<CustomizationsState>((set, get) => ({
  data: DEFAULT_CUSTOMIZATIONS,
  loadedForTenant: null,
  loading: false,
  load: async (tenantId, force = false) => {
    const key = tenantId || "default";
    if (!force && get().loadedForTenant === key) {
      return get().data;
    }
    set({ loading: true });
    try {
      const res = await api.get("/school/customizations");
      const merged = mergeCustomizations(res.data);
      set({ data: merged, loadedForTenant: key, loading: false });
      return merged;
    } catch {
      set({ loading: false });
      return get().data;
    }
  },
  save: async (next) => {
    const res = await api.put("/school/customizations", next);
    const merged = mergeCustomizations(res.data);
    set({ data: merged });
    return merged;
  },
}));

export function hasRoleCapability(
  userRoles: string[],
  capability: RoleCapabilityKey,
  rolePermissions: RolePermissionsMap = DEFAULT_ROLE_PERMISSIONS,
): boolean {
  if (userRoles.includes("SCHOOL_ADMIN") || userRoles.includes("SUPER_ADMIN") || userRoles.includes("SAAS_ADMIN")) {
    return true;
  }
  return userRoles.some((r) => {
    const roleCfg = rolePermissions[r as ConfigurableRole];
    return Boolean(roleCfg?.[capability]);
  });
}
