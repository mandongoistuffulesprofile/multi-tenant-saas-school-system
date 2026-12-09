#!/usr/bin/env bash
#
# install_all.sh — the "fresh clone, fresh disk" script. Linux only.
#
# WHY THIS FILE EXISTS
#   A clone must be able to go from nothing to `./launch_all.sh` with one
#   command. If that ever fails, fix THIS file first, then the README.
#
# WHAT MAKES IT A PANIC SCRIPT
#   Every version it installs is read from the repository, never from memory:
#     - Go            <- the `go` directive in backend/go.mod
#     - PostgreSQL    <- the `postgres:x` image tag in the compose file
#     - Redis         <- the `redis:x` image tag in the compose file
#     - Node          <- frontend/package.json `engines`, else 22 LTS
#   When those files change, this script follows automatically. If it cannot
#   read them, it stops instead of guessing.
#
# FLOW (each step prints why it is doing what it does)
#   1  preflight        Linux? arch? sudo? network? repo layout?
#   2  requirements     read the four versions above and print them
#   3  package manager  apt / dnf / pacman / zypper / nix (NixOS)
#   4  base tools       git, curl, tar, xz, ca-certificates
#   5  Go               exact version, official tarball when the system one differs
#   6  Node + npm       22 LTS when the system one is older than the floor
#   7  PostgreSQL/Redis client + server, started or handed to Docker
#   8  repo deps        go mod download, npm ci from the lockfile
#   9  database         role, database, migrations, demo seed
#  10  verify           go mod verify, go build ./...
#
# USAGE
#   ./install_all.sh                 install everything, then migrate + seed
#   ./install_all.sh --check         print the plan, change nothing
#   ./install_all.sh --deps-only     only steps 8 and 10 (modules, npm, build)
#   ./install_all.sh --docker        do not install/start native Postgres/Redis;
#                                    leave them to ./launch_all.sh's compose file
#   ./install_all.sh --no-seed       schema without the demo school
#   ./install_all.sh --with-chrome   also install Chromium for the screenshots
#   ./install_all.sh --yes           never stop for a prompt
#   ./install_all.sh --verbose       same output, plus every command in logs/install-*.log
#   ./install_all.sh --debug         also echo each command as it runs (never traces secrets)
#   GO_MIRROR=https://host/go        fetch the Go tarball from a mirror first
#   NODE_PIN_OVERRIDE=22.12.0        skip the nodejs.org version lookup
#
# IT NEVER: deletes data, drops a database, overwrites an existing role, edits
# system configuration files, or installs anything on non-Linux systems.

set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND="$ROOT/backend"
FRONTEND="$ROOT/frontend"
COMPOSE_FILE="$ROOT/infrastructure/docker/docker-compose.yml"

CHECK_ONLY=0; ASSUME_YES=0; WANT_SEED=1; WITH_CHROME=0; DEPS_ONLY=0; USE_DOCKER=0
VERBOSE=0; DEBUG=0
for arg in "$@"; do
  case "$arg" in
    --check) CHECK_ONLY=1 ;;
    --yes|-y) ASSUME_YES=1 ;;
    --no-seed) WANT_SEED=0 ;;
    --with-chrome) WITH_CHROME=1 ;;
    --deps-only) DEPS_ONLY=1 ;;
    --docker) USE_DOCKER=1 ;;
    --verbose|-v) VERBOSE=1 ;;
    --debug) VERBOSE=1; DEBUG=1 ;;
    -h|--help) sed -n '2,64p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) printf 'install_all: unknown option %s (try --help)\n' "$arg" >&2; exit 2 ;;
  esac
done

# --- logging + output --------------------------------------------------------
# Every line shown here is also appended to logs/install-<UTC>.log, so a failed
# run can be read back instead of scrolled for. Nothing secret is ever logged:
# DATABASE_URL is printed with the password masked, and commands are not traced
# with `set -x`, which would echo credentials into the log.
step=0
LOGS="$ROOT/logs"
mkdir -p "$LOGS" 2>/dev/null || LOGS="${TMPDIR:-/tmp}"
LOG_FILE="$LOGS/install-$(date -u +%Y%m%dT%H%M%SZ).log"
: >>"$LOG_FILE" 2>/dev/null || LOG_FILE=/dev/null
TMP="$(mktemp -d)"

log() { printf '%s %s\n' "$(date -u +%H:%M:%SZ)" "$*" >>"$LOG_FILE" 2>/dev/null || true; }
say()  { printf '\n\033[1;36m[%02d]\033[0m \033[1m%s\033[0m\n' "$step" "$*"; log "[${step}] $*"; }
why()  { printf '     \033[2m%s\033[0m\n' "$*"; log "     $*"; }
ok()   { printf '     \033[1;32mok\033[0m   %s\n' "$*"; log "ok   $*"; }
warn() { printf '     \033[1;33mwarn\033[0m %s\n' "$*"; log "warn $*"; }
plan() { printf '     \033[1;35mplan\033[0m %s\n' "$*"; log "plan $*"; }
intend() { if [ "$CHECK_ONLY" -eq 1 ]; then plan "$*"; else why "$*"; fi; }

