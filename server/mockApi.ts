import express, { type Request, type Response, type NextFunction } from "express";
import crypto from "node:crypto";

const now = () => new Date().toISOString();
const uid = () => crypto.randomUUID();

interface UserRecord {
  user_id: string;
  email: string;
  phone_number: string;
  username: string;
  first_name: string;
  last_name: string;
  locale: string;
  memberships: Array<{
    tenant_id: string;
    school_name: string;
    subdomain: string;
    role: string;
    roles: string[];
    status: string;
  }>;
  security_questions: Array<{ question_id: string; question: string; answer: string }>;
}

const TENANT_DEMO = "11111111-1111-1111-1111-111111111111";
const TENANT_DEV = "22222222-2222-2222-2222-222222222222";
const TENANT_PLATFORM = "00000000-0000-0000-0000-000000000001";

const USERS: UserRecord[] = [
  {
    user_id: "u-admin-1",
    email: "admin@demo.test",
    phone_number: "254700000001",
    username: "admin",
    first_name: "Wanjiru",
    last_name: "Kamau",
    locale: "en",
    memberships: [
      {
        tenant_id: TENANT_DEMO,
        school_name: "Kilimani CBC Academy",
        subdomain: "demo-school",
        role: "SCHOOL_ADMIN",
        roles: ["SCHOOL_ADMIN", "HEAD", "BURSAR"],
        status: "ACTIVE",
      },
      {
        tenant_id: TENANT_DEV,
        school_name: "St. Mary's Junior School",
        subdomain: "dev-school-001",
        role: "SCHOOL_ADMIN",
        roles: ["SCHOOL_ADMIN", "HEAD"],
        status: "ACTIVE",
      },
    ],
    security_questions: [],
  },
  {
    user_id: "u-teacher-1",
    email: "teacher@skulapp.test",
    phone_number: "254700000002",
    username: "teacher",
    first_name: "Daniel",
    last_name: "Kiprop",
    locale: "en",
    memberships: [
      {
        tenant_id: TENANT_DEMO,
        school_name: "Kilimani CBC Academy",
        subdomain: "demo-school",
        role: "TEACHER",
        roles: ["TEACHER"],
        status: "ACTIVE",
      },
    ],
    security_questions: [],
  },
  {
    user_id: "u-parent-1",
    email: "parent@demo.test",
    phone_number: "254700000003",
    username: "grace",
    first_name: "Grace",
    last_name: "Wanjiku",
    locale: "en",
    memberships: [
      {
        tenant_id: TENANT_DEMO,
        school_name: "Kilimani CBC Academy",
        subdomain: "demo-school",
        role: "PARENT",
        roles: ["PARENT", "GUARDIAN"],
        status: "ACTIVE",
      },
    ],
    security_questions: [],
  },
  {
    user_id: "u-saas-1",
    email: "platform@demo.test",
    phone_number: "254700000000",
    username: "platform",
    first_name: "Platform",
    last_name: "Operator",
    locale: "en",
    memberships: [
      {
        tenant_id: TENANT_PLATFORM,
        school_name: "Shule Yetu Platform Ops",
        subdomain: "platform-ops",
        role: "SAAS_ADMIN",
        roles: ["SAAS_ADMIN", "SUPER_ADMIN"],
        status: "ACTIVE",
      },
    ],
    security_questions: [],
  },
  {
    user_id: "u-bursar-1",
    email: "bursar@demo.test",
    phone_number: "254700000004",
    username: "bursar",
    first_name: "Samuel",
    last_name: "Njoroge",
    locale: "en",
    memberships: [
      {
        tenant_id: TENANT_DEMO,
        school_name: "Kilimani CBC Academy",
        subdomain: "demo-school",
        role: "BURSAR",
        roles: ["BURSAR"],
        status: "ACTIVE",
      },
    ],
    security_questions: [],
  },
];

// In-memory session store keyed by access_token & refresh_token
interface Session {
  user_id: string;
  tenant_id: string;
  roles: string[];
  access_token: string;
  refresh_token: string;
}
const sessionsByToken = new Map<string, Session>();
const sessionsByRefresh = new Map<string, Session>();

function createSession(user: UserRecord, tenantId?: string): Session {
  const mem =
    user.memberships.find((m) => m.tenant_id === tenantId || m.subdomain === tenantId) ??
    user.memberships[0];
  const access_token = `mock-access-${uid()}`;
  const refresh_token = `mock-refresh-${uid()}`;
  const s: Session = {
    user_id: user.user_id,
    tenant_id: mem.tenant_id,
    roles: mem.roles,
    access_token,
    refresh_token,
  };
  sessionsByToken.set(access_token, s);
  sessionsByRefresh.set(refresh_token, s);
  return s;
}

