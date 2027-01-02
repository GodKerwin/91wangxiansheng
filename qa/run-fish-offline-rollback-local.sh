#!/bin/bash
# Same persist dir, three server generations: candidate freeze -> real v282
# (git 0a73746) fish_catchup at normal quota -> candidate redeem/replay.
# Local only; disposable DB; no production route or caller-supplied persist.
set -euo pipefail
cd "$(dirname "$0")/.."
export WRANGLER_SEND_METRICS=false
export CHAT_WS=ws://127.0.0.1:8811/chat/ws
TMP=$(mktemp -d)
export FIXTURE="$TMP/fixture.json"
PID=
stop(){ if [ -n "$PID" ]; then kill -- "-$PID" 2>/dev/null || true; wait "$PID" 2>/dev/null || true; PID=; fi; }
cleanup(){ stop; rm -rf "$TMP"; }
trap cleanup EXIT
cat > "$TMP/loopback.cjs" <<'JS'
const os = require('node:os'), orig = os.networkInterfaces;
os.networkInterfaces = () => { try { return orig() } catch { return { lo: [{ address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal: true, cidr: '127.0.0.1/8' }] } } };
JS
export NODE_OPTIONS="${NODE_OPTIONS:-} --require=$TMP/loopback.cjs"
offline=()
if [ "${WRANGLER_OFFLINE:-0}" = 1 ]; then offline+=(--offline); fi
if curl -s --max-time 1 http://127.0.0.1:8811/chat/ >/dev/null; then
  echo "port 8811 already in use; refusing to run test"; exit 1
fi
# v282 tree from git history (production baseline ancestor of candidate).
mkdir "$TMP/old"
git archive 0a73746 | tar -x -C "$TMP/old"
cat > "$TMP/wrangler.old.toml" <<EOF
name = "chat-core-local-qa"
main = "$TMP/old/src/index.js"
compatibility_date = "2026-12-11"
[assets]
directory = "$TMP/old/public"
binding = "ASSETS"
run_worker_first = true
[durable_objects]
bindings = [{ name = "CHAT_ROOM", class_name = "ChatRoom" }]
[[migrations]]
tag = "v1"
new_sqlite_classes = ["ChatRoom"]
EOF
start(){ # $1 = config
  setsid npx "${offline[@]}" -y wrangler@4.177.0 dev --config "$1" --local --ip 127.0.0.1 --port 8811 --persist-to "$TMP/persist" --var LOCAL_DEV:1 --var QA_METRICS:1 --var ADMIN_TOKEN:qa-local-only --var MUSIC_TOKEN:qa-local-only >"$TMP/worker.log" 2>&1 &
  PID=$!
  for i in $(seq 1 60); do
    if curl -s --max-time 1 http://127.0.0.1:8811/chat/ >/dev/null; then return; fi
    if ! kill -0 "$PID" 2>/dev/null; then cat "$TMP/worker.log"; return 1; fi
    sleep 1
  done
  cat "$TMP/worker.log"; return 1
}
dbcheck(){ # $1 = label, $2 = python assertions file content via env
  python3 - "$TMP" "$1" <<'PY'
import pathlib, sqlite3, sys, json, os
label = sys.argv[2]
for path in (pathlib.Path(sys.argv[1]) / 'persist').rglob('*.sqlite'):
    try:
        db = sqlite3.connect(path)
        if not db.execute("SELECT 1 FROM sqlite_master WHERE name='fishers'").fetchone(): continue
        f = db.execute("SELECT last_cast,last_catchup,total FROM fishers WHERE client_id='qa-rollback-0'").fetchone()
        pend = db.execute("SELECT created,casts FROM fish_offline_pending WHERE client_id='qa-rollback-0'").fetchone()
        pts = db.execute("SELECT points FROM points WHERE client_id='qa-rollback-0'").fetchone()[0]
        print(label, "last_cast", f[0], "last_catchup", f[1], "total", f[2], "points", pts, "pending", pend)
        if label == "AFTER_FREEZE":
            assert pend and pend[1] >= 240, pend
            print("CURSOR_COVERS_CLAIMAT", f[1] >= pend[0])
        elif label == "AFTER_OLD":
            assert pend and pend[1] >= 240, pend
            assert f[1] >= pend[0], (f, pend)
        elif label == "AFTER_REDEEM":
            assert pend is None, pend
            assert f[1] > 0, f
        break
    except sqlite3.OperationalError:
        continue
else:
    raise Exception("no local DO database")
PY
}
start qa/wrangler.local.toml
PHASE=seed node qa/fish-offline-rollback-ws-test.mjs
sleep 1; stop
python3 - "$TMP" <<'PY'
import pathlib, sqlite3, sys, time
for path in (pathlib.Path(sys.argv[1]) / 'persist').rglob('*.sqlite'):
    try:
        db = sqlite3.connect(path)
        if not db.execute("SELECT 1 FROM sqlite_master WHERE name='fishers'").fetchone(): continue
        now = int(time.time() * 1000) - 2 * 3600000
        cur = db.execute("UPDATE fishers SET last_cast=?,last_catchup=0,auto_since=? WHERE client_id='qa-rollback-0' AND total>0", (now, now))
        assert cur.rowcount == 1, cur.rowcount
        db.commit(); print("FIXTURE_BACKDATED_2H"); break
    except sqlite3.OperationalError:
        continue
else:
    raise Exception("no local DO database")
PY
start qa/wrangler.local.toml
PHASE=freeze node qa/fish-offline-rollback-ws-test.mjs
sleep 1; stop
dbcheck AFTER_FREEZE
start "$TMP/wrangler.old.toml"
PHASE=old node qa/fish-offline-rollback-ws-test.mjs
sleep 1; stop
dbcheck AFTER_OLD
start qa/wrangler.local.toml
PHASE=redeem node qa/fish-offline-rollback-ws-test.mjs
sleep 1; stop
dbcheck AFTER_REDEEM
echo "ROLLBACK_ROUNDTRIP_PASS"
