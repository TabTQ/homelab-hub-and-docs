#!/usr/bin/env bash
# Builds the deploy images and starts them with throwaway settings, the way the compose files run them in production
# (read-only root, dropped capabilities, secrets as files), then waits for every healthcheck. Nothing here touches the Pi,
# Proxmox, Cloudflare or GitHub: the secrets are dummies and cloudflared is not started.
# Needs Docker with Compose v2 and, for the hub images, a prior scripts/build-all.sh (they package its jars).
#   scripts/smoke-images.sh          hub and Docs stacks
#   scripts/smoke-images.sh hub      only deploy/docker-compose.yml
#   scripts/smoke-images.sh docs     only deploy/docs/docker-compose.yml
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
WHICH="${1:-all}"
W="$ROOT/.scratch/smoke"
PASS='smoke-test-pass'
# Bind-mounted data dirs must be writable by the image users (hub 10001, docs 10003): sudo where it is needed and allowed.
SUDO=""; [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null && SUDO="sudo -n"

HUB=(docker compose -p smoke-hub -f deploy/docker-compose.yml --env-file "$W/hub.env")
DOCS=(docker compose -p smoke-docs -f deploy/docs/docker-compose.yml --env-file "$W/docs.env")
cleanup() {
  CODE=$?
  if [ $CODE -ne 0 ]; then
    echo "==> smoke test failed; container logs follow"
    [ -f "$W/hub.env" ] && "${HUB[@]}" logs --no-color --tail 80 2>/dev/null || true
    [ -f "$W/docs.env" ] && "${DOCS[@]}" logs --no-color --tail 80 2>/dev/null || true
  fi
  [ -f "$W/hub.env" ] && "${HUB[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
  [ -f "$W/docs.env" ] && "${DOCS[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
  exit $CODE
}
trap cleanup EXIT

$SUDO rm -rf "$W" 2>/dev/null || rm -rf "$W"
mkdir -p "$W"

if [ "$WHICH" != docs ]; then
  echo "==> hub: build deploy/Dockerfile.internal and start hub-internal"
  mkdir -p "$W/hub-data/hub" "$W/hub-secrets"
  printf 'dummy@pve!smoke=00000000-0000-0000-0000-000000000000\n' > "$W/hub-secrets/proxmox_api_token"
  chmod 644 "$W/hub-secrets/proxmox_api_token"
  $SUDO chown -R 10001 "$W/hub-data/hub" 2>/dev/null || chmod 777 "$W/hub-data/hub"
  hub_env() {
    # The hash has $ signs: compose reads them literally from an env file only when they are doubled.
    cat > "$W/hub.env" <<ENV
HUB_DATA=$W/hub-data
HUB_SECRETS_DIR=$W/hub-secrets
HUB_PORT=3010
HUB_PASSWORD_HASH=${1//\$/\$\$}
PROXMOX_API_URL=https://192.0.2.10:8006/api2/json
PROXMOX_TLS_MODE=system
ENV
  }
  hub_env placeholder   # compose needs a value to build; the real hash comes from the built image
  "${HUB[@]}" build
  IMG=$("${HUB[@]}" config --images | head -1)
  hub_env "$(printf '%s\n' "$PASS" | docker run --rm -i --entrypoint java "$IMG" -jar /app/hub-internal.jar hash-password)"
  "${HUB[@]}" up -d --wait --wait-timeout 180
  curl -fsS -m 5 http://127.0.0.1:3010/actuator/health && echo
  curl -fsS -m 5 -o /dev/null -w 'dashboard page: HTTP %{http_code}\n' http://127.0.0.1:3010/
  if [ -f deploy/Dockerfile.public ]; then
    echo "==> hub: build deploy/Dockerfile.public"
    docker build -q -f deploy/Dockerfile.public -t smoke-hub-public:local . >/dev/null && echo "deploy/Dockerfile.public: built"
  fi
  "${HUB[@]}" down -v >/dev/null
fi

if [ "$WHICH" != hub ]; then
  echo "==> docs: build deploy/docs/Dockerfile and start docs-internal, docs-public and hub-public (not cloudflared)"
  mkdir -p "$W/docs-data/internal" "$W/docs-secrets"
  for s in tunnel_token docs_cf_api_token docs_gh_token; do : > "$W/docs-secrets/$s"; chmod 644 "$W/docs-secrets/$s"; done
  $SUDO chown -R 10003 "$W/docs-data/internal" 2>/dev/null || chmod 777 "$W/docs-data/internal"
  docs_env() {
    cat > "$W/docs.env" <<ENV
DOCS_DATA=$W/docs-data
DOCS_SECRETS_DIR=$W/docs-secrets
DOCS_PASSWORD_HASH=${1//\$/\$\$}
ENV
  }
  docs_env placeholder
  "${DOCS[@]}" build docs-internal docs-public hub-public
  IMG=$("${DOCS[@]}" config --images docs-internal | head -1)
  docs_env "$(printf '%s\n' "$PASS" | docker run --rm -i --entrypoint java "$IMG" -jar /app/docs-internal.jar hash-password)"
  "${DOCS[@]}" up -d --wait --wait-timeout 240 docs-internal docs-public hub-public
  "${DOCS[@]}" ps --format 'table {{.Service}}\t{{.Status}}'
  "${DOCS[@]}" down -v >/dev/null
fi
echo "==> images built and every healthcheck passed"
