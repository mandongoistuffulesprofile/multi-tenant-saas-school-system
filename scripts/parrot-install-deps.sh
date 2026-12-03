#!/usr/bin/env bash
# parrot-install-deps.sh — local-run dependencies for
# multi-tenant-saas-school-system on Debian/Parrot OS (apt + systemd).
#
# What it does, in order:
#   1. apt: postgresql, postgresql-client, redis-server, redis-tools, curl, build-essential
#   2. Go >= the version pinned in backend/go.mod, from https://go.dev/dl (checksum-verified)
#   3. start + verify PostgreSQL and Redis
#   4. create role/database matching backend/.env.example DATABASE_URL
#   5. export env (the API reads os.Getenv only; it does NOT load a .env file)
#   6. go build, migrate -seed, start cmd/api, poll /health/ready
#
# Every step prints what it is doing and, on failure, the exact command, exit code
# and line so the first failure can be pasted back verbatim.
#
# Usage:
#   ./scripts/parrot-install-deps.sh              # full run
#   ./scripts/parrot-install-deps.sh --no-start   # install/migrate/seed, don't start the API
#   PORT=9090 ./scripts/parrot-install-deps.sh    # different API port
#   ./scripts/parrot-install-deps.sh --self-test  # prove the Go swap/rollback, temp dir only
set -Eeuo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND="$REPO_ROOT/backend"
MIGRATIONS="$REPO_ROOT/migrations"

DB_NAME="${DB_NAME:-school_system}"
DB_USER="${DB_USER:-school_admin}"
DB_PASS="${DB_PASS:-dev_secret_password}"
DB_HOST="${DB_HOST:-127.0.0.1}"
DB_PORT="${DB_PORT:-5432}"
PORT="${PORT:-8080}"
START_API=1
SELF_TEST=0

for arg in "$@"; do
  case "$arg" in
    --no-start) START_API=0 ;;
    --self-test) SELF_TEST=1 ;;
    -h|--help) sed -n '2,30p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) echo "unknown argument: $arg (try --help)" >&2; exit 2 ;;
  esac
done

CURRENT_STEP="startup"
step() { CURRENT_STEP="$1"; printf '\n==> %s\n' "$1"; }
info() { printf '    %s\n' "$*"; }
fail() { printf '\nFAILED at step: %s\n  reason: %s\n' "$CURRENT_STEP" "$*" >&2; exit 1; }
trap 'rc=$?; printf "\nFAILED at step: %s\n  command: %s\n  exit code: %s\n" "$CURRENT_STEP" "$BASH_COMMAND" "$rc" >&2' ERR

need() { command -v "$1" >/dev/null 2>&1; }
# Run psql as the PostgreSQL superuser whether we are root or using sudo.
pg_su() {
  if [ "$(id -u)" -eq 0 ]; then
    # Already root: never rely on sudo (it may not be installed on a root shell),
    # and never flatten the argument list into one string — SQL and file paths
    # contain spaces and quotes.
    if need runuser; then
      runuser -u postgres -- "$@"
    else
      quoted=""
      printf -v quoted '%q ' "$@"
      su -s /bin/sh postgres -c "$quoted"
    fi
  else
    sudo -u postgres "$@"
  fi
}
ver_ge() { [ "$(printf '%s\n%s\n' "$2" "$1" | sort -V | head -n1)" = "$2" ]; }

# ------------------------------------------------------- Go toolchain install
# Both helpers take the install root explicitly so --self-test can exercise the
# real code against a temp directory instead of /usr/local.

# Put the previous tree back after a failed swap. A backup path is mentioned
# only when a backup actually exists.
restore_go_backup() {
  local root="$1" backup="$2"
  if [ ! -e "$backup" ]; then
    info "swap failed; there was no previous $root/go to restore"
    return 1
  fi
  $SUDO rm -rf "$root/go"
  if $SUDO mv "$backup" "$root/go"; then
    info "swap failed; restored the previous $root/go"
    return 0
  fi
  info "swap failed AND the restore failed; the previous tree is still at $backup"
  return 1
}

