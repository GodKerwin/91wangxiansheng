#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
# Always a clean, isolated persist; never accept a caller-supplied database.
# Standard npx install or cached tool (WRANGLER_OFFLINE=1).
export WRANGLER_SEND_METRICS=false
export CHAT_WS=ws://127.0.0.1:8810/chat/ws
TMP=$(mktemp -d)
export FIXTURE="$TMP/fixture.json"
PID=
stop(){ if [ -n "$PID" ]; then kill -- "-$PID" 2>/dev/null || true; wait "$PID" 2>/dev/null || true; PID=; fi; }
cleanup(){ stop; rm -rf "$TMP"; }
trap cleanup EXIT
# Optional workaround for restricted local network interface enumeration.
cat > "$TMP/loopback.cjs" <<'JS'
const os = require('node:os'), orig=os.networkInterfaces;
os.networkInterfaces=()=>{try{return orig()}catch{return {lo:[{address:'127.0.0.1',netmask:'255.0.0.0',family:'IPv4',mac:'00:00:00:00:00:00',internal:true,cidr:'127.0.0.1/8'}]}}};
JS
export NODE_OPTIONS="${NODE_OPTIONS:-} --require=$TMP/loopback.cjs"
offline=()
if [ "${WRANGLER_OFFLINE:-0}" = 1 ]; then offline+=(--offline); fi
if curl -s --max-time 1 http://127.0.0.1:8810/chat/ >/dev/null; then
  echo "port 8810 already in use; refusing to run test"; exit 1
fi
start(){
  setsid npx "${offline[@]}" -y wrangler@4.177.0 dev --config qa/wrangler.local.toml --local --ip 127.0.0.1 --port 8810 --persist-to "$TMP/persist" --var LOCAL_DEV:1 --var QA_METRICS:1 --var ADMIN_TOKEN:qa-local-only --var FISH_OFFLINE_HOURS:12 --var "FISH_LEGACY_DETAILS:${LEGACY_DETAILS:-0}" >"$TMP/worker.log" 2>&1 &
  PID=$!
  for i in $(seq 1 60); do
    if curl -s --max-time 1 http://127.0.0.1:8810/chat/ >/dev/null; then return; fi
    if ! kill -0 "$PID" 2>/dev/null; then cat "$TMP/worker.log"; return 1; fi
    sleep 1
  done
  cat "$TMP/worker.log"; return 1
}
start
if [ "${PENDING_ONLY:-0}" = 1 ]; then
  PHASE=seed node qa/fish-offline-pending-ws-test.mjs
else
  PHASE=seed node qa/fish-aggregate-ws-test.mjs
fi
sleep 2
stop
python3 - "$TMP" "${PENDING_ONLY:-0}" <<'PY'
import sys, sqlite3, pathlib, time
root=pathlib.Path(sys.argv[1])/'persist'
for path in root.rglob('*.sqlite'):
    try:
        db=sqlite3.connect(path)
        if not db.execute("SELECT 1 FROM sqlite_master WHERE name='fishers'").fetchone(): continue
        now=int(time.time()*1000)-13*3600000
        cur=db.execute("UPDATE fishers SET last_cast=?,last_catchup=0,auto_since=? WHERE client_id LIKE 'qa-aggregate-%' AND total>0",(now,now))
        assert cur.rowcount==(1 if sys.argv[2]=="1" else 5),cur.rowcount
        db.commit(); db.close()
        print("FIXTURE_BACKDATED",cur.rowcount)
        break
    except sqlite3.OperationalError: continue
else: raise Exception("no local DO database")
PY
start
if [ "${PENDING_ONLY:-0}" = 1 ]; then
  PHASE=freeze node qa/fish-offline-pending-ws-test.mjs
  sleep 1
  stop
  start
  PHASE=verify node qa/fish-offline-pending-ws-test.mjs
else
  PHASE=verify node qa/fish-aggregate-ws-test.mjs
fi
if [ "${RUN_REAL_OFFLINE:-0}" = 1 ]; then
  node qa/fish-auto-ws-test.mjs
fi
stop
python3 - "$TMP" "${LEGACY_DETAILS:-0}" "${PENDING_ONLY:-0}" <<'PYVERIFY'
import pathlib,sqlite3,sys,json
for path in (pathlib.Path(sys.argv[1])/'persist').rglob('*.sqlite'):
    try:
        db=sqlite3.connect(path)
        if not db.execute("SELECT 1 FROM sqlite_master WHERE name='fishers'").fetchone(): continue
        records=db.execute("SELECT client_id,payload FROM fish_settle_events WHERE kind='catchup' AND client_id LIKE 'qa-aggregate-%'").fetchall()
        assert len(records)==(1 if sys.argv[3]=="1" else 5),len(records)
        assert db.execute("SELECT count(*) FROM fish_offline_pending").fetchone()[0]==0
        for cid,payload in records:
            p=json.loads(payload)
            assert p["v"]==2 and p["fisher"]["casts"]==1440
            detail=db.execute("SELECT count(*) FROM fish_catches WHERE client_id=? AND rarity<3",(cid,)).fetchone()[0]
            if sys.argv[2]!="1": assert detail==0,(cid,detail)
            else: assert detail>0,(cid,detail)
            coll=db.execute("SELECT sum(n) FROM fish_collection WHERE client_id=?",(cid,)).fetchone()[0]
            total=db.execute("SELECT total FROM fishers WHERE client_id=?",(cid,)).fetchone()[0]
            assert coll==total,(cid,coll,total)
        print("DB_ASSERT_PASS receipts="+str(len(records))+", persistent totals match, detail policy verified")
        break
    except sqlite3.OperationalError: continue
else: raise Exception("no local DO database")
PYVERIFY