// Pre-seed initial demo data
const state = {
  schools: [
    {
      tenant_id: TENANT_DEMO,
      school_name: "Kilimani CBC Academy",
      subdomain: "demo-school",
      knec_code: "20401001",
      kemis_code: "KEMIS-20401",
      school_type: "PRIVATE",
      funding_mode: "PRIVATE",
      county: "Nairobi",
      sub_county: "Dagoretti North",
      address: "Ngong Road, Kilimani, Nairobi",
      logo_ref: null,
      stamp_ref: null,
      head_signature_ref: null,
      default_locale: "en",
      hosts_junior: true,
      license_tier: "ENTERPRISE",
      status: "ACTIVE",
      learners: 5,
      last_activity: now(),
      onboarding_status: "COMPLETED",
      onboarding_step: "HANDOFF",
      created_at: "2026-01-05T08:00:00Z",
      updated_at: now(),
    },
    {
      tenant_id: TENANT_DEV,
      school_name: "St. Mary's Junior School",
      subdomain: "dev-school-001",
      knec_code: "11204018",
      kemis_code: "KEMIS-11204",
      school_type: "PUBLIC",
      funding_mode: "PUBLIC",
      county: "Kiambu",
      sub_county: "Kikuyu",
      address: "Kikuyu Town, Kiambu",
      logo_ref: null,
      stamp_ref: null,
      head_signature_ref: null,
      default_locale: "en",
      hosts_junior: true,
      license_tier: "STANDARD",
      status: "ACTIVE",
      learners: 120,
      last_activity: now(),
      onboarding_status: "IN_PROGRESS",
      onboarding_step: "FINANCE",
      created_at: "2026-01-12T08:00:00Z",
      updated_at: now(),
    },
  ],
  paymentChannels: [
    {
      channel_id: "ch-1",
      tenant_id: TENANT_DEMO,
      channel_type: "PAYBILL",
      shortcode_or_account: "522522",
      label: "KCB Paybill — School Fees",
      environment: "SANDBOX",
      is_default: true,
      status: "ACTIVE",
      reference_format: "ADMISSION_NO",
      routed_fee_categories: ["TUITION", "LUNCH", "TRANSPORT"],
      channel_token: "tok-paybill-522522",
      c2b_registered: true,
      created_at: "2026-01-05T08:00:00Z",
    },
  ],
  financeSettings: {
    tenant_id: TENANT_DEMO,
    tuition_invoicing: true,
    optional_services: true,
    capitation_tracking: true,
    allowed_fee_categories: ["TUITION", "LUNCH", "TRANSPORT", "EXAM_FEE"],
    arrears_reminders: true,
    report_withholding: false,
    gate_arrears_denial: false,
    preset_label: "PRIVATE_FEE",
  },
  customizationsByTenant: new Map<string, any>([
    [
      TENANT_DEMO,
      {
        school_preferences: {
          default_attendance_session: "MORNING",
          late_cutoff_minutes: 15,
          auto_sms_absence: false,
          default_term_label_prefix: "Term",
          admissions_prefix: "DEMO",
          receipt_prefix: "RCP-2026-",
          fee_reminder_threshold_kes: 1000,
          default_sms_sender: "KILIMANI",
        },
        report_preferences: {
          default_scale: "AUTO",
          show_aggregate: true,
          show_position: false,
          auto_teacher_remarks: true,
          show_fee_balance_on_report: false,
          default_closing_note:
            "School closes on schedule. Thank you for partnering with us in your child's CBC journey.",
        },
        role_permissions: {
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
        },
        updated_at: "2026-01-05T08:00:00Z",
      },
    ],
  ]),
  academicYears: [
    {
      year_id: "ay-2026",
      tenant_id: TENANT_DEMO,
      year_label: "2026",
      start_date: "2026-01-06",
      end_date: "2026-11-20",
      is_current: true,
    },
    {
      year_id: "ay-2026-dev",
      tenant_id: TENANT_DEV,
      year_label: "2026",
      start_date: "2026-01-06",
      end_date: "2026-10-30",
      is_current: true,
    },
  ],
  terms: [
    {
      term_id: "term-1-2026",
      tenant_id: TENANT_DEMO,
      year_id: "ay-2026",
      term_number: 1,
      term_label: "Term 1 2026",
      start_date: "2026-01-06",
      end_date: "2026-04-03",
      midterm_start: "2026-02-19",
      midterm_end: "2026-02-23",
      is_current: true,
    },
    {
      term_id: "term-2-2026",
      tenant_id: TENANT_DEMO,
      year_id: "ay-2026",
      term_number: 2,
      term_label: "Term 2 2026",
      start_date: "2026-04-27",
      end_date: "2026-07-31",
      midterm_start: "2026-06-11",
      midterm_end: "2026-06-15",
      is_current: false,
    },
    {
      term_id: "term-3-2026",
      tenant_id: TENANT_DEMO,
      year_id: "ay-2026",
      term_number: 3,
      term_label: "Term 3 2026",
      start_date: "2026-08-24",
      end_date: "2026-10-30",
      midterm_start: "2026-09-24",
      midterm_end: "2026-09-28",
      is_current: false,
    },
    {
      term_id: "term-1-2026-dev",
      tenant_id: TENANT_DEV,
      year_id: "ay-2026-dev",
      term_number: 1,
      term_label: "Term 1 2026",
      start_date: "2026-01-06",
      end_date: "2026-04-03",
      midterm_start: "2026-02-19",
      midterm_end: "2026-02-23",
      is_current: false,
    },
    {
      term_id: "term-2-2026-dev",
      tenant_id: TENANT_DEV,
      year_id: "ay-2026-dev",
      term_number: 2,
      term_label: "Term 2 2026",
      start_date: "2026-04-27",
      end_date: "2026-07-31",
      midterm_start: "2026-06-11",
      midterm_end: "2026-06-15",
      is_current: true,
    },
    {
      term_id: "term-3-2026-dev",
      tenant_id: TENANT_DEV,
      year_id: "ay-2026-dev",
      term_number: 3,
      term_label: "Term 3 2026",
      start_date: "2026-08-24",
      end_date: "2026-10-30",
      midterm_start: "2026-09-24",
      midterm_end: "2026-09-28",
      is_current: false,
    },
  ],
  examWindows: [
    {
      window_id: "ew-1",
      tenant_id: TENANT_DEMO,
      exam_type: "FORMATIVE",
      window_label: "Term 1 Mid-Term CBC Assessment",
      start_date: "2026-02-24",
      end_date: "2026-03-06",
    },
    {
      window_id: "ew-2",
      tenant_id: TENANT_DEMO,
      exam_type: "SUMMATIVE",
      window_label: "Term 1 End-Term Assessment",
      start_date: "2026-03-23",
      end_date: "2026-04-01",
    },
  ],
  grades: [
    { grade_id: "g-pp1", code: "PP1", label: "PP1", grade_label: "PP1", grade_band: "ECDE", level_band: "ECDE", lessons_per_week: 25, sort_order: 1 },
    { grade_id: "g-pp2", code: "PP2", label: "PP2", grade_label: "PP2", grade_band: "ECDE", level_band: "ECDE", lessons_per_week: 25, sort_order: 2 },
    { grade_id: "g-1", code: "G1", label: "Grade 1", grade_label: "Grade 1", grade_band: "LOWER_PRIMARY", level_band: "LOWER_PRIMARY", lessons_per_week: 30, sort_order: 3 },
    { grade_id: "g-2", code: "G2", label: "Grade 2", grade_label: "Grade 2", grade_band: "LOWER_PRIMARY", level_band: "LOWER_PRIMARY", lessons_per_week: 30, sort_order: 4 },
    { grade_id: "g-3", code: "G3", label: "Grade 3", grade_label: "Grade 3", grade_band: "LOWER_PRIMARY", level_band: "LOWER_PRIMARY", lessons_per_week: 30, sort_order: 5 },
    { grade_id: "g-4", code: "G4", label: "Grade 4", grade_label: "Grade 4", grade_band: "UPPER_PRIMARY", level_band: "UPPER_PRIMARY", lessons_per_week: 35, sort_order: 6 },
    { grade_id: "g-5", code: "G5", label: "Grade 5", grade_label: "Grade 5", grade_band: "UPPER_PRIMARY", level_band: "UPPER_PRIMARY", lessons_per_week: 35, sort_order: 7 },
    { grade_id: "g-6", code: "G6", label: "Grade 6", grade_label: "Grade 6", grade_band: "UPPER_PRIMARY", level_band: "UPPER_PRIMARY", lessons_per_week: 35, sort_order: 8 },
    { grade_id: "g-7", code: "G7", label: "Grade 7", grade_label: "Grade 7", grade_band: "JUNIOR_SCHOOL", level_band: "JUNIOR_SCHOOL", lessons_per_week: 40, sort_order: 9 },
    { grade_id: "g-8", code: "G8", label: "Grade 8", grade_label: "Grade 8", grade_band: "JUNIOR_SCHOOL", level_band: "JUNIOR_SCHOOL", lessons_per_week: 40, sort_order: 10 },
    { grade_id: "g-9", code: "G9", label: "Grade 9", grade_label: "Grade 9", grade_band: "JUNIOR_SCHOOL", level_band: "JUNIOR_SCHOOL", lessons_per_week: 40, sort_order: 11 },
  ],
  streams: [
    { stream_id: "str-east", tenant_id: TENANT_DEMO, name: "East", stream_name: "East", code: "E" },
    { stream_id: "str-west", tenant_id: TENANT_DEMO, name: "West", stream_name: "West", code: "W" },
    { stream_id: "str-north", tenant_id: TENANT_DEMO, name: "North", stream_name: "North", code: "N" },
    { stream_id: "str-dev-a", tenant_id: TENANT_DEV, name: "Stream A", stream_name: "Stream A", code: "A" },
    { stream_id: "str-dev-b", tenant_id: TENANT_DEV, name: "Stream B", stream_name: "Stream B", code: "B" },
  ],
  classGroups: [
    {
      class_group_id: "cg-5e",
      tenant_id: TENANT_DEMO,
      academic_year_id: "ay-2026",
      grade_id: "g-5",
      grade_label: "Grade 5",
      stream_id: "str-east",
      stream_name: "East",
      label: "Grade 5 East",
      class_label: "Grade 5 East",
      class_teacher_id: "mem-teacher-1",
      learner_count: 2,
    },
    {
      class_group_id: "cg-5w",
      tenant_id: TENANT_DEMO,
      academic_year_id: "ay-2026",
      grade_id: "g-5",
      grade_label: "Grade 5",
      stream_id: "str-west",
      stream_name: "West",
      label: "Grade 5 West",
      class_label: "Grade 5 West",
      class_teacher_id: "mem-staff-2",
      learner_count: 1,
    },
    {
      class_group_id: "cg-4e",
      tenant_id: TENANT_DEMO,
      academic_year_id: "ay-2026",
      grade_id: "g-4",
      grade_label: "Grade 4",
      stream_id: "str-east",
      stream_name: "East",
      label: "Grade 4 East",
      class_label: "Grade 4 East",
      class_teacher_id: "mem-teacher-1",
      learner_count: 1,
    },
    {
      class_group_id: "cg-6n",
      tenant_id: TENANT_DEMO,
      academic_year_id: "ay-2026",
      grade_id: "g-6",
      grade_label: "Grade 6",
      stream_id: "str-north",
      stream_name: "North",
      label: "Grade 6 North",
      class_label: "Grade 6 North",
      class_teacher_id: "mem-staff-2",
      learner_count: 1,
    },
  ],
  teachingAssignments: [
    {
      assignment_id: "ta-1",
      tenant_id: TENANT_DEMO,
      staff_membership_id: "mem-teacher-1",
      teacher_name: "Daniel Kiprop",
      class_group_id: "cg-5e",
      class_label: "Grade 5 East",
      learning_area_id: "la-mat",
      learning_area_name: "Mathematics",
    },
    {
      assignment_id: "ta-2",
      tenant_id: TENANT_DEMO,
      staff_membership_id: "mem-teacher-1",
      teacher_name: "Daniel Kiprop",
      class_group_id: "cg-5e",
      class_label: "Grade 5 East",
      learning_area_id: "la-sci",
      learning_area_name: "Science & Technology",
    },
  ],
  staff: [
    {
      membership_id: "mem-admin-1",
      user_id: "u-admin-1",
      email: "admin@demo.test",
      phone_number: "254700000001",
      first_name: "Wanjiru",
      last_name: "Kamau",
      role: "HEAD",
      status: "ACTIVE",
      employment_status: "TSC",
      tsc_number: "TSC-482910",
      national_id: "24901122",
      subjects: ["English", "Social Studies"],
      employment_date: "2020-01-10",
      lessons_per_week: 12,
      lesson_cap: 28,
    },
    {
      membership_id: "mem-teacher-1",
      user_id: "u-teacher-1",
      email: "teacher@skulapp.test",
      phone_number: "254700000002",
      first_name: "Daniel",
      last_name: "Kiprop",
      role: "TEACHER",
      status: "ACTIVE",
      employment_status: "TSC",
      tsc_number: "TSC-551029",
      national_id: "31204455",
      subjects: ["Mathematics", "Science & Technology"],
      employment_date: "2022-05-01",
      lessons_per_week: 26,
      lesson_cap: 28,
    },
    {
      membership_id: "mem-staff-2",
      user_id: "u-bursar-1",
      email: "bursar@demo.test",
      phone_number: "254700000004",
      first_name: "Samuel",
      last_name: "Njoroge",
      role: "BURSAR",
      status: "ACTIVE",
      employment_status: "BOM",
      tsc_number: null,
      national_id: "29883311",
      subjects: [],
      employment_date: "2023-02-15",
      lessons_per_week: 0,
      lesson_cap: 28,
    },
  ],
  timetable: [
    {
      slot_id: "tt-1",
      staff_membership_id: "mem-teacher-1",
      teacher_name: "Daniel Kiprop",
      class_group_id: "cg-5e",
      class_label: "Grade 5 East",
      subject_id: "Mathematics",
      day_of_week: 1,
      period_number: 1,
      room: "Room 5E",
    },
    {
      slot_id: "tt-2",
      staff_membership_id: "mem-teacher-1",
      teacher_name: "Daniel Kiprop",
      class_group_id: "cg-5e",
      class_label: "Grade 5 East",
      subject_id: "Science & Technology",
      day_of_week: 1,
      period_number: 3,
      room: "Lab 1",
    },
  ],
  substitutions: [] as any[],
  guardians: [
    {
      guardian_id: "g-1",
      tenant_id: TENANT_DEMO,
      first_name: "Grace",
      last_name: "Wanjiku",
      full_name: "Grace Wanjiku",
      phone_number: "254700000003",
      email: "parent@demo.test",
      relationship: "MOTHER",
      national_id: "28114422",
    },
    {
      guardian_id: "g-2",
      tenant_id: TENANT_DEMO,
      first_name: "Peter",
      last_name: "Otieno",
      full_name: "Peter Otieno",
      phone_number: "254711223344",
      email: "peter.otieno@demo.test",
      relationship: "FATHER",
      national_id: "26445511",
    },
  ],
  learners: [
    {
      learner_id: "lrn-1",
      tenant_id: TENANT_DEMO,
      admission_number: "DEMO-001",
      upi_nemis_number: "NEMIS-KE-88412",
      kemis_upi: "KEMIS-88412",
      first_name: "Amina",
      last_name: "Wanjiku",
      date_of_birth: "2015-04-12",
      gender: "F",
      status: "ACTIVE",
      admitted_on: "2022-01-10",
      class_group_id: "cg-5e",
      grade_label: "Grade 5",
      stream_name: "East",
      guardian_phone: "254700000003",
      residence_type: "DAY_SCHOLAR_WITH_LUNCH",
    },
    {
      learner_id: "lrn-2",
      tenant_id: TENANT_DEMO,
      admission_number: "DEMO-002",
      upi_nemis_number: "NEMIS-KE-88419",
      kemis_upi: "KEMIS-88419",
      first_name: "Brian",
      last_name: "Otieno",
      date_of_birth: "2015-08-21",
      gender: "M",
      status: "ACTIVE",
      admitted_on: "2022-01-11",
      class_group_id: "cg-5e",
      grade_label: "Grade 5",
      stream_name: "East",
      guardian_phone: "254711223344",
      residence_type: "DAY_SCHOLAR_WITH_LUNCH",
    },
    {
      learner_id: "lrn-3",
      tenant_id: TENANT_DEMO,
      admission_number: "DEMO-003",
      upi_nemis_number: "NEMIS-KE-88425",
      kemis_upi: "KEMIS-88425",
      first_name: "Faith",
      last_name: "Chebet",
      date_of_birth: "2015-02-04",
      gender: "F",
      status: "ACTIVE",
      admitted_on: "2022-01-12",
      class_group_id: "cg-5w",
      grade_label: "Grade 5",
      stream_name: "West",
      guardian_phone: "254722334455",
      residence_type: "BOARDER_FULL",
    },
    {
      learner_id: "lrn-4",
      tenant_id: TENANT_DEMO,
      admission_number: "DEMO-004",
      upi_nemis_number: "NEMIS-KE-91003",
      kemis_upi: "KEMIS-91003",
      first_name: "Hassan",
      last_name: "Mohamed",
      date_of_birth: "2016-06-15",
      gender: "M",
      status: "ACTIVE",
      admitted_on: "2023-01-09",
      class_group_id: "cg-4e",
      grade_label: "Grade 4",
      stream_name: "East",
      guardian_phone: "254733445566",
      residence_type: "DAY_SCHOLAR_NO_LUNCH",
    },
    {
      learner_id: "lrn-5",
      tenant_id: TENANT_DEMO,
      admission_number: "DEMO-005",
      upi_nemis_number: "NEMIS-KE-77210",
      kemis_upi: "KEMIS-77210",
      first_name: "Kevin",
      last_name: "Mwangi",
      date_of_birth: "2014-11-30",
      gender: "M",
      status: "ACTIVE",
      admitted_on: "2021-01-14",
      class_group_id: "cg-6n",
      grade_label: "Grade 6",
      stream_name: "North",
      guardian_phone: "254744556677",
      residence_type: "BOARDER_FULL",
    },
  ],
  feeCategories: [
    {
      category_id: "fc-tuition",
      code: "TUITION",
      name: "Tuition Fee",
      description: "Core CBC academic instruction",
      is_tuition: true,
      is_optional: false,
      requires_consent: false,
      is_active: true,
      created_at: "2026-01-05T08:00:00Z",
      updated_at: "2026-01-05T08:00:00Z",
    },
    {
      category_id: "fc-lunch",
      code: "LUNCH",
      name: "School Feeding / Lunch",
      description: "Daily hot lunch programme",
      is_tuition: false,
      is_optional: true,
      requires_consent: true,
      is_active: true,
      created_at: "2026-01-05T08:00:00Z",
      updated_at: "2026-01-05T08:00:00Z",
    },
    {
      category_id: "fc-transport",
      code: "TRANSPORT",
      name: "School Bus Transport",
      description: "Morning and evening bus shuttle",
      is_tuition: false,
      is_optional: true,
      requires_consent: true,
      is_active: true,
      created_at: "2026-01-05T08:00:00Z",
      updated_at: "2026-01-05T08:00:00Z",
    },
    {
      category_id: "fc-exam",
      code: "EXAM_FEE",
      name: "Assessment & KNEC Materials",
      description: "Printed CBC assessment rubrics and portfolios",
      is_tuition: false,
      is_optional: false,
      requires_consent: false,
      is_active: true,
      created_at: "2026-01-05T08:00:00Z",
      updated_at: "2026-01-05T08:00:00Z",
    },
  ],
  feeStructures: [
    {
      structure_id: "fs-1",
      tenant_id: TENANT_DEMO,
      academic_year_id: "ay-2026",
      grade_id: "g-5",
      category_id: "fc-tuition",
      category_code: "TUITION",
      category_name: "Tuition Fee",
      amount_per_term: "18500.00",
      amount_per_year: "55500.00",
      currency: "KES",
      is_mandatory: true,
      payment_frequency: "PER_TERM",
      due_day: 15,
      created_at: "2026-01-05T08:00:00Z",
      updated_at: "2026-01-05T08:00:00Z",
    },
    {
      structure_id: "fs-2",
      tenant_id: TENANT_DEMO,
      academic_year_id: "ay-2026",
      grade_id: "g-5",
      category_id: "fc-lunch",
      category_code: "LUNCH",
      category_name: "School Feeding / Lunch",
      amount_per_term: "6500.00",
      amount_per_year: "19500.00",
      currency: "KES",
      is_mandatory: false,
      payment_frequency: "PER_TERM",
      due_day: 15,
      created_at: "2026-01-05T08:00:00Z",
      updated_at: "2026-01-05T08:00:00Z",
    },
  ],
  invoices: [
    {
      invoice_id: "inv-1",
      tenant_id: TENANT_DEMO,
      invoice_number: "INV-2026-0001",
      learner_id: "lrn-1",
      academic_year_id: "ay-2026",
      term_id: "term-1-2026",
      status: "PARTIALLY_PAID",
      currency: "KES",
      total_amount: 25000,
      amount_paid: 15000,
      amount_outstanding: 10000,
      issue_date: "2026-01-08",
      due_date: "2026-01-31",
      created_at: "2026-01-08T08:00:00Z",
      updated_at: "2026-01-18T10:00:00Z",
    },
    {
      invoice_id: "inv-2",
      tenant_id: TENANT_DEMO,
      invoice_number: "INV-2026-0002",
      learner_id: "lrn-2",
      academic_year_id: "ay-2026",
      term_id: "term-1-2026",
      status: "PAID",
      currency: "KES",
      total_amount: 25000,
      amount_paid: 25000,
      amount_outstanding: 0,
      issue_date: "2026-01-08",
      due_date: "2026-01-31",
      paid_at: "2026-01-12T09:15:00Z",
      created_at: "2026-01-08T08:00:00Z",
      updated_at: "2026-01-12T09:15:00Z",
    },
    {
      invoice_id: "inv-3",
      tenant_id: TENANT_DEMO,
      invoice_number: "INV-2026-0003",
      learner_id: "lrn-3",
      academic_year_id: "ay-2026",
      term_id: "term-1-2026",
      status: "ISSUED",
      currency: "KES",
      total_amount: 32000,
      amount_paid: 0,
      amount_outstanding: 32000,
      issue_date: "2026-01-08",
      due_date: "2026-01-31",
      created_at: "2026-01-08T08:00:00Z",
      updated_at: "2026-01-08T08:00:00Z",
    },
    {
      invoice_id: "inv-4",
      tenant_id: TENANT_DEMO,
      invoice_number: "INV-2026-0004",
      learner_id: "lrn-5",
      academic_year_id: "ay-2026",
      term_id: "term-1-2026",
      status: "PARTIALLY_PAID",
      currency: "KES",
      total_amount: 32000,
      amount_paid: 28000,
      amount_outstanding: 4000,
      issue_date: "2026-01-08",
      due_date: "2026-01-31",
      created_at: "2026-01-08T08:00:00Z",
      updated_at: "2026-01-20T14:20:00Z",
    },
  ],
  invoiceLines: [
    {
      line_id: "il-1",
      tenant_id: TENANT_DEMO,
      invoice_id: "inv-1",
      category_id: "fc-tuition",
      category_code: "TUITION",
      description: "Term 1 Tuition Fee",
      quantity: 1,
      unit_amount: 18500,
      line_amount: 18500,
      created_at: "2026-01-08T08:00:00Z",
      updated_at: "2026-01-08T08:00:00Z",
    },
    {
      line_id: "il-2",
      tenant_id: TENANT_DEMO,
      invoice_id: "inv-1",
      category_id: "fc-lunch",
      category_code: "LUNCH",
      description: "Term 1 School Lunch Programme",
      quantity: 1,
      unit_amount: 6500,
      line_amount: 6500,
      created_at: "2026-01-08T08:00:00Z",
      updated_at: "2026-01-08T08:00:00Z",
    },
  ],
  payments: [
    {
      payment_id: "pay-1",
      tenant_id: TENANT_DEMO,
      payment_reference: "RCP-2026-0001",
      learner_id: "lrn-1",
      source: "M-PESA",
      channel_id: "ch-1",
      amount: 15000,
      currency: "KES",
      status: "COMPLETED",
      mpesa_trans_id: "UB48KLP91M",
      received_at: "2026-01-18T10:00:00Z",
      created_at: "2026-01-18T10:00:00Z",
      updated_at: "2026-01-18T10:00:00Z",
    },
    {
      payment_id: "pay-2",
      tenant_id: TENANT_DEMO,
      payment_reference: "RCP-2026-0002",
      learner_id: "lrn-2",
      source: "BANK",
      amount: 25000,
      currency: "KES",
      status: "COMPLETED",
      received_at: "2026-01-12T09:15:00Z",
      created_at: "2026-01-12T09:15:00Z",
      updated_at: "2026-01-12T09:15:00Z",
    },
    {
      payment_id: "pay-3",
      tenant_id: TENANT_DEMO,
      payment_reference: "RCP-2026-0003",
      learner_id: "lrn-5",
      source: "M-PESA",
      channel_id: "ch-1",
      amount: 28000,
      currency: "KES",
      status: "COMPLETED",
      mpesa_trans_id: "UB51MQR02X",
      received_at: "2026-01-20T14:20:00Z",
      created_at: "2026-01-20T14:20:00Z",
      updated_at: "2026-01-20T14:20:00Z",
    },
  ],
  mpesaEvents: [
    {
      event_id: "mev-1",
      trans_id: "UB48KLP91M",
      trans_time: "2026-01-18T10:00:00Z",
      amount: 15000,
      bill_ref: "DEMO-001",
      msisdn_masked: "254700***003",
      status: "ALLOCATED",
    },
    {
      event_id: "mev-2",
      trans_id: "UB51MQR02X",
      trans_time: "2026-01-20T14:20:00Z",
      amount: 28000,
      bill_ref: "DEMO-005",
      msisdn_masked: "254744***677",
      status: "ALLOCATED",
    },
    {
      event_id: "mev-3",
      trans_id: "UB63ZTY88K",
      trans_time: "2026-02-02T08:42:00Z",
      amount: 10000,
      bill_ref: "AMINA W",
      msisdn_masked: "254700***003",
      status: "SUSPENSE",
    },
  ],
  mpesaTransactions: [
    {
      trans_id: "mtx-1",
      tenant_id: TENANT_DEMO,
      channel_id: "ch-1",
      external_trans_id: "UB48KLP91M",
      shortcode: "522522",
      channel_type: "PAYBILL",
      bill_ref: "DEMO-001",
      msisdn_masked: "254700***003",
      amount: 15000,
      currency: "KES",
      status: "MATCHED",
      transaction_date: "2026-01-18T10:00:00Z",
      tenant_resolved: true,
      created_at: "2026-01-18T10:00:00Z",
      updated_at: "2026-01-18T10:00:00Z",
    },
    {
      trans_id: "mtx-2",
      tenant_id: TENANT_DEMO,
      channel_id: "ch-1",
      external_trans_id: "UB63ZTY88K",
      shortcode: "522522",
      channel_type: "PAYBILL",
      bill_ref: "AMINA W",
      msisdn_masked: "254700***003",
      amount: 10000,
      currency: "KES",
      status: "UNMATCHED",
      transaction_date: "2026-02-02T08:42:00Z",
      tenant_resolved: true,
      created_at: "2026-02-02T08:42:00Z",
      updated_at: "2026-02-02T08:42:00Z",
    },
  ],
  holdingTank: [
    {
      id: "ht-1",
      tenant_id: TENANT_DEMO,
      msisdn: "254700000003",
      amount: 10000,
      reference: "AMINA W",
      status: "PENDING",
      allocated_to: null,
      allocated_at: null,
      created_at: "2026-02-02T08:42:00Z",
    },
  ],
  stkRequests: [
    {
      stk_id: "stk-1",
      tenant_id: TENANT_DEMO,
      channel_id: "ch-1",
      checkout_request_id: "ws_CO_010220261000",
      merchant_request_id: "29115-34620561-1",
      phone_number: "254700000003",
      amount: 10000,
      currency: "KES",
      account_reference: "DEMO-001",
      transaction_desc: "School Fees Term 1",
      status: "SUCCESS",
      callback_received_at: "2026-01-18T10:00:00Z",
      created_at: "2026-01-18T09:59:30Z",
      updated_at: "2026-01-18T10:00:00Z",
    },
  ],
  credits: [] as any[],
  adjustments: [] as any[],
  refunds: [] as any[],
  receiptSequences: [
    {
      sequence_id: "seq-1",
      tenant_id: TENANT_DEMO,
      prefix: "RCP-2026-",
      last_number: 3,
      reset_frequency: "YEARLY",
      current_period: "2026",
      created_at: "2026-01-05T08:00:00Z",
      updated_at: "2026-01-20T14:20:00Z",
    },
  ],
  capitationReceipts: [
    {
      receipt_id: "cap-1",
      tenant_id: TENANT_DEMO,
      receipt_number: "MOE-CAP-2026-T1",
      capitation_period: "2026-T1",
      learner_count: 142,
      amount_per_learner: 1420,
      total_amount: 201640,
      currency: "KES",
      received_at: "2026-01-25T11:00:00Z",
      reference: "MOE/FPE/2026/0192",
      status: "CONFIRMED",
      created_at: "2026-01-25T11:00:00Z",
      updated_at: "2026-01-25T11:00:00Z",
    },
  ],
  reconciliationRuns: [
    {
      run_id: "rec-1",
      tenant_id: TENANT_DEMO,
      run_date: "2026-02-02",
      period_start: "2026-01-01",
      period_end: "2026-02-02",
      total_expected: 114000,
      total_received: 68000,
      total_outstanding: 46000,
      unmatched_transactions: 1,
      status: "COMPLETED",
      exception_count: 1,
      completed_at: "2026-02-02T09:00:00Z",
      created_at: "2026-02-02T09:00:00Z",
      updated_at: "2026-02-02T09:00:00Z",
    },
  ],
  curriculumVersions: [
    {
      version_id: "cv-kicd-2026",
      version_label: "KICD CBC Rationalised 2024/2026",
      description: "Official KICD rationalised competency-based curriculum framework",
      is_published: true,
      effective_from: "2024-01-01",
      created_at: "2025-12-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    },
  ],
  learningAreas: [
    {
      area_id: "la-mat",
      version_id: "cv-kicd-2026",
      code: "MAT",
      name: "Mathematics",
      description: "Numbers, Measurement, Geometry, Data Handling",
      grade_band: "UPPER_PRIMARY",
      sort_order: 1,
      created_at: "2025-12-01T00:00:00Z",
      updated_at: "2025-12-01T00:00:00Z",
    },
    {
      area_id: "la-eng",
      version_id: "cv-kicd-2026",
      code: "ENG",
      name: "English",
      description: "Listening & Speaking, Reading, Grammar, Writing",
      grade_band: "UPPER_PRIMARY",
      sort_order: 2,
      created_at: "2025-12-01T00:00:00Z",
      updated_at: "2025-12-01T00:00:00Z",
    },
    {
      area_id: "la-kis",
      version_id: "cv-kicd-2026",
      code: "KIS",
      name: "Kiswahili",
      description: "Kusikiliza na Kuzungumza, Kusoma, Sarufi, Kuandika",
      grade_band: "UPPER_PRIMARY",
      sort_order: 3,
      created_at: "2025-12-01T00:00:00Z",
      updated_at: "2025-12-01T00:00:00Z",
    },
    {
      area_id: "la-sci",
      version_id: "cv-kicd-2026",
      code: "SCI",
      name: "Science & Technology",
      description: "Living Things, Matter, Force & Energy",
      grade_band: "UPPER_PRIMARY",
      sort_order: 4,
      created_at: "2025-12-01T00:00:00Z",
      updated_at: "2025-12-01T00:00:00Z",
    },
  ],
  strands: [
    {
      strand_id: "st-mat-1",
      area_id: "la-mat",
      code: "1.0",
      name: "Numbers",
      sort_order: 1,
      created_at: "2025-12-01T00:00:00Z",
      updated_at: "2025-12-01T00:00:00Z",
    },
    {
      strand_id: "st-sci-1",
      area_id: "la-sci",
      code: "1.0",
      name: "Living Things & Their Environment",
      sort_order: 1,
      created_at: "2025-12-01T00:00:00Z",
      updated_at: "2025-12-01T00:00:00Z",
    },
  ],
  subStrands: [
    {
      sub_strand_id: "ss-mat-1-1",
      strand_id: "st-mat-1",
      code: "1.1",
      name: "Whole Numbers & Place Value",
      sort_order: 1,
      created_at: "2025-12-01T00:00:00Z",
      updated_at: "2025-12-01T00:00:00Z",
    },
    {
      sub_strand_id: "ss-mat-1-2",
      strand_id: "st-mat-1",
      code: "1.2",
      name: "Fractions & Decimals",
      sort_order: 2,
      created_at: "2025-12-01T00:00:00Z",
      updated_at: "2025-12-01T00:00:00Z",
    },
    {
      sub_strand_id: "ss-sci-1-1",
      strand_id: "st-sci-1",
      code: "1.1",
      name: "Classification of Plants",
      sort_order: 1,
      created_at: "2025-12-01T00:00:00Z",
      updated_at: "2025-12-01T00:00:00Z",
    },
  ],
  assessmentEvents: [
    {
      event_id: "ae-1",
      tenant_id: TENANT_DEMO,
      term_id: "term-1-2026",
      grade_id: "g-5",
      learning_area_id: "la-mat",
      assessment_type: "FORMATIVE",
      scoring_mode: "RUBRIC_8",
      assessment_window: "Mid-Term 1",
      status: "OPEN",
      max_score: 100,
      created_at: "2026-02-10T08:00:00Z",
      updated_at: "2026-02-10T08:00:00Z",
    },
    {
      event_id: "ae-2",
      tenant_id: TENANT_DEMO,
      term_id: "term-1-2026",
      grade_id: "g-5",
      learning_area_id: "la-sci",
      assessment_type: "FORMATIVE",
      scoring_mode: "RUBRIC_4",
      assessment_window: "Mid-Term 1",
      status: "OPEN",
      max_score: 100,
      created_at: "2026-02-10T08:00:00Z",
      updated_at: "2026-02-10T08:00:00Z",
    },
  ],
  assessmentResults: [
    {
      result_id: "ar-1",
      tenant_id: TENANT_DEMO,
      event_id: "ae-1",
      learner_id: "lrn-1",
      sub_strand_id: "ss-mat-1-1",
      level_code: "EE1",
      points: 8,
      raw_score: 92,
      max_score: 100,
      remarks: "Demonstrates strong mastery of place value up to hundreds of thousands.",
      version: 1,
      state: "SUBMITTED",
      server_ts: "2026-02-20T10:00:00Z",
    },
    {
      result_id: "ar-2",
      tenant_id: TENANT_DEMO,
      event_id: "ae-1",
      learner_id: "lrn-2",
      sub_strand_id: "ss-mat-1-1",
      level_code: "ME1",
      points: 6,
      raw_score: 76,
      max_score: 100,
      remarks: "Consistent accuracy in number operations.",
      version: 1,
      state: "SUBMITTED",
      server_ts: "2026-02-20T10:05:00Z",
    },
  ],
  gradingSettings: {
    scale_mode: "EIGHT_POINT",
    ee1_min: 90,
    ee2_min: 75,
    me1_min: 58,
    me2_min: 41,
    ae1_min: 31,
    ae2_min: 21,
    be1_min: 11,
    be2_min: 0,
  },
  attendanceRegisters: [
    {
      register_id: "reg-1",
      tenant_id: TENANT_DEMO,
      class_group_id: "cg-5e",
      grade_id: "g-5",
      stream_id: "str-east",
      academic_year_id: "ay-2026",
      term_id: "term-1-2026",
      register_date: new Date().toISOString().slice(0, 10),
      session_type: "MORNING",
      status: "OPEN",
      created_at: now(),
      updated_at: now(),
    },
  ],
  attendanceMarks: [
    {
      mark_id: "mk-1",
      tenant_id: TENANT_DEMO,
      register_id: "reg-1",
      learner_id: "lrn-1",
      status: "PRESENT",
      marked_at: now(),
      created_at: now(),
    },
    {
      mark_id: "mk-2",
      tenant_id: TENANT_DEMO,
      register_id: "reg-1",
      learner_id: "lrn-2",
      status: "PRESENT",
      marked_at: now(),
      created_at: now(),
    },
  ],
  gateDevices: [
    {
      device_id: "gd-1",
      device_name: "Main Gate Tablet",
      device_type: "RFID_NFC_KIOSK",
      location: "Main Pedestrian Gate",
      pairing_code: "GATE-4821",
      is_paired: true,
      last_seen_at: now(),
      status: "ONLINE",
    },
  ],
  gateTags: [
    {
      tag_id: "tag-1",
      tag_uid: "RFID-0001-AMINA",
      holder_type: "LEARNER",
      holder_id: "lrn-1",
      holder_name: "Amina Wanjiku (DEMO-001)",
      is_active: true,
      issued_at: "2026-01-10T08:00:00Z",
    },
  ],
  gateEvents: [
    {
      event_id: "ge-1",
      device_id: "gd-1",
      tag_id: "tag-1",
      holder_type: "LEARNER",
      holder_id: "lrn-1",
      holder_name: "Amina Wanjiku",
      event_type: "CHECK_IN",
      event_ts: now(),
      verified: true,
    },
  ],
  gatePolicy: {
    arrears_denial_enabled: false,
    require_photo_consent: false,
    offline_grace_minutes: 1440,
    notify_guardians: true,
  },
  reportTemplates: [
    {
      template_id: "rt-1",
      tenant_id: TENANT_DEMO,
      template_name: "KICD Upper Primary CBC Termly Report",
      template_type: "CBC_TERMLY",
      grade_band: "UPPER_PRIMARY",
      is_default: true,
      is_active: true,
      created_at: "2026-01-05T08:00:00Z",
      updated_at: "2026-01-05T08:00:00Z",
    },
  ],
  reportRuns: [
    {
      run_id: "rr-1",
      tenant_id: TENANT_DEMO,
      template_id: "rt-1",
      academic_year_id: "ay-2026",
      term_id: "term-1-2026",
      grade_id: "g-5",
      status: "COMPLETED",
      learner_count: 3,
      generated_count: 3,
      created_at: "2026-03-25T10:00:00Z",
      completed_at: "2026-03-25T10:01:00Z",
    },
  ],
  reportCards: [
    {
      card_id: "rc-1",
      tenant_id: TENANT_DEMO,
      run_id: "rr-1",
      learner_id: "lrn-1",
      learner_name: "Amina Wanjiku",
      card_number: "RC-2026-T1-001",
      academic_year_id: "ay-2026",
      term_id: "term-1-2026",
      grade_id: "g-5",
      overall_grade: "EE2",
      total_score: 86,
      max_score: 100,
      percentage: 86,
      position: 1,
      comment: "Amina shows exemplary curiosity and teamwork across STEM learning areas.",
      head_teacher_comment: "Keep up the commendable leadership and discipline.",
      status: "PUBLISHED",
      published_at: "2026-03-28T08:00:00Z",
      created_at: "2026-03-25T10:00:00Z",
      updated_at: "2026-03-28T08:00:00Z",
    },
  ],
  knecTools: [
    {
      tool_id: "kt-1",
      tool_code: "KPSEA-2026",
      name: "Kenya Primary School Education Assessment (Grade 6)",
      description: "KNEC SBA & Summative upload portal",
      grade_id: "g-6",
      assessment_year: 2026,
      is_active: true,
      created_at: "2026-01-10T08:00:00Z",
      updated_at: "2026-01-10T08:00:00Z",
    },
  ],
  commsTemplates: [
    {
      template_id: "ct-1",
      tenant_id: TENANT_DEMO,
      template_name: "Fee Balance Reminder",
      channel: "SMS",
      subject: null,
      body_text:
        "Dear Parent/Guardian, a balance of KES {{balance}} remains for {{learner_name}}. Paybill 522522, Account {{admission_no}}.",
      is_active: true,
      is_default: true,
      created_at: "2026-01-05T08:00:00Z",
      updated_at: "2026-01-05T08:00:00Z",
    },
  ],
  outboundMessages: [
    {
      message_id: "om-1",
      tenant_id: TENANT_DEMO,
      template_id: "ct-1",
      recipient_type: "GUARDIAN",
      recipient_id: "g-1",
      channel: "SMS",
      recipient_address: "254700000003",
      subject: "Term 1 Fee Reminder",
      body_text: "Dear Grace Wanjiku, thank you for your recent KES 15,000 payment for Amina Wanjiku.",
      status: "SENT",
      sent_at: "2026-01-18T10:05:00Z",
      created_at: "2026-01-18T10:05:00Z",
      updated_at: "2026-01-18T10:05:00Z",
    },
  ],
  broadcasts: [
    {
      broadcast_id: "bc-1",
      tenant_id: TENANT_DEMO,
      broadcast_name: "Mid-Term Break Notice",
      channel: "SMS",
      target_audience: "ALL_GUARDIANS",
      subject: "Term 1 Mid-Term Break",
      body_text: "Kilimani CBC Academy closes for mid-term break on Thursday 19 Feb and resumes Monday 23 Feb.",
      status: "SENT",
      sent_at: "2026-02-16T09:00:00Z",
      total_recipients: 142,
      sent_count: 140,
      failed_count: 2,
      created_at: "2026-02-16T08:45:00Z",
      updated_at: "2026-02-16T09:00:00Z",
    },
  ],
  consentNotices: [
    {
      notice_id: "cn-1",
      notice_code: "ODPC-PHOTO-2026",
      title: "Learner Photography & School Yearbook Consent",
      content_text:
        "Pursuant to Kenya Data Protection Act (2019), we request parental consent before publishing learner photographs in school newsletters.",
      version: 1,
      is_active: true,
      requires_renewal: true,
      renewal_period_days: 365,
      created_at: "2026-01-05T08:00:00Z",
      updated_at: "2026-01-05T08:00:00Z",
    },
  ],
  consentRecords: [
    {
      consent_id: "cr-1",
      tenant_id: TENANT_DEMO,
      user_id: "u-parent-1",
      notice_id: "cn-1",
      notice_version: 1,
      granted: true,
      granted_at: "2026-01-10T09:00:00Z",
      created_at: "2026-01-10T09:00:00Z",
      updated_at: "2026-01-10T09:00:00Z",
    },
  ],
  dsrRequests: [] as any[],
  breaches: [] as any[],
  retentionPolicies: [
    {
      policy_id: "rp-1",
      data_category: "LEARNER_ACADEMIC_RECORDS",
      retention_years: 7,
      legal_basis: "Ministry of Education & KNEC statutory retention",
      auto_archive: true,
      updated_at: "2026-01-05T08:00:00Z",
    },
  ],
  dpias: [
    {
      dpia_id: "dpia-1",
      title: "Gate RFID & Attendance Biometric Minimisation Review",
      risk_level: "LOW",
      status: "APPROVED",
      mitigation_summary: "RFID UIDs only; no raw biometric templates stored.",
      created_at: "2026-01-06T08:00:00Z",
    },
  ],
  plans: [
    {
      plan_id: "plan-starter",
      plan_code: "STARTER",
      name: "Starter School",
      description: "Up to 300 learners",
      price_termly: 22500,
      price_monthly: 7500,
      price_yearly: 75000,
      currency: "KES",
      max_learners: 300,
      max_staff: 30,
      features: JSON.stringify(["Attendance", "CBC Assessment", "M-Pesa Paybill"]),
      is_active: true,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    },
    {
      plan_id: "plan-standard",
      plan_code: "STANDARD",
      name: "Standard School",
      description: "Up to 800 learners, full CBC & M-Pesa suite",
      price_termly: 45000,
      price_monthly: 15000,
      price_yearly: 135000,
      currency: "KES",
      max_learners: 800,
      max_staff: 80,
      features: JSON.stringify(["Attendance", "CBC Assessment", "M-Pesa Paybill", "SMS Notices"]),
      is_active: true,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    },
    {
      plan_id: "plan-ent",
      plan_code: "ENTERPRISE",
      name: "Enterprise Academy",
      description: "Unlimited learners, Gate RFID, ODPC Compliance Pack",
      price_termly: 67500,
      price_monthly: 22500,
      price_yearly: 225000,
      currency: "KES",
      max_learners: 3000,
      max_staff: 250,
      features: JSON.stringify(["All Modules", "Gate Kiosk", "KNEC Export", "Priority SLA"]),
      is_active: true,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    },
  ],
  subscriptions: [
    {
      subscription_id: "sub-1",
      tenant_id: TENANT_DEMO,
      plan_id: "plan-ent",
      status: "ACTIVE",
      started_at: "2026-01-01T00:00:00Z",
      auto_renew: true,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    },
    {
      subscription_id: "sub-2",
      tenant_id: TENANT_DEV,
      plan_id: "plan-standard",
      status: "ACTIVE",
      started_at: "2026-01-12T00:00:00Z",
      auto_renew: true,
      created_at: "2026-01-12T00:00:00Z",
      updated_at: "2026-01-12T00:00:00Z",
    },
  ],
  sealedDocs: new Map<string, any>([
    [
      "SY-2026-001",
      {
        doc_id: "rc-1",
        tenant_id: TENANT_DEMO,
        doc_type: "CBC_REPORT_CARD",
        human_ref_code: "SY-2026-001",
        status: "SEALED",
        sealed_at: "2026-03-28T08:00:00Z",
      },
    ],
  ]),
  passwordAssistance: [] as any[],
  impersonations: [] as any[],
  auditLogs: [
    {
      log_id: "aud-1",
      tenant_id: TENANT_DEMO,
      user_id: "u-admin-1",
      action: "REPORT_RUN_PUBLISHED",
      resource_type: "REPORT_RUN",
      resource_id: "rr-1",
      ip_address: "102.215.32.14",
      accessed_at: "2026-03-28T08:00:00Z",
    },
  ],
  curriculumPins: new Map<string, { pin_id: string; tenant_id: string; version_id: string; grading_mode: string }>([
    [TENANT_DEMO, { pin_id: "pin-1", tenant_id: TENANT_DEMO, version_id: "cv-kicd-2026", grading_mode: "AUTO" }],
  ]),
  tenantSetups: new Map<string, any>([
    [
      TENANT_DEMO,
      {
        status: "HANDED_OFF",
        handed_off_at: "2026-01-05T11:30:00Z",
        steps: {
          profile: "done",
          calendar: "done",
          structure: "done",
          curriculum: "done",
          finance: "done",
          seeds: "done",
        },
        draft: {
          calendar: {
            year_label: "2026",
            start_date: "2026-01-06",
            end_date: "2026-10-30",
            set_current: true,
            terms: [
              { term_name: "Term 1 2026", start_date: "2026-01-06", end_date: "2026-04-03" },
              { term_name: "Term 2 2026", start_date: "2026-04-27", end_date: "2026-07-31" },
              { term_name: "Term 3 2026", start_date: "2026-08-24", end_date: "2026-10-30" },
            ],
          },
          structure: {
            streams: ["East", "West", "North"],
            class_groups: [
              { grade_id: "g-4", stream_name: "East" },
              { grade_id: "g-5", stream_name: "East" },
              { grade_id: "g-5", stream_name: "West" },
              { grade_id: "g-6", stream_name: "North" },
            ],
            curriculum_version_id: "cv-kicd-2026",
            grading_mode: "AUTO",
          },
          curriculum: {
            version_id: "cv-kicd-2026",
            grading_mode: "AUTO",
          },
          finance: {
            categories: [
              { name: "Tuition Fee", code: "TUITION", is_mandatory: true },
              { name: "School Feeding / Lunch", code: "LUNCH", is_mandatory: false },
              { name: "Assessment & KNEC Materials", code: "EXAM_FEE", is_mandatory: true },
            ],
            structures: [
              { grade_id: "g-4", category_code: "TUITION", amount: 18000 },
              { grade_id: "g-5", category_code: "TUITION", amount: 18500 },
              { grade_id: "g-6", category_code: "TUITION", amount: 19500 },
              { grade_id: "g-4", category_code: "LUNCH", amount: 6500 },
              { grade_id: "g-5", category_code: "LUNCH", amount: 6500 },
              { grade_id: "g-6", category_code: "LUNCH", amount: 6500 },
              { grade_id: "g-4", category_code: "EXAM_FEE", amount: 1500 },
              { grade_id: "g-5", category_code: "EXAM_FEE", amount: 1500 },
              { grade_id: "g-6", category_code: "EXAM_FEE", amount: 2000 },
            ],
            channels: [
              {
                channel_type: "PAYBILL",
                shortcode_or_account: "522522",
                label: "KCB Paybill — School Fees",
                is_default: true,
              },
            ],
          },
          seeds: {
            staff: [
              { first_name: "Daniel", last_name: "Kiprop", phone_number: "0700000002", email: "teacher@skulapp.test" },
            ],
            learners: [
              { first_name: "Amina", last_name: "Wanjiku", admission_number: "DEMO-001" },
            ],
          },
        },
        staff_access: [
          {
            user_id: "u-admin-1",
            name: "Wanjiru Kamau",
            role: "SCHOOL_ADMIN",
            phone_number: "254700000001",
            email: "admin@demo.test",
            invite_status: "CAN_SIGN_IN",
          },
          {
            user_id: "u-teacher-1",
            name: "Daniel Kiprop",
            role: "TEACHER",
            phone_number: "254700000002",
            email: "teacher@skulapp.test",
            invite_status: "CAN_SIGN_IN",
          },
        ],
      },
    ],
    [
      TENANT_DEV,
      {
        status: "IN_PROGRESS",
        handed_off_at: null,
        steps: {
          profile: "done",
          calendar: "done",
          structure: "pending",
          curriculum: "pending",
          finance: "pending",
          seeds: "pending",
        },
        draft: {
          calendar: {
            year_label: "2026",
            start_date: "2026-01-06",
            end_date: "2026-10-30",
            set_current: true,
            terms: [
              { term_name: "Term 1 2026", start_date: "2026-01-06", end_date: "2026-04-03" },
              { term_name: "Term 2 2026", start_date: "2026-04-27", end_date: "2026-07-31" },
              { term_name: "Term 3 2026", start_date: "2026-08-24", end_date: "2026-10-30" },
            ],
          },
          structure: {
            streams: ["Stream A", "Stream B"],
            class_groups: [],
            curriculum_version_id: "cv-kicd-2026",
            grading_mode: "AUTO",
          },
          curriculum: {
            version_id: "cv-kicd-2026",
            grading_mode: "AUTO",
          },
          finance: null,
          seeds: null,
        },
        staff_access: [
          {
            user_id: "u-admin-1",
            name: "Wanjiru Kamau",
            role: "SCHOOL_ADMIN",
            phone_number: "254700000001",
            email: "admin@demo.test",
            invite_status: "CAN_SIGN_IN",
          },
        ],
      },
    ],
  ]),
};

function getOrInitTenantSetup(tenantId: string) {
  if (!state.tenantSetups.has(tenantId)) {
    const school = state.schools.find((s) => s.tenant_id === tenantId);
    state.tenantSetups.set(tenantId, {
      status: "PENDING_SETUP",
      handed_off_at: null,
      steps: {
        profile: school?.school_name && school?.county ? "done" : "pending",
        calendar: "pending",
        structure: "pending",
        curriculum: "pending",
        finance: "pending",
        seeds: "pending",
      },
      draft: {
        calendar: null,
        structure: null,
        curriculum: { version_id: "cv-kicd-2026", grading_mode: "AUTO" },
        finance: null,
        seeds: null,
      },
      staff_access: [
        {
          user_id: `adm-${tenantId.slice(0, 6)}`,
          name: (school as any)?.admin_full_name || "School Admin",
          role: "SCHOOL_ADMIN",
          phone_number: (school as any)?.admin_phone || "",
          email: (school as any)?.admin_email || "",
          invite_status: "CAN_SIGN_IN",
        },
      ],
    });
  }
  return state.tenantSetups.get(tenantId);
}

function buildTenantReadiness(tenantId: string) {
  const setup = getOrInitTenantSetup(tenantId);
  const school = state.schools.find((s) => s.tenant_id === tenantId);
  const cal = setup.draft.calendar;
  const str = setup.draft.structure;
  const fin = setup.draft.finance;
  const cur = setup.draft.curriculum || state.curriculumPins.get(tenantId);
  const staffAccess: any[] = setup.staff_access || [];
  const hasAdmin = staffAccess.some((s) => s.role === "SCHOOL_ADMIN");
  const uninvitedStaff = staffAccess.filter((s) => s.invite_status === "NO_INVITE");
  const hasTerms = Array.isArray(cal?.terms) && cal.terms.length > 0;
  const hasGroups = Array.isArray(str?.class_groups) && str.class_groups.length > 0;
  const hasFees = Array.isArray(fin?.structures) && fin.structures.length > 0;
  const hasChannels = Array.isArray(fin?.channels) && fin.channels.length > 0;

  return {
    checks: [
      {
        code: "school_admin",
        status: hasAdmin ? "ok" : "block",
        message: hasAdmin
          ? `${staffAccess.find((s) => s.role === "SCHOOL_ADMIN")?.name || "School Admin"} active`
          : "No active school admin membership",
      },
      {
        code: "academic_year",
        status: cal?.year_label ? "ok" : "warn",
        message: cal?.year_label ? `Academic year ${cal.year_label} configured` : "Create an academic year",
      },
      {
        code: "current_year",
        status: cal?.set_current ? "ok" : "warn",
        message: cal?.set_current ? "Current academic year active" : "Mark the academic year as current",
      },
      {
        code: "terms",
        status: hasTerms ? "ok" : "warn",
        message: hasTerms ? `${cal.terms.length} term(s) configured` : "Add at least one term",
      },
      {
        code: "structure",
        status: hasGroups ? "ok" : "warn",
        message: hasGroups
          ? `${str.class_groups.length} class group(s) across ${(str.streams || []).length} stream(s)`
          : "Create class groups",
      },
      {
        code: "curriculum",
        status: cur?.version_id ? "ok" : "warn",
        message: cur?.version_id ? "KICD CBC curriculum pinned" : "Pin a CBC curriculum version",
      },
      {
        code: "finance",
        status: hasFees ? "ok" : "warn",
        message: hasFees
          ? `${fin.structures.length} fee line(s) across ${(fin.categories || []).length} category(s)`
          : "Create a fee structure",
      },
      {
        code: "payment_channels",
        status: hasChannels ? "ok" : "warn",
        message: hasChannels ? "M-PESA channel configured" : "Optional — school can add Paybill/Till later",
      },
      {
        code: "staff_signin",
        status: uninvitedStaff.length > 0 ? "block" : staffAccess.length > 0 ? "ok" : "warn",
        message:
          uninvitedStaff.length > 0
            ? `${uninvitedStaff.length} seeded staff member(s) still need an invite link`
            : `${staffAccess.length} staff member(s) ready to sign in`,
      },
    ],
    school_profile_complete: !!(school?.school_name && school?.county),
  };
}

function enrichMemberships(memberships: UserRecord["memberships"]) {
  return memberships.map((m) => {
    const school = state.schools.find((s) => s.tenant_id === m.tenant_id);
    const setup = state.tenantSetups.get(m.tenant_id);
    const years = state.academicYears.filter((y) => y.tenant_id === m.tenant_id);
    const activeYear = years.find((y) => y.is_current) ?? years[0] ?? null;
    const terms = state.terms.filter((t) => t.tenant_id === m.tenant_id);
    const activeTerm = terms.find((t) => t.is_current) ?? terms[0] ?? null;
    const classGroupCount = state.classGroups.filter((cg) => cg.tenant_id === m.tenant_id).length;
    const feeCount = state.feeStructures.filter((fs) => fs.tenant_id === m.tenant_id).length;
    return {
      ...m,
      school_name: school?.school_name ?? m.school_name,
      subdomain: school?.subdomain ?? m.subdomain,
      county: school?.county ?? null,
      school_type: school?.school_type ?? null,
      onboarding_status: setup?.status ?? school?.onboarding_status ?? "ACTIVE",
      learner_count: school?.learners ?? 0,
      active_year: activeYear?.year_label ?? setup?.draft?.calendar?.year_label ?? null,
      active_term: activeTerm
        ? {
            term_id: activeTerm.term_id,
            term_label: activeTerm.term_label,
            term_number: activeTerm.term_number,
            start_date: activeTerm.start_date,
            end_date: activeTerm.end_date,
            is_current: !!activeTerm.is_current,
          }
        : null,
      class_group_count: classGroupCount,
      fee_structure_count: feeCount,
      curriculum_pinned: state.curriculumPins.has(m.tenant_id),
    };
  });
}

function findUser(identifier: string): UserRecord | undefined {
  const q = identifier.trim().toLowerCase();
  if (!q) return undefined;
  return USERS.find(
    (u) =>
      u.email.toLowerCase() === q ||
      u.phone_number.toLowerCase() === q ||
      u.username.toLowerCase() === q ||
      u.memberships.some((m) => m.subdomain.toLowerCase() === q),
  );
}

function setSessionCookies(req: Request, res: Response, s: Session) {
  const isHttps = req.secure || req.headers["x-forwarded-proto"] === "https";
  const opts = {
    httpOnly: true,
    sameSite: (isHttps ? "none" : "lax") as "none" | "lax",
    secure: isHttps,
    path: "/",
    maxAge: 7 * 24 * 60 * 60 * 1000,
  };
  res.cookie("access_token", s.access_token, opts);
  res.cookie("refresh_token", s.refresh_token, opts);
  res.cookie("csrf_token", "csrf-demo-token", {
    httpOnly: false,
    sameSite: opts.sameSite,
    secure: opts.secure,
    path: "/",
    maxAge: opts.maxAge,
  });
}

function getSessionFromReq(req: Request): Session | null {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith("Bearer ")) {
    const token = auth.slice(7).trim();
    if (sessionsByToken.has(token)) return sessionsByToken.get(token)!;
  }
  const cookieTok = req.cookies?.access_token;
  if (cookieTok && sessionsByToken.has(cookieTok)) {
    return sessionsByToken.get(cookieTok)!;
  }
  return null;
}

