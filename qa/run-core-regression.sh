#!/bin/bash
# Default is full core functional gate, NOT a performance benchmark. Each WS
# suite has a disposable database. No environment-provided remote endpoint.
set -uo pipefail
cd "$(dirname "$0")/.."
mode=${1:-full}
if [[ "$mode" != full && "$mode" != --unit ]]; then echo "Usage: bash qa/run-core-regression.sh [--unit]"; exit 2; fi
unset CHAT_WS CHAT_BASE CHAT_BASE_ISO ADMIN_TOKEN QA_ADMIN_TOKEN MYTHIC_WS IDENTITY_SEED PHASE PENDING_ONLY LEGACY_DETAILS RUN_REAL_OFFLINE
export WRANGLER_SEND_METRICS=false
export CHAT_WS=ws://127.0.0.1:8799/chat/ws CHAT_BASE=http://127.0.0.1:8799
export ADMIN_TOKEN=qa-local-only QA_ADMIN_TOKEN=qa-local-only
TMP=$(mktemp -d); PID=; PASSED=0; FAILED=0
stop(){ if [[ -n "$PID" ]]; then kill -- "-$PID" 2>/dev/null || true; wait "$PID" 2>/dev/null || true; PID=; fi; }
cleanup(){ stop; rm -rf "$TMP"; }
trap cleanup EXIT
trap 'exit 130' INT TERM
check(){
 echo "=== $1 ==="; local label=$1; shift
 if timeout 240 "$@"; then echo "SUITE PASS $label"; PASSED=$((PASSED+1))
 else echo "SUITE FAIL $label"; FAILED=$((FAILED+1)); fi
}
# Unit-only child processes must not silently try a WS URL.
for test in chat-identity-storage-test identity-directory-test legacy-observation-test legacy-exit-test service-layer-test profile-service-test music-service-test poll-battle-service-test history-service-test fish-board-service-test points-shop-member-service-test mute-dual-write-test release-rehearsal-test mentions-test identity-test quota-event-test v268-test fish-auto-test fish-aggregate-test fish-online-batch-test broadcast-test fish-detail-test fish-dynamic-test fish-habitat-test fish-panel-cache-test fish-ui-test profile-card-ui-test; do
 check "$test/unit" env -u CHAT_WS -u ADMIN_TOKEN node "qa/$test.mjs"
done
check protocol python3 qa/protocol-check.py
check theme python3 qa/theme-check.py
check content node scripts/sync-fish-content.mjs --check
check server-syntax node --check src/index.js
check local-config python3 qa/local-config-check.py
if [[ "$mode" == --unit ]]; then
 echo "UNIT ONLY: $PASSED passed, $FAILED failed; WS/restart gate NOT RUN"
 ((FAILED==0)); exit $?
fi
# Support restricted local network interface enumeration in the QA host only.
cat > "$TMP/loopback.cjs" <<'JS'
const os=require('node:os'),orig=os.networkInterfaces;
os.networkInterfaces=()=>{try{return orig()}catch{return {lo:[{address:'127.0.0.1',netmask:'255.0.0.0',family:'IPv4',mac:'00:00:00:00:00:00',internal:true,cidr:'127.0.0.1/8'}]}}};
JS
export NODE_OPTIONS="${NODE_OPTIONS:-} --require=$TMP/loopback.cjs"
offline=(); [[ "${WRANGLER_OFFLINE:-0}" == 1 ]] && offline+=(--offline)
start(){
 if curl -s --max-time 1 "$CHAT_BASE/chat/" >/dev/null; then echo "port 8799 occupied; refuse"; return 1; fi
 setsid npx "${offline[@]}" -y wrangler@4.177.0 dev --config qa/wrangler.local.toml --local --ip 127.0.0.1 --port 8799 --persist-to "$TMP/$1" --var LOCAL_DEV:1 --var QA_METRICS:1 --var ADMIN_TOKEN:qa-local-only --var MUSIC_TOKEN:qa-local-only >"$TMP/worker.log" 2>&1 &
 PID=$!
 for i in $(seq 1 60); do
   if curl -fsS --max-time 1 "$CHAT_BASE/chat/" >/dev/null 2>&1; then return 0; fi
   if ! kill -0 "$PID" 2>/dev/null; then break; fi
   sleep 1
 done
 cat "$TMP/worker.log"; stop; return 1
}
ws_suite(){
 local label=$1
 if start "$label"; then check "$label/ws" node "qa/$label.mjs"; stop
 else echo "SUITE FAIL $label/ws (server startup)"; FAILED=$((FAILED+1)); fi
}
# Fresh DB per suite: tests cannot accidentally pass from another suite's state.
for test in smoke legacy-ws-test music-ws-test poll-battle-ws-test history-ws-test identity-test poll-test member-test security-test fish-test fish-count-sync-test v267-test v268-test fish-auto-ws-test; do
 ws_suite "$test"
done
# Isolated fixtures and real restart/alarm; 5-user correctness fixture is not a load test.
check identity-seeded-restart bash qa/run-identity-local.sh
check offline-aggregate bash qa/run-fish-aggregate-local.sh
check offline-pending env PENDING_ONLY=1 bash qa/run-fish-aggregate-local.sh
check offline-rollback bash qa/run-fish-offline-rollback-local.sh
check online-batch-restart bash qa/run-fish-online-local.sh
echo "CORE GATE: $PASSED passed, $FAILED failed"
# Home route isolation and deterministic rare-fish fixture are separately
# documented release gates; browser/large scale checks are not this script.
((FAILED==0))
