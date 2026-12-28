import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  ArrowRight,
  BookOpen,
  Check,
  ClipboardCheck,
  FileText,
  Languages,
  Lock,
  Menu,
  QrCode,
  Receipt,
  ShieldCheck,
  Users,
  Wallet,
  WifiOff,
  X,
} from "lucide-react";
import { platformDomain, schoolHost } from "../lib/platformDomain";

// Labels that never belong to a school; keep in step with tenantResolver.ts.
const RESERVED_CODES = new Set(["www", "app", "api", "admin", "platform", "static"]);
const SCHOOL_CODE_RE = /^[a-z0-9][a-z0-9-]*[a-z0-9]$/;

const NAV_LINKS = [
  { href: "#system", key: "nav_system" },
  { href: "#roles", key: "nav_roles" },
  { href: "#how", key: "nav_how" },
  { href: "#questions", key: "nav_questions" },
];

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
  const { i18n } = useTranslation();
  const [lang, setLang] = useState(() => {
    try {
      return localStorage.getItem("app_lang") || i18n.language || "en";
    } catch {
      return "en";
    }
  });

  const toggle = () => {
    const next = lang === "en" ? "sw" : "en";
    setLang(next);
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
      aria-label={lang === "en" ? "Switch to Kiswahili" : "Switch to English"}
      className="inline-flex min-h-11 items-center rounded-lg border border-white/20 px-3 text-xs font-semibold text-white/90 transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-brand-900"
    >
      {lang === "en" ? "EN / SW" : "SW / EN"}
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

export default function LandingPage() {
  const { t } = useTranslation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [code, setCode] = useState("");
  const [findError, setFindError] = useState("");

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  const handleFind = (event: FormEvent) => {
    event.preventDefault();
    const value = normalizeSchoolCode(code);
    const valid = SCHOOL_CODE_RE.test(value) && value.length >= 3 && value.length <= 30;
    if (!valid || RESERVED_CODES.has(value)) {
      setFindError(t("landing.find_error"));
      return;
    }
    setFindError("");
    window.location.assign(`https://${schoolHost(value)}/login`);
  };

  const modules = [
    { icon: ClipboardCheck, title: t("landing.module_attendance_title"), body: t("landing.module_attendance_body") },
    { icon: BookOpen, title: t("landing.module_cbc_title"), body: t("landing.module_cbc_body") },
    { icon: Wallet, title: t("landing.module_finance_title"), body: t("landing.module_finance_body") },
    { icon: Users, title: t("landing.module_parents_title"), body: t("landing.module_parents_body") },
    { icon: QrCode, title: t("landing.module_gate_title"), body: t("landing.module_gate_body") },
    { icon: ShieldCheck, title: t("landing.module_records_title"), body: t("landing.module_records_body") },
  ];

  const trust = [
    { icon: Lock, text: t("landing.trust_1") },
    { icon: Receipt, text: t("landing.trust_2") },
    { icon: Languages, text: t("landing.trust_3") },
    { icon: WifiOff, text: t("landing.trust_4") },
  ];

  const roles = [
    { name: t("landing.role_head_title"), quote: t("landing.role_head_quote") },
    { name: t("landing.role_bursar_title"), quote: t("landing.role_bursar_quote") },
    { name: t("landing.role_teacher_title"), quote: t("landing.role_teacher_quote") },
    { name: t("landing.role_parent_title"), quote: t("landing.role_parent_quote") },
  ];

  const steps = [
    { n: "01", title: t("landing.how_step_1_title"), body: t("landing.how_step_1_body") },
    { n: "02", title: t("landing.how_step_2_title"), body: t("landing.how_step_2_body") },
    { n: "03", title: t("landing.how_step_3_title"), body: t("landing.how_step_3_body") },
  ];

  const faqs = [
    { q: t("landing.faq_1_q"), a: t("landing.faq_1_a") },
    { q: t("landing.faq_2_q"), a: t("landing.faq_2_a") },
    { q: t("landing.faq_3_q"), a: t("landing.faq_3_a") },
    { q: t("landing.faq_4_q"), a: t("landing.faq_4_a") },
    { q: t("landing.faq_5_q"), a: t("landing.faq_5_a") },
    { q: t("landing.faq_6_q"), a: t("landing.faq_6_a") },
  ];

  return (
    <div className="min-h-screen bg-white font-sans text-slate-900">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-brand-900"
      >
        {t("landing.skip_link")}
      </a>

      <header className="sticky top-0 z-40 border-b border-white/10 bg-brand-900/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <a
            href="#top"
            className="rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-brand-900"
            aria-label="Termly"
          >
            <Wordmark />
          </a>

          <nav aria-label="Primary" className="hidden items-center gap-1 md:flex">
            {NAV_LINKS.map((link) => (
              <a
                key={link.href}
                href={link.href}
                className="inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-medium text-brand-100 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-brand-900"
              >
                {t(`landing.${link.key}`)}
              </a>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            <LanguageToggle />
            <Link
              to="/login"
              className="hidden min-h-11 items-center gap-1.5 rounded-lg bg-white px-4 text-sm font-semibold text-brand-900 transition-colors hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-brand-900 sm:inline-flex"
            >
              {t("landing.sign_in")}
            </Link>
            <button
              type="button"
              onClick={() => setMenuOpen((open) => !open)}
              aria-expanded={menuOpen}
              aria-controls="landing-mobile-menu"
              aria-label={menuOpen ? t("landing.close_menu") : t("landing.open_menu")}
              className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-white/20 text-white transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-brand-900 md:hidden"
            >
              {menuOpen ? <X className="h-5 w-5" aria-hidden="true" /> : <Menu className="h-5 w-5" aria-hidden="true" />}
            </button>
          </div>
        </div>

        {menuOpen && (
          <div id="landing-mobile-menu" className="border-t border-white/10 bg-brand-900 px-4 pb-4 md:hidden">
            <nav aria-label="Mobile" className="flex flex-col pt-2">
              {NAV_LINKS.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  onClick={() => setMenuOpen(false)}
                  className="inline-flex min-h-11 items-center rounded-lg px-2 text-sm font-medium text-brand-100 hover:bg-white/10 hover:text-white"
                >
                  {t(`landing.${link.key}`)}
                </a>
              ))}
              <Link
                to="/login"
                className="mt-2 inline-flex min-h-11 items-center justify-center rounded-lg bg-white px-4 text-sm font-semibold text-brand-900"
              >
                {t("landing.sign_in")}
              </Link>
            </nav>
          </div>
        )}
      </header>

      <main id="main">
        {/* Hero */}
        <section id="top" className="relative overflow-hidden bg-brand-900 text-white">
          <svg
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full"
            preserveAspectRatio="none"
          >
            <defs>
              <pattern id="landing-grid" width="64" height="64" patternUnits="userSpaceOnUse">
                <path d="M 64 0 L 0 0 0 64" fill="none" stroke="#FFFFFF" strokeOpacity="0.05" strokeWidth="1" />
              </pattern>
              <radialGradient id="landing-glow" cx="78%" cy="12%" r="65%">
                <stop offset="0%" stopColor="#274764" stopOpacity="0.95" />
                <stop offset="100%" stopColor="#0F1F2E" stopOpacity="0" />
              </radialGradient>
            </defs>
            <rect width="100%" height="100%" fill="url(#landing-glow)" />
            <rect width="100%" height="100%" fill="url(#landing-grid)" />
          </svg>

          <div className="relative mx-auto grid max-w-6xl gap-12 px-4 py-16 sm:px-6 lg:grid-cols-[1.05fr_0.95fr] lg:items-center lg:gap-14 lg:px-8 lg:py-24">
            <div>
              <p className="flex items-center gap-2.5 text-sm font-semibold text-accent-400">
                <span aria-hidden="true" className="h-px w-6 bg-accent-400" />
                {t("landing.eyebrow")}
              </p>
              <h1 className="mt-5 font-display text-4xl font-bold leading-[1.08] tracking-tight text-white sm:text-5xl lg:text-[3.5rem]">
                {t("landing.hero_title")}
              </h1>
              <p className="mt-5 max-w-xl text-base leading-relaxed text-brand-100 sm:text-lg">
                {t("landing.hero_body")}
              </p>

              <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                <Link
                  to="/login"
                  className="inline-flex min-h-12 items-center justify-center gap-2 rounded-lg bg-white px-5 text-sm font-semibold text-brand-900 transition-colors hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-brand-900"
                >
                  {t("landing.hero_cta_signin")}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
                <a
                  href="#find-school"
                  className="inline-flex min-h-12 items-center justify-center rounded-lg border border-white/25 px-5 text-sm font-semibold text-white transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-brand-900"
                >
                  {t("landing.hero_cta_find")}
                </a>
              </div>

              <div className="mt-8 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-brand-100">
                <Lock className="h-4 w-4 text-accent-400" aria-hidden="true" />
                <span>{t("landing.hero_address_label")}</span>
                <code className="rounded-md border border-white/15 bg-white/5 px-2 py-0.5 font-mono text-[13px] text-white">
                  {t("landing.preview_address")}
                </code>
              </div>
            </div>

            {/* Product preview: illustrative panel built from the app's own tokens. */}
            <div className="relative mx-auto w-full max-w-lg lg:max-w-none">
              <div aria-hidden="true" className="absolute -inset-6 rounded-[2rem] bg-accent-500/15 blur-3xl" />
              <figure className="relative overflow-hidden rounded-2xl border border-white/15 bg-white shadow-2xl">
                <div className="flex items-center gap-1.5 border-b border-slate-200 bg-slate-100 px-4 py-3">
                  <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-slate-300" />
                  <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-slate-300" />
                  <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-slate-300" />
                  <span className="ml-2 inline-flex min-w-0 items-center gap-1.5 truncate rounded-md bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 ring-1 ring-slate-200">
                    <Lock className="h-3 w-3 shrink-0 text-success" aria-hidden="true" />
                    <span className="truncate">{t("landing.preview_address")}</span>
                  </span>
                </div>

                <div className="space-y-3 bg-slate-50 p-4 sm:p-5">
                  <div className="flex items-center justify-between gap-3">
                    <p className="font-display text-sm font-semibold text-brand-900">
                      {t("landing.preview_title")}
                    </p>
                    <span className="shrink-0 rounded-full bg-brand-100 px-2.5 py-0.5 text-[11px] font-medium text-brand-800">
                      {t("landing.preview_term")}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="rounded-xl border border-slate-200 bg-white p-3.5 text-left">
                      <p className="text-[11px] font-medium text-slate-500">
                        {t("landing.preview_roll_label")}
                      </p>
                      <p className="mt-1 font-display text-[17px] font-semibold leading-snug tracking-tight text-brand-900">
                        {t("landing.preview_roll_value")}
                      </p>
                      <div className="mt-2.5 flex h-1.5 gap-0.5 overflow-hidden rounded-full" aria-hidden="true">
                        <span className="h-full rounded-full bg-brand-800" style={{ width: "93%" }} />
                        <span className="h-full rounded-full bg-danger" style={{ width: "4.5%" }} />
                        <span className="h-full rounded-full bg-accent-500" style={{ width: "2.5%" }} />
                      </div>
                      <div className="mt-2 flex flex-wrap gap-x-2.5 gap-y-1 text-[10px] text-slate-500">
                        <span className="inline-flex items-center gap-1">
                          <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-brand-800" />
                          {t("landing.preview_roll_present")}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-danger" />
                          {t("landing.preview_roll_absent")}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-accent-500" />
                          {t("landing.preview_roll_late")}
                        </span>
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white p-3.5 text-left">
                      <p className="text-[11px] font-medium text-slate-500">
                        {t("landing.preview_fees_label")}
                      </p>
                      <p className="mt-1 font-display text-[17px] font-semibold leading-snug tracking-tight text-brand-900 tnum">
                        {t("landing.preview_fees_value")}
                      </p>
                      <p className="mt-2 flex items-start gap-1.5 text-[11px] leading-snug text-success">
                        <Check className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>{t("landing.preview_fees_note")}</span>
                      </p>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white p-3.5 text-left">
                      <p className="text-[11px] font-medium text-slate-500">
                        {t("landing.preview_cbc_label")}
                      </p>
                      <p className="mt-1 font-display text-[17px] font-semibold leading-snug tracking-tight text-brand-900">
                        {t("landing.preview_cbc_value")}
                      </p>
                      <p className="mt-2 flex items-start gap-1.5 text-[11px] leading-snug text-slate-500">
                        <BookOpen className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>{t("landing.preview_cbc_note")}</span>
                      </p>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white p-3.5 text-left">
                      <p className="text-[11px] font-medium text-slate-500">
                        {t("landing.preview_card_label")}
                      </p>
                      <p className="mt-1 font-display text-[17px] font-semibold leading-snug tracking-tight text-success">
                        {t("landing.preview_card_value")}
                      </p>
                      <p className="mt-2 flex items-start gap-1.5 text-[11px] leading-snug text-slate-500">
                        <FileText className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>{t("landing.preview_card_note")}</span>
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-3.5">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-800">
                      <Users className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <div className="min-w-0 text-left">
                      <p className="text-xs font-semibold text-brand-900">
                        {t("landing.preview_parents_label")}
                      </p>
                      <p className="text-[11px] text-slate-500">{t("landing.preview_parents_note")}</p>
                    </div>
                    <Check className="ml-auto h-4 w-4 shrink-0 text-success" aria-hidden="true" />
                  </div>
                </div>
                <figcaption className="sr-only">{t("landing.preview_label")}</figcaption>
              </figure>
              <p className="mt-3 text-center text-[11px] text-slate-400">{t("landing.preview_label")}</p>
            </div>
          </div>
        </section>

        {/* Trust strip */}
        <section aria-label={t("landing.trust_1")} className="border-b border-slate-200 bg-white">
          <div className="mx-auto grid max-w-6xl gap-x-8 gap-y-5 px-4 py-8 sm:grid-cols-2 sm:px-6 lg:grid-cols-4 lg:px-8">
            {trust.map((item) => (
              <div key={item.text} className="flex items-start gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-800">
                  <item.icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <p className="pt-1.5 text-sm leading-snug text-slate-700">{item.text}</p>
              </div>
            ))}
          </div>
        </section>

        {/* What it covers */}
        <section id="system" className="scroll-mt-24 bg-white py-16 sm:py-24">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <p className="text-sm font-semibold text-accent-700">{t("landing.system_eyebrow")}</p>
              <h2 className="mt-3 font-display text-3xl font-bold tracking-tight text-brand-900 sm:text-4xl">
                {t("landing.system_title")}
              </h2>
              <p className="mt-4 text-base leading-relaxed text-slate-600 sm:text-lg">
                {t("landing.system_body")}
              </p>
            </div>

            <div className="mt-12 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
              {modules.map((mod) => (
                <article
                  key={mod.title}
                  className="rounded-xl border border-slate-200 bg-white p-6 transition-colors hover:border-brand-600/50"
                >
                  <span className="flex h-11 w-11 items-center justify-center rounded-lg bg-brand-50 text-brand-800">
                    <mod.icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <h3 className="mt-4 font-display text-lg font-semibold tracking-tight text-brand-900">
                    {mod.title}
                  </h3>
                  <p className="mt-2 text-[15px] leading-relaxed text-slate-600">{mod.body}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* Roles */}
        <section id="roles" className="scroll-mt-24 border-y border-slate-200 bg-slate-50 py-16 sm:py-24">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <p className="text-sm font-semibold text-accent-700">{t("landing.roles_eyebrow")}</p>
              <h2 className="mt-3 font-display text-3xl font-bold tracking-tight text-brand-900 sm:text-4xl">
                {t("landing.roles_title")}
              </h2>
            </div>

            <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {roles.map((role) => (
                <article key={role.name} className="rounded-xl border border-slate-200 bg-white p-6">
                  <span aria-hidden="true" className="block h-1 w-8 rounded-full bg-accent-500" />
                  <h3 className="mt-4 text-sm font-semibold text-brand-900">{role.name}</h3>
                  <p className="mt-2 text-[15px] leading-relaxed text-slate-600">{role.quote}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* How it works */}
        <section id="how" className="scroll-mt-24 bg-white py-16 sm:py-24">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <p className="text-sm font-semibold text-accent-700">{t("landing.how_eyebrow")}</p>
              <h2 className="mt-3 font-display text-3xl font-bold tracking-tight text-brand-900 sm:text-4xl">
                {t("landing.how_title")}
              </h2>
            </div>

            <ol className="mt-12 grid gap-8 md:grid-cols-3 md:gap-6">
              {steps.map((step) => (
                <li key={step.n} className="border-t-2 border-brand-800 pt-5">
                  <span className="font-display text-sm font-bold tracking-tight text-accent-700">
                    {step.n}
                  </span>
                  <h3 className="mt-2 font-display text-lg font-semibold tracking-tight text-brand-900">
                    {step.title}
                  </h3>
                  <p className="mt-2 text-[15px] leading-relaxed text-slate-600">{step.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Find your school */}
        <section id="find-school" className="scroll-mt-24 bg-white pb-16 sm:pb-24">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <div className="relative overflow-hidden rounded-2xl bg-brand-800 px-6 py-10 sm:px-10 sm:py-12 lg:px-14">
              <span aria-hidden="true" className="absolute inset-x-0 top-0 h-1 bg-accent-500" />
              <div className="grid gap-8 lg:grid-cols-2 lg:items-center lg:gap-12">
                <div>
                  <h2 className="font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
                    {t("landing.find_title")}
                  </h2>
                  <p className="mt-3 text-base leading-relaxed text-brand-100">
                    {t("landing.find_body")}
                  </p>
                </div>

                <form onSubmit={handleFind} noValidate className="space-y-3">
                  <label htmlFor="school-code" className="block text-sm font-medium text-brand-100">
                    {t("landing.find_label")}
                  </label>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <input
                      id="school-code"
                      type="text"
                      value={code}
                      onChange={(event) => {
                        setCode(event.target.value);
                        if (findError) setFindError("");
                      }}
                      placeholder={t("landing.find_placeholder")}
                      autoComplete="organization"
                      autoCapitalize="none"
                      spellCheck={false}
                      aria-invalid={findError ? true : undefined}
                      aria-describedby={findError ? "school-code-error" : undefined}
                      className="min-h-12 w-full flex-1 rounded-lg border border-white/25 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-brand-800"
                    />
                    <button
                      type="submit"
                      className="inline-flex min-h-12 items-center justify-center gap-2 rounded-lg bg-white px-5 text-sm font-semibold text-brand-900 transition-colors hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-brand-800"
                    >
                      {t("landing.find_button")}
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                  {findError && (
                    <p id="school-code-error" role="alert" className="text-sm text-red-200">
                      {findError}
                    </p>
                  )}
                  <p className="text-xs text-brand-100">{t("landing.find_note")}</p>
                  <p className="text-sm text-brand-100">
                    {t("landing.find_platform_note")}{" "}
                    <Link
                      to="/login"
                      className="font-medium text-white underline underline-offset-4 hover:text-accent-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-brand-800 rounded"
                    >
                      {t("landing.find_platform_link")}
                    </Link>
                  </p>
                </form>
              </div>
            </div>
          </div>
        </section>

        {/* Questions */}
        <section id="questions" className="scroll-mt-24 border-t border-slate-200 bg-slate-50 py-16 sm:py-24">
          <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8">
            <h2 className="font-display text-3xl font-bold tracking-tight text-brand-900 sm:text-4xl">
              {t("landing.faq_title")}
            </h2>
            <div className="mt-8 space-y-3">
              {faqs.map((faq) => (
                <details
                  key={faq.q}
                  className="group rounded-xl border border-slate-200 bg-white px-5 py-4"
                >
                  <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 rounded-lg text-[15px] font-semibold text-brand-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:ring-offset-2">
                    {faq.q}
                    <span
                      aria-hidden="true"
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-slate-200 text-slate-600 transition-transform group-open:rotate-45"
                    >
                      +
                    </span>
                  </summary>
                  <p className="mt-2 text-[15px] leading-relaxed text-slate-600">{faq.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* Closing call to action */}
        <section className="bg-brand-900 py-16 sm:py-20">
          <div className="mx-auto max-w-3xl px-4 text-center sm:px-6 lg:px-8">
            <span aria-hidden="true" className="mx-auto block h-1 w-10 rounded-full bg-accent-400" />
            <h2 className="mt-6 font-display text-3xl font-bold tracking-tight text-white sm:text-4xl">
              {t("landing.cta_title")}
            </h2>
            <p className="mx-auto mt-4 max-w-xl text-base leading-relaxed text-brand-100 sm:text-lg">
              {t("landing.cta_body")}
            </p>
            <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
              <Link
                to="/login"
                className="inline-flex min-h-12 items-center justify-center gap-2 rounded-lg bg-white px-5 text-sm font-semibold text-brand-900 transition-colors hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-brand-900"
              >
                {t("landing.cta_button")}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <a
                href="#find-school"
                className="inline-flex min-h-12 items-center justify-center rounded-lg border border-white/25 px-5 text-sm font-semibold text-white transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-brand-900"
              >
                {t("landing.hero_cta_find")}
              </a>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-white/10 bg-brand-900 pb-10 pt-12 text-brand-100">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-4">
            <div className="lg:col-span-2">
              <Wordmark />
              <p className="mt-3 max-w-xs text-sm leading-relaxed text-brand-100">
                {t("landing.footer_tagline")}
              </p>
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">{t("landing.footer_use_title")}</h2>
              <ul className="mt-3 space-y-1">
                <li>
                  <Link
                    to="/login"
                    className="inline-flex min-h-11 items-center text-sm text-brand-100 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white rounded"
                  >
                    {t("landing.sign_in")}
                  </Link>
                </li>
                <li>
                  <a
                    href="#find-school"
                    className="inline-flex min-h-11 items-center text-sm text-brand-100 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white rounded"
                  >
                    {t("landing.hero_cta_find")}
                  </a>
                </li>
                <li>
                  <Link
                    to="/parent/activate"
                    className="inline-flex min-h-11 items-center text-sm text-brand-100 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white rounded"
                  >
                    {t("landing.footer_parent_link")}
                  </Link>
                </li>
              </ul>
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">{t("landing.footer_system_title")}</h2>
              <ul className="mt-3 space-y-1">
                {NAV_LINKS.map((link) => (
                  <li key={link.href}>
                    <a
                      href={link.href}
                      className="inline-flex min-h-11 items-center text-sm text-brand-100 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white rounded"
                    >
                      {t(`landing.${link.key}`)}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="mt-10 flex flex-col gap-2 border-t border-white/10 pt-6 text-xs text-slate-400 sm:flex-row sm:items-center sm:justify-between">
            <p>© {new Date().getFullYear()} {t("landing.footer_rights", { domain: platformDomain })}</p>
            <p>{t("landing.footer_note")}</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