function requireAuth(req: Request, res: Response, next: NextFunction) {
  const s = getSessionFromReq(req);
  if (!s) {
    return res.status(401).json({ code: "UNAUTHORIZED", message: "Authentication required" });
  }
  (req as any).session = s;
  next();
}

/**
 * The mock API keeps every record in memory and accepts any password for any
 * known account. It exists for local demos only, so it refuses to run when
 * NODE_ENV is production: a deployed environment must use the real API in
 * backend/cmd/api, which checks passwords against Postgres.
 *
 * There is no override flag on purpose. A flag could be set by mistake in a
 * deployment, and the failure would be silent.
 */
export function assertMockApiAllowed(env: string | undefined = process.env.NODE_ENV): void {
  if (env === "production") {
    throw new Error(
      "Refusing to start the mock API with NODE_ENV=production: server/mockApi.ts keeps data in memory and accepts any password. " +
        "Run the real API (backend/cmd/api) with DATABASE_URL and REDIS_URL instead, or set NODE_ENV=development to use demo data.",
    );
  }
}

export function createMockApiRouter() {
  assertMockApiAllowed();

  const router = express.Router();

  // Health & public sealed verification. /healthz and /health/ready are not
  // served here: they report the Go API's readiness, so a TCP socket that
  // happens to answer can never look like a working database.
  router.get("/health", (_req, res) => res.json({ status: "healthy", version: "demo-node" }));

  const handleSealedLookup = (req: Request, res: Response) => {
    const doc = state.sealedDocs.get(req.params.token);
    if (!doc) return res.status(404).json({ code: "NOT_FOUND", message: "Document not found" });
    if (doc.status === "REVOKED") return res.status(410).json(doc);
    return res.json(doc);
  };
  router.get("/v/:token", handleSealedLookup);

  const api = express.Router();
  api.get("/v/:token", handleSealedLookup);

  // --- Auth ---
  api.post("/auth/login", (req, res) => {
    const { identifier, email, password, tenant_code, subdomain } = req.body ?? {};
    const id = String(identifier || email || "").trim();
    if (!id || !password) {
      return res.status(400).json({
        code: "INVALID_INPUT",
        message: "Enter your email/username and password.",
      });
    }
    const user = findUser(id);
    if (!user) {
      return res.status(401).json({
        code: "INVALID_CREDENTIALS",
        message:
          "Invalid credentials. Try admin@demo.test, teacher@skulapp.test, parent@demo.test, or platform@demo.test.",
      });
    }
    const s = createSession(user, tenant_code || subdomain);
    setSessionCookies(req, res, s);
    return res.json({
      token_pair: { access_token: s.access_token, refresh_token: s.refresh_token },
      user_id: s.user_id,
      tenant_id: s.tenant_id,
      roles: s.roles,
    });
  });

  api.post("/auth/refresh", (req, res) => {
    const refTok = req.cookies?.refresh_token || req.body?.refresh_token;
    const existing = refTok ? sessionsByRefresh.get(refTok) : undefined;
    if (!existing) {
      return res.status(401).json({ code: "UNAUTHORIZED", message: "Session expired" });
    }
    const user = USERS.find((u) => u.user_id === existing.user_id) ?? USERS[0];
    const next = createSession(user, existing.tenant_id);
    setSessionCookies(req, res, next);
    return res.json({
      access_token: next.access_token,
      refresh_token: next.refresh_token,
      token_pair: { access_token: next.access_token, refresh_token: next.refresh_token },
    });
  });

  api.post("/auth/logout", (req, res) => {
    const s = getSessionFromReq(req);
    if (s) {
      sessionsByToken.delete(s.access_token);
      sessionsByRefresh.delete(s.refresh_token);
    }
    res.clearCookie("access_token");
    res.clearCookie("refresh_token");
    res.clearCookie("csrf_token");
    res.json({ success: true });
  });

  api.post("/auth/tenant/switch", requireAuth, (req, res) => {
    const s: Session = (req as any).session;
    const user = USERS.find((u) => u.user_id === s.user_id) ?? USERS[0];
    const next = createSession(user, req.body?.tenant_id);
    setSessionCookies(req, res, next);
    res.json({
      token_pair: { access_token: next.access_token, refresh_token: next.refresh_token },
      user_id: next.user_id,
      tenant_id: next.tenant_id,
      roles: next.roles,
    });
  });

  api.post("/auth/otp/request", (_req, res) => res.json({ sent: true, dev_code: "123456" }));
  api.post("/auth/otp/verify", (req, res) => {
    const user = findUser(req.body?.email || req.body?.phone || "admin@demo.test") ?? USERS[0];
    const s = createSession(user);
    setSessionCookies(req, res, s);
    res.json({
      token_pair: { access_token: s.access_token, refresh_token: s.refresh_token },
      user_id: s.user_id,
      tenant_id: s.tenant_id,
      roles: s.roles,
    });
  });
  api.post("/auth/password/reset/request", (_req, res) => res.json({ sent: true }));
  api.post("/auth/password/reset/confirm", (_req, res) => res.json({ reset: true }));
  api.post("/auth/password/reset/questions", (_req, res) =>
    res.json({
      questions: [
        { question_id: "q1", prompt: "What was the name of your first primary school?" },
        { question_id: "q2", prompt: "In what county were you born?" },
        { question_id: "q3", prompt: "What is your mother's middle name?" },
      ],
    }),
  );
  api.post("/auth/password/reset/answers", (_req, res) => res.json({ reset: true }));
  api.post("/auth/password/reset/assistance", (req, res) => {
    const item = {
      request_id: uid(),
      user_id: "u-admin-1",
      identifier: req.body?.identifier || "unknown@demo.test",
      email: req.body?.identifier || "",
      phone: "",
      tenant_id: TENANT_DEMO,
      school_name: "Kilimani CBC Academy",
      note: req.body?.note || "Unable to recall security answers",
      status: "PENDING",
      created_at: now(),
    };
    state.passwordAssistance.unshift(item);
    res.status(201).json(item);
  });
  api.post("/auth/password/reset/code", (_req, res) => res.json({ reset: true }));
  api.get("/auth/recovery/questions", (_req, res) =>
    res.json([
      { question_id: "q1", prompt: "What was the name of your first primary school?" },
      { question_id: "q2", prompt: "In what county were you born?" },
      { question_id: "q3", prompt: "What is your mother's middle name?" },
    ]),
  );
  api.post("/auth/parent/activate", (_req, res) => res.json({ activated: true }));
  api.post("/auth/invite/accept", (_req, res) => res.json({ accepted: true }));

  // --- Me ---
  api.get("/me", requireAuth, (req, res) => {
    const s: Session = (req as any).session;
    const user = USERS.find((u) => u.user_id === s.user_id) ?? USERS[0];
    res.json({
      user_id: user.user_id,
      email: user.email,
      phone_number: user.phone_number,
      first_name: user.first_name,
      last_name: user.last_name,
      tenant_id: s.tenant_id,
      roles: s.roles,
      locale: user.locale,
    });
  });

  api.patch("/me", requireAuth, (req, res) => {
    const s: Session = (req as any).session;
    const user = USERS.find((u) => u.user_id === s.user_id);
    if (user && req.body?.locale) user.locale = req.body.locale;
    res.json({ updated: true, ...req.body });
  });

  api.get("/me/memberships", requireAuth, (req, res) => {
    const s: Session = (req as any).session;
    const user = USERS.find((u) => u.user_id === s.user_id) ?? USERS[0];
    res.json(enrichMemberships(user.memberships));
  });

  api.get("/me/linked-learners", requireAuth, (_req, res) => {
    res.json([
      {
        learner_id: "lrn-1",
        admission_number: "DEMO-001",
        first_name: "Amina",
        last_name: "Wanjiku",
        grade_label: "Grade 5",
        stream_name: "East",
        guardian_phone: "254700000003",
        relationship: "Daughter",
      },
    ]);
  });

  api.get("/me/security-questions", requireAuth, (req, res) => {
    const s: Session = (req as any).session;
    const user = USERS.find((u) => u.user_id === s.user_id);
    const configured = (user?.security_questions.length ?? 0) >= 3;
    res.json({ configured, questions: user?.security_questions ?? [] });
  });

  api.put("/me/security-questions", requireAuth, (req, res) => {
    const s: Session = (req as any).session;
    const user = USERS.find((u) => u.user_id === s.user_id);
    if (user && Array.isArray(req.body?.questions)) {
      user.security_questions = req.body.questions;
    }
    res.json({ configured: true });
  });

  // --- School ---
  api.get("/school", requireAuth, (req, res) => {
    const s: Session = (req as any).session;
    const school = state.schools.find((sc) => sc.tenant_id === s.tenant_id) ?? state.schools[0];
    res.json(school);
  });
  api.patch("/school", requireAuth, (req, res) => {
    const s: Session = (req as any).session;
    const school = state.schools.find((sc) => sc.tenant_id === s.tenant_id) ?? state.schools[0];
    const body = { ...(req.body ?? {}) };
    if (typeof body.hosts_junior === "string") {
      body.hosts_junior = body.hosts_junior === "true";
    }
    Object.assign(school, body, { updated_at: now() });
    res.json(school);
  });
  api.get("/school/customizations", requireAuth, (req, res) => {
    const s: Session = (req as any).session;
    const tenantId = s.tenant_id || TENANT_DEMO;
    const existing = state.customizationsByTenant.get(tenantId) ?? state.customizationsByTenant.get(TENANT_DEMO);
    res.json(existing ?? {});
  });
  api.put("/school/customizations", requireAuth, (req, res) => {
    const s: Session = (req as any).session;
    const tenantId = s.tenant_id || TENANT_DEMO;
    const prev = state.customizationsByTenant.get(tenantId) ?? state.customizationsByTenant.get(TENANT_DEMO) ?? {};
    const next = {
      school_preferences: { ...(prev.school_preferences ?? {}), ...(req.body?.school_preferences ?? {}) },
      report_preferences: { ...(prev.report_preferences ?? {}), ...(req.body?.report_preferences ?? {}) },
      role_permissions: { ...(prev.role_permissions ?? {}), ...(req.body?.role_permissions ?? {}) },
      updated_at: now(),
    };
    state.customizationsByTenant.set(tenantId, next);
    res.json(next);
  });
  api.get("/school/integrations/channels", requireAuth, (_req, res) => res.json(state.paymentChannels));
  api.post("/school/integrations/channels", requireAuth, (req, res) => {
    const ch = { channel_id: uid(), tenant_id: TENANT_DEMO, created_at: now(), status: "ACTIVE", ...req.body };
    if (ch.is_default) {
      state.paymentChannels.forEach((c) => {
        c.is_default = false;
      });
    }
    state.paymentChannels.push(ch);
    res.status(201).json(ch);
  });
  api.patch("/school/integrations/channels/:id", requireAuth, (req, res) => {
    const ch = state.paymentChannels.find((c) => c.channel_id === req.params.id);
    if (!ch) return res.status(404).json({ message: "Channel not found" });
    if (req.body?.is_default) {
      state.paymentChannels.forEach((c) => {
        c.is_default = c.channel_id === ch.channel_id;
      });
    }
    Object.assign(ch, req.body);
    res.json(ch);
  });
  api.delete("/school/integrations/channels/:id", requireAuth, (req, res) => {
    state.paymentChannels = state.paymentChannels.filter((c) => c.channel_id !== req.params.id);
    res.json({ deleted: true });
  });
  api.get("/school/finance-settings", requireAuth, (_req, res) => res.json(state.financeSettings));
  api.put("/school/finance-settings", requireAuth, (req, res) => {
    Object.assign(state.financeSettings, req.body);
    res.json(state.financeSettings);
  });

  // --- Calendar ---
  api.get("/calendar/years", requireAuth, (req, res) => {
    const s: Session = (req as any).session;
    const rows = state.academicYears.filter((y) => y.tenant_id === s.tenant_id);
    res.json(rows.length > 0 ? rows : state.academicYears.filter((y) => y.tenant_id === TENANT_DEMO));
  });
  api.post("/calendar/years", requireAuth, (req, res) => {
    const s: Session = (req as any).session;
    const tenantId = s.tenant_id || TENANT_DEMO;
    if (req.body?.is_current) {
      state.academicYears.forEach((y) => {
        if (y.tenant_id === tenantId) y.is_current = false;
      });
    }
    const yr = { year_id: uid(), tenant_id: tenantId, ...req.body };
    state.academicYears.push(yr);
    res.status(201).json(yr);
  });
  api.patch("/calendar/years/:id/current", requireAuth, (req, res) => {
    const s: Session = (req as any).session;
    const tenantId = s.tenant_id || TENANT_DEMO;
    let found: any = null;
    state.academicYears.forEach((y) => {
      if (y.tenant_id === tenantId || y.year_id === req.params.id) {
        y.is_current = y.year_id === req.params.id;
        if (y.is_current) found = y;
      }
    });
    res.json(found ?? { updated: true });
  });
  api.get("/calendar/terms", requireAuth, (req, res) => {
    const s: Session = (req as any).session;
    const rows = state.terms.filter((t) => t.tenant_id === s.tenant_id);
    res.json(rows.length > 0 ? rows : state.terms.filter((t) => t.tenant_id === TENANT_DEMO));
  });
  api.post("/calendar/terms", requireAuth, (req, res) => {
    const s: Session = (req as any).session;
    const tenantId = s.tenant_id || TENANT_DEMO;
    if (req.body?.is_current) {
      state.terms.forEach((t) => {
        if (t.tenant_id === tenantId) t.is_current = false;
      });
    }
    const tm = { term_id: uid(), tenant_id: tenantId, ...req.body };
    state.terms.push(tm);
    res.status(201).json(tm);
  });
  api.patch("/calendar/terms/:id/current", requireAuth, (req, res) => {
    const s: Session = (req as any).session;
    const tenantId = s.tenant_id || TENANT_DEMO;
    let found: any = null;
    state.terms.forEach((t) => {
      if (t.tenant_id === tenantId || t.term_id === req.params.id) {
        t.is_current = t.term_id === req.params.id;
        if (t.is_current) found = t;
      }
    });
    res.json(found ?? { updated: true });
  });
  api.get("/calendar/exam-windows", requireAuth, (req, res) => {
    const s: Session = (req as any).session;
    const rows = state.examWindows.filter((w) => w.tenant_id === s.tenant_id);
    res.json(rows.length > 0 ? rows : state.examWindows);
  });
  api.post("/calendar/exam-windows", requireAuth, (req, res) => {
    const s: Session = (req as any).session;
    const ew = { window_id: uid(), tenant_id: s.tenant_id || TENANT_DEMO, ...req.body };
    state.examWindows.push(ew);
    res.status(201).json(ew);
  });

  // --- Staff & Load ---
  api.get("/staff", requireAuth, (_req, res) => res.json(state.staff));
  api.post("/staff", requireAuth, (req, res) => {
    const row = {
      membership_id: uid(),
      user_id: uid(),
      status: "ACTIVE",
      employment_status: "BOM",
      subjects: [],
      lessons_per_week: 0,
      lesson_cap: 28,
      ...req.body,
    };
    state.staff.push(row);
    res.status(201).json({ ...row, invite_token: `inv-${uid()}`, invite_url: "/invite/accept?token=demo" });
  });
  api.patch("/staff/:id", requireAuth, (req, res) => {
    const item = state.staff.find((st) => st.membership_id === req.params.id);
    if (!item) return res.status(404).json({ message: "Not found" });
    Object.assign(item, req.body);
    res.json(item);
  });
  api.delete("/staff/:id", requireAuth, (req, res) => {
    state.staff = state.staff.filter((st) => st.membership_id !== req.params.id);
    res.json({ deleted: true });
  });
  api.get("/staff/load", requireAuth, (_req, res) =>
    res.json(
      state.staff.map((st) => ({
        membership_id: st.membership_id,
        name: `${st.first_name ?? ""} ${st.last_name ?? ""}`.trim() || st.email,
        role: st.role,
        employment_status: st.employment_status ?? "TSC",
        tsc_number: st.tsc_number,
        subjects: st.subjects ?? [],
        lessons_per_week: st.lessons_per_week ?? 0,
        lesson_cap: st.lesson_cap ?? 28,
        overloaded: (st.lessons_per_week ?? 0) > (st.lesson_cap ?? 28),
        spare_lessons: Math.max(0, (st.lesson_cap ?? 28) - (st.lessons_per_week ?? 0)),
      })),
    ),
  );
  api.put("/staff/:id/employment", requireAuth, (req, res) => {
    const item = state.staff.find((st) => st.membership_id === req.params.id);
    if (item) Object.assign(item, req.body);
    res.json(item ?? { updated: true });
  });
  api.get("/staff/timetable", requireAuth, (_req, res) => res.json(state.timetable));
  api.post("/staff/timetable", requireAuth, (req, res) => {
    const slot = { slot_id: uid(), ...req.body };
    state.timetable.push(slot);
    res.status(201).json(slot);
  });
  api.delete("/staff/timetable/:id", requireAuth, (req, res) => {
    state.timetable = state.timetable.filter((t) => t.slot_id !== req.params.id);
    res.json({ deleted: true });
  });
  api.post("/staff/absences", requireAuth, (req, res) => {
    const slots = state.timetable.filter((t) => t.staff_membership_id === req.body?.staff_membership_id);
    res.json({
      absence_id: uid(),
      staff_membership_id: req.body?.staff_membership_id,
      teacher_name: "Daniel Kiprop",
      absence_date: req.body?.absence_date || now().slice(0, 10),
      reason: req.body?.reason || "Official Duty",
      day_of_week: 1,
      lessons_that_day: slots.length,
      cover_suggestions: slots.map((slot) => ({
        slot,
        candidates: state.staff
          .filter((st) => st.membership_id !== slot.staff_membership_id)
          .map((st) => ({
            membership_id: st.membership_id,
            name: `${st.first_name} ${st.last_name}`,
            role: st.role,
            employment_status: st.employment_status,
            subjects: st.subjects,
            lessons_per_week: st.lessons_per_week,
            qualified: true,
            free: true,
          })),
      })),
    });
  });
  api.get("/staff/substitutions", requireAuth, (_req, res) => res.json(state.substitutions));
  api.post("/staff/substitutions", requireAuth, (req, res) => {
    const sub = { substitution_id: uid(), status: "ASSIGNED", sms_sent: true, ...req.body };
    state.substitutions.unshift(sub);
    res.status(201).json(sub);
  });

  // --- Learners & Guardians ---
  api.get("/guardians", requireAuth, (_req, res) => res.json(state.guardians));
  api.post("/guardians", requireAuth, (req, res) => {
    const g = { guardian_id: uid(), tenant_id: TENANT_DEMO, ...req.body };
    state.guardians.push(g);
    res.status(201).json(g);
  });
  api.get("/learners", requireAuth, (_req, res) => res.json(state.learners));
  api.post("/learners", requireAuth, (req, res) => {
    const lrn = {
      learner_id: uid(),
      tenant_id: TENANT_DEMO,
      status: "ACTIVE",
      ...req.body,
    };
    state.learners.push(lrn);
    res.status(201).json(lrn);
  });
  api.get("/learners/:id", requireAuth, (req, res) => {
    const lrn = state.learners.find((l) => l.learner_id === req.params.id);
    if (!lrn) return res.status(404).json({ message: "Learner not found" });
    res.json(lrn);
  });
  api.patch("/learners/:id", requireAuth, (req, res) => {
    const lrn = state.learners.find((l) => l.learner_id === req.params.id);
    if (!lrn) return res.status(404).json({ message: "Learner not found" });
    Object.assign(lrn, req.body);
    res.json(lrn);
  });
  api.post("/learners/termination", requireAuth, (req, res) => {
    const ids: string[] = req.body?.learner_ids || [];
    state.learners.forEach((l) => {
      if (ids.includes(l.learner_id)) l.status = req.body?.status || "TRANSFERRED";
    });
    res.json({ updated: ids.length });
  });
  api.get("/learners/:id/guardians", requireAuth, (_req, res) => res.json([state.guardians[0]]));
  api.post("/learners/:id/guardians", requireAuth, (req, res) => res.status(201).json({ linked: true, ...req.body }));
  api.delete("/learners/:id/guardians/:gid", requireAuth, (_req, res) => res.json({ unlinked: true }));
  api.post("/imports/learners", requireAuth, (req, res) =>
    res.json({ dry_run: !!req.body?.dry_run, valid_rows: req.body?.rows?.length ?? 0, errors: [] }),
  );

  // --- Structure ---
  api.get("/structure/grades", requireAuth, (_req, res) => res.json(state.grades));
  api.get("/structure/streams", requireAuth, (req, res) => {
    const s: Session = (req as any).session;
    const rows = state.streams.filter((x) => x.tenant_id === s.tenant_id);
    res.json(rows.length > 0 ? rows : state.streams.filter((x) => x.tenant_id === TENANT_DEMO));
  });
  api.post("/structure/streams", requireAuth, (req, res) => {
    const sess: Session = (req as any).session;
    const s = { stream_id: uid(), tenant_id: sess.tenant_id || TENANT_DEMO, ...req.body };
    state.streams.push(s);
    res.status(201).json(s);
  });
  api.patch("/structure/streams/:id", requireAuth, (req, res) => {
    const s = state.streams.find((x) => x.stream_id === req.params.id);
    if (s) Object.assign(s, req.body);
    res.json(s ?? {});
  });
  api.delete("/structure/streams/:id", requireAuth, (req, res) => {
    state.streams = state.streams.filter((x) => x.stream_id !== req.params.id);
    res.json({ deleted: true });
  });
  api.get("/structure/class-groups", requireAuth, (req, res) => {
    const s: Session = (req as any).session;
    const rows = state.classGroups.filter((cg) => cg.tenant_id === s.tenant_id);
    res.json(rows.length > 0 ? rows : state.classGroups.filter((cg) => cg.tenant_id === TENANT_DEMO));
  });
  api.post("/structure/class-groups", requireAuth, (req, res) => {
    const s: Session = (req as any).session;
    const cg = { class_group_id: uid(), tenant_id: s.tenant_id || TENANT_DEMO, ...req.body };
    state.classGroups.push(cg);
    res.status(201).json(cg);
  });
  api.patch("/structure/class-groups/:id", requireAuth, (req, res) => {
    const cg = state.classGroups.find((x) => x.class_group_id === req.params.id);
    if (cg) Object.assign(cg, req.body);
    res.json(cg ?? {});
  });
  api.delete("/structure/class-groups/:id", requireAuth, (req, res) => {
    state.classGroups = state.classGroups.filter((x) => x.class_group_id !== req.params.id);
    res.json({ deleted: true });
  });
  api.post("/structure/class-groups/rollover", requireAuth, (_req, res) =>
    res.json({ preview: true, promoted_count: state.learners.length }),
  );
  api.get("/structure/teaching-assignments", requireAuth, (_req, res) => res.json(state.teachingAssignments));
  api.post("/structure/teaching-assignments", requireAuth, (req, res) => {
    const ta = { assignment_id: uid(), tenant_id: TENANT_DEMO, ...req.body };
    state.teachingAssignments.push(ta);
    res.status(201).json(ta);
  });
  api.delete("/structure/teaching-assignments/:id", requireAuth, (req, res) => {
    state.teachingAssignments = state.teachingAssignments.filter((x) => x.assignment_id !== req.params.id);
    res.json({ deleted: true });
  });

  // --- Curriculum & Assessment ---
  api.get("/curriculum/versions", requireAuth, (_req, res) => res.json(state.curriculumVersions));
  api.post("/curriculum/versions", requireAuth, (req, res) => {
    const ver = {
      version_id: `cv-${uid().slice(0, 8)}`,
      version_label: req.body?.version_label || "Custom CBC Revision",
      description: req.body?.description || "",
      is_published: Boolean(req.body?.is_published),
      effective_from: req.body?.effective_from || now().slice(0, 10),
      created_at: now(),
      updated_at: now(),
    };
    state.curriculumVersions.unshift(ver);
    res.status(201).json(ver);
  });
  api.patch("/platform/curriculum/versions/:id", requireAuth, (req, res) => {
    const ver = state.curriculumVersions.find((v) => v.version_id === req.params.id);
    if (!ver) return res.status(404).json({ message: "Curriculum version not found" });
    Object.assign(ver, req.body, { updated_at: now() });
    res.json(ver);
  });
  api.get("/curriculum/areas", requireAuth, (_req, res) => res.json(state.learningAreas));
  api.get("/curriculum/strands", requireAuth, (_req, res) => res.json(state.strands));
  api.get("/curriculum/sub-strands", requireAuth, (_req, res) => res.json(state.subStrands));
  api.get("/curriculum/pin", requireAuth, (req, res) => {
    const s: Session = (req as any).session;
    const pin = state.curriculumPins.get(s.tenant_id) ?? {
      pin_id: "pin-1",
      tenant_id: s.tenant_id || TENANT_DEMO,
      version_id: "cv-kicd-2026",
      grading_mode: "AUTO",
    };
    res.json(pin);
  });
  api.post("/curriculum/pin", requireAuth, (req, res) => {
    const s: Session = (req as any).session;
    const pin = {
      pin_id: `pin-${s.tenant_id.slice(0, 6)}`,
      tenant_id: s.tenant_id,
      version_id: req.body?.version_id || "cv-kicd-2026",
      grading_mode: req.body?.grading_mode || "AUTO",
    };
    state.curriculumPins.set(s.tenant_id, pin);
    res.json({ pinned: true, ...pin });
  });
  api.get("/curriculum/tenant-areas", requireAuth, (_req, res) => res.json([]));
  api.get("/assessment/events", requireAuth, (_req, res) => res.json(state.assessmentEvents));
  api.post("/assessment/events", requireAuth, (req, res) => {
    const ev = { event_id: uid(), tenant_id: TENANT_DEMO, status: "OPEN", created_at: now(), updated_at: now(), ...req.body };
    state.assessmentEvents.push(ev);
    res.status(201).json(ev);
  });
  api.get("/assessment/results", requireAuth, (_req, res) => res.json(state.assessmentResults));
  api.post("/assessment/results/batch", requireAuth, (req, res) => {
    const rows: any[] = Array.isArray(req.body?.results) ? req.body.results : [];
    rows.forEach((r) => {
      state.assessmentResults.push({
        result_id: uid(),
        tenant_id: TENANT_DEMO,
        version: 1,
        server_ts: now(),
        ...r,
      });
    });
    res.json({ saved: rows.length, failed: 0 });
  });
  api.post("/assessment/results/evidence", requireAuth, (req, res) => res.status(201).json({ id: uid(), ...req.body }));
  api.post("/assessment/learners/:id/remarks", requireAuth, (req, res) => res.status(201).json({ saved: true, ...req.body }));
  api.get("/grading/settings", requireAuth, (_req, res) => res.json(state.gradingSettings));
  api.patch("/grading/settings", requireAuth, (req, res) => {
    Object.assign(state.gradingSettings, req.body);
    res.json(state.gradingSettings);
  });

  // --- Finance ---
  api.get("/finance/dashboard", requireAuth, (_req, res) => {
    const collected = state.invoices.reduce((s, i) => s + Number(i.amount_paid), 0);
    const outstanding = state.invoices.reduce((s, i) => s + Number(i.amount_outstanding), 0);
    const total = collected + outstanding;
    res.json({
      collected,
      outstanding,
      invoice_count: state.invoices.length,
      unmatched_count: state.mpesaEvents.filter((e) => e.status === "SUSPENSE").length,
      collection_rate: total > 0 ? Math.round((collected * 100) / total) : 0,
      by_grade: [
        { grade_label: "Grade 5", total_amount: 82000, amount_paid: 40000, amount_outstanding: 42000 },
        { grade_label: "Grade 6", total_amount: 32000, amount_paid: 28000, amount_outstanding: 4000 },
      ],
    });
  });

  api.get("/finance/arrears", requireAuth, (_req, res) => {
    const list = state.invoices
      .filter((i) => Number(i.amount_outstanding) > 0)
      .map((i) => {
        const lrn = state.learners.find((l) => l.learner_id === i.learner_id);
        const amt = Number(i.amount_outstanding);
        const bucket = amt >= 50000 ? "90_PLUS" : amt >= 20000 ? "60_90" : amt >= 5000 ? "30_60" : "0_30";
        return {
          learner_id: i.learner_id,
          admission_number: lrn?.admission_number ?? "—",
          learner_name: lrn ? `${lrn.first_name} ${lrn.last_name}` : i.learner_id,
          grade_label: lrn?.grade_label ?? "Grade 5",
          stream_name: lrn?.stream_name ?? "East",
          outstanding: amt,
          invoice_count: 1,
          oldest_due_date: i.due_date || "2026-01-31",
          bucket,
        };
      });
    res.json({ learners: list });
  });
  api.post("/finance/arrears/reminders", requireAuth, (req, res) =>
    res.json({ sent: req.body?.learner_ids?.length ?? 0 }),
  );

  api.get("/finance/fee-categories", requireAuth, (_req, res) => res.json(state.feeCategories));
  api.get("/finance/fee-categories/templates", requireAuth, (_req, res) => res.json(state.feeCategories));
  api.post("/finance/fee-categories", requireAuth, (req, res) => {
    const fc = { category_id: uid(), is_active: true, created_at: now(), updated_at: now(), ...req.body };
    state.feeCategories.push(fc);
    res.status(201).json(fc);
  });
  api.patch("/finance/fee-categories/:id", requireAuth, (req, res) => {
    const fc = state.feeCategories.find((c) => c.category_id === req.params.id);
    if (fc) Object.assign(fc, req.body, { updated_at: now() });
    res.json(fc ?? {});
  });
  api.delete("/finance/fee-categories/:id", requireAuth, (req, res) => {
    state.feeCategories = state.feeCategories.filter((c) => c.category_id !== req.params.id);
    res.json({ deleted: true });
  });

  api.get("/finance/fee-structures", requireAuth, (req, res) => {
    const s: Session = (req as any).session;
    res.json(state.feeStructures.filter((fs) => fs.tenant_id === s.tenant_id));
  });
  api.post("/finance/fee-structures", requireAuth, (req, res) => {
    const s: Session = (req as any).session;
    const fsItem = { structure_id: uid(), tenant_id: s.tenant_id || TENANT_DEMO, created_at: now(), updated_at: now(), ...req.body };
    state.feeStructures.push(fsItem);
    res.status(201).json(fsItem);
  });

  api.get("/finance/invoices", requireAuth, (_req, res) => res.json(state.invoices));
  api.post("/finance/invoices", requireAuth, (req, res) => {
    const inv = {
      invoice_id: uid(),
      tenant_id: TENANT_DEMO,
      invoice_number: `INV-2026-${String(state.invoices.length + 1).padStart(4, "0")}`,
      status: "ISSUED",
      currency: "KES",
      total_amount: req.body?.total_amount ?? 0,
      amount_paid: 0,
      amount_outstanding: req.body?.total_amount ?? 0,
      created_at: now(),
      updated_at: now(),
      ...req.body,
    };
    state.invoices.unshift(inv);
    res.status(201).json(inv);
  });
  api.get("/finance/invoices/:id/lines", requireAuth, (req, res) =>
    res.json(state.invoiceLines.filter((l) => l.invoice_id === req.params.id)),
  );
  api.post("/finance/invoices/:id/lines", requireAuth, (req, res) => {
    const line = {
      line_id: uid(),
      tenant_id: TENANT_DEMO,
      invoice_id: req.params.id,
      created_at: now(),
      updated_at: now(),
      ...req.body,
    };
    state.invoiceLines.push(line);
    res.status(201).json(line);
  });

  api.get("/finance/payments", requireAuth, (_req, res) => res.json(state.payments));
  api.post("/finance/payments", requireAuth, (req, res) => {
    const amt = Number(req.body?.amount || 0);
    const pay = {
      payment_id: uid(),
      tenant_id: TENANT_DEMO,
      payment_reference: req.body?.payment_reference || `RCP-2026-${String(state.payments.length + 1).padStart(4, "0")}`,
      learner_id: req.body?.learner_id,
      source: req.body?.source || "CASH",
      amount: amt,
      currency: "KES",
      status: "COMPLETED",
      received_at: now(),
      created_at: now(),
      updated_at: now(),
    };
    state.payments.unshift(pay);
    const inv = state.invoices.find((i) => i.learner_id === pay.learner_id && Number(i.amount_outstanding) > 0);
    if (inv) {
      const applied = Math.min(amt, Number(inv.amount_outstanding));
      inv.amount_paid = Number(inv.amount_paid) + applied;
      inv.amount_outstanding = Number(inv.amount_outstanding) - applied;
      inv.status = inv.amount_outstanding === 0 ? "PAID" : "PARTIALLY_PAID";
    }
    res.status(201).json(pay);
  });

  api.get("/finance/mpesa/events", requireAuth, (_req, res) => {
    const total = state.mpesaEvents.length;
    const allocated = state.mpesaEvents.filter((e) => e.status === "ALLOCATED").length;
    const suspense = state.mpesaEvents.filter((e) => e.status === "SUSPENSE").length;
    res.json({
      events: state.mpesaEvents,
      stats: {
        total,
        allocated,
        suspense,
        failed: 0,
        sync_percent: total > 0 ? Math.round((allocated * 100) / total) : 100,
      },
    });
  });
  api.patch("/finance/mpesa/events/:id/resolve", requireAuth, (req, res) => {
    const ev = state.mpesaEvents.find((e) => e.event_id === req.params.id);
    if (!ev) return res.status(404).json({ message: "Event not found" });
    ev.status = "ALLOCATED";
    res.json({ allocated_amount: ev.amount, learner_id: req.body?.learner_id });
  });
  api.get("/finance/mpesa/transactions", requireAuth, (_req, res) => res.json(state.mpesaTransactions));
  api.get("/finance/mpesa/stk-requests", requireAuth, (_req, res) => res.json(state.stkRequests));
  api.post("/finance/mpesa/stk-requests", requireAuth, (req, res) => {
    const stk = {
      stk_id: uid(),
      tenant_id: TENANT_DEMO,
      channel_id: "ch-1",
      checkout_request_id: `ws_CO_${Date.now()}`,
      merchant_request_id: `MR-${Date.now()}`,
      phone_number: req.body?.phone_number || "254700000003",
      amount: Number(req.body?.amount || 0),
      currency: "KES",
      account_reference: req.body?.account_reference || "DEMO-001",
      status: "SUCCESS",
      created_at: now(),
      updated_at: now(),
    };
    state.stkRequests.unshift(stk);
    res.status(201).json(stk);
  });
  api.get("/finance/mpesa/stk-requests/:id", requireAuth, (req, res) => {
    const stk = state.stkRequests.find((s) => s.stk_id === req.params.id);
    res.json(stk ?? { stk_id: req.params.id, status: "SUCCESS" });
  });
  api.get("/finance/mpesa/channels", requireAuth, (_req, res) => res.json(state.paymentChannels));

  api.get("/finance/parent/invoices", requireAuth, (_req, res) =>
    res.json(state.invoices.filter((i) => i.learner_id === "lrn-1")),
  );
  api.get("/finance/parent/payments", requireAuth, (_req, res) =>
    res.json(state.payments.filter((p) => p.learner_id === "lrn-1")),
  );
  api.post("/finance/parent/mpesa/stk-requests", requireAuth, (req, res) => {
    const stk = {
      stk_id: uid(),
      tenant_id: TENANT_DEMO,
      channel_id: "ch-1",
      checkout_request_id: `ws_CO_${Date.now()}`,
      merchant_request_id: `MR-${Date.now()}`,
      phone_number: req.body?.phone_number || "254700000003",
      amount: Number(req.body?.amount || 0),
      currency: "KES",
      account_reference: "DEMO-001",
      status: "SUCCESS",
      created_at: now(),
      updated_at: now(),
    };
    state.stkRequests.unshift(stk);
    res.status(201).json(stk);
  });
  api.get("/finance/parent/mpesa/stk-requests/:id", requireAuth, (req, res) => {
    const stk = state.stkRequests.find((s) => s.stk_id === req.params.id);
    res.json(stk ?? { stk_id: req.params.id, status: "SUCCESS" });
  });

  api.get("/finance/credits", requireAuth, (_req, res) => res.json(state.credits));
  api.post("/finance/credits", requireAuth, (req, res) => {
    const c = { credit_id: uid(), tenant_id: TENANT_DEMO, currency: "KES", created_at: now(), updated_at: now(), ...req.body };
    state.credits.unshift(c);
    res.status(201).json(c);
  });
  api.get("/finance/adjustments", requireAuth, (_req, res) => res.json(state.adjustments));
  api.post("/finance/adjustments", requireAuth, (req, res) => {
    const a = { adjustment_id: uid(), tenant_id: TENANT_DEMO, created_at: now(), updated_at: now(), ...req.body };
    state.adjustments.unshift(a);
    res.status(201).json(a);
  });
  api.get("/finance/refunds", requireAuth, (_req, res) => res.json(state.refunds));
  api.post("/finance/refunds", requireAuth, (req, res) => {
    const r = { refund_id: uid(), tenant_id: TENANT_DEMO, currency: "KES", status: "COMPLETED", created_at: now(), updated_at: now(), ...req.body };
    state.refunds.unshift(r);
    res.status(201).json(r);
  });
  api.get("/finance/receipt-sequences", requireAuth, (_req, res) => res.json(state.receiptSequences));
  api.post("/finance/receipt-sequences", requireAuth, (req, res) => {
    const seq = { sequence_id: uid(), tenant_id: TENANT_DEMO, created_at: now(), updated_at: now(), ...req.body };
    state.receiptSequences.push(seq);
    res.status(201).json(seq);
  });
  api.patch("/finance/receipt-sequences/:id", requireAuth, (req, res) => {
    const seq = state.receiptSequences.find((s) => s.sequence_id === req.params.id);
    if (seq) Object.assign(seq, req.body, { updated_at: now() });
    res.json(seq ?? {});
  });
  api.get("/finance/capitation/receipts", requireAuth, (_req, res) => res.json(state.capitationReceipts));
  api.post("/finance/capitation/receipts", requireAuth, (req, res) => {
    const cap = { receipt_id: uid(), tenant_id: TENANT_DEMO, currency: "KES", status: "CONFIRMED", created_at: now(), updated_at: now(), ...req.body };
    state.capitationReceipts.unshift(cap);
    res.status(201).json(cap);
  });
  api.get("/finance/reconciliation/runs", requireAuth, (_req, res) => res.json(state.reconciliationRuns));
  api.post("/finance/reconciliation/transactions/:id/match", requireAuth, (req, res) => {
    const tx = state.mpesaTransactions.find((t) => t.trans_id === req.params.id);
    if (tx) tx.status = "MATCHED";
    res.json({ matched: true });
  });
  api.post("/finance/reconciliation/transactions/:id/flag-refund", requireAuth, (req, res) => {
    const tx = state.mpesaTransactions.find((t) => t.trans_id === req.params.id);
    if (tx) tx.status = "REFUND_FLAGGED";
    res.json({ flagged: true });
  });
  api.get("/finance/learners/:id/statement", requireAuth, (req, res) => {
    const lrn = state.learners.find((l) => l.learner_id === req.params.id) ?? state.learners[0];
    const invs = state.invoices.filter((i) => i.learner_id === lrn.learner_id);
    const pays = state.payments.filter((p) => p.learner_id === lrn.learner_id);
    const adjs = state.adjustments.filter((a) => a.learner_id === lrn.learner_id);
    const totalOutstanding = invs.reduce((sum, inv) => sum + Number(inv.amount_outstanding || 0), 0);
    res.json({
      learner_id: lrn.learner_id,
      learner_name: `${lrn.first_name} ${lrn.last_name}`.trim(),
      admission_number: lrn.admission_number,
      grade_label: lrn.grade_label,
      stream_name: lrn.stream_name,
      total_outstanding: totalOutstanding,
      learner: lrn,
      invoices: invs,
      payments: pays,
      adjustments: adjs,
    });
  });
  api.get("/finance/learners/:id/fee-options", requireAuth, (req, res) => res.json([]));
  api.post("/finance/learners/:id/fee-options", requireAuth, (req, res) => res.json({ saved: true, ...req.body }));

  // --- Holding Tank & Kitchen ---
  api.get("/holding-tank", requireAuth, (_req, res) => res.json(state.holdingTank));
  api.post("/holding-tank/:id/resolve", requireAuth, (req, res) => {
    const item = state.holdingTank.find((h) => h.id === req.params.id);
    if (item) {
      item.status = "ALLOCATED";
      item.allocated_to = req.body?.student_id ?? null;
      item.allocated_at = now();
    }
    res.json(item ?? { resolved: true });
  });

  api.get("/kitchen/burn-down", requireAuth, (req, res) => {
    const days = Number(req.query.days || 14);
    const alertDays = Number(req.query.alert_days || 7);
    res.json({
      window_days: days,
      alert_days: alertDays,
      generated_at: now(),
      alerts: 1,
      items: [
        {
          inventory_item_id: "ki-1",
          code: "FOOD-MAIZE",
          name: "Dry Maize (90kg bags)",
          unit: "kg",
          on_hand_qty: 360,
          consumed_qty: 840,
          average_daily_qty: 60,
          runway_days: 6,
          reorder_level: 450,
          below_reorder_level: true,
          alert: 6 < alertDays,
          reason: "Runway is 6 days, below alert threshold",
          calculation: {
            window_days: days,
            average_daily: `840 kg ÷ ${days} days = 60 kg/day`,
            runway: "360 kg ÷ 60 kg/day = 6.0 days",
            reorder_rule: "On hand (360 kg) is below reorder level (450 kg)",
          },
          by_meal_type: [
            { meal_type: "LUNCH", consumed_qty: 620 },
            { meal_type: "SUPPER", consumed_qty: 220 },
          ],
        },
        {
          inventory_item_id: "ki-2",
          code: "FOOD-BEANS",
          name: "Rosecoco Beans",
          unit: "kg",
          on_hand_qty: 420,
          consumed_qty: 350,
          average_daily_qty: 25,
          runway_days: 16.8,
          reorder_level: 200,
          below_reorder_level: false,
          alert: false,
          reason: "Healthy stock runway",
          calculation: {
            window_days: days,
            average_daily: `350 kg ÷ ${days} days = 25 kg/day`,
            runway: "420 kg ÷ 25 kg/day = 16.8 days",
            reorder_rule: "Above reorder level (200 kg)",
          },
          by_meal_type: [{ meal_type: "LUNCH", consumed_qty: 350 }],
        },
      ],
    });
  });

  // --- Attendance & Gate ---
  api.get("/attendance/registers", requireAuth, (_req, res) => res.json(state.attendanceRegisters));
  api.post("/attendance/registers", requireAuth, (req, res) => {
    const r = { register_id: uid(), tenant_id: TENANT_DEMO, status: "OPEN", created_at: now(), updated_at: now(), ...req.body };
    state.attendanceRegisters.unshift(r);
    res.status(201).json(r);
  });
  api.patch("/attendance/registers/:id", requireAuth, (req, res) => {
    const r = state.attendanceRegisters.find((x) => x.register_id === req.params.id);
    if (r) Object.assign(r, req.body, { updated_at: now() });
    res.json(r ?? {});
  });
  api.delete("/attendance/registers/:id", requireAuth, (req, res) => {
    state.attendanceRegisters = state.attendanceRegisters.filter((x) => x.register_id !== req.params.id);
    res.json({ deleted: true });
  });
  api.get("/attendance/marks", requireAuth, (_req, res) => res.json(state.attendanceMarks));
  api.post("/attendance/marks/batch", requireAuth, (req, res) => {
    const marks: any[] = Array.isArray(req.body?.marks) ? req.body.marks : [];
    marks.forEach((m) => {
      state.attendanceMarks.push({ mark_id: uid(), tenant_id: TENANT_DEMO, marked_at: now(), created_at: now(), ...m });
    });
    res.json({ saved: marks.length });
  });
  api.get("/parent/attendance", requireAuth, (_req, res) => res.json(state.attendanceMarks.filter((m) => m.learner_id === "lrn-1")));

  api.get("/gate/devices", requireAuth, (_req, res) => res.json(state.gateDevices));
  api.post("/gate/devices", requireAuth, (req, res) => {
    const d = { device_id: uid(), is_paired: true, status: "ONLINE", last_seen_at: now(), ...req.body };
    state.gateDevices.push(d);
    res.status(201).json(d);
  });
  api.get("/gate/tags", requireAuth, (_req, res) => res.json(state.gateTags));
  api.post("/gate/tags", requireAuth, (req, res) => {
    const tag = { tag_id: uid(), is_active: true, issued_at: now(), ...req.body };
    state.gateTags.push(tag);
    res.status(201).json(tag);
  });
  api.post("/gate/tags/:id/deactivate", requireAuth, (req, res) => {
    const tag = state.gateTags.find((t) => t.tag_id === req.params.id);
    if (tag) tag.is_active = false;
    res.json({ deactivated: true });
  });
  api.get("/gate/events", requireAuth, (_req, res) => res.json(state.gateEvents));
  api.get("/gate/policy", requireAuth, (_req, res) => res.json(state.gatePolicy));
  api.put("/gate/policy", requireAuth, (req, res) => {
    Object.assign(state.gatePolicy, req.body);
    res.json(state.gatePolicy);
  });
  api.post("/gate/scan", requireAuth, (req, res) => {
    const ev = {
      event_id: uid(),
      device_id: "gd-1",
      tag_id: "tag-1",
      holder_type: "LEARNER",
      holder_id: "lrn-1",
      holder_name: "Amina Wanjiku",
      event_type: req.body?.event_type || "CHECK_IN",
      event_ts: now(),
      verified: true,
    };
    state.gateEvents.unshift(ev);
    res.json({ decision: "ALLOW", event: ev });
  });

  // --- Reports & KNEC ---
  api.get("/reports/templates", requireAuth, (_req, res) => res.json(state.reportTemplates));
  api.post("/reports/templates", requireAuth, (req, res) => {
    const tpl = { template_id: uid(), tenant_id: TENANT_DEMO, is_active: true, created_at: now(), updated_at: now(), ...req.body };
    state.reportTemplates.push(tpl);
    res.status(201).json(tpl);
  });
  api.patch("/reports/templates/:id", requireAuth, (req, res) => {
    const tpl = state.reportTemplates.find((t) => t.template_id === req.params.id);
    if (tpl) Object.assign(tpl, req.body, { updated_at: now() });
    res.json(tpl ?? {});
  });
  api.delete("/reports/templates/:id", requireAuth, (req, res) => {
    state.reportTemplates = state.reportTemplates.filter((t) => t.template_id !== req.params.id);
    res.json({ deleted: true });
  });
  api.get("/reports/runs", requireAuth, (_req, res) => res.json(state.reportRuns));
  api.post("/reports/runs", requireAuth, (req, res) => {
    const run = {
      run_id: uid(),
      tenant_id: TENANT_DEMO,
      status: "COMPLETED",
      learner_count: state.learners.length,
      generated_count: state.learners.length,
      created_at: now(),
      completed_at: now(),
      ...req.body,
    };
    state.reportRuns.unshift(run);
    res.status(201).json(run);
  });
  api.post("/reports/runs/:id/publish", requireAuth, (req, res) => {
    const run = state.reportRuns.find((r) => r.run_id === req.params.id);
    if (run) run.status = "PUBLISHED";
    state.reportCards.forEach((c) => (c.status = "PUBLISHED"));
    res.json({ published: true });
  });
  api.get("/reports/cards", requireAuth, (_req, res) => res.json(state.reportCards));
  api.get("/reports/cards/:id", requireAuth, (req, res) => {
    const card = state.reportCards.find((c) => c.card_id === req.params.id) ?? state.reportCards[0];
    res.json(card);
  });
  api.get("/reports/cards/:id/pdf", requireAuth, (_req, res) => {
    res.type("text/plain").send("Kilimani CBC Academy — Official Report Card (Demo Preview)");
  });
  api.post("/reports/cards/:id/comments", requireAuth, (req, res) => res.status(201).json({ comment_id: uid(), ...req.body }));
  api.put("/reports/cards/:id/head-comment", requireAuth, (req, res) => {
    const card = state.reportCards.find((c) => c.card_id === req.params.id);
    if (card) card.head_teacher_comment = req.body?.head_teacher_comment ?? "";
    res.json(card ?? {});
  });

  api.get("/knec/tools", requireAuth, (_req, res) => res.json(state.knecTools));
  api.get("/knec/submissions", requireAuth, (_req, res) => res.json([]));
  api.get("/knec/exports", requireAuth, (_req, res) => res.json([]));
  api.get("/knec/results", requireAuth, (_req, res) => res.json([]));
  api.post("/knec/results/import", requireAuth, (_req, res) => res.json({ imported: 0 }));

  // --- Comms ---
  api.get("/comms/templates", requireAuth, (_req, res) => res.json(state.commsTemplates));
  api.post("/comms/templates", requireAuth, (req, res) => {
    const tpl = { template_id: uid(), tenant_id: TENANT_DEMO, is_active: true, created_at: now(), updated_at: now(), ...req.body };
    state.commsTemplates.push(tpl);
    res.status(201).json(tpl);
  });
  api.patch("/comms/templates/:id", requireAuth, (req, res) => {
    const tpl = state.commsTemplates.find((t) => t.template_id === req.params.id);
    if (tpl) Object.assign(tpl, req.body, { updated_at: now() });
    res.json(tpl ?? {});
  });
  api.delete("/comms/templates/:id", requireAuth, (req, res) => {
    state.commsTemplates = state.commsTemplates.filter((t) => t.template_id !== req.params.id);
    res.json({ deleted: true });
  });
  api.get("/comms/messages", requireAuth, (_req, res) => res.json(state.outboundMessages));
  api.post("/comms/messages/:id/retry", requireAuth, (req, res) => {
    const m = state.outboundMessages.find((x) => x.message_id === req.params.id);
    if (m) m.status = "SENT";
    res.json(m ?? {});
  });
  api.get("/comms/broadcasts", requireAuth, (_req, res) => res.json(state.broadcasts));
  api.post("/comms/broadcasts", requireAuth, (req, res) => {
    const bc = {
      broadcast_id: uid(),
      tenant_id: TENANT_DEMO,
      status: "DRAFT",
      total_recipients: state.guardians.length,
      sent_count: 0,
      failed_count: 0,
      created_at: now(),
      updated_at: now(),
      ...req.body,
    };
    state.broadcasts.unshift(bc);
    res.status(201).json(bc);
  });
  api.post("/comms/broadcasts/:id/send", requireAuth, (req, res) => {
    const bc = state.broadcasts.find((b) => b.broadcast_id === req.params.id);
    if (bc) {
      bc.status = "SENT";
      bc.sent_count = bc.total_recipients;
      bc.sent_at = now();
    }
    res.json(bc ?? {});
  });
  api.get("/comms/opt-outs", requireAuth, (_req, res) => res.json([]));
  api.post("/comms/opt-outs", requireAuth, (req, res) => res.status(201).json({ opt_out_id: uid(), ...req.body }));
  api.get("/notices/parent", requireAuth, (_req, res) => res.json(state.broadcasts));

  // --- Compliance ---
  api.get("/compliance/consent-notices", requireAuth, (_req, res) => res.json(state.consentNotices));
  api.post("/compliance/consent-notices", requireAuth, (req, res) => {
    const cn = { notice_id: uid(), version: 1, is_active: true, created_at: now(), updated_at: now(), ...req.body };
    state.consentNotices.push(cn);
    res.status(201).json(cn);
  });
  api.patch("/compliance/consent-notices/:id", requireAuth, (req, res) => {
    const cn = state.consentNotices.find((c) => c.notice_id === req.params.id);
    if (cn) Object.assign(cn, req.body, { updated_at: now() });
    res.json(cn ?? {});
  });
  api.get("/compliance/consent-records", requireAuth, (_req, res) => res.json(state.consentRecords));
  api.get("/compliance/access-logs", requireAuth, (_req, res) => res.json(state.auditLogs));
  api.get("/compliance/dsr-requests", requireAuth, (_req, res) => res.json(state.dsrRequests));
  api.post("/compliance/dsr-requests", requireAuth, (req, res) => {
    const r = { request_id: uid(), tenant_id: TENANT_DEMO, status: "PENDING", created_at: now(), updated_at: now(), ...req.body };
    state.dsrRequests.unshift(r);
    res.status(201).json(r);
  });
  api.patch("/compliance/dsr-requests/:id", requireAuth, (req, res) => {
    const r = state.dsrRequests.find((x) => x.request_id === req.params.id);
    if (r) Object.assign(r, req.body, { updated_at: now() });
    res.json(r ?? {});
  });
  api.get("/compliance/breach-register", requireAuth, (_req, res) => res.json(state.breaches));
  api.post("/compliance/breach-register", requireAuth, (req, res) => {
    const b = { breach_id: uid(), tenant_id: TENANT_DEMO, status: "OPEN", discovered_at: now(), created_at: now(), updated_at: now(), ...req.body };
    state.breaches.unshift(b);
    res.status(201).json(b);
  });
  api.patch("/compliance/breach-register/:id", requireAuth, (req, res) => {
    const b = state.breaches.find((x) => x.breach_id === req.params.id);
    if (b) Object.assign(b, req.body, { updated_at: now() });
    res.json(b ?? {});
  });
  api.get("/compliance/retention-policies", requireAuth, (_req, res) => res.json(state.retentionPolicies));
  api.post("/compliance/retention-policies", requireAuth, (req, res) => {
    const rp = { policy_id: uid(), updated_at: now(), ...req.body };
    state.retentionPolicies.push(rp);
    res.status(201).json(rp);
  });
  api.patch("/compliance/retention-policies/:id", requireAuth, (req, res) => {
    const rp = state.retentionPolicies.find((p) => p.policy_id === req.params.id);
    if (!rp) return res.status(404).json({ message: "Retention policy not found" });
    Object.assign(rp, req.body, { updated_at: now() });
    res.json(rp);
  });
  api.get("/compliance/dpia", requireAuth, (_req, res) => res.json(state.dpias));
  api.post("/compliance/dpia", requireAuth, (req, res) => {
    const d = { dpia_id: uid(), created_at: now(), ...req.body };
    state.dpias.push(d);
    res.status(201).json(d);
  });

  // --- Platform (SaaS Admin) ---
  const isInternalTenant = (t: any) =>
    !!t &&
    (t.tenant_id === "00000000-0000-0000-0000-000000000001" ||
      String(t.subdomain || "").toLowerCase() === "platform-ops" ||
      String(t.subdomain || "").toLowerCase() === "platform");
  const enrichTenant = (school: any) => {
    const sub = state.subscriptions.find((s) => s.tenant_id === school.tenant_id && s.status !== "CANCELLED");
    const plan =
      state.plans.find((p) => p.plan_id === sub?.plan_id) ||
      state.plans.find((p) => p.plan_code === (school.plan_code || school.license_tier));
    const setup = tenantSetups.get(school.tenant_id);
    const staffCount = setup?.staff_access?.length ?? (school.tenant_id === TENANT_DEMO ? state.staff.length : 1);
    return {
      ...school,
      staff_count: staffCount,
      plan_code: plan?.plan_code || school.plan_code || school.license_tier || "STANDARD",
      plan_name: plan?.name || undefined,
      price_termly: plan?.price_termly ?? 0,
      is_platform_internal: isInternalTenant(school),
    };
  };
  api.get("/platform/tenants", requireAuth, (_req, res) => res.json(state.schools.map(enrichTenant)));
  api.post("/platform/tenants", requireAuth, (req, res) => {
    const tenantId = uid();
    const chosenPlanCode = String(req.body?.plan_code || req.body?.plan || "STANDARD").toUpperCase();
    const matchedPlan = state.plans.find((p) => p.plan_code === chosenPlanCode) || state.plans[0];
    const t = {
      tenant_id: tenantId,
      status: "ACTIVE",
      onboarding_status: "PENDING_SETUP",
      onboarding_step: "PROFILE",
      school_type: req.body?.school_type || "PUBLIC",
      funding_mode: req.body?.funding_mode || "PUBLIC",
      license_tier: matchedPlan?.plan_code || chosenPlanCode,
      plan_code: matchedPlan?.plan_code || chosenPlanCode,
      learners: 0,
      created_at: now(),
      updated_at: now(),
      ...req.body,
    };
    state.schools.push(t);
    if (matchedPlan) {
      state.subscriptions.push({
        subscription_id: `sub-${uid().slice(0, 8)}`,
        tenant_id: tenantId,
        plan_id: matchedPlan.plan_id,
        status: "ACTIVE",
        started_at: now(),
        auto_renew: true,
        created_at: now(),
        updated_at: now(),
      });
    }
    const setup = getOrInitTenantSetup(tenantId);
    const adminEmail = String(req.body?.admin_email || "").trim().toLowerCase();
    const adminName = String(req.body?.admin_full_name || "School Admin").trim();
    const adminPhone = String(req.body?.admin_phone || "").trim();
    const existingAdmin = adminEmail
      ? USERS.find((u) => u.email.toLowerCase() === adminEmail)
      : undefined;
    if (existingAdmin) {
      existingAdmin.memberships.push({
        tenant_id: tenantId,
        school_name: t.school_name,
        subdomain: t.subdomain,
        role: "SCHOOL_ADMIN",
        roles: ["SCHOOL_ADMIN", "HEAD"],
        status: "ACTIVE",
      });
    }
    setup.staff_access = [
      {
        user_id: existingAdmin?.user_id || `adm-${tenantId.slice(0, 8)}`,
        name: adminName,
        role: "SCHOOL_ADMIN",
        phone_number: adminPhone,
        email: adminEmail,
        invite_status: "CAN_SIGN_IN",
      },
    ];
    res.status(201).json({ ...enrichTenant(t), temp_password: `Shule#${Math.floor(1000 + Math.random() * 9000)}` });
  });
  api.put("/platform/tenants/:id/status", requireAuth, (req, res) => {
    const t = state.schools.find((s) => s.tenant_id === req.params.id);
    if (!t) return res.status(404).json({ code: "NOT_FOUND", message: "School not found" });
    const nextStatus = String(req.body?.status || t.status).toUpperCase();
    if (isInternalTenant(t) && (nextStatus === "SUSPENDED" || nextStatus === "ARCHIVED")) {
      return res.status(403).json({
        code: "PLATFORM_TENANT_PROTECTED",
        message: "The internal platform operations workspace cannot be suspended or archived.",
      });
    }
    if (req.body?.expected_status && String(req.body.expected_status).toUpperCase() !== String(t.status).toUpperCase()) {
      return res.status(409).json({
        code: "CONFLICT",
        message: `School status changed concurrently (expected ${req.body.expected_status}, current ${t.status}).`,
        current_status: t.status,
      });
    }
    t.status = nextStatus;
    t.updated_at = now();
    res.json(enrichTenant(t));
  });
  api.get("/platform/tenants/:id/setup", requireAuth, (req, res) => {
    const tenantId = req.params.id;
    const school = state.schools.find((s) => s.tenant_id === tenantId) ?? state.schools[0];
    const resolvedId = school?.tenant_id || tenantId;
    const setup = getOrInitTenantSetup(resolvedId);
    const readiness = buildTenantReadiness(resolvedId);
    const otherSchools = state.schools
      .filter((s) => s.tenant_id !== resolvedId)
      .map((s) => {
        const sSetup = getOrInitTenantSetup(s.tenant_id);
        return {
          tenant_id: s.tenant_id,
          school_name: s.school_name,
          subdomain: s.subdomain,
          county: s.county,
          has_structure: (sSetup.draft.structure?.class_groups?.length ?? 0) > 0,
          has_finance: (sSetup.draft.finance?.structures?.length ?? 0) > 0,
          has_calendar: !!(sSetup.draft.calendar?.terms?.length),
        };
      });
    res.json({
      school,
      grades: state.grades,
      curriculum_versions: state.curriculumVersions,
      staff_access: setup.staff_access,
      onboarding: {
        status: setup.status,
        handed_off_at: setup.handed_off_at,
        steps: setup.steps,
        draft: setup.draft,
      },
      readiness,
      other_schools: otherSchools,
    });
  });
  api.patch("/platform/tenants/:id/setup/profile", requireAuth, (req, res) => {
    const school = state.schools.find((s) => s.tenant_id === req.params.id);
    const setup = getOrInitTenantSetup(req.params.id);
    if (school) {
      Object.assign(school, req.body, {
        onboarding_status: setup.status === "PENDING_SETUP" ? "IN_PROGRESS" : school.onboarding_status,
        onboarding_step: "PROFILE",
        updated_at: now(),
      });
    }
    setup.steps.profile = "done";
    if (setup.status === "PENDING_SETUP") setup.status = "IN_PROGRESS";
    res.json({ saved: true, school });
  });
  api.post("/platform/tenants/:id/setup/calendar", requireAuth, (req, res) => {
    const tenantId = req.params.id;
    const setup = getOrInitTenantSetup(tenantId);
    const school = state.schools.find((s) => s.tenant_id === tenantId);
    setup.draft.calendar = req.body;
    setup.steps.calendar = "done";
    if (setup.status === "PENDING_SETUP") setup.status = "IN_PROGRESS";

    // Sync tenant academic years & terms so tenant switcher and active-term badges update immediately
    const yearId = `ay-${tenantId.slice(0, 6)}-${req.body?.year_label || "2026"}`;
    state.academicYears = state.academicYears.filter((y) => y.tenant_id !== tenantId);
    state.academicYears.push({
      year_id: yearId,
      tenant_id: tenantId,
      year_label: String(req.body?.year_label || "2026"),
      start_date: req.body?.start_date || "2026-01-06",
      end_date: req.body?.end_date || "2026-10-30",
      is_current: req.body?.set_current !== false,
    });
    const rawTerms: any[] = Array.isArray(req.body?.terms) ? req.body.terms : [];
    state.terms = state.terms.filter((t) => t.tenant_id !== tenantId);
    rawTerms.forEach((t, idx) => {
      state.terms.push({
        term_id: `term-${tenantId.slice(0, 6)}-${idx + 1}`,
        tenant_id: tenantId,
        year_id: yearId,
        term_number: idx + 1,
        term_label: t.term_name || `Term ${idx + 1}`,
        start_date: t.start_date,
        end_date: t.end_date,
        midterm_start: "",
        midterm_end: "",
        is_current: idx === 0,
      });
    });
    if (school) {
      school.onboarding_status = setup.status;
      school.onboarding_step = "CALENDAR";
      school.updated_at = now();
    }
    res.json({ completed: true, calendar: setup.draft.calendar });
  });
  api.post("/platform/tenants/:id/setup/structure", requireAuth, (req, res) => {
    const tenantId = req.params.id;
    const setup = getOrInitTenantSetup(tenantId);
    const school = state.schools.find((s) => s.tenant_id === tenantId);
    const streamsList: string[] = Array.isArray(req.body?.streams) ? req.body.streams : [];
    const groupsList: any[] = Array.isArray(req.body?.class_groups) ? req.body.class_groups : [];
    const versionId = req.body?.curriculum_version_id || setup.draft.curriculum?.version_id || "cv-kicd-2026";
    const gradingMode = req.body?.grading_mode || setup.draft.curriculum?.grading_mode || "AUTO";

    setup.draft.structure = {
      streams: streamsList,
      class_groups: groupsList,
      curriculum_version_id: versionId,
      grading_mode: gradingMode,
    };
    setup.draft.curriculum = { version_id: versionId, grading_mode: gradingMode };
    setup.steps.structure = "done";
    setup.steps.curriculum = "done";
    if (setup.status === "PENDING_SETUP") setup.status = "IN_PROGRESS";

    state.curriculumPins.set(tenantId, {
      pin_id: `pin-${tenantId.slice(0, 6)}`,
      tenant_id: tenantId,
      version_id: versionId,
      grading_mode: gradingMode,
    });

    // Materialize tenant streams & class groups
    state.streams = state.streams.filter((x) => x.tenant_id !== tenantId);
    const streamIdMap = new Map<string, string>();
    streamsList.forEach((name) => {
      const sid = `str-${tenantId.slice(0, 6)}-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
      streamIdMap.set(name, sid);
      state.streams.push({
        stream_id: sid,
        tenant_id: tenantId,
        name,
        stream_name: name,
        code: name.slice(0, 2).toUpperCase(),
      });
    });
    const yearObj = state.academicYears.find((y) => y.tenant_id === tenantId);
    state.classGroups = state.classGroups.filter((cg) => cg.tenant_id !== tenantId);
    groupsList.forEach((g) => {
      const gradeObj = state.grades.find((gr) => gr.grade_id === g.grade_id);
      const gradeLabel = gradeObj?.grade_label || g.grade_id;
      const streamName = g.stream_name || "";
      state.classGroups.push({
        class_group_id: `cg-${tenantId.slice(0, 6)}-${g.grade_id}-${streamName || "main"}`,
        tenant_id: tenantId,
        academic_year_id: yearObj?.year_id || "ay-2026",
        grade_id: g.grade_id,
        grade_label: gradeLabel,
        stream_id: streamName ? streamIdMap.get(streamName) || "" : "",
        stream_name: streamName,
        label: streamName ? `${gradeLabel} ${streamName}` : gradeLabel,
        class_label: streamName ? `${gradeLabel} ${streamName}` : gradeLabel,
        class_teacher_id: "",
        learner_count: 0,
      });
    });

    if (school) {
      school.onboarding_status = setup.status;
      school.onboarding_step = "STRUCTURE";
      school.updated_at = now();
    }
    res.json({ completed: true, structure: setup.draft.structure });
  });
  api.post("/platform/tenants/:id/setup/curriculum", requireAuth, (req, res) => {
    const tenantId = req.params.id;
    const setup = getOrInitTenantSetup(tenantId);
    const versionId = req.body?.version_id || "cv-kicd-2026";
    const gradingMode = req.body?.grading_mode || "AUTO";
    setup.draft.curriculum = { version_id: versionId, grading_mode: gradingMode };
    setup.steps.curriculum = "done";
    state.curriculumPins.set(tenantId, {
      pin_id: `pin-${tenantId.slice(0, 6)}`,
      tenant_id: tenantId,
      version_id: versionId,
      grading_mode: gradingMode,
    });
    res.json({ completed: true, curriculum: setup.draft.curriculum });
  });
  api.post("/platform/tenants/:id/setup/finance", requireAuth, (req, res) => {
    const tenantId = req.params.id;
    const setup = getOrInitTenantSetup(tenantId);
    const school = state.schools.find((s) => s.tenant_id === tenantId);
    setup.draft.finance = req.body;
    setup.steps.finance = "done";
    if (setup.status === "PENDING_SETUP") setup.status = "IN_PROGRESS";

    const categories: any[] = Array.isArray(req.body?.categories) ? req.body.categories : [];
    const structures: any[] = Array.isArray(req.body?.structures) ? req.body.structures : [];
    const channels: any[] = Array.isArray(req.body?.channels) ? req.body.channels : [];
    const yearObj = state.academicYears.find((y) => y.tenant_id === tenantId);

    // Sync categories & structures for the target tenant
    const catMap = new Map<string, any>();
    categories.forEach((cat) => {
      const code = String(cat.code || "TUITION").toUpperCase();
      let existing = state.feeCategories.find((fc) => fc.code === code);
      if (!existing) {
        existing = {
          category_id: `fc-${code.toLowerCase()}-${uid().slice(0, 6)}`,
          code,
          name: cat.name || code,
          description: cat.description || "Configured during school setup",
          is_tuition: code === "TUITION",
          is_optional: cat.is_mandatory === false,
          requires_consent: false,
          is_active: true,
          created_at: now(),
          updated_at: now(),
        };
        state.feeCategories.push(existing);
      }
      catMap.set(code, existing);
    });

    state.feeStructures = state.feeStructures.filter((fs) => fs.tenant_id !== tenantId);
    structures.forEach((st) => {
      const code = String(st.category_code || categories[0]?.code || "TUITION").toUpperCase();
      const catObj = catMap.get(code) || categories.find((c) => String(c.code).toUpperCase() === code);
      const amt = Number(st.amount || 0);
      state.feeStructures.push({
        structure_id: `fs-${tenantId.slice(0, 6)}-${uid().slice(0, 6)}`,
        tenant_id: tenantId,
        academic_year_id: yearObj?.year_id || "ay-2026",
        grade_id: st.grade_id,
        category_id: catObj?.category_id || `fc-${code.toLowerCase()}`,
        category_code: code,
        category_name: catObj?.name || code,
        amount_per_term: amt.toFixed(2),
        amount_per_year: (amt * 3).toFixed(2),
        currency: "KES",
        is_mandatory: catObj?.is_mandatory !== false,
        payment_frequency: "PER_TERM",
        due_day: 15,
        created_at: now(),
        updated_at: now(),
      });
    });

    if (channels.length > 0) {
      state.paymentChannels = state.paymentChannels.filter((ch) => ch.tenant_id !== tenantId);
      channels.forEach((ch) => {
        state.paymentChannels.push({
          channel_id: `ch-${tenantId.slice(0, 6)}-${uid().slice(0, 6)}`,
          tenant_id: tenantId,
          channel_type: ch.channel_type || "PAYBILL",
          shortcode_or_account: ch.shortcode_or_account,
          label: ch.label || "School M-Pesa Channel",
          environment: "SANDBOX",
          is_default: !!ch.is_default,
          status: "ACTIVE",
          reference_format: "ADMISSION_NO",
          routed_fee_categories: categories.map((c) => String(c.code || "TUITION").toUpperCase()),
          channel_token: `tok-${uid().slice(0, 8)}`,
          c2b_registered: true,
          created_at: now(),
        });
      });
    }

    if (school) {
      school.onboarding_status = setup.status;
      school.onboarding_step = "FINANCE";
      school.updated_at = now();
    }
    res.json({ completed: true, finance: setup.draft.finance });
  });
  api.post("/platform/tenants/:id/setup/seeds", requireAuth, (req, res) => {
    const tenantId = req.params.id;
    const setup = getOrInitTenantSetup(tenantId);
    const school = state.schools.find((s) => s.tenant_id === tenantId);
    setup.draft.seeds = req.body;
    setup.steps.seeds = "done";

    const seededStaff: any[] = Array.isArray(req.body?.staff) ? req.body.staff : [];
    const seededLearners: any[] = Array.isArray(req.body?.learners) ? req.body.learners : [];
    const existingAdmin = (setup.staff_access || []).filter((s: any) => s.role === "SCHOOL_ADMIN");
    const newStaffAccess = seededStaff.map((s) => {
      const prev = (setup.staff_access || []).find(
        (x: any) =>
          (s.email && x.email === s.email) || (s.phone_number && x.phone_number === s.phone_number),
      );
      return {
        user_id: prev?.user_id || `stf-${uid().slice(0, 8)}`,
        name: `${s.first_name || ""} ${s.last_name || ""}`.trim() || s.email || s.phone_number,
        role: "TEACHER",
        phone_number: s.phone_number || "",
        email: s.email || "",
        invite_status: prev?.invite_status || "NO_INVITE",
        invite_expires_at: prev?.invite_expires_at,
      };
    });
    setup.staff_access = [...existingAdmin, ...newStaffAccess];

    if (school && seededLearners.length > 0 && school.learners === 0) {
      school.learners = seededLearners.length;
    }
    res.json({ completed: true, staff_access: setup.staff_access });
  });
  api.post("/platform/tenants/:id/setup/clone-from", requireAuth, (req, res) => {
    const targetId = req.params.id;
    const sourceId = String(req.body?.source_tenant_id || "").trim();
    if (!sourceId || sourceId === targetId) {
      return res.status(400).json({ message: "Select a different source school to copy from" });
    }
    const sourceSetup = getOrInitTenantSetup(sourceId);
    const targetSetup = getOrInitTenantSetup(targetId);
    const targetSchool = state.schools.find((s) => s.tenant_id === targetId);

    if (sourceSetup.draft.calendar) {
      targetSetup.draft.calendar = JSON.parse(JSON.stringify(sourceSetup.draft.calendar));
      targetSetup.steps.calendar = "done";
      const yearId = `ay-${targetId.slice(0, 6)}-${targetSetup.draft.calendar.year_label || "2026"}`;
      state.academicYears = state.academicYears.filter((y) => y.tenant_id !== targetId);
      state.academicYears.push({
        year_id: yearId,
        tenant_id: targetId,
        year_label: String(targetSetup.draft.calendar.year_label || "2026"),
        start_date: targetSetup.draft.calendar.start_date || "2026-01-06",
        end_date: targetSetup.draft.calendar.end_date || "2026-10-30",
        is_current: targetSetup.draft.calendar.set_current !== false,
      });
      state.terms = state.terms.filter((t) => t.tenant_id !== targetId);
      (targetSetup.draft.calendar.terms || []).forEach((t: any, idx: number) => {
        state.terms.push({
          term_id: `term-${targetId.slice(0, 6)}-${idx + 1}`,
          tenant_id: targetId,
          year_id: yearId,
          term_number: idx + 1,
          term_label: t.term_name || `Term ${idx + 1}`,
          start_date: t.start_date,
          end_date: t.end_date,
          midterm_start: "",
          midterm_end: "",
          is_current: idx === 0,
        });
      });
    }
    if (sourceSetup.draft.structure) {
      targetSetup.draft.structure = JSON.parse(JSON.stringify(sourceSetup.draft.structure));
      targetSetup.steps.structure = "done";
    }
    if (sourceSetup.draft.curriculum) {
      targetSetup.draft.curriculum = JSON.parse(JSON.stringify(sourceSetup.draft.curriculum));
      targetSetup.steps.curriculum = "done";
      state.curriculumPins.set(targetId, {
        pin_id: `pin-${targetId.slice(0, 6)}`,
        tenant_id: targetId,
        version_id: targetSetup.draft.curriculum.version_id || "cv-kicd-2026",
        grading_mode: targetSetup.draft.curriculum.grading_mode || "AUTO",
      });
    }
    if (sourceSetup.draft.finance) {
      const clonedFinance = JSON.parse(JSON.stringify(sourceSetup.draft.finance));
      // Keep payment channels school-specific so we never accidentally copy School 1's Paybill to School 2
      clonedFinance.channels = targetSetup.draft.finance?.channels || [];
      targetSetup.draft.finance = clonedFinance;
      targetSetup.steps.finance = "done";
    }
    if (targetSetup.status === "PENDING_SETUP") targetSetup.status = "IN_PROGRESS";
    if (targetSchool) {
      targetSchool.onboarding_status = targetSetup.status;
      targetSchool.updated_at = now();
    }
    res.json({ cloned: true, from: sourceId, to: targetId });
  });
  api.post("/platform/tenants/:id/setup/staff/:uid/invite", requireAuth, (req, res) => {
    const setup = getOrInitTenantSetup(req.params.id);
    const staffRow = (setup.staff_access || []).find((s: any) => s.user_id === req.params.uid);
    const token = `inv-${uid()}`;
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    if (staffRow) {
      staffRow.invite_status = "INVITED";
      staffRow.invite_expires_at = expiresAt;
    }
    const baseUrl = `${req.protocol}://${req.get("host") || "localhost:3000"}`;
    res.json({
      invite_token: token,
      invite_url: `${baseUrl}/invite/accept?token=${encodeURIComponent(token)}`,
      expires_at: expiresAt,
    });
  });
  api.delete("/platform/tenants/:id/setup/staff/:uid", requireAuth, (req, res) => {
    const setup = getOrInitTenantSetup(req.params.id);
    const idx = (setup.staff_access || []).findIndex((s: any) => s.user_id === req.params.uid);
    if (idx < 0) {
      return res.status(404).json({ message: "Staff member not found in this school" });
    }
    if (setup.staff_access[idx].role === "SCHOOL_ADMIN") {
      return res.status(409).json({ message: "The school administrator account cannot be removed here" });
    }
    setup.staff_access.splice(idx, 1);
    res.json({ tenant_id: req.params.id, user_id: req.params.uid, invite_status: "REVOKED" });
  });
  api.post("/platform/tenants/:id/setup/complete", requireAuth, (req, res) => {
    const setup = getOrInitTenantSetup(req.params.id);
    const school = state.schools.find((s) => s.tenant_id === req.params.id);
    setup.status = "READY_FOR_HANDOFF";
    if (school) {
      school.onboarding_status = "READY_FOR_HANDOFF";
      school.onboarding_step = "REVIEW";
      school.updated_at = now();
    }
    res.json({ completed: true, status: setup.status });
  });
  api.post("/platform/tenants/:id/setup/handoff", requireAuth, (req, res) => {
    const setup = getOrInitTenantSetup(req.params.id);
    const school = state.schools.find((s) => s.tenant_id === req.params.id);
    setup.status = "HANDED_OFF";
    setup.handed_off_at = now();
    if (school) {
      school.onboarding_status = "COMPLETED";
      school.onboarding_step = "HANDOFF";
      school.updated_at = now();
    }
    res.json({ completed: true, status: setup.status, handed_off_at: setup.handed_off_at });
  });
  api.post("/platform/tenants/:id/setup/:step", requireAuth, (_req, res) => res.json({ completed: true }));
  api.get("/platform/plans", requireAuth, (_req, res) => res.json(state.plans));
  api.get("/platform/subscriptions", requireAuth, (_req, res) => res.json(state.subscriptions));
  api.patch("/platform/subscriptions/:id", requireAuth, (req, res) => {
    const sub = state.subscriptions.find((s) => s.subscription_id === req.params.id);
    if (!sub) return res.status(404).json({ message: "Subscription not found" });
    Object.assign(sub, req.body, { updated_at: now() });
    const school = state.schools.find((sc) => sc.tenant_id === sub.tenant_id);
    if (school && req.body?.plan_id) {
      const plan = state.plans.find((p) => p.plan_id === req.body.plan_id);
      if (plan) {
        school.license_tier = plan.plan_code;
        (school as any).plan_code = plan.plan_code;
      }
    }
    res.json(sub);
  });
  api.get("/platform/usage", requireAuth, (_req, res) =>
    res.json([
      {
        usage_id: "usg-1",
        tenant_id: TENANT_DEMO,
        period_month: "2026-02",
        active_learners: state.learners.length,
        active_staff: state.staff.length,
        sms_sent: 142,
        reports_generated: 3,
        assessments_recorded: state.assessmentResults.length,
        payments_processed: state.payments.length,
        storage_mb: 128,
        created_at: now(),
        updated_at: now(),
      },
    ]),
  );
  api.get("/platform/integrations", requireAuth, (_req, res) =>
    res.json([
      { name: "Safaricom Daraja C2B / STK", status: "healthy", success_rate: 99.4, callback_lag: "1.2s" },
      { name: "Africa's Talking SMS Gateway", status: "healthy", success_rate: 98.9, callback_lag: "0.8s" },
      { name: "KNEC SBA Submission Bridge", status: "healthy", success_rate: 100, callback_lag: "0.4s" },
    ]),
  );
  api.post("/platform/integrations/ping", requireAuth, (req, res) => {
    res.json({
      name: req.body?.name || "Gateway",
      status: "healthy",
      latency_ms: Math.floor(140 + Math.random() * 120),
      checked_at: now(),
    });
  });
  api.get("/platform/audit", requireAuth, (_req, res) => res.json(state.auditLogs));
  api.get("/platform/impersonations", requireAuth, (_req, res) => res.json(state.impersonations));
  api.post("/platform/impersonations", requireAuth, (req, res) => {
    const school = state.schools.find((sc) => sc.tenant_id === req.body?.tenant_id);
    if (isInternalTenant(school)) {
      return res.status(403).json({
        code: "PLATFORM_TENANT_PROTECTED",
        message: "The internal platform operations workspace cannot be impersonated.",
      });
    }
    const sid = uid();
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const imp = {
      session_id: sid,
      sessionId: sid,
      tenant_id: req.body?.tenant_id || TENANT_DEMO,
      school_name: school?.school_name || "Selected School",
      reason: req.body?.reason || "Platform support review",
      started_at: now(),
      expires_at: expiresAt,
      ended_at: null,
      status: "ACTIVE",
    };
    state.impersonations.unshift(imp);
    res.status(201).json(imp);
  });
  api.post("/platform/impersonations/:id/end", requireAuth, (req, res) => {
    const imp = state.impersonations.find(
      (x) => x.session_id === req.params.id || x.sessionId === req.params.id,
    );
    if (imp) {
      imp.status = "ENDED";
      imp.ended_at = now();
    }
    res.json({ ended: true, session_id: req.params.id });
  });
  api.get("/platform/password-assistance", requireAuth, (_req, res) =>
    res.json({
      requests: state.passwordAssistance,
      pending: state.passwordAssistance.filter((r) => r.status === "PENDING").length,
    }),
  );
  api.post("/platform/password-assistance/:id/code", requireAuth, (req, res) => {
    const item = state.passwordAssistance.find((r) => r.request_id === req.params.id);
    if (item) item.status = "RESOLVED";
    res.json({
      code: String(Math.floor(100000 + Math.random() * 900000)),
      expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      expires_in_minutes: 15,
      identifier: item?.identifier ?? "admin@demo.test",
      user_id: item?.user_id ?? "u-admin-1",
      message: "One-time support code issued",
    });
  });
  api.post("/platform/password-reset-codes", requireAuth, (req, res) =>
    res.json({
      code: String(Math.floor(100000 + Math.random() * 900000)),
      expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      expires_in_minutes: 15,
      identifier: req.body?.identifier || "admin@demo.test",
      user_id: "u-admin-1",
      message: "One-time support code issued",
    }),
  );

  // --- Sync & Audit ---
  api.get("/sync/conflicts", requireAuth, (_req, res) => res.json([]));
  api.post("/sync/conflicts/:id/resolve", requireAuth, (_req, res) => res.json({ resolved: true }));
  api.post("/sync/push", requireAuth, (req, res) =>
    res.json({ applied: Array.isArray(req.body?.operations) ? req.body.operations.length : 0, conflicts: [] }),
  );
  api.get("/audit/logs", requireAuth, (_req, res) => res.json(state.auditLogs));

  // Catch-all for any unmocked /api/v1 GET/POST so pages don't crash on secondary lookups
  api.use((req, res) => {
    if (req.method === "GET") {
      return res.json([]);
    }
    return res.status(501).json({ error: "Not yet migrated", path: req.path });
  });

  router.use("/api/v1", api);
  return router;
}