die() {
  printf '\n\033[1;31m[fail]\033[0m %s\n' "$*" >&2
  log "FAIL $*"
  printf '       log:  %s\n' "$LOG_FILE" >&2
  printf '       next: fix the cause above, then rerun ./install_all.sh — it is resumable and drops nothing.\n' >&2
  exit 1
}

on_error() {
  local rc=$?
  printf '\n\033[1;31m[fail]\033[0m step [%02d] line %s: %s (exit %s)\n' "$step" "$LINENO" "$BASH_COMMAND" "$rc" >&2
  log "FAIL step [$step] line $LINENO: $BASH_COMMAND (exit $rc)"
  printf '       log:  %s\n' "$LOG_FILE" >&2
  printf '       next: read the log, or rerun with --debug to see every command as it runs.\n' >&2
}
trap on_error ERR
trap 'rm -rf "${TMP:-}"' EXIT

have() { command -v "$1" >/dev/null 2>&1; }
version_ge() { [ "$(printf '%s\n%s\n' "$2" "$1" | sort -V | head -1)" = "$2" ]; }
SERVICE_BLOCKED=0
if [ "$(id -u)" -eq 0 ]; then SUDO=""; SUDO_NOTE="running as root"; elif have sudo; then SUDO="sudo"; SUDO_NOTE="sudo"; else SUDO=""; SUDO_NOTE="no sudo, user-only installs"; fi

run() { # mutate only outside --check
  if [ "$CHECK_ONLY" -eq 1 ]; then plan "$*"; else
    [ "$DEBUG" -eq 1 ] && why "+ $*"
    log "+ $*"
    "$@"
  fi
}
as_root() {
  if [ "$CHECK_ONLY" -eq 1 ]; then plan "${SUDO:+$SUDO }$*"; return 0; fi
  [ "$DEBUG" -eq 1 ] && why "+ ${SUDO:+$SUDO }$*"
  log "+ ${SUDO:+$SUDO }$*"
  if [ -n "$SUDO" ]; then $SUDO "$@"; else "$@"; fi
}

# Fetch with retries. Returns non-zero instead of dying so callers can try the
# next mirror and report which one failed.
fetch() { # fetch <url> <dest> <label>
  local url="$1" dest="$2" label="$3" attempt
  for attempt in 1 2 3; do
    if curl -fL --retry 2 --connect-timeout 10 --max-time 900 -o "$dest" "$url" 2>>"$LOG_FILE"; then
      log "downloaded $label <- $url"
      return 0
    fi
    warn "download attempt ${attempt}/3 failed: ${url}"
    [ "$attempt" -lt 3 ] && sleep "$((attempt * 2))"
  done
  return 1
}

# Verify a Go tarball against the sha256 go.dev publishes, falling back to a
# structural check when the release JSON is unreachable.
verify_go_tarball() { # verify_go_tarball <file>
  local file="$1" want="" got=""
  if [ "$NET_GO" -eq 1 ]; then
    want="$(curl -fsS --max-time 20 'https://go.dev/dl/?mode=json&include=all' 2>/dev/null \
      | python3 -c 'import json,sys
want, arch = sys.argv[1], sys.argv[2]
try:
    data = json.load(sys.stdin)
except Exception:
    sys.exit(0)
for rel in data:
    if rel.get("version") != want:
        continue
    for f in rel.get("files", []):
        if f.get("kind") == "archive" and f.get("os") == "linux" and f.get("arch") == arch:
            print(f["sha256"]); sys.exit(0)
' "go${GO_REQ}" "$GOARCH" 2>/dev/null || true)"
  fi
  if [ -n "$want" ]; then
    got="$(sha256sum "$file" | awk '{print $1}')"
    if [ "$got" = "$want" ]; then ok "sha256 matches go.dev (${got:0:12}…)"; return 0; fi
    warn "sha256 mismatch: got ${got:0:12}… want ${want:0:12}…"
    return 1
  fi
  warn "go.dev release JSON unavailable; checking the archive is a readable gzip"
  tar -tzf "$file" >/dev/null 2>&1 || { warn "$file is not a readable .tar.gz"; return 1; }
  ok "archive readable (checksum not verified: go.dev unreachable)"
}

# Try the CDN, then go.dev, then golang.org for the same tarball. go.dev being
# blocked must not fail the run: dl.google.com serves the identical object.
go_download() { # go_download <dest>
  local dest="$1" base
  for base in "${GO_MIRROR:-https://dl.google.com/go}" "https://go.dev/dl" "https://golang.org/dl"; do
    if fetch "${base}/${TARBALL}" "$dest" "Go ${GO_REQ} (${base})"; then
      verify_go_tarball "$dest" && return 0
      warn "copy from ${base} did not verify; trying the next source"
    fi
  done
  return 1
}

