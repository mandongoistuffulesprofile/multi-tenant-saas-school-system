# Termly — brand, subdomain architecture and launch assets

This is the working brand and launch reference for `termly.co.ke`. It matches the
product that ships: a multi-tenant school system for Kenyan CBC schools, with
attendance, assessment, finance (including M-Pesa), report cards and parent
communication.

The goal is simple: a head teacher in Kitui hears "Termly" and knows it is the
system that runs the school day, not another dashboard to learn.

## 1. Key brand pillars and messaging

### Positioning

**Termly is the school day, term and fee book in one place — built for Kenyan
CBC schools.**

A school gets its own address (`<school>.termly.co.ke`), its own data and its
own records for every term. The platform console manages many schools; each
school only sees itself.

### Brand pillars

| Pillar | What it means | Proof in the product |
| --- | --- | --- |
| **One term, one record** | Attendance, CBC assessment, report cards and fees live together, so the term closes cleanly. | CBC result history, report-card PDF generated from the stored card, year-end rollover with preview before apply. |
| **Every shilling is exact** | Fee balances and receipts are exact to the cent, with M-Pesa callbacks kept and matched once. | Decimal money stored as exact values, invoice → payment → allocation ledger, durable M-Pesa inbox with idempotent allocation. |
| **Built for the Kenyan school day** | Works in the classroom, on a phone, with the network it has. | English and Kiswahili, offline-ready app shell and queued sync, PP1 → Grade 9 ladder, terms and classes for CBC. |
| **Each school stands alone** | A school is its own address, its own sign-in and its own data boundary. | Tenant isolation enforced by database row-level security on every tenant table. |
| **Calm, honest software** | Plain words, clear status, no surprise changes to money or learner records. | Preview-only rollover by default, confirms for destructive actions, readable audit events. |

### Voice and tone

- Speak to the school, not to the software. Say "Mark today's roll", not
  "Submit attendance records".
- Use short active sentences. Give the number, the date, the amount and the next
  step.
- Use English and Kiswahili as equals. Keep the same meaning in both.
- Be calm about failures. Say what happened and what to do next.
- Do not use jargon the user did not use. Say "fee balance", not "receivable
  ageing"; say "school address", not "tenant host".

### Message bank

**One line**

> Termly runs the Kenyan school day and term: attendance, CBC assessment, fees
> and family messages, at `yourschool.termly.co.ke`.

**Short description (about 50 words)**

> Termly is a school management system for Kenyan CBC schools. It brings
> attendance, assessment, report cards and fee records into one place, with
> exact M-Pesa reconciliation and a parent portal. Every school gets its own web
> address and its own protected data. Works offline when the network is weak.

**Long description (about 150 words)**

> Termly is a school management system designed for Kenyan CBC schools. Teachers
> mark attendance and record CBC assessment on the device they already use.
> School administrators track enrolment, fees, receipts and payroll-related
> records in one ledger where every shilling is exact. M-Pesa payments are
> received once and matched once.
>
> Report cards are generated as fixed PDFs from the stored results, so the
> document a parent receives matches the school record. Families can sign in to
> view progress, fees and consent notices. The system speaks English and
> Kiswahili and keeps working when the network drops.
>
> Each school is served from its own address, such as
> `mandongoi.termly.co.ke`, with its own sign-in and its own data boundary.
> Termly is hosted in the cloud, so schools do not buy servers or install
> software.

**Audience messages**

| Audience | What they care about | Lead message |
| --- | --- | --- |
| Head teacher | The school is in order; parents trust the records. | "Your school's whole term in one calm place, at your own address." |
| Bursar / finance officer | Fees balance, M-Pesa matches, no lost receipts. | "Every shilling accounted for — and M-Pesa matched once." |
| Teacher | Less marking admin, more time with learners. | "Mark the roll, record CBC, get the term back." |
| Parent | Progress, fees and messages on a phone. | "See your child's term and fees from your phone." |
| School owner / director | Oversight across schools or streams. | "One sign-in to see every school you run, with each school's data kept apart." |
| Platform operator | Onboarding and support are quick. | "Onboard a school in minutes, with its own address and plan." |

