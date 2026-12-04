# Design-system audit — measured evidence

Phase A of the reference document. **No browser exists in this environment**, so
nothing here is a screenshot or a runtime observation: it is static inspection of
the source plus computed WCAG contrast ratios. Treat "would" statements as
predictions until someone looks at a screen.

Companion documents: `docs/UX_REFERENCE.md` (practice verdicts),
`docs/UX_REMEDIATION_REPORT.md` (what was fixed in the UX pass).

---

## 1. Contrast, computed (not eyeballed)

Ratios computed against `#FFFFFF` and the app background `#F8FAFC`. WCAG 2.2 AA
needs **4.5:1** for normal text and **3:1** for UI components.

| Token | Hex | on white | on #F8FAFC | Verdict |
| --- | --- | --- | --- | --- |
| brand-800 | `#16283A` | 15.01 | 14.35 | pass |
| brand-700 | `#1D3550` | 12.52 | 11.97 | pass |
| brand-600 | `#274764` | 9.67 | 9.24 | pass |
| success | `#2E6B57` | 6.26 | 5.98 | pass |
| danger | `#A33A3A` | 6.51 | 6.23 | pass |
| **warning** | `#A66A1F` | **4.47** | **4.27** | **fails AA text** |
| **accent-500** | `#A67C52` | **3.73** | **3.57** | fails text; 3:1 UI only |
| **slate-400** | `#94A3B8` | **2.56** | **2.45** | **fails everything** |
| gray-500 | `#6B7280` | 4.83 | 4.62 | pass |
| slate-500 | `#64748B` | 4.76 | 4.55 | pass |

White text on fills: brand-800 15.01, success 6.26, danger 6.51, **warning 4.47
(fails)**, **accent-500 3.73 (fails)**.

Consequences:

- `warning` is used as text and as a fill with white text. Both fail at normal
  size. Darken it (e.g. toward `#8A5616`) before using it for body-size labels.
- `accent-500` cannot carry text or white-on-fill; it is a decoration colour.
- `text-slate-400` is used **42 times** and is 2.56:1 — it is invisible-ish
  secondary text, not styling taste.

## 2. Defects found and fixed in this pass

> **Correction, recorded deliberately.** My first pass reported that
> `text-display` / `text-heading` / `text-body` / `text-caption` were
> "defined nowhere" because I grepped two stylesheets and missed
> `src/styles/index.css`. They exist; the real defect is narrower and in
> section 3. The same grep error found a genuine one: `src/index.css` is
> imported by nothing, so the `.financial-data` rule in it never applied.

| Defect | Evidence | Fix |
| --- | --- | --- |
| Primary button hovered to **bright red** | `Button.tsx`: `bg-kenyan-red` (= `#16283A` navy) with `hover:bg-red-700` (= `#B91C1C`) | `bg-brand-800 hover:bg-brand-700` |
| Destructive button was **navy**, identical to primary | `Button.tsx` `danger: bg-slate-900` | `bg-danger` |
| Negative KPI trends rendered **navy** | `Card.tsx`: `trend.positive ? brand : text-kenyan-red` where `kenyan-red` is navy | `text-danger` |
| Required-field asterisk rendered **navy** | `FormField.tsx` `text-kenyan-red` | `text-danger` |

Root cause: the palette alias `kenyan.red` was remapped to the brand navy
(`tailwind.config.js`), but **162 call sites across 67 files** still read it as
"red" — errors, negative trends, destructive actions, required markers. Every
"red" in the product is currently navy. Renaming all 162 is a visual change on
nearly every screen and needs eyes on it, so it is decision D1, not a silent pass.

## 3. Type and font delivery

- Inter is loaded from **Google Fonts via a render-blocking `<link>`** in
  `index.html`, with an inline `body { font-family: 'Inter' }`. No self-hosting,
  no subsetting, third-party dependency on the critical path of a phone-first
  app on patchy networks.
- `tailwind.config.js` declares `fontFamily.display: ["Poppins", ...]`, and
  **Poppins is never loaded anywhere**. Every `font-display` heading therefore
  renders `system-ui`, silently differing from the body font.
- `text-xs` (12px) is used **339 times**, `text-sm` 377, `text-base` 17. A
  phone-first product built mostly on 12px and 14px secondary text.
- Tabular numerals exist twice with different specs: `.financial-data` (tnum,
  slashed zero, −0.02em) and `.financial-num` (tnum, −0.01em) in `index.css`.

## 4. Icons, dialogs, formatting

- Emoji and glyphs are still used as status markers: `🎭` (`ImpersonationBanner`),
  `👦` (`ParentHomePage`), and `✓` / `⚠` / `✕` in toasts, setup, kiosk and
  parent screens (18 occurrences). `lucide-react` is already a dependency.
- **10 native `confirm()` dialogs** for destructive actions (`AttendancePage`,
  `StaffPage`, `StructurePage`, `LearnersPage`, `CommsPage`, `ReportsPage`) and
  one `alert()` (`ReportCardPrint`).
