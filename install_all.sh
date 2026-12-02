#!/usr/bin/env bash
#
# One-command dependency installer for a fresh clone on a fresh disk.
#
#   ./install_all.sh            # install everything, then apply the demo seed
#   ./install_all.sh --check    # report what is installed/missing, change nothing
#   ./install_all.sh --yes      # never prompt (CI, provisioning scripts)
#   ./install_all.sh --no-seed  # schema only, no demo school
#   ./install_all.sh --with-chrome   # also install Chrome for the screenshot harness
#   ./install_all.sh --deps-only     # skip system packages, services and the database
#
# It installs, in this order:
#   git, curl, ca-certificates
#   Go            — the version pinned in backend/go.mod (currently 1.26.0)
#   Node + npm    — 22 LTS, which covers everything frontend/ needs
#   PostgreSQL    — 18 (or the distro's closest) + client
#   Redis         — 7
#   Go modules    — backend/go.sum
#   npm packages  — frontend/package-lock.json (npm ci, lockfile untouched)
#   database      — role school_admin, database school_system, migrations + seed
#
# Package managers: apt (Debian/Ubuntu), dnf (Fedora/RHEL), pacman (Arch), zypper
# (openSUSE), brew (macOS), and NixOS, where it installs toolchains with
# `nix profile` and prints the two lines to add to configuration.nix for the
# services instead of editing them for you.
#
# Services: if PostgreSQL/Redis binaries exist they are started with systemd (or
# `brew services`); otherwise, when Docker is available, nothing is installed and
# ./launch_all.sh brings both up with the compose file. No data is ever deleted:
# the role and database are created only if absent.

set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND="$ROOT/backend"
FRONTEND="$ROOT/frontend"
COMPOSE_FILE="$ROOT/infrastructure/docker/docker-compose.yml"

CHECK_ONLY=0
ASSUME_YES=0
WANT_SEED=1
WITH_CHROME=0
DEPS_ONLY=0
for arg in "$@"; do
  case "$arg" in
    --check) CHECK_ONLY=1 ;;
    --yes|-y) ASSUME_YES=1 ;;
    --no-seed) WANT_SEED=0 ;;
    --with-chrome) WITH_CHROME=1 ;;
    --deps-only) DEPS_ONLY=1 ;;
    -h|--help) sed -n '2,32p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "install_all: unknown option $arg" >&2; exit 2 ;;
  esac
done

TMP_DIRS=()
cleanup_tmp() { for d in "${TMP_DIRS[@]:-}"; do [ -n "$d" ] && rm -rf "$d"; done; }
trap cleanup_tmp EXIT

GO_REQUIRED="$(sed -n 's/^go \([0-9][0-9.]*\).*/\1/p' "$BACKEND/go.mod" | head -1)"
GO_REQUIRED="${GO_REQUIRED:-1.22}"
NODE_MAJOR_MIN=20
NODE_INSTALL="22.11.0"

DB_USER="school_admin"
DB_PASSWORD="dev_secret_password"
DB_NAME="school_system"
DB_URL="postgres://${DB_USER}:${DB_PASSWORD}@127.0.0.1:5432/${DB_NAME}?sslmode=disable"

say()  { printf '\033[1;36m[inst ]\033[0m %s\n' "$*"; }
ok()   { printf '\033[1;32m[ ok  ]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[warn ]\033[0m %s\n' "$*"; }
die()  { printf '\033[1;31m[fail ]\033[0m %s\n' "$*" >&2; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }

# A clone on a fresh disk often finds toolchains unpacked into a prefix that is
# not on the non-login PATH (this workspace keeps Go in ~/toolchain). Look there
# before concluding Go must be downloaded.
for candidate in /usr/local/go/bin "$HOME/toolchain/go/bin" "$HOME/.local/go/bin" "$HOME/go/bin"; do
  [ -x "$candidate/go" ] && PATH="$candidate:$PATH"
done
for candidate in "$HOME/.local/bin" /usr/local/bin; do
  [ -d "$candidate" ] && PATH="$PATH:$candidate"
done
export PATH

if [ "$(id -u)" -eq 0 ]; then SUDO=""
elif have sudo; then SUDO="sudo"
else SUDO=""; fi

