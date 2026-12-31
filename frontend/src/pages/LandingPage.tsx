import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  BookOpen,
  CalendarDays,
  Check,
  ChevronDown,
  CircleCheck,
  ClipboardCheck,
  FileText,
  GraduationCap,
  Heart,
  Languages,
  Lock,
  Mail,
  Menu,
  MessageCircle,
  Phone,
  QrCode,
  Receipt,
  ShieldCheck,
  Smartphone,
  Users,
  Wallet,
  WifiOff,
  X,
} from "lucide-react";
import { platformDomain, schoolHost } from "../lib/platformDomain";
import { mailtoHref, siteContact, whatsappHref } from "../lib/siteContact";
import { useFocusTrap } from "../lib/useFocusTrap";
import { onInstallPromptReady, requestInstall } from "../lib/installPrompt";
import LottiePlayer from "../components/LottiePlayer";

// Labels that never belong to a school; keep in step with tenantResolver.ts.
const RESERVED_CODES = new Set(["www", "app", "api", "admin", "platform", "static"]);
const SCHOOL_CODE_RE = /^[a-z0-9][a-z0-9-]*[a-z0-9]$/;

const NAV_LINKS = [
  { id: "features", key: "nav_features" },
  { id: "roles", key: "nav_roles" },
  { id: "pricing", key: "nav_pricing" },
  { id: "how", key: "nav_how" },
  { id: "questions", key: "nav_faq" },
];

const footerLinkClass =
  "inline-flex min-h-11 items-center rounded-lg text-sm text-brand-100/85 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white";

/** Turn "https://MandongoI.termly.co.ke/login" or " mandongoi " into "mandongoi". */
function normalizeSchoolCode(raw: string): string {
  let value = raw.trim().toLowerCase();
  value = value.replace(/^https?:\/\//, "").replace(/[/?#].*$/, "");
  if (value.endsWith(`.${platformDomain}`)) {
    value = value.slice(0, -(platformDomain.length + 1));
  }
  return value;
}

function LanguageToggle() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language?.startsWith("sw") ? "sw" : "en";

  const toggle = () => {
    const next = lang === "en" ? "sw" : "en";
    try {
      localStorage.setItem("app_lang", next);
    } catch {
      /* private mode */
    }
    i18n.changeLanguage(next);
  };

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={lang === "en" ? t("landing.switch_to_sw") : t("landing.switch_to_en")}
      className="inline-flex min-h-11 items-center rounded-lg border border-white dark:border-slate-800/20 px-3 text-xs font-semibold text-white/90 transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-brand-900"
    >
      {lang === "en" ? t("landing.switch_label_sw") : t("landing.switch_label_en")}
    </button>
  );
}

function Wordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <img src="/icons/icon.svg" alt="" className="h-8 w-8 rounded-lg" />
      <span className="font-display text-lg font-bold tracking-tight text-white">Termly</span>
    </span>
  );
}

function Eyebrow({ children, light = false }: { children: ReactNode; light?: boolean }) {
  return (
    <p
      className={`inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] ${
        light ? "text-accent-400" : "text-accent-700"
      }`}
    >
      <span aria-hidden="true" className={`h-px w-6 ${light ? "bg-accent-400" : "bg-accent-500"}`} />
      {children}
    </p>
  );
}

/** Gently reveals a block on scroll. Content is never hidden for long or for reduced-motion users. */
function Reveal({
  children,
  className = "",
  delay = 0,
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const reduced =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced || typeof IntersectionObserver === "undefined") {
      setShown(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setShown(true);
          observer.disconnect();
        }
      },
      { rootMargin: "0px 0px -32px 0px", threshold: 0.06 },
    );
    observer.observe(element);
    // Safety net: never leave content hidden if the observer never fires.
    const fallback = window.setTimeout(() => setShown(true), 1500);
    return () => {
      observer.disconnect();
      window.clearTimeout(fallback);
    };
  }, []);

  return (
    <div
      ref={ref}
      style={shown && delay ? { transitionDelay: `${delay}ms` } : undefined}
      className={`${className} ${
        shown ? "translate-y-0 opacity-100" : "translate-y-4 opacity-0"
      } transition-all duration-700 ease-out motion-reduce:translate-y-0 motion-reduce:opacity-100`}
    >
      {children}
    </div>
  );
}

function useActiveSection(): string {
  const [active, setActive] = useState("");

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const sections = NAV_LINKS.map((link) => document.getElementById(link.id)).filter(
      (section): section is HTMLElement => Boolean(section),
    );
    if (sections.length === 0) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        if (visible?.target.id) setActive(visible.target.id);
      },
      { rootMargin: "-35% 0px -55% 0px", threshold: [0, 0.1, 0.25] },
    );
    const onScroll = () => {
      if (window.scrollY < 200) setActive("");
    };
    sections.forEach((section) => observer.observe(section));
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", onScroll);
    };
  }, []);

  return active;
}

function useScrollProgress(): number {
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const root = document.documentElement;
      const max = root.scrollHeight - window.innerHeight;
      setProgress(max > 0 ? Math.min(100, Math.max(0, (window.scrollY / max) * 100)) : 0);
    };
    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  return progress;
}