- Dates are formatted three ways: `toLocaleDateString("en-GB")`
  (`kenyaFormatters.ts`), `Intl.NumberFormat("en-KE")` (`currency.ts`), and bare
  `toLocaleDateString()` (`auditNarrative.ts`, system locale — mm/dd on some
  devices).

## 5. What is already right (do not "fix")

- **Manifest is strong**: name, short_name, maskable 192/512, `theme_color`
  matching the meta tag, `start_url`, and three app shortcuts (roll call, record
  payment, CBC entry).
- **Tokens exist** for brand, accent, success, warning, danger, radius, shadow —
  the palette is deliberate, not framework default.
- `prefers-reduced-motion` is handled (`src/styles/index.css`).
- **`aria-current` is satisfied**: the shell uses React Router `NavLink`, which
  sets it automatically. (I checked before claiming otherwise.)
- Marks grids use `min-w-[600px]` inside a scroll container — the pinned-column
  pattern the reference recommends, not a broken layout.
- Tabular numerals exist at all, which many apps skip.

## 6. Decision gate (owner answers needed)

| ID | Decision | Options | Recommendation | Strongest counter-argument | Cost |
| --- | --- | --- | --- | --- | --- |
| **D1** | Palette semantics: 162 `kenyan-red` call sites that mean red but render navy | (a) migrate semantic uses to `danger`/`brand` per site; (b) leave navy; (c) new explicit tokens only | (a), screen-group by screen-group, with a screenshot review pass | Red on error text across 60 screens is a large visual change and cannot be checked here | M |
| **D2** | Font delivery and the Poppins ghost | (a) self-host subset Inter, unify `display` to the same family; (b) keep Google CDN; (c) system stack | (a) | Self-hosting adds build work; the CDN is already cached by many users | M |
| **D3** | Density: 339 uses of 12px text | (a) raise phone-facing secondary text to 14px; (b) keep compact everywhere; (c) comfortable default + compact toggle for bursar/admin | (c) | Two densities double the test surface | M |
| **D4** | Dark mode | (a) none; (b) tokens for both | (a) defer | Evening phone use may want it | L |
| **D5** | `warning` / `accent` contrast failures | (a) darken warning, restrict accent to decoration; (b) keep | (a) | Small palette shift; needs one screenshot check | S |

Already answered by the code, no decision needed: class ranking is **off by
default** (`reports/pdf.go`), offline depth is **resilient online with an
outbox**, and terms/streams/fee heads are already configurable.

## 6a. What shipped after the gate

- **D1** — 160 `kenyan-red` / `kenyan-green` call sites renamed to `brand-800` /
  `success` (identical hex, so no visual change). After the rename, a search
  for semantic misuse found only **one** remaining site (a required-field
  asterisk), so the aliases were mostly brand decoration, not hidden error
  colour. `warning` darkened, `text-muted` moved to gray-500, `text-slate-400`
  replaced, required asterisk moved to `danger`.
- **D2** — Inter bundled as a self-hosted variable font; the Google Fonts link
  is gone; `display` and `sans` are the same family.
- **D3** — Density tokens in `src/styles/index.css`; captions 14px by default
  and 12px inside `.density-compact`, which the shell applies to `/finance`.
  `.financial-data` (tabular numerals) moved out of the dead stylesheet.
- **D4** — `MorningBriefing` component on the school dashboard: collected vs
  billed, arrears age, unmatched receipt value, real action links, an honest
  empty state, and nothing rendered when a finance panel failed to load.

Still open, by design: bulk STK push has no endpoint (section 7); emoji status
marks, the 10 native `confirm()` dialogs and dark mode remain deferred.

## 7. The pasted "Director Cockpit": what can ship, what cannot

The layout is a good fit (briefing first, then workbench). The **sample numbers
must not ship**: `KES 3,842,500 collected`, `128 receipts`, `97.4%`, `24 arrears
parents`, `Synced 2 mins ago` are invented. Shipping invented financial figures
to an owner whose real money is on the line is the one thing this product cannot
do.

What exists today:

- `GET /finance/dashboard` — `FinanceDashboard`
- `GET /finance/arrears` — `ArrearsReport`
- `POST /finance/arrears/reminders` — `SendArrearsReminders` (SMS reminders)
- `POST /finance/mpesa/stk-requests` — **one** STK request per call

What does **not** exist:

- A **bulk STK push to N parents**. `POST /finance/arrears/reminders` sends SMS
  reminders, not payment prompts. "Prompt STK Push to 24 Arrears Parents" would
  be a new backend route with per-request rate limits, idempotency and a payment
  state machine — ledger-adjacent, so it needs your decision before any code.
- A live M-Pesa feed with auto-allocation status. There is a webhook and an STK
  request table; there is no read endpoint that returns "auto-allocated vs needs
  match" per transaction.

Practical path: build the cockpit skeleton against `GET /finance/dashboard` and
`GET /finance/arrears`, with empty states where the endpoints have no data yet,
and add the two missing capabilities as separate, decided work.