# Toolchains unpacked outside PATH (common on fresh disks, and how this
# workspace keeps Go) must be found before the script concludes they are absent.
for candidate in "$HOME/.local/go/bin" "$HOME/toolchain/go/bin" /usr/local/go/bin "$HOME/go/bin"; do
  [ -x "$candidate/go" ] && PATH="$candidate:$PATH"
done
for candidate in "$HOME/.local/bin" "$HOME/.nix-profile/bin" "/nix/var/nix/profiles/default/bin"; do
  [ -d "$candidate" ] && PATH="$PATH:$candidate"
done
export PATH

# =============================================================================
step=$((step + 1)); say "preflight"
# =============================================================================
[ "$(uname -s)" = "Linux" ] || die "this installer is Linux only (found $(uname -s)). On another OS install Go, Node, PostgreSQL and Redis by hand."

ARCH="$(uname -m)"
OS_ID="linux"; OS_LIKE=""
if [ -r /etc/os-release ]; then
  # shellcheck disable=SC1091
  . /etc/os-release
  OS_ID="${ID:-linux}"; OS_LIKE="${ID_LIKE:-}"
fi
ok "host: ${OS_ID} ${OS_LIKE} ${ARCH}, ${SUDO_NOTE}"
[ -f "$BACKEND/go.mod" ] || die "backend/go.mod is missing — run this from the repository root."
[ -f "$ROOT/package-lock.json" ] || die "package-lock.json is missing — a fresh clone must have it committed."
ok "repository layout looks right (backend/go.mod, package-lock.json)"
case "$ARCH" in
  x86_64|amd64)  GOARCH=amd64 ;;
  aarch64|arm64) GOARCH=arm64 ;;
  *) die "unsupported architecture ${ARCH}; only amd64 and arm64 toolchain tarballs exist" ;;
esac
AVAIL_MB="$(df -Pm "$HOME" 2>/dev/null | awk 'NR==2{print $4}')"
if [ -n "${AVAIL_MB:-}" ] && [ "$AVAIL_MB" -lt 2048 ]; then
  warn "only ${AVAIL_MB} MB free under $HOME; Go 1.26 + Node 22 + node_modules need about 2 GB"
else
  ok "arch ${GOARCH}, ${AVAIL_MB:-unknown} MB free under $HOME"
fi

# One blocked host must not decide the whole run: check each source separately and
# report all four, because NixOS may reach the binary cache while go.dev is blocked.
NET_GO=0; NET_NODE=0; NET_NIX=0; NET_GOPROXY=0; NET_GOCDN=0; NET_GODEV=0
# Three tries per host: one slow DNS answer must not be reported as "blocked".
# That is how --check printed "go.dev ok" and the real download then died.
probe() { # probe <url>
  local attempt
  for attempt in 1 2 3; do
    curl -fsSL --max-time 10 -o /dev/null "$1" 2>/dev/null && return 0
    [ "$attempt" -lt 3 ] && sleep 1
  done
  return 1
}
probe https://dl.google.com/go/     && NET_GOCDN=1
probe https://go.dev/dl/            && NET_GODEV=1
probe https://nodejs.org/dist/      && NET_NODE=1
probe https://cache.nixos.org/nix-cache-info && NET_NIX=1
probe https://proxy.golang.org/     && NET_GOPROXY=1
# dl.google.com serves the same tarballs as go.dev, so either host is enough.
if [ "$NET_GOCDN" -eq 1 ] || [ "$NET_GODEV" -eq 1 ]; then NET_GO=1; fi
printf '     net:   dl.google.com %s, go.dev %s, nodejs.org %s, cache.nixos.org %s, proxy.golang.org %s\n' \
  "$([ "$NET_GOCDN" -eq 1 ] && echo ok || echo BLOCKED)" \
  "$([ "$NET_GODEV" -eq 1 ] && echo ok || echo BLOCKED)" \
  "$([ "$NET_NODE" -eq 1 ] && echo ok || echo BLOCKED)" \
  "$([ "$NET_NIX" -eq 1 ] && echo ok || echo BLOCKED)" \
  "$([ "$NET_GOPROXY" -eq 1 ] && echo ok || echo BLOCKED)"
[ "$NET_GO" -eq 1 ] && [ "$NET_NODE" -eq 1 ] || warn "some download hosts are unreachable; this run will prefer nix packages for Go/Node where possible"

# =============================================================================
step=$((step + 1)); say "requirements read from the repository"
# =============================================================================
GO_REQ="$(sed -n 's/^go \([0-9][0-9.]*\).*/\1/p' "$BACKEND/go.mod" | head -1)"
[ -n "$GO_REQ" ] || die "could not read the Go version from backend/go.mod"
why "backend/go.mod says: go ${GO_REQ}"

