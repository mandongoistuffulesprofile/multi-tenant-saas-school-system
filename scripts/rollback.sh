#!/usr/bin/env bash
# Deploy the previous image tag. No rebuild, no migrations, no data changes.
#
#   ./scripts/rollback.sh              # previous successful version
#   ./scripts/rollback.sh --to v1.2.0  # an explicit earlier tag
#   ./scripts/rollback.sh --yes        # no confirmation prompt (CI)
#
# Reads infrastructure/docker/.deployed_version (current) and
# .deployed_version.prev (written by scripts/deploy.sh on every success), so a
# rollback never has to rebuild the image it goes back to: that tag is still
# present on the host because deploy.sh recorded it after a health-gated run.
set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DOCKER_DIR="$ROOT/infrastructure/docker"
ENV_FILE="${ENV_FILE:-$DOCKER_DIR/.env.prod}"
STATE_FILE="$DOCKER_DIR/.deployed_version"
PREV_FILE="$DOCKER_DIR/.deployed_version.prev"

TARGET=""
ASSUME_YES=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --to) TARGET="${2:-}"; shift 2 ;;
    --yes|-y) ASSUME_YES=1; shift ;;
    -h|--help) awk 'NR>1 && /^#/ { sub(/^# ?/, ""); print; next } NR>1 { exit }' "$0"; exit 0 ;;
    *) printf 'rollback: unknown option %s\n' "$1" >&2; exit 2 ;;
  esac
done

say()  { printf '[start] %s\n' "$*"; }
ok()   { printf '[ ok  ] %s\n' "$*"; }
warn() { printf '[warn ] %s\n' "$*"; }
die()  { printf '[fail ] %s\n' "$*" >&2; exit "${2:-1}"; }

[ -f "$ENV_FILE" ] || die "missing $ENV_FILE" 2
[ -f "$STATE_FILE" ] || die "no deployment recorded at $STATE_FILE; nothing to roll back from" 2

CURRENT="$(tr -d '[:space:]' < "$STATE_FILE")"
[ -n "$CURRENT" ] || die "empty $STATE_FILE" 2
if [ -z "$TARGET" ]; then
  [ -f "$PREV_FILE" ] || die "no previous version recorded ($PREV_FILE); pass --to <tag> explicitly" 2
  TARGET="$(tr -d '[:space:]' < "$PREV_FILE")"
fi
[ -n "$TARGET" ] || die "could not determine a target version" 2
[ "$TARGET" != "$CURRENT" ] || die "current and target are both $TARGET; nothing to do" 0

command -v docker >/dev/null 2>&1 || die "docker is not installed on this host" 2
COMPOSE=(docker compose -f "$DOCKER_DIR/docker-compose.prod.yml" --env-file "$ENV_FILE")

# The point of a rollback is that the artefact still exists. If it does not,
# rolling forward with a fix is the honest option.
if ! APP_VERSION="$TARGET" docker image inspect "skulapp-api:$TARGET" >/dev/null 2>&1; then
  die "image skulapp-api:$TARGET is not on this host, so it cannot be rolled back to
       without rebuilding. Roll forward with a fix instead, e.g.
         APP_VERSION=<new> DOMAIN=<domain> ./scripts/deploy.sh" 3
fi

DOMAIN="$(sed -n 's/^DOMAIN=//p' "$ENV_FILE" | tail -1)"
[ -n "$DOMAIN" ] || die "DOMAIN is not set in $ENV_FILE" 2

printf '\n  current : %s\n  rollback: %s\n  env     : %s\n\n' "$CURRENT" "$TARGET" "$ENV_FILE"
if [ "$ASSUME_YES" -ne 1 ]; then
  if [ ! -t 0 ]; then
    die "no TTY; re-run with --yes to confirm the rollback" 2
  fi
  printf 'Deploy %s over %s now? [y/N] ' "$TARGET" "$CURRENT"
  read -r reply
  case "$reply" in y|Y|yes|YES) ;; *) warn "cancelled; nothing was changed"; exit 1 ;; esac
fi

say "starting $TARGET (no build, no migrations)"
APP_VERSION="$TARGET" "${COMPOSE[@]}" up -d --remove-orphans --no-build

say "health gate on https://$DOMAIN/health/ready (same gate as a forward deploy)"
healthy=0
for _ in $(seq 1 30); do
  if curl -fsS --max-time 5 "https://$DOMAIN/health/ready" >/dev/null 2>&1; then
    healthy=1
    break
  fi
  sleep 2
done
if [ "$healthy" -ne 1 ]; then
  "${COMPOSE[@]}" logs --tail=100 api >&2 || true
  die "rollback health gate failed for $TARGET. The stack is running $TARGET; the
       previous container state was: $CURRENT. Inspect before retrying." 4
fi

# Only after the gate passes: the former current becomes the rollback target.
printf '%s\n' "$CURRENT" > "$PREV_FILE"
printf '%s\n' "$TARGET"  > "$STATE_FILE"
ok "rolled back $CURRENT -> $TARGET; /health/ready is green"
printf '  record   : %s\n  previous : %s\n\n' "$TARGET" "$CURRENT"
