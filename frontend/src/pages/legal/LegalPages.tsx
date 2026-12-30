import { useEffect, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { siteContact } from "../../lib/siteContact";

const UPDATED = "29 December 2026";

type LegalSection = {
  heading: string;
  paragraphs?: string[];
  bullets?: string[];
};

const LEGAL_LINKS = [
  { to: "/privacy", label: "Privacy Notice" },
  { to: "/terms", label: "Terms of Service" },
  { to: "/data-protection", label: "Data protection for schools" },
  { to: "/dpa", label: "Data Processing Agreement" },
];

interface LegalLayoutProps {
  title: string;
  summary: string;
  sections: LegalSection[];
  currentPath: string;
  children?: ReactNode;
}

function LegalLayout({ title, summary, sections, currentPath, children }: LegalLayoutProps) {
  useEffect(() => {
    const previousTitle = document.title;
    document.title = `${title} — ${siteContact.companyName}`;
    return () => {
      document.title = previousTitle;
    };
  }, [title]);

  return (
    <div className="min-h-screen bg-[#F8FAFC] font-sans text-slate-900 dark:text-slate-100 dark:text-slate-50">
      <header className="border-b border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <Link
            to="/"
            aria-label={`${siteContact.companyName} home`}
            className="inline-flex min-h-11 items-center gap-2.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700"
          >
            <img src="/icons/icon.svg" alt="" className="h-8 w-8 rounded-lg" />
            <span className="font-display text-lg font-bold tracking-tight text-brand-900">
              {siteContact.companyName}
            </span>
          </Link>
          <Link
            to="/"
            className="inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-semibold text-brand-800 hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to Termly
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6 sm:py-14">
        <div className="grid gap-8 lg:grid-cols-[1fr_240px] lg:items-start">
          <article className="rounded-2xl border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 p-5 shadow-sm sm:p-8">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent-700">
              Legal and data protection
            </p>
            <h1 className="mt-3 font-display text-3xl font-bold tracking-tight text-brand-900 sm:text-4xl">
              {title}
            </h1>
            <p className="mt-4 max-w-[65ch] text-base leading-relaxed text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">{summary}</p>
            <p className="mt-2 text-xs text-muted-text">Last updated: {UPDATED}</p>

            <div className="mt-8 space-y-8">
              {sections.map((section) => (
                <section key={section.heading} aria-labelledby={`section-${section.heading.replace(/\W+/g, "-").toLowerCase()}`}>
                  <h2
                    id={`section-${section.heading.replace(/\W+/g, "-").toLowerCase()}`}
                    className="font-display text-xl font-semibold tracking-tight text-brand-900"
                  >
                    {section.heading}
                  </h2>
                  {section.paragraphs?.map((paragraph) => (
                    <p key={paragraph} className="mt-3 max-w-[65ch] text-sm leading-relaxed text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 sm:text-base">
                      {paragraph}
                    </p>
                  ))}
                  {section.bullets && (
                    <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-relaxed text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 sm:text-base">
                      {section.bullets.map((bullet) => (
                        <li key={bullet} className="max-w-[65ch]">
                          {bullet}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              ))}
            </div>

            {children}

            <div className="mt-10 rounded-xl border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-[#F4F6F9] p-4 text-sm leading-relaxed text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50">
              Questions about this document or your school&apos;s data? Email{" "}
              <a
                href={`mailto:${siteContact.dpoEmail}`}
                className="font-semibold text-brand-800 underline underline-offset-2"
              >
                {siteContact.dpoEmail}
              </a>
              . Include your school name so we can trace the right account.
            </div>
          </article>

          <aside className="rounded-2xl border border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800 p-4 shadow-sm lg:sticky lg:top-6">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400">
              Documents
            </p>
            <nav aria-label="Legal documents" className="mt-2 flex flex-col">
              {LEGAL_LINKS.map((link) => (
                <Link
                  key={link.to}
                  to={link.to}
                  aria-current={currentPath === link.to ? "page" : undefined}
                  className={`inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-700 ${
                    currentPath === link.to
                      ? "bg-brand-50 text-brand-900"
                      : "text-slate-600 dark:text-slate-300 dark:text-slate-200 dark:text-slate-100 dark:text-slate-50 hover:bg-slate-50 dark:bg-slate-900 hover:text-brand-900"
                  }`}
                >
                  {link.label}
                </Link>
              ))}
            </nav>
            <div className="mt-4 border-t border-slate-200 dark:border-slate-700 dark:border-slate-600 pt-4 text-xs leading-relaxed text-muted-text">
              <ShieldCheck className="mb-2 h-4 w-4 text-success" aria-hidden="true" />
              Each school keeps its own records. Termly processes them for the school.
            </div>
          </aside>
        </div>
      </main>

      <footer className="border-t border-slate-200 dark:border-slate-700 dark:border-slate-600 bg-white dark:bg-slate-800">
        <div className="mx-auto flex max-w-5xl flex-col gap-2 px-4 py-6 text-xs text-muted-text sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <p>
            {siteContact.companyName} · {siteContact.companyAddress}
          </p>
          <p>
            <a href={`mailto:${siteContact.email}`} className="font-medium text-brand-800 underline underline-offset-2">
              {siteContact.email}
            </a>
            {siteContact.phone ? ` · ${siteContact.phone}` : ""}
          </p>
        </div>
      </footer>
    </div>
  );
}

export function PrivacyPage() {
  return (
    <LegalLayout
      currentPath="/privacy"
      title="Privacy Notice"
      summary="This notice explains what personal data Termly processes when you visit termly.co.ke, when a school uses Termly, and when a parent or learner uses a school portal. It reflects the Kenya Data Protection Act 2019."
      sections={[
        {
          heading: "Who we are",
          paragraphs: [
            `${siteContact.companyName} provides school management software for Kenyan CBC schools. For school records, the school is the data controller and Termly acts as a data processor on the school's instructions. For our own website, sales enquiries and account administration, Termly is the data controller.`,
            `Data protection contact: ${siteContact.dpoEmail}. You can also write to ${siteContact.companyName}, ${siteContact.companyAddress}.`,
          ],
        },
        {
          heading: "Data we process",
          bullets: [
            "School and staff account data: school name, address, school codes, staff names, roles, email addresses, phone numbers and sign-in records.",
            "Learner and guardian data: names, admission numbers, class and grade, attendance, CBC assessment results, report cards, guardian contact details, consent records and fee records the school enters.",
            "Payment data: invoices, fees, receipts and M-Pesa transaction details needed to match a payment to a learner. Termly does not store M-Pesa PINs or card numbers.",
            "Website and support data: messages you send us, demo requests, language preference, device type and limited first-party performance measurements.",
            "Security data: IP address, request logs, audit history and session records used to protect accounts and investigate misuse.",
          ],
        },
        {
          heading: "Why we use it and our lawful basis",
          bullets: [
            "To provide the school management service under our contract with the school.",
            "To process learner and guardian data on the school's instructions, including consent records the school manages under the Data Protection Act 2019.",
            "To meet legal, tax, accounting and security obligations.",
            "To answer sales or support enquiries and improve the service, based on our legitimate interests or your request.",
            "To send service messages or notices where the school or the law allows it.",
          ],
        },
        {
          heading: "Children's data",
          paragraphs: [
            "Termly handles learner data only to provide the service to the school. The school decides what data to collect and is responsible for obtaining and recording any consent required for a child's data, including consent for parent portal access, messages, photos, gate tags or biometric features where enabled.",
            "We apply role-based access and tenant isolation so staff see only their own school and parents see only their own children. We do not use learner data for advertising or sell it.",
          ],
        },
        {
          heading: "Who we share data with",
          paragraphs: [
            "We do not sell personal data. We share it only as needed to run the service: with our hosting and infrastructure providers, and with service providers a school enables, such as Safaricom Daraja for M-Pesa payments, Africa's Talking for SMS, or the school's email delivery provider.",
            "Our current sub-processors are: hosting and infrastructure providers; Safaricom Daraja (when M-Pesa is enabled); Africa's Talking (when SMS is enabled); and the configured SMTP email provider. A school can ask us for the current list and the safeguards in place.",
            "We may also disclose data where Kenyan law requires it, or to protect the rights and safety of a learner, a school or the service.",
          ],
        },
        {
          heading: "Storage, transfers and security",
          paragraphs: [
            "Data is stored on servers used to operate Termly and may be processed outside Kenya where a provider's infrastructure is located. Where data is transferred outside Kenya, we rely on appropriate safeguards required by the Data Protection Act 2019.",
            "We use HTTPS in transit, hashed passwords, HttpOnly session cookies, role checks, forced row-level security in the database and audit logging. Backups are encrypted where configured and kept for a limited period set by the operator (14 days in the reference deployment). No system is completely secure; report a concern to the contact above.",
          ],
        },
        {
          heading: "How long we keep data",
          paragraphs: [
            "School records are kept while the school uses Termly and for the period needed to hand over or delete them after the contract ends. The school decides its own retention periods for learner and staff records. Backup copies expire on the backup cycle. Legal, accounting and security records may be kept longer where the law requires it.",
          ],
        },
        {
          heading: "Your rights",
          paragraphs: [
            "Under the Data Protection Act 2019 you may ask for access to your personal data, correction of inaccurate data, deletion where the law allows, restriction or objection to processing, and portability. For learner data, contact the school first because the school controls that record. You may also complain to the Office of the Data Protection Commissioner (ODPC) in Kenya.",
            `To make a request, email ${siteContact.dpoEmail}. We may need to verify your identity and will respond within the time required by law.`,
          ],
        },
        {
          heading: "Cookies and local storage",
          paragraphs: [
            "The public landing page uses no advertising cookies and no third-party tracking scripts. The app uses essential cookies for sign-in and CSRF protection, and browser storage for language choice, a non-sensitive session hint and the offline work queue. First-party performance measurements help us find slow pages and are not used for advertising.",
          ],
        },
        {
          heading: "Changes to this notice",
          paragraphs: [
            "We may update this notice when the service or the law changes. The date at the top shows the latest version. Material changes that affect schools will be communicated to the school administrator.",
          ],
        },
      ]}
    />
  );
}

export function TermsPage() {
  return (
    <LegalLayout
      currentPath="/terms"
      title="Terms of Service"
      summary="These terms govern use of Termly by a school, its staff, parents and guardians. By using the service, you agree to these terms on behalf of the school or as an individual user."
      sections={[
        {
          heading: "The service",
          paragraphs: [
            `${siteContact.companyName} provides a web-based school management service for attendance, CBC assessment, finance, communication, gate records and related school operations. Each school receives its own web address and data space. The service is provided on the plan and term agreed with the school.`,
          ],
        },
        {
          heading: "Accounts and access",
          bullets: [
            "The school is responsible for the accuracy of its account details and for who it invites as staff or parents.",
            "Each user must keep their sign-in details private and must not share an account. Tell the school administrator or Termly at once if an account may be compromised.",
            "The school must remove access when a staff member leaves and must use the role permissions provided by the service.",
          ],
        },
        {
          heading: "School responsibilities",
          bullets: [
            "Use Termly only for lawful school purposes and in line with the Kenya Data Protection Act 2019 and other applicable law.",
            "Obtain and record any consent needed for learner data, messages, photos, parent portal access or gate features.",
            "Keep its own backups or exports where it needs records beyond the service term.",
            "Do not upload malicious code, attempt to access another school's data, or interfere with the service.",
          ],
        },
        {
          heading: "Fees and payment",
          paragraphs: [
            "The price, billing period and included modules are set out in the school's written quote or order. Fees are payable as agreed. We may suspend a school account for non-payment after reasonable notice, while keeping a route to export records as agreed in the order or data processing terms.",
          ],
        },
        {
          heading: "Data ownership",
          paragraphs: [
            "The school owns its school records and the data it enters. Termly processes that data as a processor on the school's instructions. The school can ask for an export or return of its records and for deletion at the end of the agreement, subject to legal retention duties.",
          ],
        },
        {
          heading: "Availability and changes",
          paragraphs: [
            "We work to keep the service available and secure, but we do not promise uninterrupted service. We may carry out maintenance, apply security fixes or change features. We will give reasonable notice of a change that materially reduces a paid feature.",
          ],
        },
        {
          heading: "Third-party services",
          paragraphs: [
            "Some features rely on third parties, such as Safaricom Daraja for M-Pesa, Africa's Talking for SMS, an email provider, or the school's hosting and internet provider. Those services are subject to their own terms and may need the school's own credentials or registration. Termly is not responsible for a third party's outage or refusal to provide service.",
          ],
        },
        {
          heading: "Limitation of liability",
          paragraphs: [
            "To the extent permitted by Kenyan law, Termly is not liable for indirect or consequential loss, loss of profit, or loss caused by data the school entered incorrectly, by a user sharing their password, or by a third-party service outside our control. Nothing in these terms limits liability that cannot be limited by law.",
          ],
        },
        {
          heading: "Ending the agreement",
          paragraphs: [
            "Either party may end the agreement as set out in the school's order. On ending, the school should export the records it needs. We will return or delete school data as agreed and as required by law.",
          ],
        },
        {
          heading: "Governing law",
          paragraphs: [
            "These terms are governed by the laws of Kenya. The parties will first try to resolve a dispute through the school's account contact and Termly support before going to a court or other lawful dispute process.",
          ],
        },
        {
          heading: "Contact",
          paragraphs: [
            `Questions about these terms: ${siteContact.email}.`,
          ],
        },
      ]}
    />
  );
}

export function DataProtectionPage() {
  return (
    <LegalLayout
      currentPath="/data-protection"
      title="Data protection for schools"
      summary="A short guide for head teachers, bursars and school directors on how Termly handles learner and staff data under the Kenya Data Protection Act 2019."
      sections={[
        {
          heading: "Your school is the data controller",
          paragraphs: [
            "The school decides why learner, guardian and staff data is collected and how it is used. Termly is a data processor: we process that data only to run the service and on the school's documented instructions.",
            "This means the school remains responsible for privacy notices to parents, consent records, retention decisions and responding to data subject requests about school records. Termly helps the school do this with consent records, role access, audit history and export tools.",
          ],
        },
        {
          heading: "Children's data and consent",
          paragraphs: [
            "The Data Protection Act 2019 gives special protection to children's data. A school should obtain verifiable parental or guardian consent before processing a child's data for a purpose that needs consent, such as parent portal access, photos, messages or gate tags where enabled.",
            "Termly keeps consent purposes separate and records when consent was given or withdrawn. Biometric gate features, where available, should not be enabled without a data protection impact assessment and advice from the school's adviser.",
          ],
        },
        {
          heading: "What Termly does to protect records",
          bullets: [
            "Each school is a separate tenant. Database row-level security and application role checks keep one school's records away from another school.",
            "Staff access follows assigned roles. Parents see only learners linked to their account and only the data the school opens to them.",
            "Passwords are hashed with Argon2id. Sessions use HttpOnly cookies and CSRF protection.",
            "Sensitive changes are written to an audit log so the school can see who changed what.",
            "M-Pesa callbacks are verified and processed idempotently so a payment cannot be counted twice.",
            "Backups and restores are part of the operator runbook; backup copies expire on a limited cycle.",
          ],
        },
        {
          heading: "Data subject requests",
          paragraphs: [
            "A parent or staff member who asks for access, correction or deletion of school records should be sent to the school office first. The school can use Termly to find and correct the record and to record the request. Termly will assist the school when the request needs data we hold on the school's behalf.",
            `If a request is about a Termly account or website enquiry, or you are unsure where to start, email ${siteContact.dpoEmail}.`,
          ],
        },
        {
          heading: "Data breaches",
          paragraphs: [
            "If a school suspects a breach involving Termly, contact us at once at the address below. We will investigate, help the school assess the risk, and support any notification to the Office of the Data Protection Commissioner or to affected people within the time required by law.",
          ],
        },
        {
          heading: "Processors and transfers",
          paragraphs: [
            "We use hosting and infrastructure providers to run Termly. When a school enables them, Safaricom Daraja handles M-Pesa payment prompts and callbacks, Africa's Talking handles SMS, and the configured SMTP provider delivers email. The school's data may be processed outside Kenya where a provider's infrastructure is located; we use the safeguards required by the Act.",
            "A school can ask for the current list of sub-processors and the Data Processing Agreement using the contact below.",
          ],
        },
        {
          heading: "Retention and exit",
          paragraphs: [
            "The school decides how long it keeps learner and staff records in Termly. When a school leaves, we return or delete its data as agreed in the order and the Data Processing Agreement, subject to backup expiry and legal retention duties. The school should export the records it must keep.",
          ],
        },
        {
          heading: "Data protection contact",
          paragraphs: [
            `Email ${siteContact.dpoEmail} with the subject line "Data protection request" and include the school name. You may also complain to the Office of the Data Protection Commissioner (ODPC) in Kenya.`,
          ],
        },
      ]}
    />
  );
}

export function DpaPage() {
  return (
    <LegalLayout
      currentPath="/dpa"
      title="Data Processing Agreement"
      summary="This Data Processing Agreement (DPA) applies when a school uses Termly to process personal data. It sits alongside the Terms of Service and the school's written order."
      sections={[
        {
          heading: "1. Roles and scope",
          paragraphs: [
            "The school is the data controller. Termly is the data processor. Termly processes school data only to provide the service, on the school's documented instructions, including the school's configuration of roles, modules and integrations.",
            "The subject matter, duration, nature and purpose of processing are the school management service described in the order. The personal data covers learner, guardian and staff data entered by the school, plus account, payment, attendance and assessment records.",
          ],
        },
        {
          heading: "2. Processor obligations",
          bullets: [
            "Process personal data only on the school's instructions, unless Kenyan law requires otherwise.",
            "Keep the school's data confidential and limit access to staff and providers who need it to run the service.",
            "Apply appropriate technical and organisational security measures, including tenant isolation, role checks, hashed passwords, secure sessions, audit logging and encrypted backups where configured.",
            "Help the school respond to data subject requests and data protection impact assessments within reasonable time.",
            "Notify the school without undue delay after becoming aware of a personal data breach affecting school data.",
          ],
        },
        {
          heading: "3. Sub-processors",
          paragraphs: [
            "The school authorises Termly to use sub-processors needed to provide the service: hosting and infrastructure providers; Safaricom Daraja when the school enables M-Pesa; Africa's Talking when the school enables SMS; and the configured SMTP email provider. Termly remains responsible for a sub-processor's performance of these obligations.",
            "We will give the school notice of a new sub-processor that materially affects its data, and the school may object on reasonable data protection grounds.",
          ],
        },
        {
          heading: "4. Security incidents",
          paragraphs: [
            "Termly will investigate a suspected breach, contain it, and give the school the information it reasonably needs to meet its obligations under the Data Protection Act 2019, including the nature of the incident, the data and learners affected, and the steps taken. Notification is not an admission of fault.",
          ],
        },
        {
          heading: "5. International transfers",
          paragraphs: [
            "Where a sub-processor processes school data outside Kenya, Termly will use the safeguards required by the Data Protection Act 2019 and will tell the school where the data is processed on request.",
          ],
        },
        {
          heading: "6. Return and deletion",
          paragraphs: [
            "On termination of the service, Termly will return or delete school data as the school instructs and as agreed in the order, unless Kenyan law requires retention. Backup copies will expire on the backup cycle. The school remains responsible for exporting records it must keep.",
          ],
        },
        {
          heading: "7. Audit and assistance",
          paragraphs: [
            "Termly will make available information reasonably needed to show compliance with this DPA, such as security documentation and audit records. On-site audits are available on reasonable notice and at the school's cost, unless a regulator requires otherwise.",
          ],
        },
        {
          heading: "8. Contact",
          paragraphs: [
            `For a signed DPA, a current sub-processor list or a data protection question, email ${siteContact.dpoEmail}.`,
          ],
        },
      ]}
    />
  );
}