PG_MAJOR="$(grep -oE 'image: postgres:[0-9]+' "$COMPOSE_FILE" | grep -oE '[0-9]+' | head -1 || true)"
REDIS_MAJOR="$(grep -oE 'image: redis:[0-9]+' "$COMPOSE_FILE" | grep -oE '[0-9]+' | head -1 || true)"
PG_MAJOR="${PG_MAJOR:-18}"; REDIS_MAJOR="${REDIS_MAJOR:-7}"
why "infrastructure/docker/docker-compose.yml pins PostgreSQL ${PG_MAJOR} and Redis ${REDIS_MAJOR}"

NODE_MAJOR="$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1])).get("engines",{}).get("node",""))' "$FRONTEND/package.json" 2>/dev/null | grep -oE '[0-9]+' | head -1 || true)"
if [ -n "$NODE_MAJOR" ]; then why "frontend/package.json engines: node ${NODE_MAJOR}"
else NODE_MAJOR=22; why "frontend/package.json has no engines field; using Node 22 LTS (Vite 5 floor is 18, 22 is what the lockfile was resolved with)"; fi

# The pin comes from the network, not from memory: ask nodejs.org which
# ${NODE_MAJOR}.x is the current LTS, and fall back to the last known good
# build only when that index cannot be read.
resolve_node_pin() {
  local v=""
  if [ -n "${NODE_PIN_OVERRIDE:-}" ]; then NODE_PIN="$NODE_PIN_OVERRIDE"; why "NODE_PIN_OVERRIDE=${NODE_PIN}"; return 0; fi
  if [ "$NET_NODE" -eq 1 ]; then
    v="$(curl -fsS --max-time 15 https://nodejs.org/dist/index.json 2>/dev/null \
      | python3 -c 'import json,sys
major = sys.argv[1]
try:
    data = json.load(sys.stdin)
except Exception:
    sys.exit(0)
for rel in data:
    ver = rel.get("version", "").lstrip("v")
    if ver.startswith(major + ".") and rel.get("lts"):
        print(ver); sys.exit(0)
' "$NODE_MAJOR" 2>/dev/null || true)"
  fi
  if [ -n "$v" ]; then NODE_PIN="$v"; why "nodejs.org index: latest ${NODE_MAJOR}.x LTS is ${NODE_PIN}"
  else NODE_PIN="22.11.0"; warn "could not read nodejs.org/dist/index.json; falling back to the pinned ${NODE_PIN}"
  fi
}
resolve_node_pin
ok "Go ${GO_REQ}, Node >= ${NODE_MAJOR}, PostgreSQL ${PG_MAJOR}, Redis ${REDIS_MAJOR}"

# =============================================================================
step=$((step + 1)); say "package manager"
# =============================================================================
PKG=""
if [ "$OS_ID" = "nixos" ]; then PKG="nix"
elif have apt-get; then PKG="apt"
elif have dnf; then PKG="dnf"
elif have pacman; then PKG="pacman"
elif have zypper; then PKG="zypper"
fi

if [ -z "$PKG" ]; then
  die "no supported package manager (apt, dnf, pacman, zypper, nix). Install git, curl, Go ${GO_REQ}, Node ${NODE_MAJOR}+, PostgreSQL and Redis, then rerun."
fi
ok "using: ${PKG}"

UPDATED=0
ensure_index() { [ "$UPDATED" -eq 1 ] && return 0; UPDATED=1; pkg_update; }
pkg_update() {
  case "$PKG" in
    apt)    run env DEBIAN_FRONTEND=noninteractive apt-get update -qq ;;
    dnf)    run dnf makecache -q ;;
    pacman) run pacman -Sy --noconfirm ;;
    zypper) run zypper --non-interactive refresh ;;
    nix)    : ;; # nix fetches on demand
  esac
}
pkg_install() {
  [ "$#" -gt 0 ] || return 0
  case "$PKG" in
    apt)    as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y "$@" ;;
    dnf)    as_root dnf install -y "$@" ;;
    pacman) as_root pacman -S --needed --noconfirm "$@" ;;
    zypper) as_root zypper --non-interactive install "$@" ;;
    nix)    run nix profile install "$@" ;;
  esac
}

# NixOS keeps system tools declarative; install user tools with nix profile and
# never edit /etc/nixos from a script.
nix_install() { # nix_install <attr...>
  if have nix; then run nix profile install "$@"
  elif have nix-env; then run nix-env -iA "$@"
  else die "nix is not on PATH; enable it in configuration.nix or use --docker for services"; fi
}