# Extract a verified tarball into $root/go. The existing tree is kept until the
# staged binary has run and satisfies $want, so every failure leaves it intact.
install_go_tarball() {
  local tarball="$1" root="$2" want="$3"
  local stage="$root/go.stage.$$" backup="$root/go.prev.$$"
  local had_previous=0 staged_ver=""

  $SUDO rm -rf "$stage"
  if ! $SUDO mkdir -p "$stage" || ! $SUDO tar -C "$stage" --strip-components=1 -xzf "$tarball" 2>/dev/null; then
    $SUDO rm -rf "$stage"
    info "could not extract $tarball; $root/go untouched"
    return 1
  fi

  staged_ver="$($SUDO "$stage/bin/go" version 2>/dev/null | awk '{print $3}' | sed 's/^go//')"
  if [ -z "$staged_ver" ]; then
    $SUDO rm -rf "$stage"
    info "the staged toolchain does not run; $root/go untouched"
    return 1
  fi
  if ! ver_ge "$staged_ver" "$want"; then
    $SUDO rm -rf "$stage"
    info "staged Go is $staged_ver but $want is required; $root/go untouched"
    return 1
  fi

  if [ -e "$root/go" ] || [ -L "$root/go" ]; then
    if ! $SUDO mv "$root/go" "$backup"; then
      $SUDO rm -rf "$stage"
      info "could not move $root/go aside; nothing was changed"
      return 1
    fi
    had_previous=1
  fi

  if ! $SUDO mv "$stage" "$root/go"; then
    restore_go_backup "$root" "$backup"
    $SUDO rm -rf "$stage"
    return 1
  fi

  [ "$had_previous" -eq 1 ] && $SUDO rm -rf "$backup"
  info "installed go$staged_ver into $root/go"
  return 0
}

