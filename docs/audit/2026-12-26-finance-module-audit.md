# Finance module audit — 26 December 2026

## Context

This audit covers the finance module for a Kenyan school: fee categories and
structures, term invoice generation, payment methods, fee receipts, and the
ledger. The school context matters:

- Fees are charged per term and per year in KES, by grade, residence mode
  (day scholar or boarder) and optional voteheads (meals, transport, boarding,
  activity).
- Money arrives by cash at the desk, bank transfer, cheque and M-Pesa.
- Receipts must print on A4 office paper or on an 80 mm thermal roll printer.
- The school keeps a simple double-entry ledger for the board and auditors.

## What was found and fixed

### 1. Fee structures and invoice generation

**Findings**

- Fee structures required a single grade. A school could not set one school-wide
  charge for all students.
- The invoice run matched only `fee_structures.grade_id = learner grade`. It
  ignored inactive categories and billed optional or consent-based categories
  (meals, transport, boarding, PTA) without a learner opt-in.
- If a school kept both a grade-specific and a general structure for the same
  category, the learner could be billed twice.
- A day scholar with a zoned transport charge and a flat `TRANSPORT` structure
  was billed twice for transport.
- The invoice-run endpoint existed, but the Invoices screen could only create
  one manual invoice. There was no way to preview or run term billing.

**Fixes** (commit `1344dac`)

- `grade_id = 'ALL'` is accepted for a fee structure and shown as “All grades
  (all students)” in the fee structure screen.
- The invoice run now:
  - matches `grade_id = learner grade OR grade_id = 'ALL'`;
  - uses only active fee categories;
  - bills optional or consent categories only when the learner has an opt-in
    row;
  - picks the most specific matching structure (grade first, then residence),
    so one category is never billed twice;
  - lets a zoned transport charge replace the flat `TRANSPORT` structure;
  - skips zero or negative amounts.
- Fee structure saving rejects an empty grade and negative amounts.
- The Invoices screen has a “Generate term invoices” dialog: pick year and term,
  choose **All active students**, **Specific grades**, or **Specific learners**,
  preview invoice/line counts and total, then post. Learners already billed for
  the same year and term are skipped.

### 2. Payment methods (active school set)

**Findings**

- The payments screen hardcoded five methods. Every school had to accept all
  of them.
- The backend accepted any of the five codes and did not let a school switch a
  method off or require a slip, cheque number or M-Pesa code.

**Fixes** (commit `ac39e73`)

- New table `school_payment_methods` (migration `0089`) scoped by tenant with
  row-level security.
- `GET /finance/payment-methods` seeds default CASH, BANK, CHEQUE, MPESA and
  CREDIT rows on first read for a school. `PUT /finance/payment-methods` saves
  active flags, receipt labels, reference rules, instructions and sort order.
  At least one method must stay active.
- `RecordPayment` refuses an inactive method (`PAYMENT_METHOD_DISABLED`) and
  refuses a missing reference when the school requires one. A school with no
  saved rows keeps the old built-in behaviour.
- The Payments screen loads the active set, uses the school’s labels, marks a
  required reference, and has a **Payment methods** settings dialog.

### 3. Fee receipts (A4 and 80 mm thermal)

**Findings**

- The only receipt component was unused and hardcoded a single school name,
  two fee lines (tuition and lunch), Swahili labels and M-Pesa. Real receipts
  can contain many voteheads, a prepayment balance and a reversed status.
- There was no API that returned a complete print payload for a payment.
- A bursar could not reprint a receipt from the payments list.

**Fixes** (commit `806fb72`)

- `GET /finance/payments/:payment_id/receipt` returns the school name, learner
  name, admission number, grade, receipt number, receipt hash (when a formal
  receipt was issued), payment method and reference, receipt lines grouped by
  category and invoice line, allocated total, credit/prepayment amount and the
  fee balance after payment. Reversed receipts print with a clear voided mark.
- The receipt component now prints in **A4** or **80 mm thermal** format and
  sets the page size for the browser print dialog. It prints the school’s own
  name, real fee lines, total, credit and balance.
- The receipt opens after recording a payment and from the **Receipt** button
  on each payment row.

### 4. Chart of accounts and ledger

**Findings**

- The baseline chart had only two accounts (`FEE_RECEIVABLE`, `INV_FOOD`). The
  opening-balance screen lazily created three more accounts, including a second
  receivable account under a different code (`1100`).
- Only opening balances and in-kind intake posted to the double-entry journal.
  Invoices, payments and reversals did not. The trial balance was therefore
  empty in normal use.
- There was no API or screen to list accounts, view the journal, post a manual
  adjustment or run a trial balance.
- The board oversight screen called `/finance/ledger/verify`, which did not
  exist, so the ledger badge never worked.

**Fixes** (commit `bc71a6a`)