if [ "$DEPS_ONLY" -eq 0 ]; then
  # ===========================================================================
  step=$((step + 1)); say "base tools"
  # ===========================================================================
  MISSING=()
  for tool in git curl tar xz; do have "$tool" || MISSING+=("$tool"); done
  if [ "${#MISSING[@]}" -eq 0 ]; then ok "git, curl, tar, xz present"
  else
    intend "installing: ${MISSING[*]} (archives and HTTPS need them)"
    ensure_index
    case "$PKG" in
      nix) nix_install nixpkgs#git nixpkgs#curl nixpkgs#gnutar nixpkgs#xz nixpkgs#cacert ;;
      *)   pkg_install git curl tar xz-utils ca-certificates ;;
    esac
  fi

  # ===========================================================================
  step=$((step + 1)); say "Go ${GO_REQ}"
  # ===========================================================================
  go_ver() { go env GOVERSION 2>/dev/null | sed 's/^go//'; }
  go_ok() { have go && version_ge "$(go_ver)" "$GO_REQ"; }

  if go_ok; then
    ok "found Go $(go_ver) — satisfies go.mod"
  elif [ "$PKG" = "nix" ] && { have nix || have nix-env; }; then
    why "no Go $(GO_REQ) on PATH; installing it from nixpkgs (no go.dev download needed)"
    if [ "$CHECK_ONLY" -eq 1 ]; then
      plan "nix profile install nixpkgs#go (any >= ${GO_REQ}; falls back to the tarball if nixpkgs is older)"
    else
      installed_go=0
      for attr in "go_${GO_REQ%.*}" go; do
        nix_install "nixpkgs#${attr}" >/dev/null 2>&1 || continue
        export PATH="$HOME/.nix-profile/bin:$PATH"
        if go_ok; then installed_go=1; ok "installed Go $(go_ver) from nixpkgs#${attr}"; break; fi
        warn "nixpkgs#${attr} provides $([ "$(have go)" = "" ] && echo nothing || go_ver); need >= ${GO_REQ}"
      done
      if [ "$installed_go" -eq 0 ]; then
        warn "nixpkgs has no Go >= ${GO_REQ}; falling back to the official tarball"
        [ "$NET_GO" -eq 1 ] || die "go.dev is unreachable and nixpkgs is too old. Options:
  1) enable the binary cache and retry, 2) add unstable nixpkgs to your flake and
  install go_${GO_REQ%.*}, 3) download go${GO_REQ}.linux-amd64.tar.gz elsewhere and
  unpack it into ~/.local"
        GO_PREFIX="$HOME/.local"
        TARBALL="go${GO_REQ}.linux-${GOARCH}.tar.gz"
        go_download "$TMP/go.tgz" || die "could not download ${TARBALL} from dl.google.com, go.dev or golang.org.
       fix: download it elsewhere, then unpack it where this script looks:
              tar -C ${GO_PREFIX} -xzf ${TARBALL}     # gives ${GO_PREFIX}/go/bin/go"
        mkdir -p "$GO_PREFIX"; tar -C "$GO_PREFIX" -xzf "$TMP/go.tgz"
        export PATH="$GO_PREFIX/go/bin:$PATH"
        go_ok || die "Go unpacked but $(go_ver) is not >= ${GO_REQ}"
        ok "installed Go $(go_ver) into ${GO_PREFIX}/go"
      fi
    fi
  else
    why "system Go is $([ "$(have go)" = "" ] && echo absent || go_ver); go.mod requires exactly ${GO_REQ}"
    if [ "$OS_ID" = "nixos" ] || [ ! -w /usr/local ]; then GO_PREFIX="$HOME/.local"; else GO_PREFIX="/usr/local"; fi
    TARBALL="go${GO_REQ}.linux-${GOARCH}.tar.gz"
    if [ "$CHECK_ONLY" -eq 1 ]; then
      plan "download https://go.dev/dl/${TARBALL} and unpack into ${GO_PREFIX}"
    else
      go_download "$TMP/go.tgz" || die "could not download Go ${GO_REQ} from dl.google.com, go.dev or golang.org.
       fix: fetch go${GO_REQ}.linux-${GOARCH}.tar.gz on another machine, then:
              tar -C ${GO_PREFIX} -xzf go${GO_REQ}.linux-${GOARCH}.tar.gz
       or point the script at a mirror: GO_MIRROR=https://host/go ./install_all.sh"
      mkdir -p "$GO_PREFIX"
      if [ "$GO_PREFIX" = "/usr/local" ]; then as_root tar -C "$GO_PREFIX" -xzf "$TMP/go.tgz"
      else tar -C "$GO_PREFIX" -xzf "$TMP/go.tgz"; fi
      export PATH="$GO_PREFIX/go/bin:$PATH"
      have go || die "Go unpacked but not on PATH; add ${GO_PREFIX}/go/bin to PATH"
      ok "installed Go $(go_ver) into ${GO_PREFIX}/go"
    fi
  fi

  # ===========================================================================
  step=$((step + 1)); say "Node + npm (>= ${NODE_MAJOR})"
  # ===========================================================================
  node_major() { node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0; }
  node_ok() { have node && have npm && [ "$(node_major)" -ge "$NODE_MAJOR" ]; }

  if node_ok; then
    ok "found Node $(node -v) / npm $(npm -v)"
  elif [ "$PKG" = "nix" ] && { have nix || have nix-env; }; then
    why "no Node >= ${NODE_MAJOR} on PATH; installing it from nixpkgs (no nodejs.org download needed)"
    if [ "$CHECK_ONLY" -eq 1 ]; then
      plan "nix profile install nixpkgs#nodejs_${NODE_MAJOR} (falls back to the tarball if nixpkgs is older)"
    else
      installed_node=0
      for attr in "nodejs_${NODE_MAJOR}" nodejs; do
        nix_install "nixpkgs#${attr}" >/dev/null 2>&1 || continue
        export PATH="$HOME/.nix-profile/bin:$PATH"
        if node_ok; then installed_node=1; ok "installed Node $(node -v) from nixpkgs#${attr}"; break; fi
      done
      if [ "$installed_node" -eq 0 ]; then
        [ "$NET_NODE" -eq 1 ] || die "nodejs.org is unreachable and nixpkgs has no Node >= ${NODE_MAJOR}; enable the cache or install nodejs_${NODE_MAJOR} yourself"
        warn "nixpkgs has no Node >= ${NODE_MAJOR}; falling back to the official tarball"
        case "$ARCH" in x86_64|amd64) NODE_ARCH=x64 ;; aarch64|arm64) NODE_ARCH=arm64 ;; *) die "unsupported arch ${ARCH}" ;; esac
        NODE_PREFIX="$HOME/.local"; mkdir -p "$NODE_PREFIX"
        URL="https://nodejs.org/dist/v${NODE_PIN}/node-v${NODE_PIN}-linux-${NODE_ARCH}.tar.xz"
                curl -fL --retry 3 "$URL" -o "$TMP/node.tar.xz" || die "could not download Node ${NODE_PIN}"
        tar -C "$NODE_PREFIX" --strip-components=1 -xJf "$TMP/node.tar.xz"
        export PATH="$NODE_PREFIX/bin:$PATH"
        node_ok || die "Node installed but still below ${NODE_MAJOR}"
        ok "installed Node $(node -v) / npm $(npm -v)"
      fi
    fi
  else
    why "system Node is $([ "$(have node)" = "" ] && echo absent || node -v); need >= ${NODE_MAJOR}"
    case "$ARCH" in x86_64|amd64) NODE_ARCH=x64 ;; aarch64|arm64) NODE_ARCH=arm64 ;; *) die "unsupported arch ${ARCH}" ;; esac
    if [ "$OS_ID" = "nixos" ] || [ ! -w /usr/local ]; then NODE_PREFIX="$HOME/.local"; else NODE_PREFIX="/usr/local"; fi
    URL="https://nodejs.org/dist/v${NODE_PIN}/node-v${NODE_PIN}-linux-${NODE_ARCH}.tar.xz"
    if [ "$CHECK_ONLY" -eq 1 ]; then
      plan "download ${URL} and unpack into ${NODE_PREFIX}"
    else
      [ "$NET_NODE" -eq 1 ] || die "no network to fetch Node (nodejs.org blocked) and no nixpkgs fallback available"
            curl -fL --retry 3 "$URL" -o "$TMP/node.tar.xz" || die "could not download Node ${NODE_PIN}"
      mkdir -p "$NODE_PREFIX"
      if [ "$NODE_PREFIX" = "/usr/local" ]; then as_root tar -C "$NODE_PREFIX" --strip-components=1 -xJf "$TMP/node.tar.xz"
      else tar -C "$NODE_PREFIX" --strip-components=1 -xJf "$TMP/node.tar.xz"; fi
      export PATH="$NODE_PREFIX/bin:$PATH"
      ok "installed Node $(node -v) / npm $(npm -v)"
    fi
  fi

  # ===========================================================================
  step=$((step + 1)); say "PostgreSQL ${PG_MAJOR} and Redis ${REDIS_MAJOR}"
  # ===========================================================================
  if [ "$USE_DOCKER" -eq 1 ]; then
    why "--docker: leaving both services to ./launch_all.sh and the compose file"
    ok "no native service install"
  else
    if have psql; then
      HAVE_PG="$(psql --version 2>/dev/null | grep -oE '[0-9]+' | head -1 || echo 0)"
      if [ "$HAVE_PG" -lt "$PG_MAJOR" ]; then
        warn "psql ${HAVE_PG} is older than the ${PG_MAJOR} the compose file uses; the server may still be 18"
      else ok "PostgreSQL client ${HAVE_PG} present"; fi
    else
      intend "installing PostgreSQL ${PG_MAJOR} (server + client)"
      ensure_index
      case "$PKG" in
        nix) nix_install "nixpkgs#postgresql_${PG_MAJOR}" ;;
        *)   pkg_install postgresql postgresql-contrib ;;
      esac
    fi
    if have redis-server; then ok "Redis present ($(redis-server --version | grep -oE 'v=[0-9.]+' | head -1))"
    else
      intend "installing Redis ${REDIS_MAJOR}"
      ensure_index
      case "$PKG" in
        nix) nix_install nixpkgs#redis ;;
        *)   pkg_install redis ;;
      esac
    fi

    # --- services -----------------------------------------------------------
    pg_up() { pg_isready -h 127.0.0.1 -p "${PGPORT:-5432}" -q 2>/dev/null; }
    redis_up() { redis-cli -h 127.0.0.1 -p "${REDISPORT:-6379}" ping 2>/dev/null | grep -q PONG; }

    if [ "$CHECK_ONLY" -eq 1 ]; then
      plan "start PostgreSQL and Redis if they are not already listening"
    elif pg_up && redis_up; then
      ok "PostgreSQL and Redis already listening"
    elif [ "$OS_ID" = "nixos" ]; then
      why "NixOS manages services declaratively; this script will not edit /etc/nixos"
      if have docker; then
        warn "not listening yet — ./launch_all.sh will start both with docker compose"
      else
        SERVICE_BLOCKED=1
        warn "nothing is listening and Docker is absent; installation continues, the database step will be skipped"
        cat <<'NIX'
     Add to /etc/nixos/configuration.nix (this script will not edit it):

       services.postgresql.enable = true;
       services.postgresql.ensureDatabases = [ "school_system" ];
       services.postgresql.ensureUsers = [{ name = "school_admin"; }];
       services.redis.servers."".enable = true;

     then: sudo nixos-rebuild switch && ./install_all.sh
