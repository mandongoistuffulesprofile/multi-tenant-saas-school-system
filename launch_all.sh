#!/usr/bin/env bash
#
# One-command local development launcher.
#
#   ./launch_all.sh              # Vite dev server (no service worker)
#   PWA=1 ./launch_all.sh        # production build + preview (offline-capable)
#
#   ./launch_all.sh --check      # print what would run; change nothing
#   ./launch_all.sh --update     # git pull --ff-only, refresh deps if lockfiles changed
#   ./launch_all.sh --rollback   # restore the snapshot taken before the last migrate
#   ./launch_all.sh --help       # this text
#   ./launch_all.sh --verbose    # echo every external command
#   ./launch_all.sh --yes        # answer yes to prompts (used by --rollback)
#
# Exit codes: 0 ok, 1 failed, 2 usage/update, 3 database, 4 port busy, 5 API, 6 frontend
#
# What it does:
#   1. Uses the local PostgreSQL/Redis if they are already running.
#      If they are missing it starts them with the dev Docker Compose stack.
#   2. Applies migrations (and the idempotent demo seed).
#   3. Creates dev demo accounts if they do not exist and prints their
#      generated passwords once. Set RESET_DEMO_PASSWORD=1 to rotate them.
#   4. Starts the Go API on :8080 and Vite on :5173, waits for both health
#      checks, then prints the URLs and credentials.
#
# PWA=1 builds the frontend and serves dist via `vite preview`. The service
# worker only registers in a production build, so this is the mode to use for
# offline testing. It needs port 5173 free: a Vite dev server has no worker.
#
# It never kills whatever is already listening on 5432/6379, and it reuses a
# healthy API/frontend on 8080/5173 instead of starting duplicates.
#
# Stop with Ctrl+C. PostgreSQL and Redis are left running.

set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND="$ROOT/backend"
FRONTEND="$ROOT/frontend"
LOG_DIR="$ROOT/logs"
COMPOSE_FILE="$ROOT/infrastructure/docker/docker-compose.yml"

DB_URL="${DATABASE_URL:-postgres://school_admin:dev_secret_password@127.0.0.1:5432/school_system?sslmode=disable}"
REDIS_URL="${REDIS_URL:-redis://127.0.0.1:6379}"
API_PORT="${PORT:-8080}"
WEB_PORT="${FRONTEND_PORT:-5173}"
SEED="${SEED:-1}"
PWA="${PWA:-0}"
RESET_DEMO_PASSWORD="${RESET_DEMO_PASSWORD:-0}"

JWT_SIGNING_KEY="${JWT_SIGNING_KEY:-dev-signing-key-change-in-production-min-32-chars}"
ENCRYPTION_KEY="${ENCRYPTION_KEY:-dev-encryption-key-32-chars-long}"

MODE=run; VERBOSE=0; ASSUME_YES=0; REDIS_UP=0
for arg in "$@"; do
  case "$arg" in
    -h|--help)    awk 'NR>1 && /^#/ { sub(/^# ?/, ""); print; next } NR>1 { exit }' "${BASH_SOURCE[0]}"; exit 0 ;;
    --check)      MODE=check ;;
    --update)     MODE=update ;;
    --rollback)   MODE=rollback ;;
    --verbose|-v) VERBOSE=1 ;;
    --yes|-y)     ASSUME_YES=1 ;;
    *) printf 'launch_all: unknown option %s (try --help)\n' "$arg" >&2; exit 2 ;;
  esac
done

RUN_ID="$(date -u +%Y%m%dT%H%M%SZ)"
LOG_DIR="$ROOT/logs/run-$RUN_ID"
BACKUP_DIR="$ROOT/logs/backups"
STATE_FILE="$ROOT/.dev-state"

