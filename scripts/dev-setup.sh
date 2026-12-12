#!/usr/bin/env bash
# One-command local development setup for Dividimos.
# Detects Docker → runs local Supabase. No Docker → uses remote project.
#
# Usage:
#   ./scripts/dev-setup.sh                  # auto-detect mode
#   ./scripts/dev-setup.sh --local          # force local Supabase (needs Docker)
#   ./scripts/dev-setup.sh --remote         # force remote (reads SUPABASE_PROJECT_REF)
#   ./scripts/dev-setup.sh --reset-server-secret-keys
#     mints a new SERVER_SECRET_KEYS; existing ciphertext becomes unreadable

set -euo pipefail
cd "$(dirname "$0")/.."

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

info()  { echo -e "${GREEN}[info]${NC}  $*"; }
warn()  { echo -e "${YELLOW}[warn]${NC}  $*" >&2; }
error() { echo -e "${RED}[error]${NC} $*" >&2; }

# -------------------------------------------------------------------
# Parse flags
# -------------------------------------------------------------------
MODE="auto"
RESET_SERVER_SECRET_KEYS=false
while [[ $# -gt 0 ]]; do
  case "$1" in
    --local)  MODE="local";  shift ;;
    --remote) MODE="remote"; shift ;;
    --reset-server-secret-keys) RESET_SERVER_SECRET_KEYS=true; shift ;;
    *)        error "Unknown flag: $1"; exit 1 ;;
  esac
done

# Ciphertext already in the database (Apple refresh tokens, push subscriptions)
# only opens with the keyset that sealed it: an existing keyset is reused, and a
# missing one is a hard stop unless --reset-server-secret-keys is passed.
SERVER_SECRET_KEYS_CHECK='
const kid = /^[a-z0-9_-]{1,16}$/;
let config;
try { config = JSON.parse(process.argv[1]); } catch { process.exit(1); }
const keys = config?.keys;
const ok =
  config !== null && typeof config === "object" && !Array.isArray(config) &&
  Object.keys(config).sort().join() === "active,keys" &&
  typeof config.active === "string" && kid.test(config.active) &&
  keys !== null && typeof keys === "object" && !Array.isArray(keys) &&
  Object.prototype.hasOwnProperty.call(keys, config.active) &&
  Object.entries(keys).every(([id, hex]) => kid.test(id) && typeof hex === "string" && /^[0-9a-f]{64}$/.test(hex));
process.exit(ok ? 0 : 1);
'

new_server_secret_keys() {
  local key
  key=$(openssl rand -hex 32) || return 1
  printf '{"active":"k1","keys":{"k1":"%s"}}' "$key"
}

