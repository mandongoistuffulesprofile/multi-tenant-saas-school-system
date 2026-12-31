import React, { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Navigate, Outlet, Route, Routes, useLocation } from "react-router-dom";
import PageTransition from "./components/PageTransition";
import { onInstallPromptReady, requestInstall, watchInstallPrompt } from "./lib/installPrompt";
const PublicSealedDocument = lazy(() =>
  import("./features/sealed/PublicSealedDocument").then((m) => ({ default: m.PublicSealedDocument })),
);
import { getActiveTenantSubdomain, getSchoolHostLabel, isReservedNonAdminHost } from "./utils/tenantResolver";
import { adminHost, isAdminHost, isLocalHostname, platformDomain } from "./lib/platformDomain";
import { useAccountStatus } from "./lib/accountStatus";
import { applySchoolBranding, type SchoolHostInfo } from "./lib/schoolBranding";
import { maybeStartSessionBootstrap } from "./lib/sessionStartup";
import { siteContact } from "./lib/siteContact";

function useInstallPrompt() {
  const [ready, setReady] = useState<boolean | null>(null);

  useEffect(() => {
    let mounted = true;
    const handleReady = (event: any) => {
      if (!mounted) return;
      // `event` is the real beforeinstallprompt event, or null when install is
      // unavailable (no service worker, already installed, or not yet fired).
      setReady(event ? true : false);
    };
    const unsubscribe = onInstallPromptReady(handleReady);
    watchInstallPrompt();
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, []);

  return ready;
}
import { useAuthStore } from "./lib/authStore";
import {
  ACADEMIC_ROLES,
  ADMIN_ROLES,
  FINANCE_ROLES,
  SCHOOL_ADMIN_ROLES,
  Role,
} from "./lib/roles";
import RequireRole from "./components/RequireRole";
import { PWAOfflineSyncBanner } from "./components/PWAOfflineSyncBanner";
import AccountBlockScreen from "./components/AccountBlockScreen";
import PWAUpdateBanner from "./components/PWAUpdateBanner";
import SessionIdleWarning from "./components/SessionIdleWarning";

// Pages are loaded on demand: the entry bundle carries the shell and the
// router, not every admin, finance and compliance screen.
const LoginPage = lazy(() => import("./pages/LoginPage"));
const ForgotPasswordPage = lazy(() => import("./pages/ForgotPasswordPage"));
const OtpLoginPage = lazy(() => import("./pages/OtpLoginPage"));
const ResetPasswordPage = lazy(() => import("./pages/ResetPasswordPage"));
const DashboardPage = lazy(() => import("./pages/DashboardPage"));
const SchoolPickerPage = lazy(() => import("./pages/SchoolPickerPage"));
const SchoolProfilePage = lazy(() => import("./pages/SchoolProfilePage"));
const BillingPage = lazy(() => import("./pages/BillingPage"));
const IntegrationsPage = lazy(() => import("./pages/IntegrationsPage"));
const ModuleSettingsPage = lazy(() => import("./pages/ModuleSettingsPage"));
const AcademicCalendarPage = lazy(() => import("./pages/AcademicCalendarPage"));
const StaffPage = lazy(() => import("./pages/StaffPage"));
const LearnersPage = lazy(() => import("./pages/LearnersPage"));
const ImportLearnersPage = lazy(() => import("./pages/ImportLearnersPage"));
const TeachingAllocationPage = lazy(() => import("./pages/TeachingAllocationPage"));
const CurriculumPage = lazy(() => import("./pages/CurriculumPage"));
const AssessmentPage = lazy(() => import("./pages/AssessmentPage"));
const AttendancePage = lazy(() => import("./pages/AttendancePage"));
const ReportsPage = lazy(() => import("./pages/ReportsPage"));
const ReportCardPrint = lazy(() => import("./pages/ReportCardPrint"));
const KnecPage = lazy(() => import("./pages/KnecPage"));
const CommsPage = lazy(() => import("./pages/CommsPage"));
const CommsComposePage = lazy(() => import("./pages/CommsComposePage"));
const CompliancePage = lazy(() => import("./pages/CompliancePage"));
const BreachRegisterPage = lazy(() => import("./pages/BreachRegisterPage"));
const ConsentNoticesPage = lazy(() => import("./pages/ConsentNoticesPage"));
const DsrRequestsPage = lazy(() => import("./pages/DsrRequestsPage"));
const RetentionPoliciesPage = lazy(() => import("./pages/RetentionPoliciesPage"));
const DPIAPage = lazy(() => import("./pages/DPIAPage"));
const FinanceFeeCategoriesPage = lazy(() => import("./pages/FinanceFeeCategoriesPage"));
const FinanceFeeStructuresPage = lazy(() => import("./pages/FinanceFeeStructuresPage"));
const FinanceInvoicesPage = lazy(() => import("./pages/FinanceInvoicesPage"));
const FinancePaymentsPage = lazy(() => import("./pages/FinancePaymentsPage"));
const FinanceMoneyInPage = lazy(() => import("./pages/FinanceMoneyInPage"));
const FinanceMpesaPage = lazy(() => import("./pages/FinanceMpesaPage"));
const FinanceReconciliationPage = lazy(() => import("./pages/FinanceReconciliationPage"));
const ValueLedgerPage = lazy(() => import("./pages/ValueLedgerPage"));
const InKindIntakePage = lazy(() => import("./pages/InKindIntakePage"));
const KitchenRequisitionBoard = lazy(() => import("./pages/KitchenRequisitionBoard"));
const HoldingTankReconciliationPage = lazy(() => import("./pages/HoldingTankReconciliationPage"));
const FinanceCreditsPage = lazy(() => import("./pages/FinanceCreditsPage"));
const FinanceAdjustmentsPage = lazy(() => import("./pages/FinanceAdjustmentsPage"));
const FinanceRefundsPage = lazy(() => import("./pages/FinanceRefundsPage"));
const FinanceCapitationPage = lazy(() => import("./pages/FinanceCapitationPage"));
const KitchenBurnDownPage = lazy(() => import("./pages/KitchenBurnDownPage"));
const FinanceReceiptSequencesPage = lazy(() => import("./pages/FinanceReceiptSequencesPage"));
const FinanceSTKPage = lazy(() => import("./pages/FinanceSTKPage"));
const FinanceLearnerStatementPage = lazy(() => import("./pages/FinanceLearnerStatementPage"));
const StructurePage = lazy(() => import("./pages/StructurePage"));
const ProfilePage = lazy(() => import("./pages/ProfilePage"));
const GateAdminPage = lazy(() => import("./pages/GateAdminPage"));
const NotFoundPage = lazy(() => import("./pages/NotFoundPage"));
const LandingPage = lazy(() => import("./pages/LandingPage"));
const SchoolCoverPage = lazy(() => import("./pages/SchoolCoverPage"));
// Layouts load with their protected route group. Keeping them out of the
// entry means the public landing page does not download axios or the school
// shell before it can paint.
const Layout = lazy(() => import("./components/organisms/Layout"));
const ParentLayout = lazy(() => import("./components/organisms/ParentLayout"));
const TeacherLayout = lazy(() => import("./components/organisms/TeacherLayout"));
const SaaSLayout = lazy(() => import("./components/organisms/SaaSLayout"));

const layoutFallback = <div className="p-6 text-sm text-muted-text">Loading…</div>;
const PrivacyPage = lazy(() =>
  import("./pages/legal/LegalPages").then((m) => ({ default: m.PrivacyPage })),
);
const TermsPage = lazy(() =>
  import("./pages/legal/LegalPages").then((m) => ({ default: m.TermsPage })),
);
const DataProtectionPage = lazy(() =>
  import("./pages/legal/LegalPages").then((m) => ({ default: m.DataProtectionPage })),
);
const DpaPage = lazy(() =>
  import("./pages/legal/LegalPages").then((m) => ({ default: m.DpaPage })),
);
const ParentHomePage = lazy(() => import("./pages/parent/ParentHomePage"));
const ParentActivatePage = lazy(() => import("./pages/parent/ParentActivatePage"));
const InviteAcceptPage = lazy(() => import("./pages/InviteAcceptPage"));
const ParentForgotPage = lazy(() => import("./pages/parent/ParentForgotPage"));
const ParentAttendancePage = lazy(() => import("./pages/parent/ParentAttendancePage"));
const ParentConsentsPage = lazy(() => import("./pages/parent/ParentConsentsPage"));
const ParentFeesPage = lazy(() => import("./pages/parent/ParentFeesPage"));
const ParentNoticesPage = lazy(() => import("./pages/parent/ParentNoticesPage"));
const ParentProgressPage = lazy(() => import("./pages/parent/ParentProgressPage"));
const ParentReceiptsPage = lazy(() => import("./pages/parent/ParentReceiptsPage"));
const ParentChildPage = lazy(() => import("./pages/parent/ParentChildPage"));
// The gate terminal is a full-screen kiosk, so it loads outside the school shell.
const KioskPage = lazy(() => import("./pages/KioskPage"));
const SaaSAdminDesk = lazy(() => import("./pages/SaaSAdminDesk").then((m) => ({ default: m.SaaSAdminDesk })));
const MarketingPosters = lazy(() => import("./pages/MarketingPosters"));
const MyClassesPage = lazy(() => import("./pages/teacher/MyClassesPage"));
const GradingGridPage = lazy(() => import("./pages/teacher/GradingGridPage"));
const AttendanceRegisterPage = lazy(() => import("./pages/teacher/AttendanceRegisterPage"));
const ClassProgressPage = lazy(() => import("./pages/teacher/ClassProgressPage"));
const EvidenceCapturePage = lazy(() => import("./pages/teacher/EvidenceCapturePage"));
const LearnerRemarksPage = lazy(() => import("./pages/teacher/LearnerRemarksPage"));
const SyncCentrePage = lazy(() => import("./pages/teacher/SyncCentrePage"));
const OperationsCentrePage = lazy(() => import("./pages/saas/OperationsCentrePage"));
const TenantRegistryPage = lazy(() => import("./pages/saas/TenantRegistryPage"));
const TenantDetailPage = lazy(() => import("./pages/saas/TenantDetailPage"));
const TenantOnboardingPage = lazy(() => import("./pages/saas/TenantOnboardingPage"));
const TenantSetupPage = lazy(() => import("./pages/saas/TenantSetupPage"));
const CurriculumConfiguratorPage = lazy(() => import("./pages/saas/CurriculumConfiguratorPage"));
const SubscriptionsPage = lazy(() => import("./pages/saas/SubscriptionsPage"));
const IntegrationHealthPage = lazy(() => import("./pages/saas/IntegrationHealthPage"));
const ImpersonationPage = lazy(() => import("./pages/saas/ImpersonationPage"));
const PlatformAuditPage = lazy(() => import("./pages/saas/PlatformAuditPage"));
const PlatformExportsPage = lazy(() => import("./pages/saas/PlatformExportsPage"));
const PlatformReferenceDataPage = lazy(() => import("./pages/saas/PlatformReferenceDataPage"));
const TimetablePage = lazy(() => import("./pages/saas/TimetablePage"));
const SchoolEventsPage = lazy(() => import("./pages/saas/SchoolEventsPage"));
const PublicEventsPage = lazy(() => import("./pages/PublicEventsPage"));

import { ErrorBoundary } from "./components/organisms/ErrorBoundary";
import PWAInstallCard from "./components/PWAInstallCard";




/* Demo-ready presentation pages (self-contained, no API required, dev only). */
const CBCAssessment = lazy(() =>
  import("./pages/CBCAssessment").then((m) => ({ default: m.CBCAssessment })),
);
const BOMOversight = lazy(() =>
  import("./pages/BOMOversight").then((m) => ({ default: m.BOMOversight })),
);

/** Requires an authenticated session (hydrated from HttpOnly cookies via /me). */
function Protected() {
  const hydrated = useAuthStore((state) => state.hydrated);
  const userId = useAuthStore((state) => state.userId);
  if (!hydrated) {
    return <div className="p-4 text-sm text-slate-600 dark:text-slate-300">Loading session...</div>;
  }
  if (!userId) {
    return <Navigate to="/login" replace />;
  }
  return <Outlet />;
}

/** Wraps a page in a role check. */
function guard(roles: string[], element: React.ReactNode) {
  return <RequireRole roles={roles}>{element}</RequireRole>;
}

/** Renders a lazily loaded page in its own Suspense boundary, so arriving at a
 *  route keeps the surrounding layout on screen while the chunk downloads. */
function page(Component: React.LazyExoticComponent<React.ComponentType<any>>) {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-slate-500 dark:text-slate-400">Loading…</div>}>
      <PageTransition>
        <Component />
      </PageTransition>
    </Suspense>
  );
}