### Words to use and avoid

- Use: school, learners, parents, guardians, term, CBC, fee balance, receipt,
  report card, `yourschool.termly.co.ke`.
- Avoid: tenant, RLS, instance, SKU, leverage, seamless, revolutionise,
  "world-class".
- Do not show the old names ("Shule Yetu", "SkulApp", "eduke-saas") in any new
  public material.

## 2. Subdomain architecture

The platform domain is `termly.co.ke`. The platform itself lives at
`app.termly.co.ke`. Every school lives at `<subdomain>.termly.co.ke`.

```
termly.co.ke              marketing and DNS root (wildcard A record)
app.termly.co.ke          platform sign-in, onboarding, operator console
<school>.termly.co.ke     one school: its staff, parents, learners and records
```

Examples of school hosts: `mandongoi.termly.co.ke`,
`kitui-central.termly.co.ke`.

### How it works

- `DOMAIN=app.termly.co.ke` is the platform address. `PLATFORM_DOMAIN=termly.co.ke`
  is the domain schools hang off. `PLATFORM_DOMAIN` is built into the web app,
  so changing it needs a rebuild of the `web` image.
- The school code comes from the host: the app strips `.termly.co.ke` from the
  address and fills the school code on the sign-in screen. Reserved labels
  `www`, `app`, `api`, `admin`, `platform` and `static` are not school codes.
- DNS: one wildcard `A` record `*` at `termly.co.ke` points at the VPS, plus an
  `A` record for `app` (or depend on the wildcard). One wildcard record covers
  every school, including schools created later.
- TLS: stock Caddy cannot issue a wildcard certificate. Each school host is
  listed in `COMPLEMENT_HOSTS` and gets its own certificate over HTTP-01. The
  `Caddyfile` site address is `{$DOMAIN} {$COMPLEMENT_HOSTS}`.
- Browser CORS: production accepts `https://app.termly.co.ke` and one label
  below `termly.co.ke` (`https://*.termly.co.ke`), so a new school host does not
  need an API change.
- Session stays on the school's host. A school account that tries to sign in
  at the platform address is sent to its school's address. Staff who work in
  more than one school sign in at each school's own address.
- Invite and password-reset links are built on the school's address
  (`https://<school>.termly.co.ke/...`). An unknown school subdomain shows
  "School not found" instead of a sign-in screen.
- Subdomains are validated on create: 3 to 30 lower-case letters, digits or
  hyphens, no hyphen at either end, and not a reserved platform label.

### School subdomain naming rules

- Use the school's familiar short name in lower case: `mandongoi`,
  `kitui-central`. Letters, digits and single hyphens only.
- Keep it short enough to say on the phone and fit on a receipt or sign:
  ideally 3–20 characters.
- Do not reuse a reserved label. Do not use a name that only differs by hyphen
  from another school.

### Adding a school host in production

The exact operator commands are in `docs/RUNBOOK.md`, section "Serve school
subdomains on termly.co.ke (COMPLEMENT_HOSTS)". The short version:

1. Set `COMPLEMENT_HOSTS` in `infrastructure/docker/.env.prod` with every school
   host, separated by spaces.
2. Confirm the wildcard DNS record resolves: `dig +short <school>.termly.co.ke`.
3. Recreate Caddy so it obtains the certificate, then check the log for
   `certificate obtained successfully`.
4. Check `curl -sS -o /dev/null -w '%{http_code} %{ssl_verify_result}\n'
   https://<school>.termly.co.ke/health` and expect `200 0`.
5. Set a "first school" check: open the school address, confirm the sign-in
   screen shows the school code filled in, sign in as the school administrator,
   and confirm only that school's data is visible.

### Brand rules on school hosts

- Page title: `<School name> — Termly`. The browser tab names the school first.
- Show the school's name in the header. Keep the Termly wordmark small and
  secondary; the school is the hero, Termly is the trusted platform.
