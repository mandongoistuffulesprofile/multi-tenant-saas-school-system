# Part 10 — Glossary

## Kenyan school domain terms

| Term | Meaning |
|---|---|
| **CBC** | Competency-Based Curriculum — Kenya's curriculum (2017+) replacing 8-4-4; assessment is criterion-referenced against competency levels, not ranked marks. |
| **KICD** | Kenya Institute of Curriculum Development — publishes the CBC (learning areas, strands, sub-strands); the platform's curriculum catalogue is seeded from KICD structure. |
| **KNEC** | Kenya National Examinations Council — national assessment body; the system tracks KNEC tool rules, submissions, export batches, and national result imports. |
| **Learning area** | CBC term for a subject (e.g. Mathematics, English). |
| **Strand / Sub-strand** | CBC hierarchy: learning area → strand → sub-strand (the assessable unit). |
| **Performance level** | CBC rating: 4 bands (BE Below Expectation, AE Approaching, ME/EE Meeting/Exceeding) or the 8-point scale (BE2..EE1, migration 0048). |
| **Grade** | CBC year group (Grade 1–6 for primary; PP1/PP2 pre-primary). |
| **Stream** | A class division within a grade (e.g. Grade 4 Blue); the timetable and registers are stream-scoped. |
| **Class group** | Grade + stream + year combination; the enrolment unit. |
| **Term** | School year division (Kenyan schools run 3 terms); fees and exams are term-scoped. |
| **Capitation** | Government per-pupil grants to public schools; tracked as `capitation_receipts` and allocated to invoices. |
| **Votehead** | Budget line / account category for school expenditures (linked in `journal_lines.votehead_id`). |
| **In-kind** | Non-cash contributions (food, firewood, supplies) valued and recorded as `inkind_intakes` against rates. |
| **Day scholar / Boarder** | Learner who commutes vs. boards; boarding is a fee category, and transport zones price day-scholar routes. |
| **Admission number** | Unique learner identifier (e.g. ADM8821); the key used to match M-Pesa bill references to learners. |
| **Bursar** | School finance officer role (`BURSAR`). |
| **BOM** | Board of Management (school governance); the (dev-only) BOM Oversight page aggregates school KPIs for the board. |
| **UPI / NEMIS** | National education management identifiers; the operations centre reports UPI/NEMIS gap counts. |
| **Shule Yetu / SkulApp** | Product names ("Our School" in Kiswahili / the system brand). |

## M-Pesa / payments terms

| Term | Meaning |
|---|---|
| **M-Pesa** | Safaricom mobile money; the dominant school fee payment channel in Kenya. |
| **Daraja** | Safaricom's developer API platform for M-Pesa (OAuth, STK, C2B). |
| **STK Push** | Sim Toolkit push: triggers a payment prompt on the payer's handset (`mpesa_stk_requests`, `InitiateSTKPush`). |
| **C2B** | Customer-to-Business: parents pay via paybill/till number; confirmation callbacks hit `/webhooks/mpesa/c2b`. |
| **Paybill / Till / Shortcode** | The business number identifying the school's M-Pesa account (`school_payment_channels.shortcode_or_account`, unique per active school). |
| **Bill reference (BillRefNumber)** | The account field the payer types — expected to be the learner's admission number. |
| **Holding tank** | Unmatched M-Pesa payments awaiting manual reconciliation (`mpesa_holding_tank`). |
| **Suspense account (2100)** | Ledger account where unmatched receipts park until resolved. |
| **Forensic ledger** | `payment_ledger` + hash-chained `ledger_events` (HMAC-SHA256) — immutable audit of every allocation. |

## System terms

| Term | Meaning |
|---|---|
| **Tenant** | One school's isolated data slice; `tenant_id varchar(50)`. |
| **RLS** | PostgreSQL Row Level Security — per-tenant isolation; `FORCE`d so even the owner is subject. |
| **`app.current_tenant_id`** | Transaction-local GUC set via `set_config(..., true)` that activates RLS. |
| **`app.worker`** | GUC (`'on'`) letting background workers pass worker-tolerant RLS policies. |
| **`app.current_user_role`** | GUC enabling `platform_admin_bypass` policies for SAAS_ADMIN/SUPER_ADMIN. |
| **Outbox** | Transactional outbox pattern: DB rows claimed then dispatched outside the transaction with retries and leases. |
| **Idempotency key** | `X-Idempotency-Key` header; Redis-cached response replay for 24 h. |
| **Delegated token** | `delegated_entry_tokens` — PIN-scoped class tokens for gate kiosk terminals. |
| **Sealed document** | Signatory-sealed, hash-stamped issued document with a public QR verification route (`/v/:token`) returning zero PII. |
| **DPIA** | Data Protection Impact Assessment (compliance module). |
| **DSR** | Data Subject Request (access/erasure etc.) under Kenya's Data Protection Act. |
| **R2 key** | S3-compatible object storage key for sealed PDFs and signature images. |
| **PITR** | Point-in-time recovery via WAL archiving. |
| **SLO** | Service level objective (docs/SLO.md). |