- The baseline chart now has 36 accounts for a Kenyan school: cash, bank and
  M-Pesa clearing; fee receivable; food and supplies inventory; payables, fees
  in advance, refunds and statutory deductions; retained surplus and opening
  equity; income by votehead (tuition, meals, boarding, transport, exam,
  activity, uniform, PTA, capitation, other, bursaries); and school expenses
  (food, teaching materials, salaries, statutory contributions, utilities,
  repairs, transport, rent, administration, exams, activities, bank/M-Pesa
  charges, other).
- Existing tenants get missing baseline accounts on first ledger read; new
  tenants get them at onboarding; the demo seed is regenerated.
- Opening balances now use the canonical receivable and food inventory codes
  instead of creating duplicate accounts.
- New endpoints under `/finance/ledger`: list and add accounts, list journal
  entries with lines, post a balanced manual adjustment, trial balance, and
  integrity verification (`/finance/ledger/verify`, used by board oversight).
- Automatic double-entry postings:
  - term/manual invoice issue: debit fee receivable, credit each category’s
    income account;
  - receipt: debit cash/bank/M-Pesa (or bursary income for a CREDIT receipt),
    credit fee receivable for settled lines and fees in advance for held
    prepayment;
  - prepayment used on a new invoice: debit fees in advance, credit fee
    receivable;
  - reversed receipt: mirror entry of the original payment.
  Automatic postings are idempotent per source invoice or payment.
- The Value Ledger screen now has tabs for **Chart of accounts**, **Journal**
  (with a balanced adjustment form) and **Trial balance**, plus the ledger
  verification badge.

### 5. Overpayment credits, refund workflow and finance navigation

**Findings**

- An overpayment receipt did create a credit, but the Credits and Refunds pages
  were missing from the finance sidebar, so staff could not find them.
- Refunds could be requested against any completed payment up to its full
  amount, even when the money was already spent on fees. Nothing prevented
  several refund requests from exceeding the credit, and no approval or payout
  step existed.
- Refunds had no method, payout destination, approver, approval note or payout
  reference. A pending refund never reached a paid state.
- Manual credit notes were saved but never posted to the ledger and were not
  applied to invoices, even though the screen said they would be.
- The Money In screen hardcoded payment methods and did not open a receipt.

**Fixes** (commits `c44f8a0`, `991477f`, `ff94d47`)

- New migration `0090_refund_workflow.sql` adds `credits.refunded_amount`,
  refund method, destination, notes, credit/payment/learner links, approval and
  rejection fields, payout reference and refund reference.
- A refund now starts from an **unapplied learner credit**. The request reserves
  the amount so it cannot be spent on fees or requested twice. The flow is:
  **requested (PENDING) → approved by a different school administrator
  (APPROVED) → paid by finance with a payout reference (COMPLETED)**, or
  rejected with a reason. A user cannot approve their own request.
- Refund methods are the school's active CASH, BANK, CHEQUE and MPESA methods.
  Non-cash methods require a payout destination. The screen asks for a reason
  category and details.
- Paying a refund reduces the credit and posts the ledger entry: debit fees in
  advance, credit cash, bank or M-Pesa. Rejecting releases the reserved credit.
  Reconciliation now counts completed refunds against the original receipt.
- Manual credit notes validate input, post to the ledger (debit other fee
  income, credit fees in advance) and apply to open invoices immediately. Any
  remainder stays available for future bills or a refund.
- Credits page shows credit, used amount, refunded amount, available amount,
  reserved amount and a **Request refund** action for each eligible credit.
- Refunds page has status tabs, pending/approved/paid summary cards, the request
  dialog with learner credit, amount, method, destination and reason, and
  approve/reject/pay actions with audit notes.
- Finance sidebar now links Money In, Credits & Overpayments, Refunds,
  Adjustments, Capitation and Receipt Sequences. Money In uses active payment
  methods, enforces required references, opens the receipt, and says when an
  excess payment becomes credit. Payments screen also reports the saved credit
  amount after an overpayment.

### 6. Journal completeness and live M-Pesa paths

**Findings**

- Cancelling or waiving an invoice changed its status but left `amount_outstanding`
  and the original invoice/adjustment journal entries in the ledger.
- Receipt reversal was duplicated by the payment handler, capitation receipts
  did not post to the ledger, and unmatched M-Pesa resolution did not allocate
  or post the receipt.
- In-kind intake posted its own `IN_KIND_INTAKE` journal and then a second
  `PAYMENT` journal. A void reversed only the first journal and left the
  finance receipt, allocation and credit open.
- Flagging an M-Pesa transaction for refund created a legacy PENDING refund with
  no credit, learner or payout workflow link, so it could never be paid through
  the refund workflow.
- Manual adjustments now change the invoice total, outstanding balance and
  status, validate that a waiver or discount does not exceed the amount owed,
  and post a ledger entry (debit or credit other fee income against fee
  receivable).