# Exercise the swap and rollback paths against a temp directory. No writes
# outside it, no downloads, no database.
self_test() {
  local failures=0 out
  SUDO=""
  SELF_TEST_TMP="$(mktemp -d)"
  tmp="$SELF_TEST_TMP"
  trap 'rm -rf "${SELF_TEST_TMP:-}"' EXIT

  t_ok()  { info "ok: $*"; }
  t_bad() { printf '    FAILED: %s\n' "$*" >&2; failures=$((failures + 1)); }
  leftovers() { compgen -G "$1/go.stage.*" >/dev/null || compgen -G "$1/go.prev.*" >/dev/null; }

  # $1 = tarball path, $2 = version the fake go reports, $3 = ok|noexec
  fake_tarball() {
    local out="$1" ver="$2" mode="${3:-ok}" build="$1.build"
    rm -rf "$build"; mkdir -p "$build/go/bin"
    printf '#!/bin/sh\necho "go version go%s linux/amd64"\n' "$ver" > "$build/go/bin/go"
    chmod +x "$build/go/bin/go"
    [ "$mode" = noexec ] && chmod -x "$build/go/bin/go"
    tar -czf "$out" -C "$build" go
    rm -rf "$build"
  }

  info "self-test root: $tmp"

  fake_tarball "$tmp/ok.tar.gz" 1.26.11

  mkdir -p "$tmp/root1"
  if install_go_tarball "$tmp/ok.tar.gz" "$tmp/root1" 1.26.0 >/dev/null && [ -x "$tmp/root1/go/bin/go" ]; then
    if leftovers "$tmp/root1"; then t_bad "case1: stage/backup left behind"; else t_ok "case1: fresh install, no leftovers"; fi
  else
    t_bad "case1: fresh install failed"
  fi

  mkdir -p "$tmp/root2/go/bin"; echo old > "$tmp/root2/go/marker"
  if install_go_tarball "$tmp/ok.tar.gz" "$tmp/root2" 1.26.0 >/dev/null \
     && [ ! -e "$tmp/root2/go/marker" ] && ! leftovers "$tmp/root2"; then
    t_ok "case2: upgrade replaced the old tree and removed the backup"
  else
    t_bad "case2: upgrade did not replace/clean up correctly"
  fi

  fake_tarball "$tmp/old.tar.gz" 1.0.0
  mkdir -p "$tmp/root3/go/bin"; echo old > "$tmp/root3/go/marker"
  if install_go_tarball "$tmp/old.tar.gz" "$tmp/root3" 1.26.0 >/dev/null; then
    t_bad "case3: install accepted an older Go"
  elif [ -e "$tmp/root3/go/marker" ] && ! leftovers "$tmp/root3"; then
    t_ok "case3: older Go rejected, previous tree intact"
  else
    t_bad "case3: previous tree missing or leftovers remain"
  fi

  fake_tarball "$tmp/broken.tar.gz" 1.26.11 noexec
  mkdir -p "$tmp/root4/go/bin"; echo old > "$tmp/root4/go/marker"
  if install_go_tarball "$tmp/broken.tar.gz" "$tmp/root4" 1.26.0 >/dev/null; then
    t_bad "case4: install accepted a toolchain that cannot run"
  elif [ -e "$tmp/root4/go/marker" ] && ! leftovers "$tmp/root4"; then
    t_ok "case4: unrunnable toolchain rejected, previous tree intact"
  else
    t_bad "case4: previous tree missing or leftovers remain"
  fi

  printf 'not a tarball\n' > "$tmp/corrupt.tar.gz"
  mkdir -p "$tmp/root5/go/bin"; echo old > "$tmp/root5/go/marker"
  if install_go_tarball "$tmp/corrupt.tar.gz" "$tmp/root5" 1.26.0 >/dev/null; then
    t_bad "case5: install accepted a corrupt archive"
  elif [ -e "$tmp/root5/go/marker" ] && ! leftovers "$tmp/root5"; then
    t_ok "case5: corrupt archive rejected, previous tree intact"
  else
    t_bad "case5: previous tree missing or leftovers remain"
  fi

  mkdir -p "$tmp/root6/go/bin" "$tmp/root6/go.prev.1/bin"
  printf '#!/bin/sh\necho "go version go1.25.0 linux/amd64"\n' > "$tmp/root6/go.prev.1/bin/go"
  chmod +x "$tmp/root6/go.prev.1/bin/go"
  if restore_go_backup "$tmp/root6" "$tmp/root6/go.prev.1" >/dev/null \
     && [ -x "$tmp/root6/go/bin/go" ] && [ ! -e "$tmp/root6/go.prev.1" ]; then
    t_ok "case6: rollback restored the backup into place"
  else
    t_bad "case6: rollback did not restore the backup"
  fi

  mkdir -p "$tmp/root7/go/bin"
  out="$(restore_go_backup "$tmp/root7" "$tmp/root7/go.prev.1" 2>&1)"
  if [ "$(printf '%s' "$out" | grep -c 'go.prev')" -eq 0 ] && [ -d "$tmp/root7/go" ]; then
    t_ok "case7: no-backup rollback keeps the tree and names no backup"
  else
    t_bad "case7: no-backup rollback message or tree is wrong"
  fi

  printf '\n'
  if [ "$failures" -eq 0 ]; then
    info "self-test: all cases passed"
    return 0
  fi
  info "self-test: $failures case(s) failed"
  return 1
}

if [ "$SELF_TEST" -eq 1 ]; then
  step "self-test: Go install swap + rollback (temp dir only)"
  self_test || fail "self-test failed"
  printf '\nself-test passed; nothing outside the temp directory was touched.\n'
  exit 0
fi

[ -f "$BACKEND/go.mod" ] || fail "backend/go.mod not found at $BACKEND"
[ -d "$MIGRATIONS" ] || fail "migrations dir not found at $MIGRATIONS"

REQUIRED_GO="$(awk '/^go /{print $2; exit}' "$BACKEND/go.mod")"
REQUIRED_MINOR="$(printf '%s' "$REQUIRED_GO" | awk -F. '{print $1"."$2}')"
info "repo pins go $REQUIRED_GO (from backend/go.mod)"