logrun() { # run an external command, recording it for later debugging
  printf '%s + %s\n' "$(date -u +%H:%M:%SZ)" "$*" >> "$LOG_DIR/commands.log" 2>/dev/null || true
  [ "$VERBOSE" -eq 1 ] && printf '     + %s\n' "$*"
  "$@"
}
state_get() { [ -f "$STATE_FILE" ] && sed -n "s/^$1=//p" "$STATE_FILE" | tail -1 || true; }
state_put() { # state_put <key> <value>
  local tmp="$STATE_FILE.tmp"
  { grep -v "^$1=" "$STATE_FILE" 2>/dev/null || true; printf '%s=%s\n' "$1" "$2"; } > "$tmp"
  mv "$tmp" "$STATE_FILE"
}
git_branch() { git -C "$ROOT" rev-parse --abbrev-ref HEAD 2>/dev/null || echo unknown; }
git_commit() { git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo unknown; }
behind_count() {
  local b; b="$(git_branch)"
  git -C "$ROOT" rev-list --count "HEAD..origin/$b" 2>/dev/null || echo 0
}
lockfile_sha() { sha256sum "$ROOT/package-lock.json" 2>/dev/null | awk '{print $1}'; }
gosum_sha()    { sha256sum "$BACKEND/go.sum" 2>/dev/null | awk '{print $1}'; }
migration_head() {
  psql "$DB_URL" -tAc "select coalesce(max(filename), '(none)') from schema_migrations" 2>/dev/null | tr -d ' '
}
confirm() { # confirm <question>; requires --yes when there is no TTY
  [ "$ASSUME_YES" -eq 1 ] && return 0
  if [ ! -t 0 ]; then
    printf '  %s (no TTY; re-run with --yes to proceed)\n' "$1" >&2
    return 1
  fi
  printf '  %s [y/N] ' "$1"; read -r reply
  case "$reply" in y|Y|yes|YES) return 0 ;; *) return 1 ;; esac
}
db_url_user() { printf '%s' "$DB_URL" | sed -E 's#^[a-z]+://([^:]+):.*#\1#'; }
db_url_pass() { printf '%s' "$DB_URL" | sed -E 's#^[a-z]+://[^:]+:([^@]+)@.*#\1#'; }
db_url_name() { printf '%s' "$DB_URL" | sed -E 's#^[a-z]+://[^/]+/([^?]+).*#\1#'; }
db_url_host() { printf '%s' "$DB_URL" | sed -E 's#^[a-z]+://([^@]+@)?([^:/?]+).*#\2#'; }

API_PID=""
WEB_PID=""
BIN_DIR=""
DEMO_LINES=()

mkdir -p "$LOG_DIR" "$BACKUP_DIR"
ln -sfn "run-$RUN_ID" "$ROOT/logs/latest"

say()  { printf '\033[1;36m[start]\033[0m %s\n' "$*"; }
ok()   { printf '\033[1;32m[ ok  ]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[warn ]\033[0m %s\n' "$*"; }
die()  { printf '\033[1;31m[fail ]\033[0m %s\n' "$1" >&2
         printf '       log: %s\n' "$LOG_DIR" >&2
         exit "${2:-1}"; }