- A school host is locked to its own school. Sign-in, the membership list and
  quick jump only use that school, and the header shows the school name with
  no switcher. The API enforces this from the request host, not only the
  screen. Staff who work in more than one school switch at `app.termly.co.ke`.
- An app installed from a school host keeps that host: the PWA starts on the
  school address and only sees that school's sign-in and data.
- The school sign-in screen may use the school name. Do not promise custom
  colours, custom domain names or a custom logo until those features exist.
- Report cards and receipts may carry the school's name and "Powered by Termly"
  in the footer.

## 3. Branding and visual guidelines

The product already ships a navy-and-brass system with a focus on readability.
Use these tokens rather than new colours.

### Colour

| Token | Hex | Use |
| --- | --- | --- |
| `brand-900` | `#0F1F2E` | deepest navy: sidebar depth, headings on light |
| `brand-800` | `#16283A` | primary navy: sidebar, primary buttons, theme colour |
| `brand-700` | `#1D3550` | hover / focus ring |
| `brand-600` | `#274764` | secondary navy |
| `brand-100` | `#E7ECF2` | light navy tint |
| `brand-50` | `#F4F6F9` | page tint |
| `accent-500` | `#A67C52` | brass: accent bars, small decoration |
| `accent-400` | `#B9946D` | brass on dark navy surfaces |
| `accent-700` | `#7A5A3A` | brass text on white (minimum shade for text) |
| `success` | `#2E6B57` | positive states |
| `warning-700` | `#8A5516` | warning text on white |
| `danger` | `#B91C1C` | errors and destructive actions |

Rules:

- Navy is the base. Brass is an accent, not a background for text pages.
- For body text on white, use the neutral slate tokens already in
  `frontend/src/styles/index.css`. Do not put text on brass or on mid-tone navy
  without checking contrast.
- Keep the contrast test green. It guards the approved colour pairs
  (`frontend/src/lib/contrast.test.ts`).
- No new colour families for one screen. Use the tints already defined:
  `success-50`, `warning-50`, `danger-50`.

### Typography

| Role | Typeface | Notes |
| --- | --- | --- |
| Display / headings | **Plus Jakarta Sans** | Semibold or bold. Headlines are sentence case. |
| Body / UI | **DM Sans** | Regular and medium. Short labels, plain words. |
| Money, codes, numbers | **JetBrains Mono** | Use tabular figures for ledgers and tables. |

- Sentence case everywhere. Do not write headings in ALL CAPS.
- Amounts: `KES 12,500.00`, with the currency first. Dates: `17 Dec 2026` in
  English, matching the Kiswahili format used in the app.
- Keep display headings short enough to fit on a 360 px phone screen.

### Wordmark, icon and imagery

- The wordmark is **Termly** in Plus Jakarta Sans bold, navy `#16283A` on light
  backgrounds and white on navy. Do not add a tagline inside the wordmark.
- The app icon sits on a navy `#16283A` field. Keep it recognizable at 192 px
  and as a maskable icon (safe zone is the centre 80%).
- Do not use stock photos of foreign classrooms. Prefer real photographs of
  Kenyan schools, with written consent, or simple product screenshots.
- Do not use AI-generated images with text, fake report cards or fake learner
  data in public material. Use the demo school for screenshots.
- Do not create a logo with an image generator. The icon and wordmark are vector
  or real typography.

### Layout and accessibility

- Minimum tap target 44 × 44 px on touch screens.
- Focus is always visible: 2 px ring on `brand-700` with an offset.
- Every screen has loading, empty, error and forbidden states. Empty states use
  one icon and one sentence; no illustrations.
- Use reduced motion when the operating system asks for it.
- Text is English and Kiswahili; do not hard-code one language in new assets.
- Respect the "no surprise" rule: destructive actions use the confirm dialog
  and state the consequence in words.

## 4. Practical brand touchpoints and launch assets

### In the product

