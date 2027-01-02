// Batch7 points/shop/member read对照: shared vs personal isolation
// (same-name), pending batch points merge (no flush/write), cold/hot SQL
// labels, guest, member active/expired/clamp, shop first-open insert
// disclosed + zero writes thereafter, raw clientId absent.
// Also P2: collection lazy-backfill no-match/partial-match re-trigger cost.
import assert from "node:assert/strict";
import { makeSqlite } from "./sqlite-adapter.mjs";
import { Db } from "../src/core/database.js";
import { SqlMetrics } from "../src/core/metrics.js";
import { memberStatusRead, pointsBoardPayload, shopStatePayload } from "../src/modules/chat-points-shop-member-read.js";
import { fishBoardPayload } from "../src/modules/chat-fish-board-read.js";
import { weekStartBeijing } from "../src/core/settle.js";
const { sql, transactionSync } = makeSqlite();
const metrics = new SqlMetrics();
const db = new Db(sql, metrics, transactionSync);
let n = 0; const eq = (l, g, e) => { assert.deepEqual(g, e, l); console.log("PASS " + l); n++; };
let labels = [];
const wrap = f => (m, a, ...r) => { labels.push(m + "/" + a); return f(m, a, ...r); };
const wdb = { queryAll: wrap(db.queryAll.bind(db)), queryOne: wrap(db.queryOne.bind(db)), execute: wrap(db.execute.bind(db)) };
const writes = () => labels.filter(l => /insert|update|delete/.test(l));
const today = new Date(Date.now() + 8*3600e3).toISOString().slice(0,10);
for (const q of [
 "CREATE TABLE points(client_id TEXT PRIMARY KEY,name TEXT,points INTEGER,streak INTEGER,last_day TEXT)",
 "CREATE TABLE cosmetics(client_id TEXT PRIMARY KEY,name TEXT,color TEXT,frame TEXT,owned TEXT DEFAULT '[]')",
 "CREATE TABLE members(client_id TEXT PRIMARY KEY,name TEXT,channel TEXT,since INTEGER,until INTEGER,level INTEGER)",
 "CREATE TABLE fish_board_agg(client_id TEXT PRIMARY KEY,name TEXT,total INTEGER,best INTEGER,legend INTEGER,trait INTEGER,heavy REAL,heavy_fish TEXT,week_count INTEGER,week_start INTEGER,score INTEGER)",
 "CREATE TABLE fish_catches(id INTEGER PRIMARY KEY,client_id TEXT,name TEXT,fish TEXT,rarity INTEGER,weight REAL,ts INTEGER)",
 "CREATE TABLE fishers(client_id TEXT PRIMARY KEY,name TEXT,total INTEGER,best INTEGER,last_cast INTEGER,rod INTEGER,bait INTEGER,spot INTEGER,combo INTEGER,rod_trait TEXT,bait_owned INTEGER,quest_day TEXT,quest_count INTEGER,quest_claimed INTEGER)",
 "CREATE TABLE fish_collection(client_id TEXT,fish TEXT,rarity INTEGER,n INTEGER,max_weight REAL,first_ts INTEGER,trait_mask INTEGER,PRIMARY KEY(client_id,fish,rarity))",
 "CREATE TABLE treasures(client_id TEXT,item TEXT,n INTEGER,PRIMARY KEY(client_id,item))",
]) db.execute("qa", "setup", q);
const now = Date.now();
db.execute("qa","setup","INSERT INTO points VALUES('qa-p-a','同名',300,3,?)",today);
db.execute("qa","setup","INSERT INTO points VALUES('qa-p-b','同名',200,1,'2000-01-01')");
db.execute("qa","setup","INSERT INTO cosmetics VALUES('qa-p-a','同名','#e85d9e',NULL,'[\"color_rose\"]')");
db.execute("qa","setup","INSERT INTO members VALUES('qa-p-a','同名','wechat',?,?,2)",now-1000,now+86400000);
db.execute("qa","setup","INSERT INTO members VALUES('qa-p-b','同名','wechat',?,?,9)",now-1000,now-1000);
const deps = { metrics, quotaLevel: () => 0, beijingDay: () => today,
  pointsRow: cid => cid ? wdb.queryOne("points","row","SELECT name, points, streak, last_day FROM points WHERE client_id = ?",cid) || null : null };
