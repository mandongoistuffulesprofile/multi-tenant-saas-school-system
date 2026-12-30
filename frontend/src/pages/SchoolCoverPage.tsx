import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, GraduationCap, HeartHandshake, ShieldCheck, Users } from "lucide-react";
import { api } from "../lib/api";
import { platformDomain, schoolHost } from "../lib/platformDomain";
import { getActiveTenantSubdomain } from "../utils/tenantResolver";
import { applySchoolBranding, type SchoolHostInfo } from "../lib/schoolBranding";

function prettyNameFromSlug(slug: string): string {
  return slug
    .split("-")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

/**
 * The public cover page for a school address. It greets parents and staff and
 * sends them to the school sign-in screen. The API has already confirmed that
 * the school exists and is active before this page renders.
 */
export default function SchoolCoverPage() {
  const [slug] = useState(() => getActiveTenantSubdomain());
  const [school, setSchool] = useState<SchoolHostInfo | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    api
      .get<SchoolHostInfo>("/auth/school-host")
      .then((res) => {
        if (!alive) return;
        const data = res.data;
        if (data && typeof data.school_name === "string") {
          setSchool(data);
          applySchoolBranding(data);
        } else {
          setFailed(true);
        }
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  const schoolName = school?.school_name || (slug ? prettyNameFromSlug(slug) : "School portal");
  const host = schoolHost(school?.subdomain || slug);
  const logo = school?.logo_url || school?.logo_ref || "";
  const safeLogo = /^(data:image\/|https?:\/\/|\/)/i.test(logo) ? logo : "/icons/icon.svg";
  const paused = Boolean(school?.read_only) || ["PAUSED", "SUSPENDED"].includes((school?.status || "").toUpperCase());

  useEffect(() => {
    if (!schoolName) return;
    document.title = `${schoolName} — Termly`;
    let meta = document.querySelector('meta[name="description"]');
    if (meta) {
      meta.setAttribute(
        "content",
        `${schoolName} school portal on Termly. Sign in for attendance, CBC assessment, fees and reports.`,
      );
    }
  }, [schoolName]);

  return (
    <div className="min-h-screen bg-brand-900 text-white flex flex-col">
      <div aria-hidden="true" className="h-1.5 w-full" style={{ backgroundColor: "var(--school-primary)" }} />
      <header className="mx-auto w-full max-w-5xl px-5 py-5 flex items-center justify-between gap-4">
        <Link to="/" className="inline-flex items-center gap-2.5">
          <img src={safeLogo} alt="" className="h-8 w-8 rounded-lg object-cover bg-white dark:bg-slate-800" />
          <span className="font-display text-lg font-bold tracking-tight">{schoolName}</span>
        </Link>
        <span className="font-mono text-xs text-brand-100/70 truncate">{host}</span>
      </header>

      <main className="flex-1 mx-auto w-full max-w-5xl px-5 pb-16">
        <section className="pt-10 sm:pt-16 max-w-2xl">
          <p className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-accent-400">
            <span aria-hidden="true" className="h-px w-6 bg-accent-500" />
            School portal
          </p>
          <h1 className="mt-4 font-display text-3xl sm:text-5xl font-bold tracking-tight">
            {schoolName}
          </h1>
          {paused && (
            <p role="status" className="mt-4 rounded-lg border border-amber-300 dark:border-amber-800/50 bg-amber-300/15 px-4 py-3 text-sm text-amber-100">
              This school is paused. You can sign in, view and export records, but changes are turned off.
            </p>
          )}
          <p className="mt-4 text-base sm:text-lg text-brand-100/85">
            Welcome to the {schoolName} school portal. Staff and parents sign in with the account
            their school office gave them.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link
              to="/login"
              className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-accent-500 px-5 py-2.5 text-sm font-semibold text-brand-900 transition-colors hover:bg-accent-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              Sign in <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            <a
              href={`https://${platformDomain}`}
              className="inline-flex min-h-11 items-center rounded-lg border border-white dark:border-slate-800/20 px-5 py-2.5 text-sm font-medium text-white/90 transition-colors hover:bg-white dark:bg-slate-800/10"
            >
              About Termly
            </a>
          </div>
        </section>

        <section className="mt-14 grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="rounded-xl border border-white dark:border-slate-800/10 bg-white dark:bg-slate-800/5 p-5">
            <Users className="h-5 w-5 text-accent-400" aria-hidden="true" />
            <h2 className="mt-3 font-semibold">School staff</h2>
            <p className="mt-1 text-sm text-brand-100/80">
              Mark attendance, record CBC assessment, collect fees and send report cards.
            </p>
            <Link to="/login" className="mt-4 inline-flex text-sm font-semibold text-accent-400 hover:underline">
              Staff sign in
            </Link>
            <Link to="/events/public" className="mt-4 inline-flex text-sm font-semibold text-accent-400 hover:underline">
              View school events
            </Link>
          </div>
          <div className="rounded-xl border border-white dark:border-slate-800/10 bg-white dark:bg-slate-800/5 p-5">
            <HeartHandshake className="h-5 w-5 text-accent-400" aria-hidden="true" />
            <h2 className="mt-3 font-semibold">Parents &amp; guardians</h2>
            <p className="mt-1 text-sm text-brand-100/80">
              See fees, payments, attendance, progress and notices for your child.
            </p>
            <Link to="/login" className="mt-4 inline-flex text-sm font-semibold text-accent-400 hover:underline">
              Parent sign in
            </Link>
          </div>
          <div className="rounded-xl border border-white dark:border-slate-800/10 bg-white dark:bg-slate-800/5 p-5">
            <ShieldCheck className="h-5 w-5 text-accent-400" aria-hidden="true" />
            <h2 className="mt-3 font-semibold">Need help?</h2>
            <p className="mt-1 text-sm text-brand-100/80">
              Contact the {schoolName} school office. They can reset a password or confirm your
              sign-in details.
            </p>
          </div>
        </section>

        {failed && (
          <p className="mt-8 text-xs text-brand-100/70" role="status">
            School details did not load. You can still open the{" "}
            <Link to="/login" className="font-semibold text-accent-400 hover:underline">
              sign-in page
            </Link>
            .
          </p>
        )}
      </main>

      <footer className="border-t border-white dark:border-slate-800/10">
        <div className="mx-auto w-full max-w-5xl px-5 py-5 flex flex-wrap items-center justify-between gap-3 text-xs text-brand-100/70">
          <span className="inline-flex items-center gap-2">
            <GraduationCap className="h-4 w-4" aria-hidden="true" />
            {schoolName} runs on Termly.
          </span>
          <a href={`https://${platformDomain}`} className="hover:text-white">
            {platformDomain}
          </a>
        </div>
      </footer>
    </div>
  );
}