read_existing_server_secret_keys() {
  [ -f .env.local ] || return 1
  local raw
  raw=$(grep -m1 '^SERVER_SECRET_KEYS=' .env.local | cut -d= -f2- | tr -d '\r') || return 1
  raw=${raw#\'}
  raw=${raw%\'}
  node -e "$SERVER_SECRET_KEYS_CHECK" "$raw" || return 1
  printf '%s' "$raw"
}

resolve_server_secret_keys() {
  if $RESET_SERVER_SECRET_KEYS; then
    warn "--reset-server-secret-keys: minting a new keyset. Existing Apple refresh"
    warn "tokens and push subscriptions in this database become unreadable."
    new_server_secret_keys
    return
  fi

  local existing
  if existing=$(read_existing_server_secret_keys); then
    printf '%s' "$existing"
    return 0
  fi

  if [ -f .env.local ]; then
    error "No usable SERVER_SECRET_KEYS in .env.local (a valid keyset is required)."
    error "Refusing to mint a new one: ciphertext sealed with the old keyset would"
    error "become unreadable. Restore the keyset, or run with --reset-server-secret-keys"
    error "to start over and accept the loss."
    return 1
  fi

  new_server_secret_keys
}

# -------------------------------------------------------------------
# Ensure npm dependencies are installed
# -------------------------------------------------------------------
if [ ! -d node_modules ]; then
  info "Installing npm dependencies..."
  npm install
fi

# -------------------------------------------------------------------
# Supabase CLI: the pinned one from devDependencies, and nothing else.
# A different version writes different migrations and starts a different
# stack than CI, which is how local green turns into CI red.
# -------------------------------------------------------------------
SUPABASE_CLI_VERSION=$(node -p "require('./package.json').devDependencies.supabase")
SUPABASE_BIN="./node_modules/.bin/supabase"

if [ ! -x "$SUPABASE_BIN" ]; then
  error "Pinned Supabase CLI not installed at $SUPABASE_BIN."
  error "Run: npm install"
  exit 1
fi

supabase() { "$SUPABASE_BIN" "$@"; }

ACTUAL_CLI_VERSION=$("$SUPABASE_BIN" --version 2>/dev/null | tr -d 'v \r\n')
if [ "$ACTUAL_CLI_VERSION" != "$SUPABASE_CLI_VERSION" ]; then
  error "Supabase CLI version mismatch: expected $SUPABASE_CLI_VERSION, found ${ACTUAL_CLI_VERSION:-none}."
  error "Run: npm install"
  exit 1
fi
info "Supabase CLI $SUPABASE_CLI_VERSION (pinned, matches CI)."

# -------------------------------------------------------------------
# Detect mode
# -------------------------------------------------------------------
HAS_DOCKER=false
if command -v docker &>/dev/null && docker info &>/dev/null 2>&1; then
  HAS_DOCKER=true
fi

if [ "$MODE" = "auto" ]; then
  if $HAS_DOCKER; then
    MODE="local"
  else
    MODE="remote"
  fi
fi

if [ "$MODE" = "local" ] && ! $HAS_DOCKER; then
  error "Docker is required for local Supabase but is not running."
  error "Either start Docker or use: ./scripts/dev-setup.sh --remote"
  exit 1
fi

# -------------------------------------------------------------------
# Local mode: supabase start
# -------------------------------------------------------------------
if [ "$MODE" = "local" ]; then
  info "Starting local Supabase (this may take a few minutes on first run)..."
  supabase start

  API_URL=$(supabase status --output json | python3 -c "import sys,json; d=json.load(sys.stdin); print(d.get('API_URL', d.get('api_url', '')))" 2>/dev/null || echo "http://localhost:54321")
  ANON_KEY=$(supabase status --output json | python3 -c "import sys,json; d=json.load(sys.stdin); print(d.get('ANON_KEY', d.get('anon_key', '')))" 2>/dev/null || echo "")
  SERVICE_ROLE_KEY=$(supabase status --output json | python3 -c "import sys,json; d=json.load(sys.stdin); print(d.get('SERVICE_ROLE_KEY', d.get('service_role_key', '')))" 2>/dev/null || echo "")

  if [ -z "$ANON_KEY" ]; then
    error "Could not read keys from supabase status. Check supabase start output."
    exit 1
  fi

  SERVER_KEYS=$(resolve_server_secret_keys)

  cat > .env.local <<EOF
NEXT_PUBLIC_SUPABASE_URL=${API_URL}
NEXT_PUBLIC_SUPABASE_ANON_KEY=${ANON_KEY}
SUPABASE_SERVICE_ROLE_KEY=${SERVICE_ROLE_KEY}
SERVER_SECRET_KEYS='${SERVER_KEYS}'
DEV_LOGIN_ENABLED=true
EOF

  info "Local Supabase is running. .env.local written."
  info "Run 'npm run dev' to start the app."

# -------------------------------------------------------------------
# Remote mode: use existing project credentials
# -------------------------------------------------------------------
elif [ "$MODE" = "remote" ]; then
  info "Setting up with remote Supabase project..."

  # Check if .env.local already has real Supabase values
  if [ -f .env.local ] && grep -q "NEXT_PUBLIC_SUPABASE_URL=" .env.local; then
    EXISTING_URL=$(grep "NEXT_PUBLIC_SUPABASE_URL=" .env.local | cut -d= -f2-)
    if [ "$EXISTING_URL" != "https://placeholder.supabase.co" ] && [ -n "$EXISTING_URL" ]; then
      if $RESET_SERVER_SECRET_KEYS; then
        error "--reset-server-secret-keys does not apply: .env.local already has Supabase credentials and is kept as it is. To mint a keyset, move .env.local aside and re-run."
        exit 1
      fi
      if ! read_existing_server_secret_keys > /dev/null; then
        error "No usable SERVER_SECRET_KEYS in .env.local (a valid keyset is required). Restore it and re-run."
        exit 1
      fi
      info ".env.local already has Supabase credentials. Skipping."
      info "Run 'npm run dev' to start the app."
      exit 0
    fi
  fi

  # Try environment variables first
  SB_URL="${SUPABASE_URL:-${NEXT_PUBLIC_SUPABASE_URL:-}}"
  SB_ANON="${SUPABASE_ANON_KEY:-${NEXT_PUBLIC_SUPABASE_ANON_KEY:-}}"
  SB_SERVICE="${SUPABASE_SERVICE_ROLE_KEY:-}"

  if [ -z "$SB_URL" ] || [ -z "$SB_ANON" ]; then
    warn "No Supabase credentials found in environment."
    warn ""
    warn "Set these env vars and re-run, or create .env.local manually:"
    warn "  SUPABASE_URL=https://your-project.supabase.co"
    warn "  SUPABASE_ANON_KEY=your-anon-key"
    warn "  SUPABASE_SERVICE_ROLE_KEY=your-service-role-key"
    warn ""
    warn "Writing placeholder .env.local (public pages only)..."

    SERVER_KEYS=$(resolve_server_secret_keys)

    cat > .env.local <<EOF
NEXT_PUBLIC_SUPABASE_URL=https://placeholder.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InBsYWNlaG9sZGVyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3MDAwMDAwMDAsImV4cCI6MjAwMDAwMDAwMH0.placeholder
SERVER_SECRET_KEYS='${SERVER_KEYS}'
DEV_LOGIN_ENABLED=true
EOF

    warn "Only public pages will work. Auth and app pages require real credentials."
    exit 0
  fi

  SERVER_KEYS=$(resolve_server_secret_keys)

  cat > .env.local <<EOF
NEXT_PUBLIC_SUPABASE_URL=${SB_URL}
NEXT_PUBLIC_SUPABASE_ANON_KEY=${SB_ANON}
SUPABASE_SERVICE_ROLE_KEY=${SB_SERVICE}
SERVER_SECRET_KEYS='${SERVER_KEYS}'
DEV_LOGIN_ENABLED=true
EOF

  info "Remote Supabase credentials written to .env.local"
  info "Run 'npm run dev' to start the app."
fi