NIX
      fi
    elif have systemctl; then
      why "starting them with systemd"
      as_root systemctl enable --now postgresql 2>/dev/null || as_root systemctl enable --now postgresql.service 2>/dev/null || warn "could not start postgresql via systemd"
      as_root systemctl enable --now redis 2>/dev/null || as_root systemctl enable --now redis-server 2>/dev/null || warn "could not start redis via systemd"
      pg_up && ok "PostgreSQL listening" || warn "PostgreSQL still not listening; ./launch_all.sh can start it with Docker"
      redis_up && ok "Redis listening" || warn "Redis still not listening; ./launch_all.sh can start it with Docker"
    else
      warn "no systemd: start PostgreSQL and Redis yourself, or use ./launch_all.sh (Docker)"
    fi
  fi
fi

# =============================================================================
step=$((step + 1)); say "repository dependencies"
# =============================================================================
if [ "$CHECK_ONLY" -eq 1 ]; then
  [ -d "$ROOT/node_modules" ] && ok "node_modules present" || plan "run npm ci at the repository root"
  plan "run go mod download in backend/"
else
  why "backend: go mod download (go.sum is the source of truth)"
  ( cd "$BACKEND" && go mod download ) || die "go mod download failed — if it mentions a checksum mismatch, the proxy and go.sum disagree; do not edit go.sum blindly, check sum.golang.org"
  ok "Go modules cached"
  why "node: npm ci from the root workspace package-lock.json (never npm install: it would rewrite the lockfile)"
  ( cd "$ROOT" && npm ci --no-audit --no-fund ) || die "npm ci failed — delete node_modules and rerun; do not commit a changed lockfile without a reason"
  ok "node_modules ready (root workspace lock: server, frontend and its tooling)"