// A school address opens only its own school; switching lives on the platform
// address. Keep the picker off school hosts even when opened by URL.
function SelectSchoolRoute() {
  if (getActiveTenantSubdomain()) {
    return <Navigate to="/" replace />;
  }
  return page(SchoolPickerPage);
}

// Print-ready marketing sheets. Keep this on the platform host and out of the
// public cover; the page also sets noindex on itself.
function PostersRoute() {
  if (getActiveTenantSubdomain()) {
    return <Navigate to="/" replace />;
  }
  return page(MarketingPosters);
}

function HomeRedirect() {
  const roles = useAuthStore((state) => state.roles);
  if (roles.includes("SAAS_ADMIN") || roles.includes("SUPER_ADMIN")) {
    return <Navigate to="/platform/operations" replace />;
  }
  if (roles.includes(Role.Parent) || roles.includes(Role.Guardian)) {
    return <Navigate to="/parent" replace />;
  }
  if (
    roles.includes(Role.Teacher) &&
    !roles.some((r) => (ADMIN_ROLES as readonly string[]).includes(r) || (FINANCE_ROLES as readonly string[]).includes(r))
  ) {
    return <Navigate to="/teacher/classes" replace />;
  }
  return <Navigate to="/dashboard" replace />;
}

// The platform home is the public cover page for logged-out visitors. A school
// address shows that school's own cover page; its sign-in lives at /login. A
// signed-in user goes to their role landing.
function RootRoute() {
  const userId = useAuthStore((state) => state.userId);
  const [schoolLabel] = useState(() => getActiveTenantSubdomain());
  if (userId) return <HomeRedirect />;
  if (isAdminHost()) return <Navigate to="/login" replace />;
  if (schoolLabel) {
    return (
      <Suspense fallback={<div className="min-h-screen bg-brand-900" aria-hidden="true" />}>
        <SchoolCoverPage />
      </Suspense>
    );
  }
  // While a returning browser checks its session, keep the public page on
  // screen instead of showing a blank "Loading session" placeholder.
  return (
    <Suspense fallback={<div className="min-h-screen bg-brand-900" aria-hidden="true" />}>
      <LandingPage />
    </Suspense>
  );
}