cleanup() {
  trap - EXIT INT TERM
  if [ -n "$API_PID" ] && kill -0 "$API_PID" 2>/dev/null; then
    kill "$API_PID" 2>/dev/null || true
  fi
  if [ -n "$WEB_PID" ] && kill -0 "$WEB_PID" 2>/dev/null; then
    kill "$WEB_PID" 2>/dev/null || true
  fi
  if [ -n "$BIN_DIR" ]; then
    rm -rf "$BIN_DIR"
  fi
  wait 2>/dev/null || true
  if [ "$MODE" = "run" ]; then
    printf '\n'
    say "Local API/frontend stopped. PostgreSQL and Redis were left running."
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

port_open() {
  (exec 3<>"/dev/tcp/127.0.0.1/$1") >/dev/null 2>&1
}

api_healthy() {
  curl -fsS --max-time 2 "http://127.0.0.1:${API_PORT}/health" 2>/dev/null \
    | grep -q '"status":"healthy"' || return 1
  # /health/ready also pings Postgres and Redis (see cmd/api/server.go). Redis
  # is optional for this launcher, so only gate on readiness when it is up.
  if [ "$REDIS_UP" -eq 1 ]; then
    curl -fsS --max-time 3 "http://127.0.0.1:${API_PORT}/health/ready" 2>/dev/null \
      | grep -q '"status":"ready"' || return 1
  fi
  return 0
}

web_healthy() {
  curl -fsS --max-time 2 "http://127.0.0.1:${WEB_PORT}/" 2>/dev/null \
    | grep -qi 'id="root"'
}

wait_for() { # wait_for <seconds> <function>
  local seconds="$1" fn="$2" i=0
  until "$fn"; do
    i=$((i + 1))
    [ "$i" -ge "$seconds" ] && return 1
    sleep 1
  done
  return 0
}

pg_ready() {
  pg_isready -h 127.0.0.1 -p 5432 -q 2>/dev/null
}

docker_ready() {
  # `docker ps` is the real test: `docker info` can succeed while the socket
  # refuses a non-member of the docker group.
  command -v docker >/dev/null 2>&1 && docker ps >/dev/null 2>&1
}

COMPOSE_CMD=()
if command -v docker >/dev/null 2>&1; then
  if docker compose version >/dev/null 2>&1; then
    COMPOSE_CMD=(docker compose)
  elif command -v docker-compose >/dev/null 2>&1; then
    COMPOSE_CMD=(docker-compose)
  fi
fi

compose() {
  [ "${#COMPOSE_CMD[@]}" -gt 0 ] || return 1
  "${COMPOSE_CMD[@]}" -f "$COMPOSE_FILE" "$@"
}

db_query() {
  psql "$DB_URL" -tAc "$1" 2>/dev/null
}

# --- modes that do not start servers ---------------------------------------
do_check() {
  local b; b="$(git_branch)"
  printf '\n  repo      : %s @ %s\n' "$b" "$(git_commit)"
  printf '  behind    : %s commit(s) vs origin/%s%s\n' \
    "$(behind_count)" "$b" "$([ "$(git -C "$ROOT" status --porcelain 2>/dev/null | wc -l)" -gt 0 ] && echo '  (working tree has uncommitted changes)')"
  if command -v psql >/dev/null 2>&1 && psql "$DB_URL" -tAc 'select 1' >/dev/null 2>&1; then
    printf '  database  : reachable as %s@%s, migration head %s\n' \
      "$(db_url_user)" "$(db_url_name)" "$(migration_head)"
  else
    printf '  database  : NOT reachable as %s@%s — ./launch_all.sh would create the role/database\n' \
      "$(db_url_user)" "$(db_url_name)"
  fi
  printf '  redis     : %s\n' \
    "$(redis-cli -h 127.0.0.1 -p 6379 ping 2>/dev/null | grep -q PONG && echo reachable || echo 'not running (rate limits degrade, nothing fails)')"
  printf '  ports     : api %s %s | web %s %s\n' \
    "$API_PORT" "$(port_open "$API_PORT" && echo BUSY || echo free)" \
    "$WEB_PORT" "$(port_open "$WEB_PORT" && echo BUSY || echo free)"
  printf '  deps      : node_modules %s | package-lock %s | go.sum %s\n' \
    "$([ -d "$ROOT/node_modules" ] && echo present || echo missing)" \
    "$([ "$(lockfile_sha)" = "$(state_get lockfile_sha)" ] && echo unchanged || echo 'changed/new')" \
    "$([ "$(gosum_sha)" = "$(state_get gosum_sha)" ] && echo unchanged || echo 'changed/new')"
  printf '  would run : ensure PostgreSQL/Redis -> snapshot -> migrate%s -> demo users -> API :%s -> Vite :%s\n' \
    "$([ "$SEED" = "1" ] && echo ' + seed')" "$API_PORT" "$WEB_PORT"
  printf '  last run  : %s\n\n' "$(state_get updated_at || true)"
  printf '  nothing was changed (--check).\n\n'
}

do_update() {
  local b d
  b="$(git_branch)"
  if [ -n "$(git -C "$ROOT" status --porcelain 2>/dev/null)" ]; then
    die "working tree is dirty; commit or stash it first:
       git -C \"$ROOT\" status --short" 2
  fi
  say "fetching origin/$b"
  logrun git -C "$ROOT" fetch --prune origin || die "git fetch failed (network or remote config); nothing changed" 2
  d="$(behind_count)"
  if [ "${d:-0}" -eq 0 ]; then
    ok "already up to date with origin/$b at $(git_commit)"
  else
    say "$d commit(s) behind origin/$b; fast-forwarding"
    logrun git -C "$ROOT" merge --ff-only "origin/$b" \
      || die "cannot fast-forward: local commits diverge from origin/$b. Rebase or reset manually; nothing was changed" 2
    ok "updated to $(git_commit)"
  fi
  if [ "$(lockfile_sha)" != "$(state_get lockfile_sha)" ]; then
    say "package-lock.json changed since the last run; npm ci"
    ( cd "$ROOT" && logrun npm ci --no-audit --no-fund ) || die "npm ci failed; node_modules may be half-installed — rerun ./launch_all.sh --update" 2
    ok "workspace dependencies reinstalled (root lockfile)"
  else
    ok "package-lock.json unchanged; node_modules left alone"
  fi
  if [ "$(gosum_sha)" != "$(state_get gosum_sha)" ]; then
    say "go.sum changed since the last run; go mod download"
    ( cd "$BACKEND" && logrun go mod download ) || die "go mod download failed" 2
    ok "Go modules refreshed"
  else
    ok "go.sum unchanged"
  fi
  state_put lockfile_sha "$(lockfile_sha)"
  state_put gosum_sha    "$(gosum_sha)"
  state_put commit       "$(git_commit)"
  state_put branch       "$b"
  printf '\n  Next: ./launch_all.sh   (applies any new migrations, with a snapshot first)\n\n'
}

do_rollback() {
  local backup commit
  backup="$(state_get backup)"
  commit="$(state_get commit)"
  if [ -z "$backup" ] || [ ! -f "$backup" ]; then
    die "no snapshot recorded in $STATE_FILE; nothing to roll back to.
       a snapshot is written to logs/backups/ before every migrate" 3
  fi
  command -v pg_restore >/dev/null 2>&1 || die "pg_restore is not installed (apt install postgresql-client)" 3
  printf '\n  snapshot : %s\n  taken at : commit %s\n  now      : commit %s\n\n' \
    "$backup" "${commit:-unknown}" "$(git_commit)"
  printf '  This drops the current schema objects in %s and restores the snapshot.\n' "$(db_url_name)"
  if ! confirm "Restore the snapshot now?"; then
    warn "rollback cancelled; nothing was changed"
    exit 1
  fi
  logrun pg_restore --clean --if-exists --no-owner -d "$DB_URL" "$backup" \
    || die "pg_restore failed part-way; the database may be incomplete — read the error above before retrying" 3
  ok "database restored from $backup"
  if [ -n "$commit" ]; then
    printf '  code is still at %s; to match that database:\n    git -C "%s" checkout %s\n\n' \
      "$(git_commit)" "$ROOT" "$commit"
  fi
}

case "$MODE" in
  check)    do_check; exit 0 ;;
  update)   do_update; exit 0 ;;
  rollback) do_rollback; exit 0 ;;