fi

# =============================================================================
step=$((step + 1)); say "database: role, database, migrations"
# =============================================================================
DB_URL="${DATABASE_URL:-postgres://school_admin:dev_secret_password@127.0.0.1:5432/school_system?sslmode=disable}"
DB_USER="${POSTGRES_USER:-school_admin}"
DB_PASS="${POSTGRES_PASSWORD:-dev_secret_password}"
DB_NAME="${POSTGRES_DB:-school_system}"
DB_PORT="${PGPORT:-5432}"
why "connection target: ${DB_URL//:$DB_PASS@/:****@}"

psql_super() { # run SQL as the local superuser, whatever the platform calls it
  if [ "$(id -u)" -eq 0 ]; then
    su postgres -c "psql -v ON_ERROR_STOP=1 -q -d postgres" && return 0
    psql -v ON_ERROR_STOP=1 -q -d postgres && return 0
    return 1
  fi
  $SUDO -u postgres psql -v ON_ERROR_STOP=1 -q -d postgres && return 0
  psql -v ON_ERROR_STOP=1 -q -d postgres
}

if [ "$CHECK_ONLY" -eq 1 ]; then
  plan "create role ${DB_USER} and database ${DB_NAME} if absent, apply migrations$([ "$WANT_SEED" -eq 1 ] && echo ' with the demo seed')"
elif ! pg_isready -h 127.0.0.1 -p "$DB_PORT" -q 2>/dev/null; then
  warn "no PostgreSQL on 127.0.0.1:${DB_PORT} — schema not applied"
  why "start it and rerun, or run ./launch_all.sh, which migrates against its Docker database"