const SAAS_ROLES = ["SAAS_ADMIN", "SUPER_ADMIN"];
const PARENT_ROLES: string[] = [Role.Parent, Role.Guardian];

// A school address must point at a real, active school. The API check runs
// before any route renders, so an unknown subdomain shows "School not found"
// instead of a login screen for a school that does not exist.
function SchoolHostGate({ children }: { children: React.ReactNode }) {
  const [hostedSchool] = useState(() => getSchoolHostLabel());
  const [reservedHost] = useState(() => isReservedNonAdminHost());
  const [state, setState] = useState<"ok" | "checking" | "not_found" | "suspended" | "error">(
    reservedHost ? "not_found" : hostedSchool ? "checking" : "ok",
  );

  useEffect(() => {
    if (reservedHost || !hostedSchool) return;
    let alive = true;
    import("./lib/api")
      .then(({ api }) => api.get<SchoolHostInfo>("/auth/school-host"))
      .then((res) => {
        applySchoolBranding(res.data);
        useAccountStatus.getState().setReadOnly(Boolean(res.data?.read_only));
        if (alive) setState("ok");
      })
      .catch((err: any) => {
        if (!alive) return;
        const status = err?.response?.status;
        if (status === 404) setState("not_found");
        else if (status === 403) setState("suspended");
        else setState("error");
      });
    return () => {
      alive = false;
    };
  }, [hostedSchool, reservedHost]);

  if (state === "ok") return <>{children}</>;
  if (state === "checking") {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm text-slate-600 dark:text-slate-300">
        Checking school address...
      </div>
    );
  }
  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-900 p-4">
      <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-6 text-center space-y-3 shadow-card">
        <h1 className="text-xl font-semibold text-brand-800">
          {state === "not_found"
            ? "School not found"
            : state === "suspended"
              ? "School unavailable"
              : "Could not check this school address"}
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          {state === "not_found"
            ? "No school uses this address. Check the link, or ask your school office for the school's short name."
            : state === "suspended"
              ? "This school's account is suspended. Contact your school administrator."
              : "Check your connection and reload the page."}
        </p>
        {state === "not_found" && (
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Need help? Email{" "}
            <a
              href={`mailto:${siteContact.email}`}
              className="font-semibold text-brand-800 underline underline-offset-2"
            >
              {siteContact.email}
            </a>
            .
          </p>
        )}
        {state === "error" ? (
          <button type="button" className="btn-primary" onClick={() => window.location.reload()}>
            Reload
          </button>
        ) : (
          <a className="btn-secondary inline-flex" href={`https://${platformDomain}/#find-school`}>
            Find your school on {platformDomain}
          </a>
        )}
      </div>
    </div>
  );
}