# ---------------------------------------------------------------- 1. apt
step "1/6 Installing system packages via apt"
if [ "$(id -u)" -eq 0 ]; then SUDO=""; else SUDO="sudo"; fi
$SUDO apt-get update
$SUDO apt-get install -y --no-install-recommends \
  postgresql postgresql-client redis-server redis-tools \
  curl ca-certificates gnupg git build-essential python3
info "packages installed"

# ---------------------------------------------------------------- 2. Go
step "2/6 Ensuring Go >= $REQUIRED_GO"
installed_go=""
if need go; then installed_go="$(go version | awk '{print $3}' | sed 's/^go//')"; fi
info "installed: ${installed_go:-none}"

if [ -n "$installed_go" ] && ver_ge "$installed_go" "$REQUIRED_GO"; then
  info "no Go download needed"
else
  arch="$(uname -m)"
  case "$arch" in
    x86_64|amd64) goarch=amd64 ;;
    aarch64|arm64) goarch=arm64 ;;
    *) fail "unsupported architecture for the Go tarball: $arch" ;;
  esac

  info "querying https://go.dev/dl for the latest go${REQUIRED_MINOR}.x linux/$goarch archive"
  release_json="$(curl -fsSL https://go.dev/dl/?mode=json)"
  printf '%s' "$release_json" > /tmp/go-releases.json

  # shellcheck disable=SC2016
  picked="$(python3 - "/tmp/go-releases.json" "$REQUIRED_MINOR" "$goarch" <<'PY'
import json, sys
path, want_minor, arch = sys.argv[1], sys.argv[2], sys.argv[3]
data = json.load(open(path))

stable_minors = sorted({r["version"][2:].rsplit(".", 1)[0] for r in data if r.get("stable")})
for rel in data:
    if not rel.get("stable"):
        continue
    ver = rel["version"][2:]                  # "go1.26.3" -> "1.26.3"
    if not ver.startswith(want_minor + "."):
        continue
    for f in rel.get("files", []):
        if (f.get("os") == "linux" and f.get("arch") == arch
                and f.get("kind") == "archive" and f.get("filename", "").endswith(".tar.gz")):
            print(f["version"], f["filename"], f["sha256"])
            sys.exit(0)

sys.stderr.write(
    "no stable go%s.x archive for linux/%s in the go.dev JSON\\n" % (want_minor, arch)
    + "stable releases published there: %s\\n" % (", ".join(stable_minors) or "none")
)
sys.exit(1)
PY
  )" || fail "go.dev publishes no stable go${REQUIRED_MINOR}.x linux/$goarch tarball (versions listed above); install it by hand or relax the go.mod pin deliberately"

  go_ver="$(printf '%s' "$picked" | awk '{print $1}')"
  go_file="$(printf '%s' "$picked" | awk '{print $2}')"
  go_sha="$(printf '%s' "$picked" | awk '{print $3}')"
  info "selected $go_ver ($go_file)"

  # Download + verify the tarball first. Nothing under /usr/local is touched
  # until the checksum has passed and the staged toolchain has run.
  curl -fL --retry 3 -o "/tmp/$go_file" "https://go.dev/dl/$go_file"
  printf '%s  %s\n' "$go_sha" "/tmp/$go_file" | sha256sum -c - \
    || fail "checksum mismatch for $go_file; /usr/local/go was not touched (tarball left at /tmp/$go_file)"

  install_go_tarball "/tmp/$go_file" /usr/local "$REQUIRED_GO" \
    || fail "Go install failed; the previous toolchain (if any) is still in place (tarball kept at /tmp/$go_file)"
  rm -f "/tmp/$go_file"

  $SUDO tee /etc/profile.d/go.sh >/dev/null <<'SH'
export PATH=/usr/local/go/bin:$PATH
SH
  export PATH=/usr/local/go/bin:$PATH
  hash -r
  info "using $(go version)"
fi