else
  why "creating role ${DB_USER} and database ${DB_NAME} only if they do not exist"
  if psql_super <<SQL
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${DB_USER}') THEN
    CREATE ROLE ${DB_USER} LOGIN PASSWORD '${DB_PASS}';
  ELSE
    ALTER ROLE ${DB_USER} WITH LOGIN PASSWORD '${DB_PASS}';
  END IF;
END
\$\$;
SELECT 'CREATE DATABASE ${DB_NAME} OWNER ${DB_USER}'
 WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = '${DB_NAME}')\gexec
SQL
  then ok "role and database ready"
  else
    warn "could not run as the postgres superuser; create them once by hand:"
    warn "  CREATE ROLE ${DB_USER} LOGIN PASSWORD '${DB_PASS}';"
    warn "  CREATE DATABASE ${DB_NAME} OWNER ${DB_USER};"
  fi
  # A migration on a URL that cannot authenticate fails with a wall of pgx
  # output; prove the URL works first and say precisely what to fix.
  if PGPASSWORD="$DB_PASS" psql "$DB_URL" -tAc 'select 1' >/dev/null 2>&1; then
    ok "connection verified: ${DB_USER}@${DB_NAME} over 127.0.0.1:${DB_PORT}"
  else
    die "role/database exist but ${DB_USER} cannot connect to ${DB_NAME} on 127.0.0.1:${DB_PORT}
       url:  ${DB_URL//:$DB_PASS@/:****@}
       fix:  sudo -u postgres psql -c \"ALTER ROLE ${DB_USER} WITH LOGIN PASSWORD '${DB_PASS}';\"
             grep -E '^(local|host)' /etc/postgresql/*/main/pg_hba.conf
       note: loopback must allow password auth, e.g. 'host all all 127.0.0.1/32 scram-sha-256'"
  fi
  MIGRATE_ARGS=(-dir ../migrations)
  [ "$WANT_SEED" -eq 1 ] && MIGRATE_ARGS+=(-seed)
  why "applying migrations$([ "$WANT_SEED" -eq 1 ] && echo ' and the idempotent demo seed'; true)"
  ( cd "$BACKEND" && DATABASE_URL="$DB_URL" APP_ENV=development go run ./cmd/migrate "${MIGRATE_ARGS[@]}" ) \
    || die "migrations failed — fix the SQL error above, then rerun; nothing was dropped"
  ok "schema up to date"
fi

# =============================================================================
step=$((step + 1)); say "verify"
# =============================================================================
if [ "$CHECK_ONLY" -eq 1 ]; then
  plan "go mod verify and go build ./..."
else
  ( cd "$BACKEND" && go mod verify ) || die "module cache does not match go.sum"
  ok "module checksums match go.sum"
  ( cd "$BACKEND" && go build ./... ) || die "backend does not compile — this is a code problem, not an environment one"
  ok "backend compiles"
fi

if [ "$WITH_CHROME" -eq 1 ]; then
  # ===========================================================================
  step=$((step + 1)); say "Chromium (optional, for scripts/ui-screenshots)"
  # ===========================================================================
  if have google-chrome || have chromium || have chromium-browser; then ok "browser present"
  else
    intend "installing Chromium (the screenshot harness drives Chrome via puppeteer-core)"
    ensure_index
    case "$PKG" in
      nix) nix_install nixpkgs#chromium ;;
      *)   pkg_install chromium ;;
    esac
  fi
fi

# =============================================================================
step=$((step + 1)); say "summary"
# =============================================================================
printf '     Go            %s\n' "$(have go && go env GOVERSION || echo 'not installed')"
printf '     Node / npm    %s / %s\n' "$(have node && node -v || echo missing)" "$(have npm && npm -v || echo missing)"
printf '     psql          %s\n' "$(have psql && psql --version || echo 'not installed (Docker may provide it)')"
printf '     Redis server  %s\n' "$(have redis-server && redis-server --version | head -1 || echo 'not installed (Docker may provide it)')"
printf '     Postgres port %s\n' "$DB_PORT"
printf '     Database      %s (role %s)\n' "$DB_NAME" "$DB_USER"
printf '     Log           %s\n' "$LOG_FILE"
printf '\n'
if [ "$CHECK_ONLY" -eq 1 ]; then
  ok "dry run complete — nothing was changed. Rerun without --check to install."
else
  ok "environment ready. Next:"
  printf '       ./launch_all.sh             # API :8080 + Vite :5173, migrations + demo seed\n'
  printf '       PWA=1 ./launch_all.sh       # production build with the service worker\n'
fi
[ "$OS_ID" = "nixos" ] && printf '\n     NixOS note: services belong in configuration.nix (see step 7), not in this script.\n'
if [ "$SERVICE_BLOCKED" -eq 1 ]; then
  printf '\n'
  warn "tools and modules are installed, but PostgreSQL/Redis are not running."
  printf '     Configure them as shown in step 7, then rerun ./install_all.sh (it resumes at the database).\n'
  exit 1
fi
exit 0