run() { # run a command, or print it in --check mode
  if [ "$CHECK_ONLY" -eq 1 ]; then printf '        would run: %s\n' "$*"; return 0; fi
  "$@"
}
as_root() { # run a command as root, respecting $SUDO and --check
  if [ "$CHECK_ONLY" -eq 1 ]; then printf '        would run: %s%s\n' "${SUDO:+$SUDO }" "$*"; return 0; fi
  if [ -n "$SUDO" ] && [ "$ASSUME_YES" -ne 1 ]; then
    # Still non-interactive: sudo decides, but say what is about to happen.
    say "needs root: $*"
  fi
  if [ -n "$SUDO" ]; then $SUDO "$@"; else "$@"; fi
}

# ---------------------------------------------------------------------------
# OS + package manager
# ---------------------------------------------------------------------------
OS_ID="unknown"; OS_LIKE=""; ARCH="$(uname -m)"
if [ -r /etc/os-release ]; then
  # shellcheck disable=SC1091
  . /etc/os-release
  OS_ID="${ID:-unknown}"; OS_LIKE="${ID_LIKE:-}"
fi

PKG=""
case "$(uname -s)" in
  Darwin) PKG="brew" ;;
  Linux)
    if [ "$OS_ID" = "nixos" ]; then PKG="nix"
    elif have apt-get; then PKG="apt"
    elif have dnf; then PKG="dnf"
    elif have pacman; then PKG="pacman"
    elif have zypper; then PKG="zypper"
    fi ;;
esac

say "host: $(uname -s) ${OS_ID} ${OS_LIKE} ${ARCH}; package manager: ${PKG:-none}"

if [ "$PKG" = "none" ] && [ "$CHECK_ONLY" -ne 1 ]; then
  die "no supported package manager found. Install git, curl, Go ${GO_REQUIRED}, Node ${NODE_MAJOR_MIN}+, PostgreSQL and Redis, then re-run with --check."
fi

pkg_install() { # pkg_install <packages...>
  [ "$#" -gt 0 ] || return 0
  case "$PKG" in
    apt)    run env DEBIAN_FRONTEND=noninteractive apt-get update -qq
            as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y "$@" ;;
    dnf)    as_root dnf install -y "$@" ;;
    pacman) as_root pacman -Sy --needed --noconfirm "$@" ;;
    zypper) as_root zypper --non-interactive install "$@" ;;
    brew)   run brew install "$@" ;;
    nix)    run nix profile install "$@" ;;
    *)      warn "do not know how to install: $*" ;;
  esac
}

# ---------------------------------------------------------------------------
# 1. Base tools
# ---------------------------------------------------------------------------
if [ "$DEPS_ONLY" -eq 1 ]; then
  say "--deps-only: skipping system packages, services and the database."
elif have git && have curl; then
  ok "git and curl are present."
else
  say "installing git and curl..."
  case "$PKG" in
    nix) pkg_install nixpkgs#git nixpkgs#curl nixpkgs#cacert ;;
    *)   pkg_install git curl ca-certificates ;;
  esac
fi

# ---------------------------------------------------------------------------
# 2. Go — the version in go.mod, not "whatever is on PATH"
# ---------------------------------------------------------------------------
go_version() { go env GOVERSION 2>/dev/null | sed 's/^go//'; }
version_ge() { [ "$(printf '%s\n%s\n' "$2" "$1" | sort -V | head -1)" = "$2" ]; }

if have go && version_ge "$(go_version)" "$GO_REQUIRED"; then
  ok "Go $(go_version) (need >= ${GO_REQUIRED})."
else
  say "installing Go ${GO_REQUIRED} from the official tarball..."
  case "$ARCH" in x86_64|amd64) GOARCH=amd64 ;; aarch64|arm64) GOARCH=arm64 ;; *) die "unsupported arch ${ARCH}" ;; esac
  GO_TARBALL="go${GO_REQUIRED}.linux-${GOARCH}.tar.gz"
  PREFIX="${GO_PREFIX:-/usr/local}"
  if [ "$CHECK_ONLY" -eq 1 ]; then
    printf '        would download https://go.dev/dl/%s and unpack into %s\n' "$GO_TARBALL" "$PREFIX"
  else
    TMP_GO="$(mktemp -d)"; TMP_DIRS+=("$TMP_GO")
    curl -fsSL "https://go.dev/dl/${GO_TARBALL}" -o "$TMP_GO/go.tar.gz" || die "download failed: $GO_TARBALL"
    as_root tar -C "$PREFIX" -xzf "$TMP_GO/go.tar.gz"
    export PATH="$PREFIX/go/bin:$PATH"
    have go || die "Go unpacked but not on PATH; add ${PREFIX}/go/bin to PATH."
    ok "Go $(go_version) installed."
  fi