const state = { _pointsBoardCache: null, _fishBatch: new Map([["qa-p-a",{pointsDelta:17}]]) };
// points board cold: shared rows uid-only, me merges pending 17, no writes
labels = [];
let p = pointsBoardPayload(wdb, deps, state, { clientId: "qa-p-a", name: "同名" });
eq("board cold labels", labels, ["points/board","points/row"]);
eq("board rows same-name distinct uid", p.rows.map(r=>[r.name,r.points]), [["同名",300],["同名",200]]);
eq("board uid distinct no raw id", p.rows[0].uid !== p.rows[1].uid && !JSON.stringify(p).includes("qa-p-"), true);
eq("me pending merge", p.me, { points: 317, streak: 3, checkedToday: true });
eq("board zero writes", writes(), []);
// hot: shared cache, only personal row query; B isolation (no pending leak)
labels = [];
p = pointsBoardPayload(wdb, deps, state, { clientId: "qa-p-b", name: "同名" });
eq("board hot labels", labels, ["points/row"]);
eq("me B isolation", p.me, { points: 200, streak: 1, checkedToday: false });
// guest: rows only, me null
p = pointsBoardPayload(wdb, deps, state, { clientId: null, name: "访客" });
eq("guest me null", p.me, null);
// pending-only user (no points row yet)
state._fishBatch.set("qa-p-c", { pointsDelta: 5 });
p = pointsBoardPayload(wdb, deps, state, { clientId: "qa-p-c", name: "丙" });
eq("pending-only me", p.me, { points: 5, streak: 0, checkedToday: false });
// shop_state existing: pending merge, zero writes
labels = [];
let s = shopStatePayload(wdb, deps, state, { clientId: "qa-p-a", name: "同名" });
eq("shop payload", s, { type:"shop_state", points:317, owned:["color_rose"], color:"#e85d9e", frame:null });
eq("shop zero writes existing", writes(), []);
// shop first-open: disclosed single cosmetics insert, then zero writes
labels = [];
s = shopStatePayload(wdb, deps, state, { clientId: "qa-p-b", name: "同名" });
eq("shop first-open payload", s, { type:"shop_state", points:200, owned:[], color:null, frame:null });
eq("shop first-open one insert", writes(), ["presence/insert_cosmetics"]);
labels = [];
shopStatePayload(wdb, deps, state, { clientId: "qa-p-b", name: "同名" });
eq("shop second-open zero writes", writes(), []);
eq("shop guest null", shopStatePayload(wdb, deps, state, { clientId: null, name: "访客" }), null);
// member status: active / expired / absent / guest, clamp
eq("member active", memberStatusRead(wdb,"qa-p-a"), { member:2, memberUntil:now+86400000 });
eq("member expired", memberStatusRead(wdb,"qa-p-b"), { member:0, memberUntil:null });
eq("member absent", memberStatusRead(wdb,"qa-p-z"), { member:0, memberUntil:null });
eq("member guest", memberStatusRead(wdb,null), { member:0, memberUntil:null });
db.execute("qa","setup","UPDATE members SET until=?,level=9 WHERE client_id='qa-p-b'",now+1000);
eq("member level clamp 3", memberStatusRead(wdb,"qa-p-b").member, 3);
// P2 lazy backfill: partial match + no-match re-trigger on cache expiry
const wk = weekStartBeijing(now), qday = today;
db.execute("qa","setup","INSERT INTO fishers VALUES('qa-p-a','同名',10,4,?,2,1,0,3,'',6,?,7,1)",now,qday);
db.execute("qa","setup","INSERT INTO fish_collection VALUES('qa-p-a','鲤鱼',0,5,NULL,NULL,0)"); // has detail
db.execute("qa","setup","INSERT INTO fish_collection VALUES('qa-p-a','绝版鱼',3,5,NULL,NULL,0)"); // no detail
db.execute("qa","setup","INSERT INTO fish_catches VALUES(1,'qa-p-a','同名','鲤鱼',0,2.5,?)",now-5000);
const fdeps = { metrics, quotaLevel: () => 0, boardSharedCache: () => true, weekStartBeijing,
  tiers: [0,1,2,3,4,5].map(r=>({rarity:r,pts:1})), pointsRow: deps.pointsRow,
  capMap: (m,c)=>{while(m.size>c)m.delete(m.keys().next().value);}, aliasRev:{}, fishWeather:()=>({w:"晴"}) };
const fstate = { _recentCatches: undefined, _boardCache: null, _fishPersonalCache: undefined, _collectionCache: undefined, _fishBatch: new Map() };
labels = [];
fishBoardPayload(wdb, fdeps, fstate, { clientId:"qa-p-a", name:"同名" });
eq("backfill matched row filled", db.queryOne("qa","x","SELECT first_ts FROM fish_collection WHERE client_id='qa-p-a' AND fish='鲤鱼'").first_ts, now-5000);
eq("backfill no-match stays NULL (no fabricated history)", db.queryOne("qa","x","SELECT first_ts FROM fish_collection WHERE client_id='qa-p-a' AND fish='绝版鱼'").first_ts, null);
eq("backfill agg once cold", labels.filter(l=>l==="fish/collection_backfill").length, 1);
// expire personal+collection caches -> aggregate re-runs (cost: 1 agg query
// over own catches via idx prefix + 0 updates when nothing matches)
fstate._fishPersonalCache.clear(); fstate._collectionCache.clear();
labels = [];
fishBoardPayload(wdb, fdeps, fstate, { clientId:"qa-p-a", name:"同名" });
eq("backfill re-trigger after expiry", labels.filter(l=>l==="fish/collection_backfill").length, 1);
eq("backfill re-trigger zero updates", labels.filter(l=>l==="fish/collection_backfill_update").length, 0);
console.log(`points-shop-member-service: ${n} assertions passed`);