function PausedNotice() {
  const readOnly = useAccountStatus((state) => state.readOnly);
  if (!readOnly) return null;
  return (
    <div
      role="status"
      className="fixed left-0 right-0 top-0 z-[90] border-b border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-4 py-2 text-center text-sm font-medium text-amber-900 dark:text-amber-300"
    >
      This school is paused. You can view and export records, but changes are turned off. Contact your school
      administrator.
    </div>
  );
}

// Platform admin lives on its own host. Opening a platform path on a school or
// the landing host asks the operator to use the admin address instead.
function AdminHostGate({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  if (isAdminHost() || isLocalHostname()) return <>{children}</>;
  const target = `https://${adminHost}${location.pathname}${location.search}`;
  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-900 p-4">
      <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-6 text-center space-y-3 shadow-card">
        <h1 className="text-xl font-semibold text-brand-800">Platform admin is on {adminHost}</h1>
        <p className="text-sm text-slate-600 dark:text-slate-300">School and landing hosts cannot change a school's status or plan.</p>
        <a className="btn-primary inline-flex" href={target}>
          Open {adminHost}
        </a>
      </div>
    </div>
  );
}

export default function App() {
  const canInstall = useInstallPrompt();
  const location = useLocation();

  // Client-side navigation to a protected route starts the session probe if
  // the browser had no hint on first load. Public routes stay network-free.
  useEffect(() => {
    maybeStartSessionBootstrap(location.pathname);
  }, [location.pathname]);

  return (
    <>

      <AccountBlockScreen />
      <PausedNotice />
      <PWAInstallCard canInstall={canInstall} onInstallRequest={requestInstall} />
      <PWAUpdateBanner />
      <PWAOfflineSyncBanner />
      <SessionIdleWarning />
      <ErrorBoundary>
        <SchoolHostGate>
        <Routes>
          {/* Public */}
        <Route path="/" element={<RootRoute />} />
        <Route path="/pricing" element={<Navigate to="/#pricing" replace />} />
        <Route path="/demo" element={<Navigate to="/#demo" replace />} />
        <Route path="/contact" element={<Navigate to="/#demo" replace />} />
        <Route path="/privacy" element={page(PrivacyPage)} />
        <Route path="/terms" element={page(TermsPage)} />
        <Route path="/data-protection" element={page(DataProtectionPage)} />
        <Route path="/dpa" element={page(DpaPage)} />
        <Route path="/posters" element={<PostersRoute />} />
        <Route path="/login" element={page(LoginPage)} />
        <Route path="/events/public" element={page(PublicEventsPage)} />
        <Route path="/forgot-password" element={page(ForgotPasswordPage)} />
        <Route path="/auth/otp" element={page(OtpLoginPage)} />
        <Route path="/auth/reset" element={page(ResetPasswordPage)} />
        <Route path="/parent/activate" element={page(ParentActivatePage)} />
        {/* Staff invite: public by design, the token is the credential. */}
        <Route path="/invite/accept" element={page(InviteAcceptPage)} />
        <Route path="/parent/forgot" element={page(ParentForgotPage)} />
        {/* Public sealed document verification: zero PII, no auth, QR/short-token lookup. */}
        <Route path="/v/:token" element={page(PublicSealedDocument)} />

        {/* Authenticated */}
        <Route element={<Protected />}>
          <Route path="/select-school" element={<SelectSchoolRoute />} />

          <Route element={<Suspense fallback={layoutFallback}><Layout /></Suspense>}>
            <Route path="/dashboard" element={page(DashboardPage)} />
            <Route path="/profile" element={page(ProfilePage)} />
            <Route path="/school" element={guard(SCHOOL_ADMIN_ROLES, page(SchoolProfilePage))} />
            <Route path="/billing" element={guard(SCHOOL_ADMIN_ROLES, page(BillingPage))} />
            <Route path="/gate/admin" element={guard(SCHOOL_ADMIN_ROLES, page(GateAdminPage))} />
            <Route path="/integrations" element={guard(SCHOOL_ADMIN_ROLES, page(IntegrationsPage))} />
            <Route path="/modules" element={guard(SCHOOL_ADMIN_ROLES, page(ModuleSettingsPage))} />
            <Route path="/calendar" element={guard(ADMIN_ROLES, page(AcademicCalendarPage))} />
            <Route path="/staff" element={guard(ADMIN_ROLES, page(StaffPage))} />
            <Route path="/learners" element={guard(ACADEMIC_ROLES, page(LearnersPage))} />
            <Route path="/imports/learners" element={guard(SCHOOL_ADMIN_ROLES, page(ImportLearnersPage))} />
            <Route path="/grades-streams" element={guard(SCHOOL_ADMIN_ROLES, page(StructurePage))} />
            <Route path="/structure" element={guard(SCHOOL_ADMIN_ROLES, page(StructurePage))} />
            <Route path="/teaching-allocation" element={guard(SCHOOL_ADMIN_ROLES, page(TeachingAllocationPage))} />
            <Route path="/timetable" element={guard(ADMIN_ROLES, page(TimetablePage))} />
            <Route path="/events" element={guard(ADMIN_ROLES, page(SchoolEventsPage))} />
            <Route path="/curriculum" element={guard(ACADEMIC_ROLES, page(CurriculumPage))} />
            <Route path="/assessment" element={guard(ACADEMIC_ROLES, page(AssessmentPage))} />
            <Route path="/attendance" element={guard(ACADEMIC_ROLES, page(AttendancePage))} />
            <Route path="/reports" element={guard(ACADEMIC_ROLES, page(ReportsPage))} />
            <Route path="/reports/cards/:card_id/print" element={guard([...ACADEMIC_ROLES, ...PARENT_ROLES], page(ReportCardPrint))} />
            <Route path="/knec" element={guard(SCHOOL_ADMIN_ROLES, page(KnecPage))} />
            <Route path="/comms" element={guard(ADMIN_ROLES, page(CommsPage))} />
            <Route path="/comms/compose" element={guard(ADMIN_ROLES, page(CommsComposePage))} />
            <Route path="/compliance" element={guard(SCHOOL_ADMIN_ROLES, page(CompliancePage))} />
            <Route path="/compliance/breach-register" element={guard(SCHOOL_ADMIN_ROLES, page(BreachRegisterPage))} />
            <Route path="/compliance/consent-notices" element={guard(SCHOOL_ADMIN_ROLES, page(ConsentNoticesPage))} />
            <Route path="/compliance/dsr-requests" element={guard(SCHOOL_ADMIN_ROLES, page(DsrRequestsPage))} />
            <Route path="/compliance/retention-policies" element={guard(SCHOOL_ADMIN_ROLES, page(RetentionPoliciesPage))} />
            <Route path="/compliance/dpia" element={guard(SCHOOL_ADMIN_ROLES, page(DPIAPage))} />

            <Route path="/finance/fee-categories" element={guard(FINANCE_ROLES, page(FinanceFeeCategoriesPage))} />
            <Route path="/finance/fee-structures" element={guard(FINANCE_ROLES, page(FinanceFeeStructuresPage))} />
            <Route path="/finance/invoices" element={guard(FINANCE_ROLES, page(FinanceInvoicesPage))} />
            <Route path="/finance/payments" element={guard(FINANCE_ROLES, page(FinancePaymentsPage))} />
            <Route path="/finance/money-in" element={guard(FINANCE_ROLES, page(FinanceMoneyInPage))} />
            <Route path="/finance/mpesa" element={guard(FINANCE_ROLES, page(FinanceMpesaPage))} />
            <Route path="/finance/reconciliation" element={guard(FINANCE_ROLES, page(FinanceReconciliationPage))} />
            <Route path="/finance/value-ledger" element={guard(FINANCE_ROLES, page(ValueLedgerPage))} />
            <Route path="/finance/in-kind" element={guard(FINANCE_ROLES, page(InKindIntakePage))} />
            <Route path="/finance/kitchen" element={guard(FINANCE_ROLES, page(KitchenRequisitionBoard))} />
            <Route path="/finance/holding-tank" element={guard(FINANCE_ROLES, page(HoldingTankReconciliationPage))} />
            <Route path="/finance/credits" element={guard(FINANCE_ROLES, page(FinanceCreditsPage))} />
            <Route path="/finance/adjustments" element={guard(FINANCE_ROLES, page(FinanceAdjustmentsPage))} />
            <Route path="/finance/refunds" element={guard(FINANCE_ROLES, page(FinanceRefundsPage))} />
            <Route path="/finance/capitation" element={guard(FINANCE_ROLES, page(FinanceCapitationPage))} />
            <Route path="/kitchen/burn-down" element={guard(FINANCE_ROLES, page(KitchenBurnDownPage))} />
            <Route path="/finance/receipt-sequences" element={guard(FINANCE_ROLES, page(FinanceReceiptSequencesPage))} />
            <Route path="/finance/stk" element={guard(FINANCE_ROLES, page(FinanceSTKPage))} />
            <Route path="/finance/statement" element={guard(FINANCE_ROLES, page(FinanceLearnerStatementPage))} />

            {/* Backwards-compatible aliases: bookmarks, PWA shortcuts and older
                links must keep resolving after routes are renamed. */}
            <Route path="/fees" element={<Navigate to="/finance/invoices" replace />} />
            <Route path="/students" element={<Navigate to="/learners" replace />} />
            <Route path="/invoices" element={<Navigate to="/finance/invoices" replace />} />
            <Route path="/payments" element={<Navigate to="/finance/payments" replace />} />
            <Route path="/mpesa" element={<Navigate to="/finance/mpesa" replace />} />
            <Route path="/assessments" element={<Navigate to="/assessment" replace />} />
            <Route path="/finance/record" element={<Navigate to="/finance/payments?action=record" replace />} />
            <Route path="/record-payment" element={<Navigate to="/finance/payments?action=record" replace />} />
            {/* Non-production demo screens (disabled in production builds) */}
            {import.meta.env.DEV && (
              <>
                <Route path="/cbc-assessment" element={guard(ACADEMIC_ROLES, page(CBCAssessment))} />
                <Route path="/bom-oversight" element={guard(SCHOOL_ADMIN_ROLES, page(BOMOversight))} />
              </>
            )}
          </Route>

          {/* Parent portal */}
          <Route
            element={guard(
              PARENT_ROLES,
              <Suspense fallback={layoutFallback}>
                <ParentLayout>
                  <Outlet />
                </ParentLayout>
              </Suspense>,
            )}
          >
            <Route path="/parent" element={page(ParentHomePage)} />
            <Route path="/parent/attendance" element={page(ParentAttendancePage)} />
            <Route path="/parent/consents" element={page(ParentConsentsPage)} />
            <Route path="/parent/fees" element={page(ParentFeesPage)} />
            <Route path="/parent/notices" element={page(ParentNoticesPage)} />
            <Route path="/parent/progress" element={page(ParentProgressPage)} />
            <Route path="/parent/receipts" element={page(ParentReceiptsPage)} />
            <Route path="/parent/child" element={page(ParentChildPage)} />
          </Route>

          {/* Gate terminal: full-screen kiosk, outside the school shell so a
              terminal at the gate is not buried under navigation chrome.
              Guarded to staff roles to match RoleAllStaff on /gate/scan. */}
          <Route path="/gate" element={guard(ACADEMIC_ROLES, page(KioskPage))} />

          {/* Teacher workspace */}
          <Route
            element={guard(
              ACADEMIC_ROLES,
              <Suspense fallback={layoutFallback}>
                <TeacherLayout>
                  <Outlet />
                </TeacherLayout>
              </Suspense>,
            )}
          >
            <Route path="/teacher/classes" element={page(MyClassesPage)} />
            <Route path="/teacher/grading" element={page(GradingGridPage)} />
            <Route path="/teacher/attendance" element={page(AttendanceRegisterPage)} />
            <Route path="/teacher/progress" element={page(ClassProgressPage)} />
            <Route path="/teacher/evidence" element={page(EvidenceCapturePage)} />
            <Route path="/teacher/remarks" element={page(LearnerRemarksPage)} />
            <Route path="/teacher/sync" element={page(SyncCentrePage)} />
            <Route path="/teacher/profile" element={page(ProfilePage)} />
          </Route>

          {/* Platform owner console */}
          <Route
            element={guard(
              SAAS_ROLES,
              <AdminHostGate>
                <Suspense fallback={layoutFallback}>
                  <SaaSLayout>
                    <Outlet />
                  </SaaSLayout>
                </Suspense>
              </AdminHostGate>,
            )}
          >
            <Route path="/saas-admin" element={<Navigate to="/platform/operations" replace />} />
            <Route path="/platform/desk" element={page(SaaSAdminDesk)} />
            <Route path="/platform/tenants" element={page(TenantRegistryPage)} />
            <Route path="/platform/tenants/onboarding" element={<Navigate to="/platform/onboard" replace />} />
            <Route path="/platform/tenants/:tenantId" element={page(TenantDetailPage)} />
            <Route path="/platform/onboard" element={page(TenantOnboardingPage)} />
            <Route path="/platform/tenants/:tenantId/setup" element={page(TenantSetupPage)} />
            <Route path="/platform/curriculum" element={page(CurriculumConfiguratorPage)} />
            <Route path="/platform/subscriptions" element={page(SubscriptionsPage)} />
            <Route path="/platform/integrations" element={page(IntegrationHealthPage)} />
            <Route path="/platform/impersonate" element={page(ImpersonationPage)} />
            <Route path="/platform/audit" element={page(PlatformAuditPage)} />
            <Route path="/platform/exports" element={page(PlatformExportsPage)} />
            <Route path="/platform/reference-data" element={page(PlatformReferenceDataPage)} />
            <Route path="/platform/operations" element={page(OperationsCentrePage)} />
            <Route path="/platform/*" element={<Navigate to="/platform/operations" replace />} />
          </Route>
        </Route>

        {/* Public catch-all: unknown paths show a useful 404 page, never /login. */}
        <Route path="*" element={page(NotFoundPage)} />

              </Routes>
        </SchoolHostGate>
      </ErrorBoundary>
    </>
  );
}
