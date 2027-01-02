#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
export WRANGLER_SEND_METRICS=false CHAT_WS=ws://127.0.0.1:8812/chat/ws CHAT_BASE=http://127.0.0.1:8812 ADMIN_TOKEN=qa-local-only QA_ADMIN_TOKEN=qa-local-only
TMP=$(mktemp -d); PID=
stop(){ if [ -n "$PID" ]; then kill -- "-$PID" 2>/dev/null || true; wait "$PID" 2>/dev/null || true; PID=; fi; }
cleanup(){ stop; rm -rf "$TMP"; }; trap cleanup EXIT
cat > "$TMP/loopback.cjs" <<'JS'
const os=require('node:os'),orig=os.networkInterfaces;
os.networkInterfaces=()=>{try{return orig()}catch{return {lo:[{address:'127.0.0.1',netmask:'255.0.0.0',family:'IPv4',mac:'00:00:00:00:00:00',internal:true,cidr:'127.0.0.1/8'}]}}};
JS
export NODE_OPTIONS="${NODE_OPTIONS:-} --require=$TMP/loopback.cjs"
offline=(); [[ "${WRANGLER_OFFLINE:-0}" == 1 ]] && offline+=(--offline)
start(){
 if curl -s --max-time 1 "$CHAT_BASE/chat/" >/dev/null; then echo "port 8812 in use"; exit 1; fi
 setsid npx "${offline[@]}" -y wrangler@4.177.0 dev --config qa/wrangler.local.toml --local --ip 127.0.0.1 --port 8812 --persist-to "$TMP/persist" --var LOCAL_DEV:1 --var QA_METRICS:1 --var ADMIN_TOKEN:qa-local-only --var MUSIC_TOKEN:qa-local-only >"$TMP/worker.log" 2>&1 &
 PID=$!
 for i in $(seq 1 60); do
   if curl -fsS --max-time 1 "$CHAT_BASE/chat/" >/dev/null 2>&1; then return; fi
   if ! kill -0 "$PID" 2>/dev/null; then break; fi
   sleep 1
 done
 cat "$TMP/worker.log"; return 1
}
start
# Create real room schema and check core smoke before fixture mutation.
node qa/smoke.mjs
stop
python3 - "$TMP" <<'PY'
import sys,sqlite3,pathlib,hashlib,time
for path in (pathlib.Path(sys.argv[1])/'persist').rglob('*.sqlite'):
 try:
  db=sqlite3.connect(path)
  if not db.execute("SELECT 1 FROM sqlite_master WHERE name='users'").fetchone(): continue
  now=int(time.time()*1000); name='同名存量测试'
  for suffix,points in [('a',123),('b',456)]:
   cid='qa-dup-'+suffix; key='qa-dup-key-'+suffix+'-0123456789'
   uid=hashlib.sha256(cid.encode()).hexdigest()[:16]
   db.execute("INSERT INTO users(client_id,uid,name,created,last_seen) VALUES(?,?,?,?,?)",(cid,uid,name,now,now))
   db.execute("INSERT INTO identity_keys(client_id,key_hash,created,authed) VALUES(?,?,?,1)",(cid,hashlib.sha256(key.encode()).hexdigest(),now))
   db.execute("INSERT INTO points(client_id,name,points) VALUES(?,?,?)",(cid,name,points))
  for suffix in ['c','d']:
   cid='qa-dup-'+suffix; key='qa-dup-key-'+suffix+'-0123456789'
   uid=hashlib.sha256(cid.encode()).hexdigest()[:16]
   db.execute("INSERT INTO users(client_id,uid,name,created,last_seen) VALUES(?,?,?,?,?)",(cid,uid,'同名二号测试',now,now))
   db.execute("INSERT INTO identity_keys(client_id,key_hash,created,authed) VALUES(?,?,?,1)",(cid,hashlib.sha256(key.encode()).hexdigest(),now))
   db.execute("INSERT INTO points(client_id,name,points) VALUES(?,?,?)",(cid,'同名二号测试',10))
  # Unattributed legacy punishment rows (ambiguous same-name stock +
  # a name nobody owns): must never act on a verified holder.
  for nm in [name,'同名二号测试','旧处罚名']:
   db.execute("INSERT INTO mutes(name,until) VALUES(?,?)",(nm,now+600000))
   db.execute("INSERT INTO bot_strikes(name,cnt,ts) VALUES(?,2,?)",(nm,now))
  db.execute("INSERT INTO members(client_id,name,channel,since,until,level) VALUES(?,?,?,?,?,3)",('qa-dup-a',name,'qa',now,now+86400000))
  db.execute("INSERT INTO messages(name,text,ts,kind) VALUES(?,?,?,'text')",(name,'历史空身份消息',now))
  mid=db.execute("SELECT last_insert_rowid()").fetchone()[0]
  # Recreate schema-v11 state only in disposable smoke fixture.
  assert db.execute("SELECT COUNT(*) FROM reactions_by_client").fetchone()[0]==0
  db.execute("DROP TABLE reactions_by_client")
  db.execute("ALTER TABLE feedback DROP COLUMN client_id")
  db.execute("UPDATE schema_meta SET value='20270111' WHERE key='version'")
  db.execute("INSERT INTO reactions(msg_id,name,emoji,client_id) VALUES(?,?,?,?)",(mid,name,'👍','qa-dup-a'))
  db.execute("INSERT INTO reactions(msg_id,name,emoji,client_id) VALUES(?,?,?,?)",(mid,'历史未知','👍','legacy:历史未知'))
  db.execute("INSERT INTO feedback(name,kind,text,ts) VALUES(?,?,?,?)",(name,'bug','历史身份待确认',now))
  db.commit();db.close();print("SEED schema v11, duplicate users, legacy reactions and feedback");break
 except sqlite3.OperationalError: continue
else: raise Exception("local room DB not found")
PY
start
IDENTITY_SEED=1 node qa/identity-test.mjs
# Re-test local signature gate after removal of upstream dependency.
node qa/security-test.mjs
node qa/social-core-test.mjs
stop

# Read physical persistence after the restarted workerd has finished.
python3 - "$TMP" <<'PY2'
import sys,sqlite3,pathlib
for path in (pathlib.Path(sys.argv[1])/'persist').rglob('*.sqlite'):
 db=sqlite3.connect(path)
 if not db.execute("SELECT 1 FROM sqlite_master WHERE name='users'").fetchone(): continue
 assert db.execute("SELECT value FROM schema_meta WHERE key='version'").fetchone()[0]=='20270117'
 assert db.execute("SELECT client_id FROM feedback WHERE text='历史身份待确认'").fetchone()[0] is None
 assert db.execute("SELECT client_id FROM feedback WHERE text='身份归属反馈测试'").fetchone()[0]=='qa-dup-a'
 mid=db.execute("SELECT id FROM messages WHERE text='历史空身份消息'").fetchone()[0]
 assert db.execute("SELECT client_id FROM reactions_by_client WHERE msg_id=?",(mid,)).fetchall()==[('qa-dup-b',)]
 assert db.execute("SELECT client_id FROM reactions WHERE msg_id=?",(mid,)).fetchall()==[('legacy:历史未知',)]
 print("PASS persisted schema, untouched legacy history, verified feedback and independent canonical reaction")
 db.close();break
else: raise Exception("local room DB not found")
PY2
