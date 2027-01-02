#!/bin/bash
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
const os=require('node:os'),orig=os.networkInterfaces;
os.networkInterfaces=()=>{try{return orig()}catch{return {lo:[{address:'127.0.0.1',netmask:'255.0.0.0',family:'IPv4',mac:'00:00:00:00:00:00',internal:true,cidr:'127.0.0.1/8'}]}}};
JS
export NODE_OPTIONS="${NODE_OPTIONS:-} --require=$TMP/loopback.cjs"
offline=()
if [ "${WRANGLER_OFFLINE:-0}" = 1 ]; then offline+=(--offline); fi
if curl -s --max-time 1 http://127.0.0.1:8811/chat/ >/dev/null; then echo "port in use"; exit 1; fi
start(){
 setsid npx "${offline[@]}" -y wrangler@4.177.0 dev --config qa/wrangler.local.toml --local --ip 127.0.0.1 --port 8811 --persist-to "$TMP/persist" --var LOCAL_DEV:1 --var QA_METRICS:1 --var ADMIN_TOKEN:qa-local-only >"$TMP/workerd.log" 2>&1 &
 PID=$!
 for i in $(seq 1 60); do
   if curl -s --max-time 1 http://127.0.0.1:8811/chat/ >/dev/null; then return; fi
   if ! kill -0 "$PID" 2>/dev/null; then cat "$TMP/workerd.log"; return 1; fi
   sleep 1
 done
 cat "$TMP/workerd.log"; return 1
}
inspect(){
 python3 - "$TMP" "$1" <<'PY'
import pathlib,sqlite3,sys,json,time
root=pathlib.Path(sys.argv[1]); phase=sys.argv[2]
fixture=root/'fixture.json'; u=json.loads(fixture.read_text())
for path in (root/'persist').rglob('*.sqlite'):
 try:
  db=sqlite3.connect(path)
  if not db.execute("SELECT 1 FROM sqlite_master WHERE name='fishers'").fetchone(): continue
  states=db.execute("SELECT event_id,payload,settled FROM fish_settle_events WHERE client_id=?",(u['id'],)).fetchall()
  assert len(states)==1,len(states)
  eid,raw,settled=states[0]; p=json.loads(raw)
  assert p['v']==3
  if phase=='seed':
   assert settled==0 and p['batch']['reels']==1
   u['eventId']=eid;u['originalDue']=p['batch']['dueAt']
   base=db.execute("SELECT total FROM fishers WHERE client_id=?",(u['id'],)).fetchone()[0]
   assert base==0,base
   print("DB_SEED pending=1/fisher base=0")
  elif phase=='resume':
   assert eid==u['eventId'] and p['batch']['reels']==2 and p['batch']['dueAt']==u['originalDue'] and settled==0
   print("DB_RESUME same event, original deadline, two reels")
   # Shorten time only in fresh isolated fixture for actual alarm test.
   due=int(time.time()*1000)+30000
   p['batch']['dueAt']=due;p['batch']['created']=due-600000
   db.execute("UPDATE fish_settle_events SET payload=? WHERE event_id=?",(json.dumps(p,ensure_ascii=False),eid))
   db.commit()
   u['alarmDue']=due
  else:
   assert eid==u['eventId'] and settled==1 and p['batch']['reels']==2,(eid,settled,p['batch']['reels'])
   assert db.execute("SELECT total FROM fishers WHERE client_id=?",(u['id'],)).fetchone()[0]==u['total']
   assert db.execute("SELECT points FROM points WHERE client_id=?",(u['id'],)).fetchone()[0]==u['points']
   assert db.execute("SELECT SUM(n) FROM fish_collection WHERE client_id=?",(u['id'],)).fetchone()[0]==u['total']
   print("DB_ALARM settled by alarm; total, points, collection match")
  fixture.write_text(json.dumps(u,ensure_ascii=False));db.close();break
 except sqlite3.OperationalError: continue
else: raise Exception("no local database")
PY
}
start; PHASE=seed node qa/fish-online-batch-ws-test.mjs; sleep 1; stop; inspect seed
start; PHASE=resume node qa/fish-online-batch-ws-test.mjs; sleep 1; stop; inspect resume
start; PHASE=alarm node qa/fish-online-batch-ws-test.mjs; stop; inspect alarm
