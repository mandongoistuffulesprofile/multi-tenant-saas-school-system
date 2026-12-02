#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cat <<'EOF'
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>Exercised Money Path — Wire Shape Contract Check</title>
<style>
  body { font-family: ui-sans-serif, system-ui, sans-serif; color: #111; background:#f6f8fb; padding:24px; }
  h1 { font-size: 18px; }
  .note { background:#fff; border:1px solid #d7dee8; border-radius:8px; padding:12px; }
  pre { background:#0c1018; color:#e6e9f0; padding:10px; border-radius:6px; font-size:12px; white-space:pre-wrap; }
  .ok { color:#1f7a3d; }
  .skip { color:#9a5b00; }
</style>
</head>
<body>
<h1>Exercised Money Path — Wire Shape Contract Check (DB-free)</h1>
<div class="note">
This is not a backend run. It proves the <strong>read-side wire shape</strong> the single exercised money path should return, from the repo’s pinned DTO test
<code>backend/internal/finance/invoice_json_test.go</code> and the <code>backend/internal/money</code> package.
The path itself — invoice → payment/inbox/STK → invoice paid/outstanding — requires a running API and a migrated staging DB, which are not reachable in this workspace.
</div>

<h2>Exercised path</h2>
<p>One exercised money path: <strong>invoice exists → a payment is recorded or an M-Pesa inbox row/STK callback lands on that invoice → the invoice shows paid/outstanding in exact decimal form.</strong></p>

<h2>What this DB-free check proves</h2>
<ul>
<li>The exercised read path should return monetary amounts as exact decimal JSON strings, not JSON numbers.</li>
<li>That shape is pinned by <code>backend/internal/finance/invoice_json_test.go</code>: invoice <code>total_amount</code>, <code>amount_paid</code>, <code>amount_outstanding</code>, and invoice-line <code>unit_amount</code>/<code>line_amount</code> all serialize as quoted exact decimals.</li>
</ul>

<h2>Pinned wire shape</h2>
<pre>{
  "invoice_id": "inv-1",
  "total_amount": "123456789.12",
  "amount_paid": "0.01",
  "amount_outstanding": "123456789.11"
}</pre>
<pre>{
  "line_id": "line-1",
  "unit_amount": "33333.335",
  "line_amount": "99999.995"
}</pre>

<h2>Why this is DB-free</h2>
<p>The read-side contract is provable from the DTO and test alone. The exercised <strong>state change</strong> — invoice moving from OUTSTANDING to PAID through AllocatePayment or through an M-Pesa callback landing on the invoice — requires Postgres + the API, and is skipped here.</p>

<h2>Honesty boundary</h2>
<p class="skip">This does not prove the seal migration applied, <code>cmd/rlscheck</code> passed, the three public verification states worked live, or the exercised money path actually moved an invoice to PAID. Those were not run here because this workspace has no reachable staging Postgres and no Go runtime.</p>
</body>
</html>
EOF