fi

# ---------------------------------------------------------------------------
# 3. Node + npm
# ---------------------------------------------------------------------------
node_major() { node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0; }
if have node && have npm && [ "$(node_major)" -ge "$NODE_MAJOR_MIN" ]; then
  ok "Node $(node -v) / npm $(npm -v) (need >= ${NODE_MAJOR_MIN})."
else
  say "installing Node ${NODE_INSTALL} from the official tarball..."
  case "$ARCH" in x86_64|amd64) NODE_ARCH=x64 ;; aarch64|arm64) NODE_ARCH=arm64 ;; *) die "unsupported arch ${ARCH}" ;; esac
  PREFIX="${NODE_PREFIX:-/usr/local}"
  if [ "$CHECK_ONLY" -eq 1 ]; then
    printf '        would download https://nodejs.org/dist/v%s/node-v%s-linux-%s.tar.xz and unpack into %s\n' \
      "$NODE_INSTALL" "$NODE_INSTALL" "$NODE_ARCH" "$PREFIX"
  else
    TMP_NODE="$(mktemp -d)"; TMP_DIRS+=("$TMP_NODE")
    curl -fsSL "https://nodejs.org/dist/v${NODE_INSTALL}/node-v${NODE_INSTALL}-linux-${NODE_ARCH}.tar.xz" -o "$TMP_NODE/node.tar.xz" \
      || die "download failed: node ${NODE_INSTALL}"
    as_root tar -C "$PREFIX" --strip-components=1 -xJf "$TMP_NODE/node.tar.xz"
    export PATH="$PREFIX/bin:$PATH"
    ok "Node $(node -v) installed."
  fi
fi

# ---------------------------------------------------------------------------
# 4. PostgreSQL and Redis
# ---------------------------------------------------------------------------
if [ "$DEPS_ONLY" -eq 1 ]; then
  ok "system packages skipped (--deps-only)."
else
have psql && ok "PostgreSQL client present." || {
  say "installing PostgreSQL..."
  case "$PKG" in
    apt)    pkg_install postgresql postgresql-contrib ;;
    dnf)    pkg_install postgresql-server postgresql-contrib ;;
    pacman) pkg_install postgresql ;;
    zypper) pkg_install postgresql-server postgresql ;;
    brew)   pkg_install postgresql@18 ;;
    nix)    pkg_install nixpkgs#postgresql_18 ;;
  esac
}
have redis-server && ok "Redis present." || {
  say "installing Redis..."
  case "$PKG" in
    nix) pkg_install nixpkgs#redis ;;
    *)   pkg_install redis ;;
  esac
}

start_services() {
  [ "$CHECK_ONLY" -eq 1 ] && { printf '        would start PostgreSQL and Redis if they are not listening\n'; return 0; }
  if have systemctl; then
    as_root systemctl enable --now postgresql 2>/dev/null || as_root systemctl enable --now postgresql.service 2>/dev/null || true
    as_root systemctl enable --now redis 2>/dev/null || as_root systemctl enable --now redis-server 2>/dev/null || true
  elif have brew; then
    run brew services start postgresql@18 || true
    run brew services start redis || true
  elif have pg_ctl && [ ! -d "${PGDATA:-/var/lib/postgresql/data}" ]; then
    warn "no service manager: initialise PostgreSQL with initdb and start it with pg_ctl, or use ./launch_all.sh (Docker)."
  fi
  if ! pg_isready -h 127.0.0.1 -p 5432 -q 2>/dev/null && have docker; then
    warn "PostgreSQL is not listening; ./launch_all.sh will start it with docker compose."
  fi
  if ! redis-cli -h 127.0.0.1 -p 6379 ping 2>/dev/null | grep -q PONG && have docker; then
    warn "Redis is not listening; ./launch_all.sh will start it with docker compose."
  fi
}
start_services
fi

# ---------------------------------------------------------------------------
# 5. Dependencies on disk
# ---------------------------------------------------------------------------
if [ "$CHECK_ONLY" -eq 1 ]; then
  [ -d "$BACKEND/vendor" ] && ok "Go vendor directory present." || printf '        would run: go mod download (backend)\n'
  [ -d "$FRONTEND/node_modules" ] && ok "node_modules present." || printf '        would run: npm ci (frontend)\n'