| Touchpoint | Where | What the brand shows |
| --- | --- | --- |
| Sign-in screen | `frontend/src/pages/LoginPage.tsx` | Termly wordmark, school code from the address, language toggle, plain error text. |
| School app shell | `Layout`, `TeacherLayout`, `ParentLayout` | School name in the header, Termly as the quiet platform mark, navy sidebar, brass active marker. |
| Parent portal | `ParentLayout`, parent pages | "Termly · Family" framing; progress, fees and consents in plain language. |
| Operator console | `SaaSLayout`, `/platform/*` | "Termly" control-plane mark; onboarding, subscriptions, audit. |
| PWA install and update | `PWAInstallCard`, `PWAUpdateBanner` | "Install Termly"; clear update notice without jargon. |
| Report card PDF | `backend/internal/reports/pdf.go` | School name and learner details first, "Powered by Termly" footer. |
| Receipts, invoices, statements | finance pages and print views | Exact amounts, school name, clear receipt number and date. |
| SMS and email | `backend/internal/notification/sms.go`, auth mailers | Short sender name "Termly", plain message, no marketing in transactional mail. |
| Kiosk / gate screen | `KioskPage` | Calm welcome screen with school name and code. |

### External launch assets

Prepare these once. Keep them in the launch kit folder used by the team, not in
the application repository if they contain large media.

| Asset | Format | Purpose | Must include |
| --- | --- | --- | --- |
| One-page overview | A4 PDF, English and Kiswahili | Leave-behind after a school visit | The one-line promise, five features, three screenshots, `termly.co.ke`, contact |
| WhatsApp / SMS short pitch | 60–90 words, EN and SW | Sharing with a head teacher or director | One benefit, school address example, one call to action |
| School launch email | Subject + body, EN | Welcome once a school is onboarded | School address, admin sign-in steps, support contact, first-week checklist |
| Admin quick-start card | A5 PDF, two sides, EN and SW | Handed to the school administrator | Sign in, mark attendance, record a payment, publish a report card, who to call |
| Staff-room poster | A3 PDF | Reminds staff how to sign in | School address, "Sign in with your school email", support number, QR code to the school host |
| Parent notice | A5 PDF, EN and SW | Sent home when the parent portal opens | What parents can see, how to sign in, that the school controls the data |
| Demo script | 1 page | Consistent sales and onboarding demo | One learner, one payment, one report card, one parent login — no invented features |
| Social profile kit | Avatar and banner, 1024 × 1024 and 1500 × 500 | X, Facebook, LinkedIn, WhatsApp Business | Termly wordmark, navy `#16283A`, brass accent line, one-line promise |
| Certificate of onboarding | A4 PDF | Given to the school after go-live | School name, school address, launch date, Termly mark |

Copy rules for all assets:

- Use real product screenshots from the demo school only.
- Name the school address with the real pattern, e.g.
  `yourschool.termly.co.ke`.
- Do not promise features that do not ship (for example wildcard custom domains,
  native app store apps, or automatic bank reconciliation).
- Every asset ends with **termly.co.ke** and one clear next step.

### Launch sequence

**Before the first school**

- [ ] DNS points `app.termly.co.ke` and `*.termly.co.ke` at the VPS.
- [ ] `COMPLEMENT_HOSTS` lists the first school hosts and Caddy shows a valid
      certificate for each.
- [x] Replace the old product name in public surfaces (see "Rename checklist"
      below). Done in commit `7d7d028`.
- [ ] Create the one-pager, WhatsApp pitch, admin quick-start and staff-room
      poster in English and Kiswahili.
- [ ] Confirm support phone number, support email and renewal contact are on the
      sign-in screen, billing page and all launch assets.

**Per school onboarding**

- [ ] Reserve the subdomain and check it against the naming rules.
- [ ] Create the school with a plan code so it has a subscription and an end
      date.
- [ ] Add the host to `COMPLEMENT_HOSTS`, recreate Caddy, and check
      `https://<school>.termly.co.ke/health` returns `200 0`.
