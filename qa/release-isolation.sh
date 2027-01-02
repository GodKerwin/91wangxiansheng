#!/bin/bash
# Release gate: dual-instance home/wxq/chat isolation (local only, no push).
# Instance A (8820): LOCAL_DEV=1 chat-compatible. Instance B (8821): no
# LOCAL_DEV, Host-header routing like production (home/wxq/chat domains).
set -uo pipefail
cd "$(dirname "$0")/.."
export WRANGLER_SEND_METRICS=false
TMP=$(mktemp -d); PIDS=()
cleanup(){ for p in "${PIDS[@]:-}"; do kill -- "-$p" 2>/dev/null || true; done; rm -rf "$TMP"; }
trap cleanup EXIT
cat > "$TMP/loopback.cjs" <<'JS'
const os=require('node:os'),orig=os.networkInterfaces;
os.networkInterfaces=()=>{try{return orig()}catch{return {lo:[{address:'127.0.0.1',netmask:'255.0.0.0',family:'IPv4',mac:'00:00:00:00:00:00',internal:true,cidr:'127.0.0.1/8'}]}}};
JS
export NODE_OPTIONS="${NODE_OPTIONS:-} --require=$TMP/loopback.cjs"
start(){ # port persist extra-vars...
  local port=$1 name=$2; shift 2
  setsid npx -y wrangler@4.177.0 dev --config qa/wrangler.local.toml --local \
    --ip 127.0.0.1 --port "$port" --persist-to "$TMP/$name" \
    --var ADMIN_TOKEN:qa-local-only --var MUSIC_TOKEN:qa-local-only "$@" \
    >"$TMP/$name.log" 2>&1 &
  PIDS+=($!)
  for i in $(seq 1 60); do
    if curl -fsS --max-time 1 "http://127.0.0.1:$port/" >/dev/null 2>&1; then return 0; fi
    sleep 1
  done
  echo "START FAIL $name"; cat "$TMP/$name.log"; return 1
}
start 8820 chat --host chat.91wangjian.com --var QA_METRICS:1 || exit 1
start 8821 home --host 91wangjian.com || exit 1
start 8822 wxq --host wxq.91wangjian.com || exit 1
node qa/release-isolation-test.mjs