# ---------------------------------------------------------------- 3. services
step "3/6 Starting PostgreSQL and Redis"
$SUDO systemctl enable --now postgresql
$SUDO systemctl enable --now redis-server

pg_ok=0
for _ in $(seq 1 30); do
  if pg_isready -h "$DB_HOST" -p "$DB_PORT" -q; then pg_ok=1; break; fi
  sleep 1
done
if [ "$pg_ok" -ne 1 ]; then
  $SUDO systemctl --no-pager status postgresql || true
  $SUDO journalctl -u postgresql --no-pager -n 40 || true
  fail "PostgreSQL did not accept connections on $DB_HOST:$DB_PORT within 30s"
fi
info "PostgreSQL ready on $DB_HOST:$DB_PORT"

redis_ok=0
for _ in $(seq 1 30); do
  if [ "$(redis-cli -h 127.0.0.1 -p 6379 ping 2>/dev/null || true)" = "PONG" ]; then redis_ok=1; break; fi
  sleep 1
done
if [ "$redis_ok" -ne 1 ]; then
  $SUDO systemctl --no-pager status redis-server || true
  $SUDO journalctl -u redis-server --no-pager -n 40 || true
  fail "Redis did not answer PING on 127.0.0.1:6379 within 30s"
fi
info "Redis ready on 127.0.0.1:6379"

# ---------------------------------------------------------------- 4. role + db
step "4/6 Creating role '$DB_USER' and database '$DB_NAME'"
pg_su psql -v ON_ERROR_STOP=1 -q <<SQL
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '$DB_USER') THEN
    CREATE ROLE $DB_USER LOGIN PASSWORD '$DB_PASS';
  ELSE
    ALTER ROLE $DB_USER WITH LOGIN PASSWORD '$DB_PASS';
  END IF;
END
\$\$;
SQL

if ! pg_su psql -tAc "SELECT 1 FROM pg_database WHERE datname = '$DB_NAME'" | grep -q 1; then
  pg_su createdb -O "$DB_USER" "$DB_NAME"
  info "created database $DB_NAME owned by $DB_USER"
else
  info "database $DB_NAME already exists"
fi

pg_su psql -v ON_ERROR_STOP=1 -q -d "$DB_NAME" <<SQL
GRANT ALL ON DATABASE $DB_NAME TO $DB_USER;
GRANT ALL ON SCHEMA public TO $DB_USER;
SQL

if PGPASSWORD="$DB_PASS" psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" -tAc 'SELECT 1' >/dev/null 2>&1; then
  info "connectivity OK as $DB_USER over TCP"