esac

# ---------------------------------------------------------------------------
# 1. PostgreSQL
# ---------------------------------------------------------------------------
if pg_isready -h 127.0.0.1 -p 5432 -q 2>/dev/null; then
  ok "PostgreSQL is already running on 127.0.0.1:5432."
elif port_open 5432; then
  die "Port 5432 is occupied but PostgreSQL is not accepting connections. Fix that service first." 3
elif docker_ready; then
  say "PostgreSQL is not running; starting it with Docker Compose..."
  if ! compose up -d postgres >/dev/null 2>"$LOG_DIR/docker-postgres.err"; then
    tail -n 3 "$LOG_DIR/docker-postgres.err" >&2 || true
    die "docker compose could not start PostgreSQL.
       Usually the daemon socket is not writable by this user:
         sudo usermod -aG docker \$USER    # then log out and back in
       Or use the native server instead:  sudo systemctl start postgresql" 3
  fi
  wait_for 60 pg_ready \
    || die "PostgreSQL did not become ready within 60s." 3
  ok "PostgreSQL started with Docker."
else
  die "PostgreSQL is not running and Docker is unavailable. Start PostgreSQL, then re-run." 3
fi

# The installer is not always run first, and a fresh disk may never have run
# it, so provision what it would provision instead of printing SQL to copy.
psql_super() { # SQL on stdin, as the local postgres superuser
  if [ "$(id -u)" -eq 0 ]; then
    su postgres -s /bin/sh -c "psql -v ON_ERROR_STOP=1 -q -d postgres" && return 0
  fi
  sudo -u postgres psql -v ON_ERROR_STOP=1 -q -d postgres && return 0
  return 1
}
ensure_database() {
  if db_query 'SELECT 1' >/dev/null 2>&1; then ok "Database connection works."; return 0; fi

  local u pw nm host
  u="$(db_url_user)"; pw="$(db_url_pass)"; nm="$(db_url_name)"; host="$(db_url_host)"

  # This path is a developer convenience: it uses the local postgres superuser
  # (sudo -u postgres) and a throwaway password. It must never run against a
  # real database, where roles come from scripts/provision_roles.sh and the
  # password comes from the secret store.
  case "$host" in
    127.0.0.1|localhost|::1|"") ;;
    *) die "refusing to provision ${u}@${host}: that is not a local database.
       Provisioning uses sudo -u postgres and is for development only.
       For a deployed database:  ADMIN_DATABASE_URL=... APP_DB_PASSWORD=... ./scripts/provision_roles.sh
       and migrations run through ./scripts/deploy.sh (compose run --rm migrate)." 3 ;;
  esac
  if [ "${APP_ENV:-development}" = "production" ]; then
    die "APP_ENV=production with a local database is not a supported launcher mode.
       Production roles come from scripts/provision_roles.sh; deploy with ./scripts/deploy.sh." 3
  fi

  say "Database not usable yet; creating role '${u}' and database '${nm}' as the postgres superuser..."
  # CREATE only when the role is absent. An existing role's password is never
  # rewritten here — a wrong password in DATABASE_URL must be fixed deliberately.
  if psql_super <<SQL
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${u}') THEN
    CREATE ROLE ${u} LOGIN PASSWORD '${pw}';
  END IF;