function HeroDashboard() {
  const { t } = useTranslation();
  const learners = [
    { initials: "AO", name: "Amani Otieno", status: "present" as const },
    { initials: "ZK", name: "Zawadi Kamau", status: "present" as const },
    { initials: "BM", name: "Baraka Mutua", status: "absent" as const },
  ];

  return (
    <div
      aria-hidden="true"
      className="overflow-hidden rounded-2xl bg-white dark:bg-slate-800 shadow-lg shadow-brand-900/30 ring-1 ring-white/15"
    >
      <div className="flex items-center gap-2.5 border-b border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-3 py-2.5 sm:px-4 sm:py-3">
        <span className="flex shrink-0 gap-1.5">
          <span className="h-2 w-2 rounded-full bg-slate-300 dark:bg-slate-600" />
          <span className="h-2 w-2 rounded-full bg-slate-300 dark:bg-slate-600" />
          <span className="h-2 w-2 rounded-full bg-slate-300 dark:bg-slate-600" />
        </span>
        <div className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs text-muted-text ring-1 ring-slate-200 sm:text-xs">
          <Lock className="h-3 w-3 shrink-0 text-success-700" />
          <span className="truncate">{t("landing.preview_address")}</span>
        </div>
      </div>

      <div className="bg-slate-50 dark:bg-slate-900 p-3.5 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-800 text-xs font-bold text-white">
              MP
            </span>
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-brand-900 sm:text-sm">
                {t("landing.hero_dashboard_school")}
              </p>
              <p className="text-xs text-muted-text sm:text-xs">
                {t("landing.hero_dashboard_greeting")}
              </p>
            </div>
          </div>
          <span className="shrink-0 rounded-full bg-accent-50 px-2.5 py-1 text-xs font-semibold text-accent-700">
            {t("landing.hero_dashboard_term")}
          </span>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-2.5 sm:p-3">
            <div className="flex items-center gap-1.5 text-brand-700">
              <ClipboardCheck className="h-3.5 w-3.5 shrink-0" />
              <p className="truncate text-xs font-semibold uppercase tracking-wide text-muted-text sm:text-xs">
                {t("landing.hero_roll_label")}
              </p>
            </div>
            <p className="mt-2 text-sm font-bold leading-tight text-brand-900 sm:text-base">
              {t("landing.hero_roll_value")}
            </p>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
              <div className="h-full w-[93%] rounded-full bg-success-500" />
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-2.5 sm:p-3">
            <div className="flex items-center gap-1.5">
              <Wallet className="h-3.5 w-3.5 shrink-0 text-brand-700" />
              <p className="truncate text-xs font-semibold uppercase tracking-wide text-muted-text sm:text-xs">
                {t("landing.hero_fees_label")}
              </p>
            </div>
            <p className="mt-2 text-sm font-bold leading-tight text-brand-900 sm:text-base">
              {t("landing.hero_fees_value")}
            </p>
            <p className="mt-1.5 flex items-start gap-1 text-xs leading-snug text-success-700 sm:text-xs">
              <Check className="mt-px h-3 w-3 shrink-0" />
              <span>{t("landing.hero_fees_note")}</span>
            </p>
          </div>

          <div className="col-span-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-2.5 sm:col-span-1 sm:p-3">
            <div className="flex items-center gap-1.5">
              <FileText className="h-3.5 w-3.5 shrink-0 text-brand-700" />
              <p className="truncate text-xs font-semibold uppercase tracking-wide text-muted-text sm:text-xs">
                {t("landing.hero_cards_label")}
              </p>
            </div>
            <p className="mt-2 text-sm font-bold leading-tight text-brand-900 sm:text-base">
              {t("landing.hero_cards_value")}
            </p>
          </div>
        </div>

        <div className="mt-3 hidden rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-2.5 sm:block sm:p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-brand-900 sm:text-xs">
              {t("landing.feat_attendance_visual_label")}
            </p>
            <p className="text-xs text-muted-text sm:text-xs">
              {t("landing.feat_attendance_visual_grade")}
            </p>
          </div>
          <div className="mt-2 space-y-1.5">
            {learners.map((learner) => (
              <div key={learner.initials} className="flex items-center gap-2">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-100 text-xs font-bold text-brand-800">
                  {learner.initials}
                </span>
                <span className="min-w-0 flex-1 truncate text-xs font-medium text-brand-900 sm:text-xs">
                  {learner.name}
                </span>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold sm:text-xs ${
                    learner.status === "present"
                      ? "bg-success-50 text-success-700"
                      : "bg-danger-50 text-danger-700"
                  }`}
                >
                  {learner.status === "present"
                    ? t("landing.feat_attendance_visual_present")
                    : t("landing.feat_attendance_visual_absent")}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function HeroPhone() {
  const { t } = useTranslation();
  return (
    <div
      aria-hidden="true"
      className="overflow-hidden rounded-[1.5rem] border-[5px] border-brand-900 bg-white dark:bg-slate-800 shadow-lg ring-1 ring-white/20 sm:rounded-[1.75rem]"
    >
      <div className="bg-brand-800 px-3 pb-3 pt-4 text-white">
        <p className="text-xs font-medium uppercase tracking-wider text-brand-100/75">
          {t("landing.hero_phone_school")}
        </p>
        <p className="mt-0.5 text-xs font-semibold">{t("landing.hero_phone_title")}</p>
      </div>
      <div className="space-y-2 bg-slate-50 dark:bg-slate-900 p-2.5">
        <div className="flex items-center justify-between gap-2 rounded-lg bg-white dark:bg-slate-800 p-2 ring-1 ring-slate-100">
          <span className="text-xs text-slate-600 dark:text-slate-300">{t("landing.hero_phone_attendance_label")}</span>
          <span className="text-xs font-bold text-brand-900">
            {t("landing.hero_phone_attendance_value")}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2 rounded-lg bg-white dark:bg-slate-800 p-2 ring-1 ring-slate-100">
          <span className="text-xs text-slate-600 dark:text-slate-300">{t("landing.hero_phone_balance_label")}</span>
          <span className="text-xs font-bold text-brand-900">
            {t("landing.hero_phone_balance_value")}
          </span>
        </div>
        <div className="flex items-center gap-1.5 rounded-lg bg-success-50 p-2 text-xs font-semibold leading-snug text-success-700">
          <CircleCheck className="h-3 w-3 shrink-0" />
          <span>{t("landing.hero_phone_report")}</span>
        </div>
      </div>
    </div>
  );
}

function HeroMpesa() {
  const { t } = useTranslation();
  return (
    <div
      aria-hidden="true"
      className="rounded-xl bg-white dark:bg-slate-800 p-2.5 shadow-lg ring-1 ring-slate-900/10 sm:p-3"
    >
      <div className="flex items-start gap-2.5">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-success-50 text-success-700 sm:h-8 sm:w-8">
          <Check className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <p className="text-xs font-semibold leading-tight text-brand-900 sm:text-xs">
            {t("landing.hero_mpesa_title")}
          </p>
          <p className="mt-0.5 text-xs font-bold text-brand-900 sm:text-sm">
            {t("landing.hero_mpesa_amount")}
          </p>
          <p className="mt-0.5 text-xs leading-snug text-muted-text sm:text-xs">
            {t("landing.hero_mpesa_note")}
          </p>
        </div>
      </div>
    </div>
  );
}

function AttendanceMock() {
  const { t } = useTranslation();
  const learners = [
    { initials: "AO", name: "Amani Otieno", status: "present" as const },
    { initials: "ZK", name: "Zawadi Kamau", status: "late" as const },
    { initials: "BM", name: "Baraka Mutua", status: "absent" as const },
  ];
  const statusClass = {
    present: "bg-success-50 text-success-700",
    late: "bg-warning-50 text-warning-700",
    absent: "bg-danger-50 text-danger-700",
  };
  const statusLabel = {
    present: t("landing.feat_attendance_visual_present"),
    late: t("landing.feat_attendance_visual_late"),
    absent: t("landing.feat_attendance_visual_absent"),
  };

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-3.5 shadow-sm sm:p-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold text-brand-900">
          {t("landing.feat_attendance_visual_label")}
        </p>
        <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700">
          {t("landing.feat_attendance_visual_grade")}
        </span>
      </div>
      <div className="mt-3 space-y-2">
        {learners.map((learner) => (
          <div
            key={learner.initials}
            className="flex items-center gap-2.5 rounded-lg border border-slate-100 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 px-2.5 py-2"
          >
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-100 text-xs font-bold text-brand-800">
              {learner.initials}
            </span>
            <span className="min-w-0 flex-1 truncate text-xs font-medium text-brand-900">
              {learner.name}
            </span>
            <span
              className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${statusClass[learner.status]}`}
            >
              {statusLabel[learner.status]}
            </span>
          </div>
        ))}
      </div>
      <div className="mt-3 flex items-center justify-between gap-2">
        <p className="text-xs text-muted-text">{t("landing.hero_roll_value")}</p>
        <span className="rounded-lg bg-brand-800 px-3 py-1.5 text-xs font-semibold text-white">
          {t("landing.feat_attendance_visual_save")}
        </span>
      </div>
    </div>
  );
}

function FeesMock() {
  const { t } = useTranslation();
  return (
    <div className="rounded-xl bg-brand-900 p-4 text-white shadow-lg sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-brand-100">{t("landing.feat_finance_visual_invoice")}</p>
        <span className="inline-flex items-center gap-1 rounded-full bg-status-live/15 px-2 py-0.5 text-xs font-semibold text-status-live">
          <Check className="h-3 w-3" />
          {t("landing.feat_finance_visual_paid")}
        </span>
      </div>
      <p className="mt-3 text-2xl font-bold tracking-tight text-white">
        {t("landing.feat_finance_visual_amount")}
      </p>
      <div className="mt-4 border-t border-dashed border-white dark:border-slate-800/15 pt-3">
        <div className="flex items-start gap-2">
          <Receipt className="mt-0.5 h-4 w-4 shrink-0 text-accent-400" />
          <p className="text-xs leading-snug text-brand-100">
            {t("landing.feat_finance_visual_receipt")}
          </p>
        </div>
      </div>
    </div>
  );
}