else
  $SUDO grep -nE '^(local|host)' /etc/postgresql/*/main/pg_hba.conf || true
  fail "role $DB_USER cannot connect to $DB_NAME over $DB_HOST:$DB_PORT (see pg_hba.conf above)"
fi

# ---------------------------------------------------------------- 5. env
step "5/6 Exporting env (values from backend/.env.example)"
# The API reads os.Getenv only and never loads a .env file, so these must be
# exported in the shell that starts it. .env.local is written for convenience
# and is gitignored (root .gitignore lists .env and .env.local).
export DATABASE_URL="postgres://$DB_USER:$DB_PASS@$DB_HOST:$DB_PORT/$DB_NAME?sslmode=disable"
export REDIS_URL="redis://127.0.0.1:6379"
export JWT_SIGNING_KEY="dev-signing-key-change-in-production-min-32-chars"
export ENCRYPTION_KEY="dev-encryption-key-32-chars-long"
export APP_ENV="development"
export API_BASE_URL="/api/v1"
export CORS_ALLOWED_ORIGIN=""
export TIMEZONE="Africa/Nairobi"
export CURRENCY="KES"
export OTP_EXPIRY_MIN="5"
export OTP_MAX_ATTEMPT="5"
export PORT

cat > "$BACKEND/.env.local" <<EOF
# Generated by scripts/parrot-install-deps.sh — local development only, gitignored.
# The API does not read this file; run: set -a; . $BACKEND/.env.local; set +a
DATABASE_URL=$DATABASE_URL
REDIS_URL=$REDIS_URL
JWT_SIGNING_KEY=$JWT_SIGNING_KEY
ENCRYPTION_KEY=$ENCRYPTION_KEY
APP_ENV=$APP_ENV
API_BASE_URL=$API_BASE_URL
CORS_ALLOWED_ORIGIN=
TIMEZONE=$TIMEZONE
CURRENCY=$CURRENCY
OTP_EXPIRY_MIN=$OTP_EXPIRY_MIN
OTP_MAX_ATTEMPT=$OTP_MAX_ATTEMPT
PORT=$PORT
EOF
info "DATABASE_URL=$DATABASE_URL"
info "wrote $BACKEND/.env.local (gitignored)"
info "MPESA_WEBHOOK_TOKEN / MPESA_ALLOWED_IPS left unset — the production guard only fires when APP_ENV=production"

# ---------------------------------------------------------------- 6. build/migrate/start
if [ "$START_API" -eq 1 ]; then
  step "6/6 Building, migrating, seeding, starting cmd/api"
else
  step "6/6 Building, migrating, seeding (--no-start)"
fi
cd "$BACKEND"
go mod download \
  || fail "go mod download failed in $BACKEND (go.sum is present, so check network/proxy and the toolchain version)"

# Both binaries are built BEFORE any migration runs: cmd/api does not migrate on
# boot, so a failed build must surface here rather than as a half-applied DB.
info "building backend/migrate (go build ./cmd/migrate)"
go build -o ./migrate ./cmd/migrate \
  || fail "go build failed for package backend/cmd/migrate (./cmd/migrate); no migration was run"
info "building backend/api (go build ./cmd/api)"
go build -o ./api ./cmd/api \
  || fail "go build failed for package backend/cmd/api (./cmd/api); no migration was run"
info "built backend/migrate and backend/api"

./migrate -dir ../migrations \
  || fail "migrations failed (if it reports a checksum conflict, do not edit history: use -baseline or a fresh database)"
info "migrations applied"
./migrate -dir ../migrations -seed \
  || fail "seeding failed"
info "seed applied"

if [ "$START_API" -eq 0 ]; then
  printf '\nDone (API not started, --no-start).\n'
  exit 0
fi

if need ss && ss -ltn | grep -q ":$PORT "; then
  ss -ltn | grep ":$PORT " || true
  fail "port $PORT is already in use; stop that process or run with PORT=<other>"
fi

./api > api.log 2>&1 &
API_PID=$!
info "api pid $API_PID, log $BACKEND/api.log"

ready=0
for _ in $(seq 1 60); do
  if ! kill -0 "$API_PID" 2>/dev/null; then
    tail -n 60 api.log
    fail "api exited before becoming ready (log tail above)"
  fi
  if curl -fsS -o /dev/null "http://127.0.0.1:$PORT/health/ready" 2>/dev/null; then ready=1; break; fi
  sleep 1
done
if [ "$ready" -ne 1 ]; then
  tail -n 60 api.log
  fail "api did not answer GET /health/ready within 60s (log tail above)"
fi
info "api ready on http://127.0.0.1:$PORT"

step "Smoke checks"
printf '    GET /health          -> %s\n' "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/health")"
printf '    GET /v/unknown-token -> %s (404 expected until issued_documents rows exist)\n' \
  "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/v/unknown-token")"

cat <<EOF

API is running in the background: pid $API_PID, log $BACKEND/api.log
Stop it with: kill $API_PID

Next steps to exercise the two paths:
  1. Public verifier: insert issued_documents rows in APPROVED_UNRENDERED, SEALED and
     REVOKED states, then curl GET /v/<token> for each. Expected: 404 / 200 / 410.
  2. Money path: create an invoice + lines, record a payment (or POST a raw M-Pesa
     inbox row to /webhooks/mpesa/stk), allocate, then read the invoice back and
     confirm amounts are JSON strings ("1234.50"), not JSON numbers.
EOF