END
\$\$;
SELECT 'CREATE DATABASE ${nm} OWNER ${u}'
 WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = '${nm}')\gexec
SQL
  then
    if db_query 'SELECT 1' >/dev/null 2>&1; then
      ok "Created role ${u} and database ${nm}; connection works."
      return 0
    fi
  fi
  die "PostgreSQL is up but ${u}@${nm} is still unusable on ${host}:5432
       url:  ${DB_URL//:$pw@/:****@}
       this launcher did NOT change any existing role's password.
       fix:  the role and database may already exist with a different password:
               sudo -u postgres psql -c \"ALTER ROLE ${u} WITH LOGIN PASSWORD '<the one in DATABASE_URL>';\"
             loopback must allow password auth, e.g. host all all 127.0.0.1/32 scram-sha-256
               grep -E '^(local|host)' /etc/postgresql/*/main/pg_hba.conf" 3
}
ensure_database

# ---------------------------------------------------------------------------
# 2. Redis (optional, but rate limiting is degraded without it)
# ---------------------------------------------------------------------------
redis_pong() { redis-cli -h 127.0.0.1 -p 6379 ping 2>/dev/null | grep -q PONG; }

if redis_pong; then
  ok "Redis is already running on 127.0.0.1:6379."
elif port_open 6379; then
  warn "Port 6379 is open but Redis does not answer PING; continuing without it."
else
  REDIS_STARTED=0
  # Native service first: a laptop that runs PostgreSQL natively should run
  # Redis the same way, and it avoids the docker-group permission trap.
  if command -v redis-server >/dev/null 2>&1; then
    say "Starting Redis with systemd..."
    if [ "$(id -u)" -eq 0 ]; then
      systemctl enable --now redis-server >/dev/null 2>&1 || systemctl enable --now redis >/dev/null 2>&1 || true
    else
      sudo systemctl enable --now redis-server >/dev/null 2>&1 || sudo systemctl enable --now redis >/dev/null 2>&1 || true
    fi
    for _ in $(seq 1 15); do redis_pong && { REDIS_STARTED=1; break; }; sleep 1; done
  fi
  if [ "$REDIS_STARTED" -eq 0 ] && docker_ready; then
    say "Starting Redis with Docker Compose..."
    if compose up -d redis >/dev/null 2>"$LOG_DIR/docker-redis.err"; then
      for _ in $(seq 1 30); do redis_pong && { REDIS_STARTED=1; break; }; sleep 1; done
    else
      warn "docker compose could not start Redis:"
      tail -n 3 "$LOG_DIR/docker-redis.err" >&2 || true
    fi
  fi
  if [ "$REDIS_STARTED" -eq 1 ]; then
    ok "Redis started."
  else
    warn "Redis is not running; continuing without it (rate limiting degrades, nothing fails)."
    warn "  fix: sudo systemctl start redis-server"
    warn "       or grant docker access: sudo usermod -aG docker \$USER && re-login"
  fi
fi

if redis-cli -h 127.0.0.1 -p 6379 ping 2>/dev/null | grep -q PONG; then REDIS_UP=1; fi

# ---------------------------------------------------------------------------
# 3. Migrations + demo seed
# ---------------------------------------------------------------------------
PRE_MIGRATE_BACKUP=""
if command -v pg_dump >/dev/null 2>&1; then
  PRE_MIGRATE_BACKUP="$BACKUP_DIR/${RUN_ID}-$(git_commit).dump"
  if pg_dump "$DB_URL" -Fc -f "$PRE_MIGRATE_BACKUP" 2>>"$LOG_DIR/commands.log"; then
    ok "Snapshot before migrating: $PRE_MIGRATE_BACKUP"
  else
    warn "pg_dump failed; --rollback has no restore point for this run"
    PRE_MIGRATE_BACKUP=""
  fi
else
  warn "pg_dump not installed; --rollback has no restore point this run (apt install postgresql-client)"
fi

say "Applying migrations$([ "$SEED" = "1" ] && echo " and demo seed")..."
MIGRATE_ARGS=(-dir ../migrations)
[ "$SEED" = "1" ] && MIGRATE_ARGS+=(-seed)
if ! ( cd "$BACKEND" && DATABASE_URL="$DB_URL" APP_ENV=development \
       logrun go run ./cmd/migrate "${MIGRATE_ARGS[@]}" ); then
  die "Migrations failed. Fix the error above and re-run; the pre-migrate snapshot is ${PRE_MIGRATE_BACKUP:-none}."
fi
ok "Schema is up to date."

# What this run was, in one file: gives --update its diff basis and --rollback
# its target. Gitignored (.dev-state), never contains secrets.
state_put commit         "$(git_commit)"
state_put branch         "$(git_branch)"
state_put migration_head "$(migration_head)"
state_put lockfile_sha   "$(lockfile_sha)"
state_put gosum_sha      "$(gosum_sha)"
state_put backup         "$PRE_MIGRATE_BACKUP"
state_put updated_at     "$(date -u +%Y-%m-%dT%H:%M:%SZ)"

# ---------------------------------------------------------------------------
# 4. Demo accounts. Passwords are generated and printed once; nothing is
#    stored in the repository. Existing accounts are left alone unless
#    RESET_DEMO_PASSWORD=1 is set.
# ---------------------------------------------------------------------------
ensure_demo_user() {
  local label="$1" email="$2" phone="$3" role="$4" tenant="$5"

  if [ "$(db_query "SELECT 1 FROM users WHERE lower(email) = lower('$email') LIMIT 1")" = "1" ] \
     && [ "$RESET_DEMO_PASSWORD" != "1" ]; then
    DEMO_LINES+=("$label: $email (existing account; run RESET_DEMO_PASSWORD=1 ./launch_all.sh to rotate)")
    return
  fi

  local out password
  if ! out=$( cd "$BACKEND" && \
      DATABASE_URL="$DB_URL" \
      DEV_EMAIL="$email" DEV_PHONE="$phone" DEV_ROLE="$role" DEV_TENANT="$tenant" \
      go run ./cmd/devuser 2>&1 ); then
    warn "Could not create $email:"
    printf '%s\n' "$out" | tail -n 5
    return
  fi
  password=$(printf '%s\n' "$out" | sed -n 's/^Generated password (shown once): //p' | tail -n 1)
  if [ -z "$password" ]; then
    warn "Created $email but could not read the generated password."
    return
  fi
  DEMO_LINES+=("$label: $email / $password   (school code: $tenant)")
}

say "Preparing demo accounts..."
ensure_demo_user "School admin" "admin@demo.test"    "254700000001" "SCHOOL_ADMIN" "demo-school"
ensure_demo_user "SaaS admin"   "platform@demo.test" "254700000009" "SAAS_ADMIN"   "platform-ops"
ok "Demo accounts ready."

# ---------------------------------------------------------------------------
# 5. Backend
# ---------------------------------------------------------------------------
if api_healthy; then
  ok "API is already running on http://127.0.0.1:${API_PORT}."
elif port_open "$API_PORT"; then
  die "Port ${API_PORT} is in use by a process that is not our API. Stop it and re-run." 4
else
  BIN_DIR="$(mktemp -d)"
  say "Building the API..."
  ( cd "$BACKEND" && go build -o "$BIN_DIR/api" ./cmd/api )
  say "Starting the API on :${API_PORT}..."
  (
    cd "$BACKEND"
    DATABASE_URL="$DB_URL" \
    REDIS_URL="$REDIS_URL" \
    PORT="$API_PORT" \
    APP_ENV=development \
    JWT_SIGNING_KEY="$JWT_SIGNING_KEY" \
    ENCRYPTION_KEY="$ENCRYPTION_KEY" \
    CORS_ALLOWED_ORIGIN="http://127.0.0.1:${WEB_PORT}" \
    "$BIN_DIR/api"
  ) >"$LOG_DIR/backend.log" 2>&1 &
  API_PID=$!
  if ! wait_for 60 api_healthy; then
    tail -n 40 "$LOG_DIR/backend.log" >&2 || true
    die "API did not become healthy. See $LOG_DIR/backend.log." 5
  fi
  ok "API is healthy."
fi

# ---------------------------------------------------------------------------
# 6. Frontend
# ---------------------------------------------------------------------------
if web_healthy; then
  if [ "$PWA" = "1" ] && ! curl -fsS "http://127.0.0.1:${WEB_PORT}/sw.js" 2>/dev/null | grep -q "BUILD_REVISION = '"; then
    die "Port ${WEB_PORT} is serving a Vite dev build (no service worker). Stop it and re-run with PWA=1."
  fi
  ok "Frontend is already running on http://127.0.0.1:${WEB_PORT}."
elif port_open "$WEB_PORT"; then
  die "Port ${WEB_PORT} is in use by a process that is not our frontend. Stop it and re-run." 4
else
  if [ ! -d "$ROOT/node_modules" ]; then
    say "Installing dependencies from the root lockfile (first run only)..."
    ( cd "$ROOT" && npm ci --no-audit --no-fund )
  fi
  if [ "$PWA" = "1" ]; then
    say "Building the frontend (PWA mode)..."
    ( cd "$FRONTEND" && npm run build )
    say "Starting the production frontend on :${WEB_PORT}..."
    (
      cd "$FRONTEND"
      # Dependencies live in the root node_modules (npm workspace).
      exec "$ROOT/node_modules/.bin/vite" preview --host 127.0.0.1 --port "$WEB_PORT" --strictPort
    ) >"$LOG_DIR/frontend.log" 2>&1 &
  else
    say "Starting the frontend on :${WEB_PORT}..."
    (
      cd "$FRONTEND"
      # Dependencies live in the root node_modules (npm workspace).
      exec "$ROOT/node_modules/.bin/vite" --host 127.0.0.1 --port "$WEB_PORT" --strictPort
    ) >"$LOG_DIR/frontend.log" 2>&1 &
  fi
  WEB_PID=$!
  if ! wait_for 60 web_healthy; then
    tail -n 40 "$LOG_DIR/frontend.log" >&2 || true
    die "Frontend did not become ready. See $LOG_DIR/frontend.log." 6
  fi
  ok "Frontend is ready."
fi

# ---------------------------------------------------------------------------
# 7. Summary
# ---------------------------------------------------------------------------
printf '\n\033[1;32m============================================================\033[0m\n'
printf '\033[1;32m  SkulApp is running\033[0m\n'
printf '\033[1;32m============================================================\033[0m\n'
printf '  Frontend : http://127.0.0.1:%s\n' "$WEB_PORT"
if [ "$PWA" = "1" ]; then
  printf '  Mode     : PWA production build (service worker enabled)\n'
else
  printf '  Mode     : Vite dev (no service worker; not offline-capable)\n'
fi
printf '  API      : http://127.0.0.1:%s/health\n' "$API_PORT"
printf '  Code     : %s @ %s\n' "$(git_branch)" "$(git_commit)"
printf '  Schema   : %s\n' "$(state_get migration_head || echo unknown)"
printf '  Logs     : %s/backend.log , %s/frontend.log\n' "$LOG_DIR" "$LOG_DIR"
printf '  Run log  : %s/commands.log  (logs/latest points here)\n' "$LOG_DIR"
if [ -n "$(state_get backup || true)" ]; then
  printf '  Rollback : ./launch_all.sh --rollback   (snapshot %s)\n' "$(state_get backup)"
fi
printf '\n'
printf '  Login credentials (development only):\n'
if [ "${#DEMO_LINES[@]}" -eq 0 ]; then
  printf '    (no demo accounts were prepared)\n'
else
  for line in "${DEMO_LINES[@]}"; do
    printf '    %s\n' "$line"
  done
fi
printf '\n'
printf '  Passwords are shown once. To rotate them:\n'
printf '    RESET_DEMO_PASSWORD=1 ./launch_all.sh\n'
printf '  Run without demo data:\n'
printf '    SEED=0 ./launch_all.sh\n'
printf '  Offline-capable PWA (service worker):\n'
printf '    PWA=1 ./launch_all.sh\n'
printf '  Check what would run : ./launch_all.sh --check\n'
printf '  Update from git      : ./launch_all.sh --update\n'
printf '  Undo the last migrate: ./launch_all.sh --rollback\n' 
printf '  Stop: Ctrl+C\n'
printf '\033[1;32m============================================================\033[0m\n\n'

while :; do
  if [ -n "$API_PID" ] && ! kill -0 "$API_PID" 2>/dev/null; then
    tail -n 20 "$LOG_DIR/backend.log" >&2 || true
    die "API stopped unexpectedly. See $LOG_DIR/backend.log." 5
  fi
  if [ -n "$WEB_PID" ] && ! kill -0 "$WEB_PID" 2>/dev/null; then
    tail -n 20 "$LOG_DIR/frontend.log" >&2 || true
    die "Frontend stopped unexpectedly. See $LOG_DIR/frontend.log." 6
  fi
  sleep 2
done