function ReportCardMock() {
  const { t } = useTranslation();
  const rows = [
    { label: t("landing.feat_cbc_visual_line_1"), level: t("landing.feat_cbc_visual_level_1"), high: true },
    { label: t("landing.feat_cbc_visual_line_2"), level: t("landing.feat_cbc_visual_level_2"), high: false },
    { label: t("landing.feat_cbc_visual_line_3"), level: t("landing.feat_cbc_visual_level_3"), high: false },
  ];
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-3.5 shadow-sm sm:p-4">
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-700 pb-2.5">
        <p className="text-xs font-semibold text-brand-900">{t("landing.feat_cbc_visual_title")}</p>
        <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700">
          {t("landing.feat_cbc_visual_grade")}
        </span>
      </div>
      <div className="mt-2.5 space-y-2">
        {rows.map((row) => (
          <div key={row.label} className="flex items-center justify-between gap-2">
            <span className="truncate text-xs font-medium text-brand-900">{row.label}</span>
            <span
              className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${
                row.high ? "bg-success-50 text-success-700" : "bg-brand-50 text-brand-700"
              }`}
            >
              {row.level}
            </span>
          </div>
        ))}
      </div>
      <p className="mt-3 flex items-start gap-1.5 border-t border-slate-100 dark:border-slate-700 pt-2.5 text-xs leading-snug text-muted-text">
        <Check className="mt-px h-3 w-3 shrink-0 text-success-700" />
        <span>{t("landing.feat_cbc_visual_footer")}</span>
      </p>
    </div>
  );
}

function ParentMessagesMock() {
  const { t } = useTranslation();
  const messages = [
    { icon: CalendarDays, text: t("landing.feat_parents_visual_message_1") },
    { icon: FileText, text: t("landing.feat_parents_visual_message_2") },
    { icon: CircleCheck, text: t("landing.feat_parents_visual_message_3") },
  ];
  return (
    <div className="rounded-xl bg-white dark:bg-slate-800 p-3.5 shadow-xl sm:p-4">
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-700 pb-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
            <Smartphone className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-brand-900">
              {t("landing.hero_phone_title")}
            </p>
            <p className="text-xs text-muted-text">{t("landing.hero_phone_school")}</p>
          </div>
        </div>
        <span className="shrink-0 rounded-full bg-success-50 px-2 py-0.5 text-xs font-semibold text-success-700">
          {t("landing.hero_phone_attendance_value")}
        </span>
      </div>
      <ul className="mt-3 space-y-2">
        {messages.map((message, index) => (
          <li key={index} className="flex items-start gap-2.5 rounded-lg bg-slate-50 dark:bg-slate-900 px-2.5 py-2">
            <span className="mt-px flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white dark:bg-slate-800 text-brand-700 ring-1 ring-slate-200">
              <message.icon className="h-3.5 w-3.5" />
            </span>
            <span className="text-xs leading-snug text-slate-700 dark:text-slate-200">{message.text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function InstallSection() {
  const { t } = useTranslation();
  const [promptReady, setPromptReady] = useState(false);
  const [installed, setInstalled] = useState(false);
  const [showHelp, setShowHelp] = useState(false);

  useEffect(() => {
    let mounted = true;
    const standalone =
      typeof window !== "undefined" &&
      (window.matchMedia?.("(display-mode: standalone)").matches ||
        (window.navigator as unknown as { standalone?: boolean }).standalone === true);
    if (standalone) setInstalled(true);
    const unsubscribe = onInstallPromptReady((event) => {
      if (mounted) setPromptReady(Boolean(event));
    });
    const onInstalled = () => {
      setInstalled(true);
      setPromptReady(false);
    };
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      mounted = false;
      unsubscribe();
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  const isIOS = /iphone|ipad|ipod/i.test(ua);
  const benefits = ["install_benefit_offline", "install_benefit_homescreen", "install_benefit_fast"];

  const handleInstall = async () => {
    if (!promptReady) {
      setShowHelp(true);
      return;
    }
    const accepted = await requestInstall();
    if (accepted) setInstalled(true);
    else setShowHelp(true);
  };

  return (
    <section id="install" className="bg-brand-50 py-12 sm:py-24">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <Reveal className="grid gap-8 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 shadow-sm sm:p-8 lg:grid-cols-[1.15fr_0.85fr] lg:items-center">
          <div>
            <Eyebrow>{t("landing.install_eyebrow")}</Eyebrow>
            <h2 className="mt-3 font-display text-3xl font-bold tracking-tight text-brand-900 sm:text-4xl">
              {t("landing.install_title")}
            </h2>
            <p className="mt-4 max-w-xl text-base leading-relaxed text-slate-600 dark:text-slate-300 sm:text-lg">
              {t("landing.install_body")}
            </p>
            <ul className="mt-5 space-y-2.5 text-sm text-slate-700 dark:text-slate-200 sm:text-base">
              {benefits.map((key) => (
                <li key={key} className="flex items-start gap-2.5">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-300" aria-hidden="true" />
                  <span>{t(`landing.${key}`)}</span>
                </li>
              ))}
            </ul>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              {installed ? (
                <p role="status" className="inline-flex items-center gap-2 rounded-xl bg-success-50 px-4 py-3 text-sm font-semibold text-success-700">
                  <CircleCheck className="h-4 w-4" aria-hidden="true" />
                  {t("landing.install_installed")}
                </p>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleInstall()}
                  className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-brand-800 px-5 text-sm font-semibold text-white transition-colors hover:bg-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2"
                >
                  <Smartphone className="h-4 w-4" aria-hidden="true" />
                  {t("landing.install_button")}
                </button>
              )}
              {!installed && (
                <button
                  type="button"
                  onClick={() => setShowHelp((value) => !value)}
                  aria-expanded={showHelp || !promptReady || isIOS}
                  className="inline-flex min-h-11 items-center rounded-lg px-2 text-sm font-semibold text-brand-800 underline underline-offset-4 hover:text-brand-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
                >
                  {t("landing.install_how_title")}
                </button>
              )}
            </div>
            {!installed && (showHelp || !promptReady || isIOS) && (
              <div className="mt-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-4 text-sm leading-relaxed text-slate-700 dark:text-slate-200">
                {!promptReady && <p className="font-medium text-brand-900">{t("landing.install_prompt_unavailable")}</p>}
                <ul className="mt-2 space-y-1.5">
                  {(isIOS
                    ? ["install_how_ios"]
                    : ["install_how_android", "install_how_desktop"]
                  ).map((key) => (
                    <li key={key}>{t(`landing.${key}`)}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          <div className="hidden flex-col gap-4 lg:flex">
            <div aria-hidden="true" className="rounded-2xl bg-brand-900 p-6 text-white">
              <div className="mx-auto w-40 rounded-[1.75rem] border-4 border-brand-700 bg-white dark:bg-slate-800 p-3 shadow-lg">
                <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-slate-300 dark:bg-slate-600" />
                <div className="rounded-xl bg-brand-900 p-3 text-left">
                  <p className="text-[0.65rem] font-semibold uppercase tracking-wider text-accent-400">Termly</p>
                  <p className="mt-1 text-sm font-semibold">Today&apos;s roll</p>
                  <div className="mt-3 space-y-1.5">
                    <div className="h-2 w-full rounded bg-white dark:bg-slate-800/20" />
                    <div className="h-2 w-4/5 rounded bg-white dark:bg-slate-800/20" />
                    <div className="h-2 w-2/3 rounded bg-white dark:bg-slate-800/20" />
                  </div>
                  <div className="mt-3 inline-flex items-center gap-1 rounded-md bg-emerald-500/20 px-2 py-1 text-[0.6rem] font-semibold text-emerald-200">
                    <WifiOff className="h-3 w-3" /> {t("landing.install_offline_ready")}
                  </div>
                </div>
              </div>
            </div>
            <div aria-hidden="true" className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 text-slate-900 shadow-sm">
              <p className="text-xs font-semibold uppercase tracking-wider text-brand-700">{t("landing.install_android_label")}</p>
              <p className="mt-1 text-sm font-semibold text-brand-900">{t("landing.install_android_title")}</p>
              <div className="mt-3 rounded-xl bg-slate-50 dark:bg-slate-900 p-3 ring-1 ring-slate-200">
                <div className="flex items-center justify-between gap-2 rounded-lg bg-white dark:bg-slate-800 px-3 py-2 ring-1 ring-slate-200">
                  <span className="truncate text-xs font-medium text-slate-600 dark:text-slate-300">termly.co.ke</span>
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                    <span className="text-xs font-bold">⋮</span>
                  </span>
                </div>
                <div className="mt-2 rounded-lg bg-brand-800 px-3 py-2 text-xs font-semibold text-white shadow-sm">
                  {t("landing.install_android_action")}
                </div>
                <p className="mt-2 text-[0.65rem] leading-snug text-slate-500">
                  {t("landing.install_android_note")}
                </p>
              </div>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

function RoleTabs({ roles }: { roles: { icon: typeof GraduationCap; title: string; body: string }[] }) {
  const { t } = useTranslation();
  const [active, setActive] = useState(0);
  const current = roles[active];
  if (!current) return null;
  const Icon = current.icon;
  return (
    <div className="mt-10 overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-card">
      <div className="flex border-b border-slate-200 dark:border-slate-700 overflow-x-auto">
        {roles.map((role, index) => {
          const TabIcon = role.icon;
          const isActive = index === active;
          return (
            <button
              key={role.title}
              type="button"
              onClick={() => setActive(index)}
              className={`flex flex-1 min-w-[120px] items-center justify-center gap-2 px-4 py-3.5 text-sm font-semibold transition-colors ${
                isActive
                  ? "text-brand-700 border-b-2 border-brand-700 bg-brand-50/60"
                  : "text-slate-500 hover:text-slate-700"
              }`}
            >
              <TabIcon className="h-4 w-4 shrink-0" />
              <span className="truncate">{role.title}</span>
            </button>
          );
        })}
      </div>
      <div className="grid gap-6 p-6 sm:p-8">
        <div>
          <div className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-brand-800 text-white">
            <Icon className="h-5 w-5" />
          </div>
          <h3 className="mt-4 text-xl font-semibold tracking-tight text-brand-900 sm:text-2xl">
            {current.title}
          </h3>
          <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-300 sm:text-base">
            {current.body}
          </p>
          <ul className="mt-5 space-y-2.5 text-sm text-slate-700 dark:text-slate-200">
            <li className="flex items-start gap-2.5">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-success-700" />
              <span>{t("landing.role_bullet_access")}</span>
            </li>
            <li className="flex items-start gap-2.5">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-success-700" />
              <span>{t("landing.role_bullet_isolation")}</span>
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
}

export default function LandingPage() {
  const { t } = useTranslation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [code, setCode] = useState("");
  const [findErrorKey, setFindErrorKey] = useState<"" | "find_error" | "find_error_reserved">("");
  const [findLoading, setFindLoading] = useState(false);
  const [demoSent, setDemoSent] = useState(false);
  const menuPanelRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const location = useLocation();
  const activeSection = useActiveSection();
  const progress = useScrollProgress();

  useFocusTrap(menuOpen, menuPanelRef, () => setMenuOpen(false), menuButtonRef);

  useEffect(() => {
    if (!menuOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [menuOpen]);

  useEffect(() => {
    const id = location.hash.replace(/^#/, "");
    if (!id) return;
    const timer = window.setTimeout(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [location.hash]);

  const handleFind = (event: FormEvent) => {
    event.preventDefault();
    const value = normalizeSchoolCode(code);
    const valid = SCHOOL_CODE_RE.test(value) && value.length >= 3 && value.length <= 30;
    if (!valid) {
      setFindLoading(false);
      setFindErrorKey("find_error");
      return;
    }
    if (RESERVED_CODES.has(value)) {
      setFindLoading(false);
      setFindErrorKey("find_error_reserved");
      return;
    }
    setFindErrorKey("");
    setFindLoading(true);
    window.location.assign(`https://${schoolHost(value)}/login`);
  };

  const handleDemoSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const value = (name: string) => String(data.get(name) ?? "").trim();
    const school = value("school") || "school";
    const lines = [
      ["Name", value("name")],
      ["School", value("school")],
      ["Role", value("role")],
      ["Email or phone", value("contact")],
      ["Learner count", value("learners")],
      ["How fees are collected", value("fees")],
      ["Message", value("message")],
    ]
      .filter(([, item]) => item)
      .map(([label, item]) => `${label}: ${item}`)
      .join("\n");
    setDemoSent(true);
    window.location.href = mailtoHref(`Termly demo request: ${school}`, `Please contact me about a Termly demo.\n\n${lines}`);
  };

  const directDemoHref = mailtoHref(
    "Termly demo request",
    "Please contact me about a Termly demo.\n\nSchool:\nName:\nRole:\nEmail or phone:\nLearner count:\nHow fees are collected:\n",
  );
  const whatsapp = whatsappHref();

  const trustItems = [
    { icon: Lock, text: t("landing.trust_1") },
    { icon: Receipt, text: t("landing.trust_2") },
    { icon: WifiOff, text: t("landing.trust_3") },
    { icon: Languages, text: t("landing.trust_4") },
  ];

  const roles = [
    { icon: GraduationCap, title: t("landing.role_head_title"), body: t("landing.role_head_quote") },
    { icon: Wallet, title: t("landing.role_bursar_title"), body: t("landing.role_bursar_quote") },
    { icon: BookOpen, title: t("landing.role_teacher_title"), body: t("landing.role_teacher_quote") },
    { icon: Heart, title: t("landing.role_parent_title"), body: t("landing.role_parent_quote") },
  ];

  const steps = [
    { title: t("landing.how_step_1_title"), body: t("landing.how_step_1_body") },
    { title: t("landing.how_step_2_title"), body: t("landing.how_step_2_body") },
    { title: t("landing.how_step_3_title"), body: t("landing.how_step_3_body") },
  ];

  const faqs = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((number) => ({
    question: t(`landing.faq_${number}_q`),
    answer: t(`landing.faq_${number}_a`),
  }));

  return (
    <div className="min-h-screen bg-white dark:bg-slate-800 font-sans text-slate-900 dark:text-slate-100">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-brand-900"
      >
        {t("landing.skip_link")}
      </a>

      <header className="sticky top-0 z-50 border-b border-white dark:border-slate-800/10 bg-brand-900">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <a
            href="#top"
            aria-label="Termly"
            className="inline-flex min-h-11 shrink-0 items-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <Wordmark />
          </a>

          <nav aria-label="Page sections" className="hidden items-center gap-0.5 lg:flex">
            {NAV_LINKS.map((link) => (
              <a
                key={link.id}
                href={`#${link.id}`}
                aria-current={activeSection === link.id ? "location" : undefined}
                className={`relative inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white ${
                  activeSection === link.id
                    ? "text-white"
                    : "text-brand-100/80 hover:text-white"
                }`}
              >
                {t(`landing.${link.key}`)}
                {activeSection === link.id && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-3 bottom-0.5 h-0.5 rounded-full bg-accent-400"
                  />
                )}
              </a>
            ))}
          </nav>

          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <a
              href="#find-school"
              className="hidden min-h-11 items-center rounded-lg border border-white/30 px-3 text-sm font-semibold text-white/90 transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white lg:inline-flex"
            >
              {t("landing.header_open_school")}
            </a>
            <LanguageToggle />
            <a
              href="#demo"
              className="hidden min-h-11 items-center gap-2 rounded-lg bg-white dark:bg-slate-800 px-4 text-sm font-semibold text-brand-900 transition-colors hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-brand-900 sm:inline-flex"
            >
              {t("landing.header_cta")}
              <ArrowDown className="h-4 w-4" aria-hidden="true" />
            </a>
            <button
              ref={menuButtonRef}
              type="button"
              onClick={() => setMenuOpen((open) => !open)}
              aria-expanded={menuOpen}
              aria-controls="mobile-menu"
              aria-label={menuOpen ? t("landing.close_menu") : t("landing.open_menu")}
              className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-white dark:border-slate-800/20 text-white transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white lg:hidden"
            >
              {menuOpen ? <X className="h-5 w-5" aria-hidden="true" /> : <Menu className="h-5 w-5" aria-hidden="true" />}
            </button>
          </div>
        </div>
        <div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-0.5 bg-white dark:bg-slate-800/10">
          <div className="h-full bg-accent-400" style={{ width: `${progress}%` }} />
        </div>

        {menuOpen && (
          <div
            ref={menuPanelRef}
            id="mobile-menu"
            role="dialog"
            aria-modal="true"
            aria-label={t("landing.menu_label")}
            tabIndex={-1}
            className="absolute inset-x-0 top-full max-h-[calc(100dvh-4rem)] overflow-y-auto border-t border-white dark:border-slate-800/10 bg-brand-900 px-4 pb-6 pt-3 shadow-lg focus:outline-none lg:hidden"
          >
            <nav aria-label="Page sections" className="flex flex-col">
              {NAV_LINKS.map((link) => (
                <a
                  key={link.id}
                  href={`#${link.id}`}
                  onClick={() => setMenuOpen(false)}
                  className="flex min-h-12 items-center border-b border-white dark:border-slate-800/10 text-base font-medium text-brand-100 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white"
                >
                  {t(`landing.${link.key}`)}
                </a>
              ))}
            </nav>
            <a
              href="#find-school"
              onClick={() => setMenuOpen(false)}
              className="mt-5 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-white dark:bg-slate-800 px-4 text-sm font-semibold text-brand-900 transition-colors hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              {t("landing.lookup_cta")}
              <ArrowDown className="h-4 w-4" aria-hidden="true" />
            </a>
            <a
              href="#demo"
              onClick={() => setMenuOpen(false)}
              className="mt-3 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-white dark:border-slate-800/25 px-4 text-sm font-semibold text-white transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              {t("landing.header_cta")}
              <ArrowDown className="h-4 w-4" aria-hidden="true" />
            </a>
          </div>
        )}
      </header>

      <main id="main" tabIndex={-1} inert={menuOpen} className="focus:outline-none">
        <section id="top" className="relative overflow-hidden bg-brand-900 text-white">
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
            <svg className="absolute inset-0 h-full w-full opacity-[0.07]">
              <defs>
                <pattern id="landing-grid" width="48" height="48" patternUnits="userSpaceOnUse">
                  <path d="M 48 0 L 0 0 0 48" fill="none" stroke="white" strokeWidth="0.7" />
                </pattern>
              </defs>
              <rect width="100%" height="100%" fill="url(#landing-grid)" />
            </svg>
          </div>

          <div className="relative mx-auto grid max-w-6xl gap-8 px-4 pb-16 pt-8 sm:px-6 sm:pb-24 sm:pt-16 lg:grid-cols-[1.04fr_0.96fr] lg:items-center lg:gap-10 lg:px-8 lg:pb-24 lg:pt-20">
            <div>
              <p className="inline-flex items-center gap-2 rounded-full border border-white dark:border-slate-800/15 bg-white dark:bg-slate-800/5 px-3.5 py-1.5 text-xs font-medium text-brand-100">
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-accent-400" />
                {t("landing.eyebrow")}
              </p>
              <h1 className="mt-5 max-w-xl font-display text-4xl font-bold leading-[1.08] tracking-tight text-white sm:text-5xl lg:text-[3.55rem] animate-fade-in">
                {t("landing.hero_title")}
              </h1>
              <p className="mt-5 max-w-xl text-base leading-relaxed text-brand-100/90 sm:text-lg animate-fade-in" style={{ animationDelay: "120ms" }}>
                {t("landing.hero_body")}
              </p>

              <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center">
                <a
                  href="#demo"
                  className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-white dark:bg-slate-800 px-5 text-sm font-semibold text-brand-900 shadow-lg shadow-brand-900/30 transition-colors hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-brand-900"
                >
                  {t("landing.hero_cta_primary")}
                  <ArrowDown className="h-4 w-4" aria-hidden="true" />
                </a>
                <a
                  href="#find-school"
                  className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-white dark:border-slate-800/25 px-5 text-sm font-semibold text-white transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                >
                  {t("landing.hero_cta_secondary")}
                  <ArrowDown className="h-4 w-4" aria-hidden="true" />
                </a>
              </div>

              <ul className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-brand-100/85 sm:text-sm">
                {["hero_note_1", "hero_note_2", "hero_note_3"].map((key) => (
                  <li key={key} className="inline-flex items-center gap-1.5">
                    <Check className="h-3.5 w-3.5 shrink-0 text-status-live" />
                    {t(`landing.${key}`)}
                  </li>
                ))}
              </ul>
            </div>

            <figure className="relative mx-auto mt-2 w-full max-w-[520px] lg:mx-0 lg:mt-0 lg:max-w-none">
              <HeroDashboard />
              {/* The phone and M-Pesa cards sit below the dashboard so they
                  never cover attendance rows at laptop widths. */}
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,180px)_minmax(0,240px)] sm:items-end sm:justify-between">
                <div className="hidden sm:block">
                  <HeroPhone />
                </div>
                <div className="w-full sm:justify-self-end">
                  <HeroMpesa />
                  <LottiePlayer
                    src="https://assets5.lottiefiles.com/packages/lf20_kcvsr3vl.json"
                    autoplay
                    loop
                    style={{ width: "180px", height: "180px", margin: "0 auto" }}
                    title="M-Pesa payment prompt"
                  />
                </div>
              </div>
              <figcaption className="mt-4 text-center text-xs italic text-brand-100/60 sm:text-right">
                {t("landing.hero_visual_caption")}
              </figcaption>
            </figure>
          </div>
        </section>

        <section className="relative z-10 -mt-10 px-4 sm:-mt-12 sm:px-6 lg:px-8">
          <div className="mx-auto grid max-w-6xl grid-cols-1 gap-3 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 shadow-xl shadow-brand-900/10 sm:grid-cols-2 sm:p-5 lg:grid-cols-4 lg:gap-4">
            {trustItems.map((item) => (
              <div key={item.text} className="flex items-center gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
                  <item.icon className="h-4 w-4" />
                </span>
                <p className="text-xs font-medium leading-snug text-brand-900 sm:text-sm">
                  {item.text}
                </p>
              </div>
            ))}
          </div>
        </section>

        <section className="border-y border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 py-8">
          <div className="mx-auto max-w-6xl px-4 text-center sm:px-6 lg:px-8">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-5">
              {t("landing.social_proof_heading")}
            </p>
            <div className="flex flex-wrap justify-center items-center gap-6 md:gap-12 opacity-60 grayscale">
              <span className="text-lg font-bold text-slate-600">{t("landing.social_proof_cat_1")}</span>
              <span className="text-lg font-bold text-slate-600">{t("landing.social_proof_cat_2")}</span>
              <span className="text-lg font-bold text-slate-600">{t("landing.social_proof_cat_3")}</span>
              <span className="text-lg font-bold text-slate-600">{t("landing.social_proof_cat_4")}</span>
            </div>
          </div>
        </section>

        <section id="features" className="bg-white dark:bg-slate-800 py-12 sm:py-24">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <Reveal className="max-w-3xl">
              <Eyebrow>{t("landing.features_eyebrow")}</Eyebrow>
              <h2 className="mt-3 font-display text-3xl font-bold tracking-tight text-brand-900 sm:text-4xl lg:text-[2.75rem] lg:leading-[1.12]">
                {t("landing.features_title")}
              </h2>
              <p className="mt-4 text-base leading-relaxed text-slate-600 dark:text-slate-300 sm:text-lg">
                {t("landing.features_body")}
              </p>
              <p className="mt-2 text-xs text-muted-text">{t("landing.features_illustrative")}</p>
            </Reveal>

            <div className="mt-10 grid gap-5 md:grid-cols-2 lg:grid-cols-6 lg:gap-6">
              <Reveal className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 shadow-sm transition-shadow duration-300 hover:-translate-y-1 hover:shadow-lg hover:shadow-brand-900/5 sm:p-7 lg:col-span-4">
                <div className="grid gap-6 lg:grid-cols-[1fr_1.05fr] lg:items-center">
                  <div>
                    <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-brand-800 text-white">
                      <ClipboardCheck className="h-5 w-5" />
                    </span>
                    <h3 className="mt-4 text-xl font-semibold tracking-tight text-brand-900 sm:text-2xl">
                      {t("landing.feat_attendance_title")}
                    </h3>
                    <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300 sm:text-base">
                      {t("landing.feat_attendance_body")}
                    </p>
                  </div>
                  <div aria-hidden="true" className="hidden rounded-xl bg-brand-50 p-3 sm:block sm:p-4">
                    <AttendanceMock />
                  </div>
                </div>
              </Reveal>

              <Reveal
                delay={80}
                className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-5 sm:p-7 lg:col-span-2"
              >
                <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-brand-800 text-white">
                  <Wallet className="h-5 w-5" />
                </span>
                <h3 className="mt-4 text-xl font-semibold tracking-tight text-brand-900 sm:text-2xl">
                  {t("landing.feat_finance_title")}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300 sm:text-base">
                  {t("landing.feat_finance_body")}
                </p>
                <div aria-hidden="true" className="mt-5 hidden sm:block">
                  <FeesMock />
                </div>
              </Reveal>

              <Reveal
                delay={120}
                className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-5 sm:p-7 lg:col-span-2"
              >
                <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-brand-800 text-white">
                  <BookOpen className="h-5 w-5" />
                </span>
                <h3 className="mt-4 text-xl font-semibold tracking-tight text-brand-900 sm:text-2xl">
                  {t("landing.feat_cbc_title")}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300 sm:text-base">
                  {t("landing.feat_cbc_body")}
                </p>
                <div aria-hidden="true" className="mt-5 hidden sm:block">
                  <ReportCardMock />
                </div>
              </Reveal>

              <Reveal
                delay={160}
                className="rounded-2xl border border-brand-700 bg-brand-800 p-5 text-white sm:p-7 lg:col-span-4"
              >
                <div className="grid gap-6 lg:grid-cols-[1fr_1.05fr] lg:items-center">
                  <div>
                    <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-white dark:bg-slate-800/10 text-white">
                      <Users className="h-5 w-5" />
                    </span>
                    <h3 className="mt-4 text-xl font-semibold tracking-tight text-white sm:text-2xl">
                      {t("landing.feat_parents_title")}
                    </h3>
                    <p className="mt-2 text-sm leading-relaxed text-brand-100/90 sm:text-base">
                      {t("landing.feat_parents_body")}
                    </p>
                  </div>
                  <div aria-hidden="true" className="hidden sm:block">
                    <ParentMessagesMock />
                  </div>
                </div>
              </Reveal>

              <Reveal
                delay={200}
                className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-5 sm:p-7 lg:col-span-3"
              >
                <div className="flex items-start gap-4">
                  <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-800 text-white">
                    <QrCode className="h-5 w-5" />
                  </span>
                  <div>
                    <h3 className="text-lg font-semibold tracking-tight text-brand-900 sm:text-xl">
                      {t("landing.feat_gate_title")}
                    </h3>
                    <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300 sm:text-base">
                      {t("landing.feat_gate_body")}
                    </p>
                  </div>
                </div>
                <div
                  aria-hidden="true"
                  className="mt-5 flex items-center gap-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-3"
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-800 text-white">
                    <QrCode className="h-5 w-5" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-brand-900">
                      {t("landing.feat_gate_badge_title")}
                    </p>
                    <p className="text-xs text-muted-text">{t("landing.feat_gate_badge_note")}</p>
                  </div>
                  <span className="ml-auto flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-success-50 text-success-700">
                    <Check className="h-3.5 w-3.5" />
                  </span>
                </div>
              </Reveal>

              <Reveal
                delay={240}
                className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-5 sm:p-7 lg:col-span-3"
              >
                <div className="flex items-start gap-4">
                  <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-800 text-white">
                    <ShieldCheck className="h-5 w-5" />
                  </span>
                  <div>
                    <h3 className="text-lg font-semibold tracking-tight text-brand-900 sm:text-xl">
                      {t("landing.feat_records_title")}
                    </h3>
                    <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300 sm:text-base">
                      {t("landing.feat_records_body")}
                    </p>
                  </div>
                </div>
                <div className="mt-5 flex flex-wrap gap-2">
                  {["feat_records_chip_1", "feat_records_chip_2", "feat_records_chip_3"].map((key) => (
                    <span
                      key={key}
                      className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-brand-800"
                    >
                      <Check className="h-3 w-3 shrink-0 text-success-700" />
                      {t(`landing.${key}`)}
                    </span>
                  ))}
                </div>
              </Reveal>
            </div>
          </div>
        </section>

        <section id="roles" className="bg-brand-50 py-12 sm:py-24">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <Reveal className="mx-auto max-w-2xl text-center">
              <Eyebrow>{t("landing.roles_eyebrow")}</Eyebrow>
              <h2 className="mt-3 font-display text-3xl font-bold tracking-tight text-brand-900 sm:text-4xl lg:text-[2.75rem] lg:leading-[1.12]">
                {t("landing.roles_title")}
              </h2>
              <p className="mt-4 text-base leading-relaxed text-slate-600 dark:text-slate-300 sm:text-lg">
                {t("landing.roles_body")}
              </p>
            </Reveal>

            <RoleTabs roles={roles} />
          </div>
        </section>

        <section id="timetable" className="bg-slate-50 dark:bg-slate-900 py-12 sm:py-24">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <Reveal className="mx-auto max-w-2xl text-center">
              <Eyebrow>{t("landing.timetable_eyebrow")}</Eyebrow>
              <h2 className="mt-3 font-display text-3xl font-bold tracking-tight text-brand-900 sm:text-4xl lg:text-[2.75rem] lg:leading-[1.12]">
                {t("landing.timetable_title")}
              </h2>
              <p className="mt-4 text-base leading-relaxed text-slate-600 dark:text-slate-300 sm:text-lg">
                {t("landing.timetable_body")}
              </p>
            </Reveal>
            <Reveal className="mx-auto mt-9 max-w-3xl rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 sm:p-8">
              <ul className="grid gap-3 sm:grid-cols-2 text-sm leading-relaxed text-slate-700 dark:text-slate-200 sm:text-base">
                <li className="flex items-start gap-2.5"><Check className="mt-0.5 h-4 w-4 shrink-0 text-success-700" /><span>{t("landing.timetable_bullet_1")}</span></li>
                <li className="flex items-start gap-2.5"><Check className="mt-0.5 h-4 w-4 shrink-0 text-success-700" /><span>{t("landing.timetable_bullet_2")}</span></li>
                <li className="flex items-start gap-2.5"><Check className="mt-0.5 h-4 w-4 shrink-0 text-success-700" /><span>{t("landing.timetable_bullet_3")}</span></li>
                <li className="flex items-start gap-2.5"><Check className="mt-0.5 h-4 w-4 shrink-0 text-success-700" /><span>{t("landing.timetable_bullet_4")}</span></li>
              </ul>
              <div className="mt-6 text-center">
                <a href="#demo" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-brand-800 px-5 text-sm font-semibold text-white transition-colors hover:bg-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2">
                  {t("landing.timetable_cta")} <ArrowDown className="h-4 w-4" />
                </a>
              </div>
            </Reveal>
          </div>
        </section>

        <section id="pricing" className="bg-white dark:bg-slate-800 py-12 sm:py-24">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <Reveal className="mx-auto max-w-2xl text-center">
              <Eyebrow>{t("landing.pricing_eyebrow")}</Eyebrow>
              <h2 className="mt-3 font-display text-3xl font-bold tracking-tight text-brand-900 sm:text-4xl lg:text-[2.75rem] lg:leading-[1.12]">
                {t("landing.pricing_title")}
              </h2>
              <p className="mt-4 text-base leading-relaxed text-slate-600 dark:text-slate-300 sm:text-lg">
                {t("landing.pricing_body")}
              </p>
            </Reveal>

            <Reveal className="mx-auto mt-9 max-w-4xl rounded-2xl border border-slate-200 dark:border-slate-700 bg-brand-50 p-5 sm:p-8">
              <div className="grid gap-5 md:grid-cols-[1.2fr_1fr] md:items-center">
                <ul className="space-y-3">
                  {["pricing_point_1", "pricing_point_2", "pricing_point_3"].map((key) => (
                    <li key={key} className="flex items-start gap-2.5 text-sm leading-relaxed text-slate-700 dark:text-slate-200 sm:text-base">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-success-700" aria-hidden="true" />
                      <span>{t(`landing.${key}`)}</span>
                    </li>
                  ))}
                </ul>
                <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5">
                  <p className="text-sm font-semibold text-brand-900">{t("landing.pricing_card_title")}</p>
                  <p className="mt-1 text-2xl font-bold tracking-tight text-brand-900">KES 150 <span className="text-sm font-medium text-slate-500">per learner / year</span></p>
                  <p className="mt-1 text-xs text-slate-500">Year 1 maintenance free. Contact us for a custom written quote.</p>
                  <p className="mt-1 text-sm leading-relaxed text-slate-600 dark:text-slate-300">{t("landing.pricing_note")}</p>
                  <a
                    href="#demo"
                    className="mt-4 inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-brand-800 px-4 text-sm font-semibold text-white transition-colors hover:bg-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2"
                  >
                    {t("landing.pricing_cta")}
                    <ArrowDown className="h-4 w-4" aria-hidden="true" />
                  </a>
                </div>
              </div>
            </Reveal>
          </div>
        </section>

        <section id="how" className="bg-white dark:bg-slate-800 py-12 sm:py-24">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <Reveal className="mx-auto max-w-2xl text-center">
              <Eyebrow>{t("landing.how_eyebrow")}</Eyebrow>
              <h2 className="mt-3 font-display text-3xl font-bold tracking-tight text-brand-900 sm:text-4xl lg:text-[2.75rem] lg:leading-[1.12]">
                {t("landing.how_title")}
              </h2>
              <p className="mt-4 text-base leading-relaxed text-slate-600 dark:text-slate-300 sm:text-lg">
                {t("landing.how_body")}
              </p>
            </Reveal>

            <div className="relative mt-10 grid gap-4 md:grid-cols-3 lg:gap-6">
              <div
                aria-hidden="true"
                className="absolute left-[16.6%] right-[16.6%] top-11 hidden h-px bg-slate-200 dark:bg-slate-700 md:block"
              />
              {steps.map((step, index) => (
                <Reveal
                  key={step.title}
                  delay={index * 90}
                  className="relative rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-6 sm:p-7"
                >
                  <span className="relative inline-flex h-11 w-11 items-center justify-center rounded-full bg-brand-900 text-sm font-bold text-white ring-4 ring-white">
                    {index + 1}
                  </span>
                  <h3 className="mt-5 text-lg font-semibold tracking-tight text-brand-900">
                    {step.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300 sm:text-base">
                    {step.body}
                  </p>
                </Reveal>
              ))}
            </div>

            <Reveal className="mt-9 text-center" delay={120}>
              <a
                href="#demo"
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-brand-800 px-5 text-sm font-semibold text-white transition-colors hover:bg-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2"
              >
                {t("landing.hero_cta_primary")}
                <ArrowDown className="h-4 w-4" aria-hidden="true" />
              </a>
            </Reveal>
          </div>
        </section>

        <section id="data-protection" className="bg-slate-50 dark:bg-slate-900 py-12 sm:py-24">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <Reveal className="relative overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-5 shadow-sm sm:p-10">
              <div className="grid gap-8 lg:grid-cols-[1fr_1fr] lg:items-center lg:gap-12">
                <div>
                  <div className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-success-50 text-success-600 mb-4">
                    <ShieldCheck className="h-6 w-6" />
                  </div>
                  <Eyebrow>{t("landing.data_eyebrow")}</Eyebrow>
                  <h2 className="mt-3 font-display text-3xl font-bold tracking-tight text-brand-900 sm:text-4xl">
                    {t("landing.data_title")}
                  </h2>
                  <p className="mt-4 max-w-xl text-base leading-relaxed text-slate-600 dark:text-slate-300">
                    {t("landing.data_body")}
                  </p>
                  <p className="mt-4 max-w-xl text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                    {t("landing.data_contact", { email: siteContact.email })}
                  </p>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  {[
                    { to: "/privacy", labelKey: "data_link_privacy", icon: ShieldCheck },
                    { to: "/terms", labelKey: "data_link_terms", icon: FileText },
                    { to: "/data-protection", labelKey: "data_link_protection", icon: Lock },
                    { to: "/dpa", labelKey: "data_link_dpa", icon: ClipboardCheck },
                  ].map((item) => (
                    <Link
                      key={item.to}
                      to={item.to}
                      className="group flex min-h-20 items-center gap-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 p-4 transition-colors hover:border-brand-600 hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700"
                    >
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-800 text-white">
                        <item.icon className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <span className="text-sm font-semibold text-brand-900">{t(`landing.${item.labelKey}`)}</span>
                      <ArrowRight className="ml-auto h-4 w-4 shrink-0 text-brand-700 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                    </Link>
                  ))}
                </div>
              </div>
            </Reveal>
          </div>
        </section>

        <section id="find-school" className="bg-white dark:bg-slate-800 pb-12 sm:pb-24">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <Reveal className="relative overflow-hidden rounded-2xl border border-brand-800 bg-brand-900 px-5 py-10 text-white shadow-lg shadow-brand-900/15 sm:px-10 sm:py-14 lg:px-14">
              <div className="relative grid gap-8 lg:grid-cols-[1fr_1.1fr] lg:items-center lg:gap-12">
                <div>
                  <Eyebrow light>{t("landing.find_eyebrow")}</Eyebrow>
                  <h2 className="mt-3 font-display text-3xl font-bold tracking-tight text-white sm:text-4xl">
                    {t("landing.find_title")}
                  </h2>
                  <p className="mt-4 max-w-md text-base leading-relaxed text-brand-100/90">
                    {t("landing.find_body")}
                  </p>
                  <p className="mt-4 flex max-w-md items-start gap-2.5 text-sm leading-relaxed text-brand-100/80">
                    <Lock className="mt-0.5 h-4 w-4 shrink-0 text-accent-400" aria-hidden="true" />
                    <span>{t("landing.find_help", { email: siteContact.email })}</span>
                  </p>
                </div>

                <form onSubmit={handleFind} noValidate className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 shadow-md sm:p-5">
                  <label
                    htmlFor="school-code"
                    className="block text-xs font-semibold uppercase tracking-wide text-brand-700"
                  >
                    {t("landing.find_label")}
                  </label>
                  <div className="mt-2 flex flex-col gap-2.5 sm:flex-row">
                    <div className="flex min-h-12 min-w-0 flex-1 items-center rounded-xl border border-field-border bg-white dark:bg-slate-800 px-3 transition-colors focus-within:border-brand-600 focus-within:ring-2 focus-within:ring-brand-600/20">
                      <input
                        id="school-code"
                        name="school-code"
                        type="text"
                        inputMode="text"
                        autoComplete="off"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        value={code}
                        onChange={(event) => {
                          setCode(event.target.value);
                          if (findErrorKey) setFindErrorKey("");
                        }}
                        placeholder={t("landing.find_placeholder")}
                        aria-invalid={findErrorKey ? true : undefined}
                        aria-describedby={findErrorKey ? "school-code-error" : "school-code-note"}
                        className="min-h-12 w-full min-w-0 bg-transparent py-2 text-base text-brand-900 placeholder:text-muted-text focus:outline-none"
                      />
                      <span className="hidden shrink-0 pl-1 text-sm text-muted-text sm:inline">
                        .{platformDomain}
                      </span>
                    </div>
                    <button
                      type="submit"
                      disabled={findLoading}
                      className="inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl bg-brand-800 px-5 text-sm font-semibold text-white transition-colors hover:bg-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2 disabled:cursor-wait disabled:opacity-60"
                    >
                      {findLoading ? t("landing.find_button_loading") : t("landing.find_button")}
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>

                  {findErrorKey && (
                    <p
                      id="school-code-error"
                      role="alert"
                      className="mt-3 rounded-lg bg-danger-50 px-3 py-2 text-sm leading-snug text-danger-700"
                    >
                      {t(`landing.${findErrorKey}`)}
                    </p>
                  )}
                  <p id="school-code-note" className="mt-3 text-xs text-muted-text">
                    {t("landing.find_note", { example: `mwangaza.${platformDomain}` })}
                  </p>
                </form>
              </div>
            </Reveal>
          </div>
        </section>

        <section id="questions" className="bg-slate-50 dark:bg-slate-900 py-12 sm:py-24">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <Reveal className="mx-auto max-w-2xl text-center">
              <Eyebrow>{t("landing.faq_eyebrow")}</Eyebrow>
              <h2 className="mt-3 font-display text-3xl font-bold tracking-tight text-brand-900 sm:text-4xl lg:text-[2.75rem] lg:leading-[1.12]">
                {t("landing.faq_title")}
              </h2>
              <p className="mt-4 text-base leading-relaxed text-slate-600 dark:text-slate-300 sm:text-lg">
                {t("landing.faq_sub")}
              </p>
            </Reveal>

            <Reveal className="mx-auto mt-9 max-w-3xl divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 shadow-sm">
              {faqs.map((faq, index) => (
                <details key={faq.question} className="group" open={index === 0}>
                  <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 px-5 py-4 text-left text-sm font-semibold text-brand-900 transition-colors hover:bg-slate-50 sm:px-6 sm:text-base [&::-webkit-details-marker]:hidden">
                    <span>{faq.question}</span>
                    <ChevronDown
                      aria-hidden="true"
                      className="h-5 w-5 shrink-0 text-slate-600 dark:text-slate-400 transition-transform duration-200 group-open:rotate-180"
                    />
                  </summary>
                  <p className="px-5 pb-5 text-sm leading-relaxed text-slate-600 dark:text-slate-300 sm:px-6 sm:pb-6 sm:text-base">
                    {faq.answer}
                  </p>
                </details>
              ))}
            </Reveal>
          </div>
        </section>

        <InstallSection />

        <section id="demo" className="bg-white dark:bg-slate-800 pb-12 pt-12 sm:pb-24 sm:pt-24">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <Reveal className="relative overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-700 bg-brand-50 px-5 py-10 sm:px-10 sm:py-14">
              <div className="grid gap-10 lg:grid-cols-[1fr_1.05fr] lg:items-start lg:gap-12">
                <div>
                  <Eyebrow>{t("landing.cta_eyebrow")}</Eyebrow>
                  <h2 className="mt-3 max-w-xl font-display text-3xl font-bold tracking-tight text-brand-900 sm:text-4xl">
                    {t("landing.cta_title")}
                  </h2>
                  <p className="mt-4 max-w-xl text-base leading-relaxed text-slate-600 dark:text-slate-300 sm:text-lg">
                    {t("landing.cta_body")}
                  </p>

                  <div className="mt-6 space-y-2">
                    <p className="text-sm font-semibold text-brand-900">{t("landing.demo_contact_title")}</p>
                    <a
                      href={directDemoHref}
                      className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-brand-800 underline underline-offset-2 hover:text-brand-900"
                    >
                      <Mail className="h-4 w-4 shrink-0" aria-hidden="true" />
                      {siteContact.email}
                    </a>
                    {siteContact.phone && (
                      <a
                        href={`tel:${siteContact.phone.replace(/\s+/g, "")}`}
                        className="flex min-h-11 items-center gap-2 text-sm font-medium text-brand-800 underline underline-offset-2 hover:text-brand-900"
                      >
                        <Phone className="h-4 w-4 shrink-0" aria-hidden="true" />
                        {siteContact.phone}
                      </a>
                    )}
                    {whatsapp && (
                      <a
                        href={whatsapp}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex min-h-11 items-center gap-2 text-sm font-medium text-brand-800 underline underline-offset-2 hover:text-brand-900"
                      >
                        <MessageCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                        {t("landing.demo_contact_whatsapp")} · {siteContact.whatsapp}
                      </a>
                    )}
                  </div>

                  <p className="mt-5 max-w-md text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                    {t("landing.cta_note", { email: siteContact.email })}
                  </p>
                  <a
                    href="#find-school"
                    className="mt-3 inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-brand-800 underline underline-offset-2 hover:text-brand-900"
                  >
                    {t("landing.cta_find_link")}
                    <ArrowDown className="h-4 w-4" aria-hidden="true" />
                  </a>
                </div>

                <form onSubmit={handleDemoSubmit} className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 shadow-md sm:p-6">
                  <h3 className="font-display text-lg font-semibold tracking-tight text-brand-900">
                    {t("landing.demo_form_title")}
                  </h3>
                  <div className="mt-4 grid gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor="demo-name" className="block text-sm font-semibold text-brand-900">
                        {t("landing.demo_name_label")}
                      </label>
                      <input
                        id="demo-name"
                        name="name"
                        type="text"
                        required
                        autoComplete="name"
                        className="mt-1.5 min-h-12 w-full rounded-xl border border-field-border bg-white dark:bg-slate-800 px-3 py-2 text-base text-brand-900 placeholder:text-muted-text focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/20"
                      />
                    </div>
                    <div>
                      <label htmlFor="demo-school" className="block text-sm font-semibold text-brand-900">
                        {t("landing.demo_school_label")}
                      </label>
                      <input
                        id="demo-school"
                        name="school"
                        type="text"
                        required
                        autoComplete="organization"
                        className="mt-1.5 min-h-12 w-full rounded-xl border border-field-border bg-white dark:bg-slate-800 px-3 py-2 text-base text-brand-900 placeholder:text-muted-text focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/20"
                      />
                    </div>
                    <div>
                      <label htmlFor="demo-role" className="block text-sm font-semibold text-brand-900">
                        {t("landing.demo_role_label")}
                      </label>
                      <input
                        id="demo-role"
                        name="role"
                        type="text"
                        autoComplete="organization-title"
                        className="mt-1.5 min-h-12 w-full rounded-xl border border-field-border bg-white dark:bg-slate-800 px-3 py-2 text-base text-brand-900 placeholder:text-muted-text focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/20"
                      />
                    </div>
                    <div>
                      <label htmlFor="demo-contact" className="block text-sm font-semibold text-brand-900">
                        {t("landing.demo_contact_label")}
                      </label>
                      <input
                        id="demo-contact"
                        name="contact"
                        type="text"
                        required
                        autoComplete="email"
                        className="mt-1.5 min-h-12 w-full rounded-xl border border-field-border bg-white dark:bg-slate-800 px-3 py-2 text-base text-brand-900 placeholder:text-muted-text focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/20"
                      />
                    </div>
                    <div>
                      <label htmlFor="demo-learners" className="block text-sm font-semibold text-brand-900">
                        {t("landing.demo_learners_label")}
                      </label>
                      <input
                        id="demo-learners"
                        name="learners"
                        type="text"
                        inputMode="numeric"
                        className="mt-1.5 min-h-12 w-full rounded-xl border border-field-border bg-white dark:bg-slate-800 px-3 py-2 text-base text-brand-900 placeholder:text-muted-text focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/20"
                      />
                    </div>
                    <div>
                      <label htmlFor="demo-fees" className="block text-sm font-semibold text-brand-900">
                        {t("landing.demo_fees_label")}
                      </label>
                      <input
                        id="demo-fees"
                        name="fees"
                        type="text"
                        className="mt-1.5 min-h-12 w-full rounded-xl border border-field-border bg-white dark:bg-slate-800 px-3 py-2 text-base text-brand-900 placeholder:text-muted-text focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/20"
                      />
                    </div>
                  </div>
                  <div className="mt-4">
                    <label htmlFor="demo-message" className="block text-sm font-semibold text-brand-900">
                      {t("landing.demo_message_label")}
                    </label>
                    <textarea
                      id="demo-message"
                      name="message"
                      rows={3}
                      className="mt-1.5 w-full rounded-xl border border-field-border bg-white dark:bg-slate-800 px-3 py-2 text-base text-brand-900 placeholder:text-muted-text focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/20"
                    />
                  </div>
                  <button
                    type="submit"
                    className="mt-5 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand-800 px-5 text-sm font-semibold text-white transition-colors hover:bg-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2"
                  >
                    {t("landing.demo_submit")}
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <p className="mt-3 text-xs leading-relaxed text-muted-text">
                    {t("landing.demo_note", { email: siteContact.email })}
                  </p>
                  {demoSent && (
                    <p role="status" className="mt-3 rounded-lg bg-success-50 px-3 py-2 text-sm leading-relaxed text-success-700">
                      {t("landing.demo_prepared", { email: siteContact.email })}
                    </p>
                  )}
                </form>
              </div>
            </Reveal>
          </div>
        </section>
      </main>

      <footer className="bg-brand-900 text-brand-100">
        <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:px-8 lg:py-16">
          <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr]">
            <div>
              <Wordmark />
              <p className="mt-4 max-w-xs text-sm leading-relaxed text-brand-100/80">
                {t("landing.footer_tagline")}
              </p>
              <p className="mt-4 text-sm leading-relaxed text-brand-100/80">
                {siteContact.companyName} · {siteContact.companyAddress}
                <br />
                <a
                  href={`mailto:${siteContact.email}`}
                  className="inline-flex min-h-11 items-center font-medium text-white underline underline-offset-2"
                >
                  {siteContact.email}
                </a>
                <br />
                <span className="text-sm font-semibold text-white">Termly Team</span>
                <br />
                <a
                  href={`tel:${siteContact.phone.replace(/\s+/g, "")}`}
                  className="inline-flex min-h-11 items-center font-medium text-white underline underline-offset-2"
                >
                  {siteContact.phone}
                </a>
              </p>
            </div>

            <div>
              <h2 className="text-xs font-semibold uppercase tracking-[0.16em] text-accent-400">
                {t("landing.footer_school_title")}
              </h2>
              <ul className="mt-3 space-y-1">
                <li>
                  <a href="#pricing" className={footerLinkClass}>
                    {t("landing.footer_pricing")}
                  </a>
                </li>
                <li>
                  <a href="#demo" className={footerLinkClass}>
                    {t("landing.footer_demo")}
                  </a>
                </li>
                <li>
                  <a href="#how" className={footerLinkClass}>
                    {t("landing.footer_how")}
                  </a>
                </li>
                <li>
                  <a href="#data-protection" className={footerLinkClass}>
                    {t("landing.footer_data")}
                  </a>
                </li>
                <li>
                  <a href={`mailto:${siteContact.email}`} className={footerLinkClass}>
                    {t("landing.footer_contact")}
                  </a>
                </li>
              </ul>
            </div>

            <div>
              <h2 className="text-xs font-semibold uppercase tracking-[0.16em] text-accent-400">
                {t("landing.footer_use_title")}
              </h2>
              <ul className="mt-3 space-y-1">
                <li>
                  <a href="#find-school" className={footerLinkClass}>
                    {t("landing.footer_find")}
                  </a>
                </li>
                <li>
                  <a href="#features" className={footerLinkClass}>
                    {t("landing.footer_features")}
                  </a>
                </li>
                <li>
                  <a href="#roles" className={footerLinkClass}>
                    {t("landing.footer_roles")}
                  </a>
                </li>
                <li>
                  <a href="#questions" className={footerLinkClass}>
                    {t("landing.footer_faq")}
                  </a>
                </li>
                <li>
                  <a href="#top" className={`${footerLinkClass} gap-1.5`}>
                    {t("landing.footer_back_top")}
                    <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                </li>
              </ul>
            </div>

            <div>
              <h2 className="text-xs font-semibold uppercase tracking-[0.16em] text-accent-400">
                {t("landing.footer_legal_title")}
              </h2>
              <ul className="mt-3 space-y-1">
                <li>
                  <Link to="/privacy" className={footerLinkClass}>
                    {t("landing.footer_privacy")}
                  </Link>
                </li>
                <li>
                  <Link to="/terms" className={footerLinkClass}>
                    {t("landing.footer_terms")}
                  </Link>
                </li>
                <li>
                  <Link to="/data-protection" className={footerLinkClass}>
                    {t("landing.footer_data_protection")}
                  </Link>
                </li>
                <li>
                  <Link to="/dpa" className={footerLinkClass}>
                    {t("landing.footer_dpa")}
                  </Link>
                </li>
                <li>
                  <a href={`mailto:${siteContact.dpoEmail}`} className={footerLinkClass}>
                    {t("landing.footer_dpo")}
                  </a>
                </li>
              </ul>
            </div>
          </div>

          <div className="mt-10 flex flex-col gap-2 border-t border-white dark:border-slate-800/10 pt-6 text-xs text-brand-100/80 sm:flex-row sm:items-center sm:justify-between">
            <p>{t("landing.footer_rights", { domain: platformDomain })}</p>
            <p>{t("landing.footer_note")}</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