**Fixes** (commits `82e14cb`, `b3bd97f`, `4d538fa`, `5b00514`, `a71ee4a`)

- Capitation receipts post `Dr 1010 Bank / Cr 4080 Capitation income`, are
  idempotent by receipt id, reject non-positive totals, and list with NULL
  currency/date/reference safely.
- `ReverseReceipt` posts the mirror journal for every caller; the payment
  handler no longer posts a duplicate. Receipts that are entirely prepayment
  can now be reversed by voiding the credit and mirroring the journal.
- M-Pesa unmatched resolution runs the shared receipt allocator, so the
  payment, invoice allocations, excess credit and journal all post together.
  Migration `0091_mpesa_inbox_unmatched_status.sql` widens the inbox status check
  to allow `UNMATCHED` and `MANUAL_REVIEW`.
- Cancelling or waiving an invoice clears `amount_outstanding`, refreshes the
  learner fee summary, and reverses the invoice entry plus every adjustment
  entry posted against that invoice.
- In-kind intake posts once through the finance receipt allocator in the caller
  transaction: debit food inventory, credit fee receivable for boarding/lunch
  fees, and credit fees in advance for excess or when no invoice exists. A
  strict votehead hint keeps produce value off unrelated voteheads. Voiding an
  intake reverses the receipt, allocations and credit; older intakes with an
  `IN_KIND_INTAKE` entry and no payment keep a direct reversal fallback.
- Flagging an M-Pesa transaction for refund now records a fee-in-advance credit
  if no receipt exists yet, then opens a PENDING M-Pesa refund against that
  credit in the normal approval/payout workflow. Payout consumes the credit and
  posts the refund journal. Already-flagged transactions and receipts without
  unapplied credit are refused with a clear message.

## Verification done

- `go build ./...`, `go vet` on changed packages pass.
- `npx tsc --noEmit`, `npm run build`, full Vitest (206/206), API contract
  check and route manifest check pass.
- Database-backed Go tests ran against a local PostgreSQL 19 database with all
  migrations through `0091_mpesa_inbox_unmatched_status.sql` applied: ledger and
  finance packages, plus in-kind, value ledger and opening balance tests. New
  DB tests cover capitation posting, receipt reversal, invoice cancel/waive
  reversal, M-Pesa unmatched allocation, flagged-refund approval/payout and
  ledger verification.
- Fees pages, receipt print output, ledger tabs and the refund approval
  workflow were not viewed in a browser.

## Residual gaps and manual staging checks

1. **Run migrations** `0089_school_payment_methods.sql`,
   `0090_refund_workflow.sql`, `0091_mpesa_inbox_unmatched_status.sql`,
   `0092_staff_status_column_fix.sql` and `0093_school_payment_methods_grant.sql`,
   apply the regenerated demo seed, then start the API and web app.
2. **Billing**: create an `ALL` grade fee structure for TUITION, a grade-specific
   structure for another category, and check the preview and generated invoice
   lines for a learner with an optional category (no opt-in) and one with an
   opt-in.
3. **Payments**: switch off a method, confirm it disappears from the record
   dialog and the API refuses it; mark a method as requiring a reference and
   confirm a blank reference is refused; record a payment and check the receipt
   in A4 and 80 mm print preview.
4. **Overpayment and refund**: pay more than the learner owes; confirm the
   excess appears on Fee Credits with available amount; request a partial
   refund by M-Pesa or cash with a destination and reason; confirm a different
   administrator sees Approve/Reject and the requester cannot approve their own
   request; approve, mark paid with a payout reference, and confirm the credit
   available amount drops, the refund shows Paid and the ledger shows debit
   fees in advance / credit cash or M-Pesa.
5. **Ledger**: after billing and payment, open Value Ledger → Chart of accounts,
   Journal and Trial balance; confirm debits equal credits, the invoice and
   payment entries appear, and reversing the payment creates a mirror entry.
6. **Known limits after these fixes**:
   - M-Pesa statement imports and unmatched inbox items move ledger money only
     when they are resolved into a receipt; the import itself does not post a
     journal entry;
   - flagged M-Pesa refunds use the M-Pesa refund method and open the payout
     workflow; actual B2C disbursement is still a manual payout with a
     reference, not automatic;
   - in-kind intake credits boarding/lunch produce voteheads through the shared
     allocator and parks excess as learner credit; legacy intake rows without a
     finance payment void through the direct journal reversal fallback;
   - a cancelled invoice is still counted as an existing invoice for the
     year+term skip rule;
   - payment methods are the five built-in codes; schools can relabel and
     switch them off, but cannot add a new code;
   - fee structures are scoped by grade and residence, not by stream or
     individual learner (individual targeting is available at invoice-run
     time);
   - receipts print through the browser print dialog, not a server PDF;
   - no accounting period close or lock exists;
   - Swahili UI translations are not complete; English-only is accepted for
     now.