- [ ] Give the administrator the quick-start card and the temporary password.
- [ ] Send the parent notice only after the school has chosen to open the parent
      portal.
- [ ] Add the school to the launch list with its go-live date.

**After launch**

- [ ] Collect one quote from each school after four weeks of use.
- [ ] Review sign-in failures and support calls weekly; fix the wording that
      caused them.
- [ ] Keep the demo script and screenshots current with each release.

### Rename checklist (old names to Termly)

Done in commit `7d7d028`. Public product surfaces now show Termly instead of
the old names. The frontend type check, Vitest suite (200 tests) and production
build passed before the commit.

- [x] `frontend/index.html` — title, description, OG tags, Apple web-app title.
- [x] `frontend/public/manifest.webmanifest` — `name`, `short_name`,
  `description`.
- [x] `frontend/src/pages/LoginPage.tsx`, `KioskPage.tsx`, `InviteAcceptPage.tsx`,
  `SaaSAdminDesk.tsx` — visible product name.
- [x] `frontend/src/components/organisms/Layout.tsx`, `TeacherLayout.tsx`,
  `ParentLayout.tsx`, `SaaSLayout.tsx`, `OnboardingTour.tsx` — headers, drawer
  titles, welcome text.
- [x] `frontend/src/components/PWAInstallCard.tsx`, `PWAUpdateBanner.tsx`,
  `frontend/public/icons/icon.svg` — install, update and icon labels.
- [x] `backend/internal/config/config.go` and
  `infrastructure/docker/docker-compose.prod.yml` — default `SMTP_FROM_NAME` to
  `Termly`.
- [x] `backend/internal/notification/sms.go` — SMS sender prefix `Termly:` (keep
  the same message shapes and update tests).
- [x] `backend/internal/auth/password_reset.go`, `reset_confirm.go`,
  `reset_otp.go` — email subject and body.
- [x] `backend/internal/reports/pdf.go` — PDF producer label and footer
  ("Powered by Termly.").
- [x] `README.md`, `metadata.json` — developer-facing name.

### Stays internal on purpose

These identifiers keep the old names. A public rename must not change them,
because each one is tied to live data, running services or user sessions.
Change any of them only as its own planned slice with a migration:

- **JWT issuer and audience** — `skulapp` and `skulapp-api` in
  `backend/internal/auth/jwt.go`. Changing them signs every user out.
- **Database roles and names** — `skulapp_app`, `skulapp_reader`,
  `skulapp_writer`, `skulapp_migrator`, the PgBouncer pool `skulapp`, and
  `application_name = 'skulapp-api'` in `backend/internal/db/database.go`.
- **Service and image names** — `skulapp-api` and `skulapp-web` in
  `infrastructure/docker/docker-compose.prod.yml`, `scripts/rollback.sh`,
  `.github/workflows/ci.yml` and `docs/PROD_READINESS.md`.
- **Offline database** — IndexedDB name `shule_yetu_offline` and type
  `ShuleYetuDB` in `frontend/src/offline/db.ts`. A rename would hide offline
  data that is already on users' devices.
- **Service-worker cache prefixes** — `shule-shell-`, `shule-assets-` and
  `shuleyetu-` in `frontend/public/sw.js`. Change them only with a cache
  migration.
- **Developer defaults and demo data** — `no-reply@shuleyetu.local` and
  `support@shuleyetu.local` defaults in   `backend/internal/config/config.go`, `server/mockApi.ts`, demo passwords
  in `scripts/ui-screenshots/routes.mjs`, and package names in `package.json`.
  Production sets real values in `.env.prod`, and none of these show on a
  public surface.
- **History and notes** — old names in audit notes, handover docs and archived
  migrations (`DBA_DESIGN.md`, `docs/FIX_PLAN.md`, `docs/UI_WORKFLOW_AUDIT.md`,
  `docs/handover/*`, `migrations/archive/*`). These record the past and should
  not be rewritten.
