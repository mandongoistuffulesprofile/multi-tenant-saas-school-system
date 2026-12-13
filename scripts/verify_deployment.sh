#!/usr/bin/env bash
# Post-deploy checks for a host that runs infrastructure/docker/docker-compose.prod.yml.
#
#   ./scripts/verify_deployment.sh schools.example.com
#
# Every check is read-only. Exit status 0 means the public edge behaves as the
# Caddyfile and Compose stack promise: TLS works, HTTP redirects, health is
# ready, metrics is not public, protected API and webhook paths refuse
# anonymous requests, and the database port is not reachable from the internet.
set -uo pipefail

domain="${1:?usage: verify_deployment.sh <domain>}"
base="https://$domain"
failures=0

pass() { printf 'PASS  %s\n' "$1"; }
fail() { printf 'FAIL  %s\n' "$1"; failures=$((failures + 1)); }

status() { curl -sS -o /dev/null -w '%{http_code}' --max-time 15 "$@"; }
header() { curl -sSI --max-time 15 "$1" | tr -d '\r' | awk -v h="$2" 'BEGIN{IGNORECASE=1} tolower($0) ~ "^" tolower(h) ":" {print}'; }

# 1. HTTPS health.
code="$(status "$base/health/ready")"
if [[ "$code" == "200" ]]; then pass "health/ready is 200 over HTTPS"; else fail "health/ready returned $code"; fi

# 2. Plain HTTP redirects to HTTPS (ACME and users both rely on port 80).
redirect="$(curl -sSI --max-time 15 "http://$domain/health" | tr -d '\r' | awk 'BEGIN{IGNORECASE=1} /^HTTP\//{code=$2} /^location:/{print $2} END{}' )"
code80="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 15 "http://$domain/health")"
if [[ "$code80" =~ ^30[178]$ ]] && [[ "$redirect" == https://* ]]; then
  pass "HTTP redirects to HTTPS ($code80)"
else
  fail "HTTP did not redirect to HTTPS (status $code80, location '$redirect')"
fi

# 3. Metrics is blocked at the edge.
code="$(status "$base/metrics")"
if [[ "$code" == "404" ]]; then pass "/metrics is 404 at the edge"; else fail "/metrics returned $code"; fi

# 4. Security headers from the Caddyfile.
if header "$base/" "Strict-Transport-Security" | grep -q 'max-age=31536000'; then
  pass "HSTS header present"
else
  fail "HSTS header missing"
fi
if header "$base/" "X-Frame-Options" | grep -qi 'DENY'; then pass "X-Frame-Options DENY present"; else fail "X-Frame-Options missing"; fi

# 5. Certificate is trusted and not close to expiry.
cert="$(echo | openssl s_client -servername "$domain" -connect "$domain:443" 2>/dev/null)"
if grep -q 'Verify return code: 0 (ok)' <<<"$cert"; then
  pass "TLS certificate verifies"
else
  fail "TLS certificate does not verify"
fi
end="$(sed -n 's/^notAfter=//p' <<<"$cert" | head -1)"
if [[ -n "$end" ]]; then
  end_epoch="$(date -d "$end" +%s 2>/dev/null || true)"
  now_epoch="$(date +%s)"
  if [[ -n "$end_epoch" ]] && (( end_epoch - now_epoch > 14 * 86400 )); then
    pass "certificate valid for more than 14 days (until $end)"
  else
    fail "certificate expires soon or could not be parsed (until '$end')"
  fi
else
  fail "certificate expiry could not be read"
fi

# 6. API refuses anonymous requests.
code="$(status "$base/api/v1/sync/conflicts")"
if [[ "$code" == "401" || "$code" == "403" ]]; then pass "API refuses anonymous requests ($code)"; else fail "API returned $code for an anonymous request"; fi

# 7. The M-Pesa webhook fails closed without its token.
code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 15 -X POST "$base/webhooks/mpesa/c2b" -H 'Content-Type: application/json' -d '{}')"
if [[ "$code" == "401" || "$code" == "403" ]]; then pass "M-Pesa webhook refuses a callback without a token ($code)"; else fail "M-Pesa webhook returned $code without a token"; fi

# 8. Database and Redis are not published. Caddy is the only service with ports.
if command -v nc >/dev/null; then
  if nc -z -w 5 "$domain" 5432 2>/dev/null; then fail "PostgreSQL port 5432 is reachable from the internet"; else pass "PostgreSQL port 5432 is closed"; fi
  if nc -z -w 5 "$domain" 6379 2>/dev/null; then fail "Redis port 6379 is reachable from the internet"; else pass "Redis port 6379 is closed"; fi
else
  echo "SKIP  port checks (nc is not installed)"
fi

echo
if (( failures > 0 )); then
  echo "$failures check(s) failed"
  exit 1
fi
echo "all deployment checks passed"