else
  say "downloading Go modules..."
  ( cd "$BACKEND" && go mod download )
  ok "Go modules cached."

  say "installing frontend packages from the lockfile..."
  ( cd "$FRONTEND" && npm ci --no-audit --no-fund )
  ok "frontend/node_modules ready."
fi

# ---------------------------------------------------------------------------
# 6. Database role, database, schema
# ---------------------------------------------------------------------------
if [ "$CHECK_ONLY" -eq 1 ]; then
  printf '        would ensure role %s and database %s, then apply migrations\n' "$DB_USER" "$DB_NAME"
else
  if [ "$DEPS_ONLY" -eq 1 ]; then
    ok "database step skipped (--deps-only)."
  elif pg_isready -h 127.0.0.1 -p 5432 -q 2>/dev/null; then
    say "ensuring role ${DB_USER} and database ${DB_NAME}..."
    # Idempotent: CREATE only when absent. Runs as the local postgres superuser,
    # which is `postgres` under sudo, or the service's own superuser on macOS/
    # Docker-managed clusters where a `postgres` OS user does not exist.
    psql_super() {
      if [ "$CHECK_ONLY" -eq 1 ]; then return 0; fi
      if [ "$(id -u)" -eq 0 ]; then
        su postgres -c "psql -v ON_ERROR_STOP=1 -q" && return 0
        psql -v ON_ERROR_STOP=1 -q -d postgres && return 0
        return 1
      fi
      $SUDO -u postgres psql -v ON_ERROR_STOP=1 -q && return 0
      psql -v ON_ERROR_STOP=1 -q -d postgres
    }
    if ! psql_super <<SQL
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${DB_USER}') THEN
    CREATE ROLE ${DB_USER} LOGIN PASSWORD '${DB_PASSWORD}';
  END IF;
END
\$\$;
SELECT 'CREATE DATABASE ${DB_NAME} OWNER ${DB_USER}'
 WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = '${DB_NAME}')\gexec
SQL
    then
      warn "could not create the role/database as a superuser; create them once by hand:"
      warn "  CREATE ROLE ${DB_USER} LOGIN PASSWORD '${DB_PASSWORD}';"
      warn "  CREATE DATABASE ${DB_NAME} OWNER ${DB_USER};"
    fi
    MIGRATE_ARGS=(-dir ../migrations)
    [ "$WANT_SEED" -eq 1 ] && MIGRATE_ARGS+=(-seed)
    say "applying ${#MIGRATE_ARGS[@]} migration arguments..."
    ( cd "$BACKEND" && DATABASE_URL="$DB_URL" APP_ENV=development go run ./cmd/migrate "${MIGRATE_ARGS[@]}" )
    ok "schema up to date."
  else
    warn "PostgreSQL is not running, so the schema was not applied."
    warn "Start it and re-run ./install_all.sh, or let ./launch_all.sh migrate with Docker."
  fi
fi

# ---------------------------------------------------------------------------
# 7. Optional: Chrome for scripts/ui-screenshots
# ---------------------------------------------------------------------------
if [ "$WITH_CHROME" -eq 1 ]; then
  if have google-chrome || have chromium || have chromium-browser; then
    ok "Chrome present."
  else
    say "installing Chrome for the screenshot harness..."
    case "$PKG" in
      apt)    pkg_install chromium ;;
      dnf)    pkg_install chromium ;;
      pacman) pkg_install chromium ;;
      zypper) pkg_install chromium ;;
      brew)   pkg_install --cask google-chrome ;;
      nix)    pkg_install nixpkgs#chromium ;;
    esac
  fi
fi

# ---------------------------------------------------------------------------
# Summary
# ---------------------------------------------------------------------------
printf '\n'
if [ "$CHECK_ONLY" -eq 1 ]; then
  ok "report complete; nothing was changed (re-run without --check to install)."
else
  ok "dependencies are installed."
fi
printf '  next: ./launch_all.sh            # API :8080, Vite :5173\n'
printf '        PWA=1 ./launch_all.sh      # production build with the service worker\n'
printf '        SEED=0 ./launch_all.sh     # without demo data\n'
if [ "$PKG" = "nix" ] && [ "$CHECK_ONLY" -ne 1 ]; then
  printf '\n  On NixOS the services are managed by configuration.nix, not by this script:\n'
  printf '    services.postgresql.enable = true;\n'
  printf '    services.redis.servers."".enable = true;\n'
  printf '  Then: sudo nixos-rebuild switch\n'
fi
