#!/usr/bin/env bash
set -euo pipefail

job="$1"
export OUT="$PWD/out"
export CI=true
steps="$PWD/run/steps"
helper="$PWD/ci/loop.ts"
device=$(jq -r '.device // "android"' run/run.json)
repeat=$(jq -r '.repeat // 1' run/run.json)
mapfile -t unit_files < <(jq -r '.unit[]?' run/run.json)
cd app

timed() {
  local name="$1" start=$SECONDS
  shift
  "$@" > "$OUT/$name.log" 2>&1 || { echo "$name failed after $((SECONDS - start)) s"; tail -n 60 "$OUT/$name.log"; return 1; }
  echo "$name: $((SECONDS - start)) s"
}

install() {
  if [ ! -d node_modules ]; then timed install npm ci --ignore-scripts --no-audit --no-fund; fi
}

start_supabase() {
  timed supabase npx supabase start -x vector,imgproxy,logflare,edge-runtime,studio,postgres-meta,mailpit
}

serve() {
  (npm run start > "$OUT/server.log" 2>&1 &)
  local _
  for _ in $(seq 1 60); do
    if curl -sf http://localhost:3000 > /dev/null; then return 0; fi
    sleep 1
  done
  echo "the server did not start"
  tail -n 40 "$OUT/server.log"
  return 1
}

run_steps() {
  local keys
  start_supabase
  keys=$(npx supabase status --output json)
  export NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321
  export SERVER_SECRET_KEYS='{"active":"k1","keys":{"k1":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"}}'
  NEXT_PUBLIC_SUPABASE_ANON_KEY=$(jq -r .ANON_KEY <<<"$keys")
  SUPABASE_SERVICE_ROLE_KEY=$(jq -r .SERVICE_ROLE_KEY <<<"$keys")
  SUPABASE_JWT_SECRET=$(jq -r .JWT_SECRET <<<"$keys")
  export NEXT_PUBLIC_SUPABASE_ANON_KEY SUPABASE_SERVICE_ROLE_KEY SUPABASE_JWT_SECRET
  export E2E_BASE_URL=http://localhost:3000
  timed build npm run build || { echo "the build failed" > "$OUT/broken"; return 1; }
  serve

  cp "$helper" e2e/loop.ts
  mkdir -p e2e/synthetic/loop
  cp "$steps"/*.spec.ts e2e/synthetic/loop/
  local project=synthetic-android
  if [ "$device" = iphone ]; then
    project=synthetic-ios
    timed webkit npx playwright install-deps webkit
  fi
  npx playwright install chromium webkit > "$OUT/browsers.log" 2>&1
  local code=0
  PLAYWRIGHT_JSON_OUTPUT_NAME="$OUT/report.json" npx playwright test e2e/synthetic/loop --project="$project" \
    --retries=0 --repeat-each="$repeat" --reporter=list,json --output="$OUT/failures" > "$OUT/steps.log" 2>&1 || code=$?
  cat "$OUT/steps.log"
  echo "$code" > "$OUT/exit"
  [ -s "$OUT/report.json" ]
}

install
case "$job" in
  before | after) run_steps ;;
  types) npx tsc --noEmit 2>&1 | tee "$OUT/types.log" ;;
  lint) npm run lint 2>&1 | tee "$OUT/lint.log" ;;
  unit) npx vitest run "${unit_files[@]}" 2>&1 | tee "$OUT/unit.log" ;;
  *) echo "unknown job $job" && exit 2 ;;
esac
