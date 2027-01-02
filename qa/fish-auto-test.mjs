// SQLite model: deterministic clock, migration, eligibility and atomic cursor.
// This adapter counts returned rows, not Cloudflare's scanned/billed rows.
import assert from "node:assert/strict";
import { makeSqlite } from "./sqlite-adapter.mjs";
import { Db } from "../src/core/database.js";
import { SqlMetrics } from "../src/core/metrics.js";
import { autoState, setAutoState, catchupWindow, migrateFishAuto } from "../src/modules/fish-auto.js";
import { applySettlePayloads } from "../src/core/settle.js";
const { sql, transactionSync } = makeSqlite();
const db = new Db(sql, new SqlMetrics(), transactionSync);
const t = Date.UTC(2027,0,1,6), now = t + 600000;
let n = 0;
function eq(name, actual, expected) { assert.deepEqual(actual, expected, name); console.log("PASS", name); n++; }
db.execute("qa","schema","CREATE TABLE schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
db.execute("qa","schema","INSERT INTO schema_meta VALUES ('version','20270108')");
db.execute("qa","schema","CREATE TABLE fishers (client_id TEXT PRIMARY KEY, name TEXT NOT NULL, last_cast INTEGER DEFAULT 0, total INTEGER DEFAULT 0, best INTEGER DEFAULT 0, combo INTEGER DEFAULT 0, quest_day TEXT, quest_count INTEGER DEFAULT 0, quest_claimed INTEGER DEFAULT 0, last_catchup INTEGER DEFAULT 0)");
db.execute("qa","seed","INSERT INTO fishers (client_id,name,total,last_cast) VALUES ('old','旧用户',12,?)", t);
migrateFishAuto(db); migrateFishAuto(db);
const row = id => db.queryOne("qa","row","SELECT * FROM fishers WHERE client_id=?",id);
eq("v282 migration keeps old assets",row("old").total,12);
eq("old opt-in defaults off",autoState(db,"old").enabled,false);
eq("version bump",db.queryOne("qa","version","SELECT value FROM schema_meta WHERE key='version'").value,"20270111");
eq("unregistered",catchupWindow(null,t,now).casts,0);
eq("real old catch but no opt-in",catchupWindow(row("old"),t,now).casts,0);
eq("enabling exists only under matching clientId", setAutoState(db,"new","新人",true,t).enabled,true);
eq("new no fish despite forged old time", catchupWindow(row("new"),1,now).casts,0);
db.execute("qa","escaped","UPDATE fishers SET last_cast=? WHERE client_id='new'",t);
eq("escaped first reel does not qualify",catchupWindow(row("new"),1,now).casts,0);
db.execute("qa","reel","UPDATE fishers SET total=1,last_cast=? WHERE client_id='new'",t+30000);
eq("first real catch+opt-in qualifies",catchupWindow(row("new"),1,now).casts,19);
eq("client can shorten period, not extend it",catchupWindow(row("new"),now-60000,now).casts,2);
eq("missing timestamp cannot award",catchupWindow(row("new"),undefined,now).casts,0);
eq("future timestamp cannot award",catchupWindow(row("new"),now+120000,now).casts,0);
eq("same enable zero reset",setAutoState(db,"new","新人",true,now).enabledAt,t);
eq("different client isolated",autoState(db,"other").enabled,false);
eq("four-hour clamp",catchupWindow(row("new"),1,now+86400000).casts,480);
eq("subminute zero",catchupWindow(row("new"),now-30000,now).casts,0);
eq("disable",setAutoState(db,"new","新人",false,now).enabled,false);
eq("disabled despite credited fish",catchupWindow(row("new"),1,now).casts,0);
eq("fresh enable prevents historical accrual",setAutoState(db,"new","新人",true,now).enabledAt,now);
eq("historic claim after reenable zero",catchupWindow(row("new"),1,now).casts,0);
db.execute("qa","reset","UPDATE fishers SET auto_since=?,last_cast=?,last_catchup=0 WHERE client_id='new'",t,t);
const payload = { fisher: { mode: "catchup", casts: 15, best: 0, quest_day: "2027-01-01", now, cursor: t+450000, final: false }};
db.transaction("qa","partial",()=>applySettlePayloads(db,[],"new","新人",[payload]));
eq("partial asset count",row("new").total,16);
eq("partial cursor persisted",row("new").last_catchup,t+450000);
eq("partial retry only remainder",catchupWindow(row("new"),t,now).casts,5);
try { db.transaction("qa","failed",()=>{
  applySettlePayloads(db,[],"new","新人",[{fisher:{...payload.fisher,casts:5,final:true}}]); throw Error("simulated cut");
}); } catch {}
eq("rollback preserves cursor",row("new").last_catchup,t+450000);
eq("rollback preserves total",row("new").total,16);
db.transaction("qa","last",()=>applySettlePayloads(db,[],"new","新人",[{fisher:{...payload.fisher,casts:5,final:true}}]));
eq("completed catchup count",row("new").total,21);
eq("completed catchup replay denied",catchupWindow(row("new"),t,now).casts,0);
const plan=db.queryAll("qa","plan","EXPLAIN QUERY PLAN SELECT auto_since,last_cast,last_catchup FROM fishers WHERE client_id=?","new");
assert.ok(plan.some(x=>x.detail.includes("SEARCH")&&x.detail.includes("INDEX")));
console.log("PASS indexed identity read",plan[0].detail,n+1,"checks");
