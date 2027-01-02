// Batch6 fish panel/boards read对照: shared snapshot vs personal
// isolation (same-name), pending unflushed merge, cold/hot SQL labels,
// cache invalidation, restart consistency (new state, same DB),
// recent cold-load anti-poison, guest defaults, raw clientId absent.
import assert from "node:assert/strict";
import { makeSqlite } from "./sqlite-adapter.mjs";
import { Db } from "../src/core/database.js";
import { SqlMetrics } from "../src/core/metrics.js";
import { weekStartBeijing } from "../src/core/settle.js";
import { pushRecent, recentCatches, publicBoards, fishBoardPayload } from "../src/modules/chat-fish-board-read.js";
const { sql, transactionSync } = makeSqlite();
const metrics = new SqlMetrics();
const db = new Db(sql, metrics, transactionSync);
let n = 0; const eq = (l, g, e) => { assert.deepEqual(g, e, l); console.log("PASS " + l); n++; };
let labels = [];
const wrap = f => (m, a, ...r) => { labels.push(m + "/" + a); return f(m, a, ...r); };
const wdb = { queryAll: wrap(db.queryAll.bind(db)), queryOne: wrap(db.queryOne.bind(db)),
  execute: wrap(db.execute.bind(db)) };
const tiers = [0,1,2,3,4,5].map(r => ({ rarity: r, pts: [1,2,5,15,50,200][r] }));
const deps = { metrics, quotaLevel: () => 0, boardSharedCache: () => true,
  weekStartBeijing, tiers,
  pointsRow: cid => wdb.queryOne("points", "row", "SELECT name, points, streak, last_day FROM points WHERE client_id = ?", cid) || null,
  capMap: (m, c) => { while (m.size > c) m.delete(m.keys().next().value); },
  aliasRev: {}, fishWeather: () => ({ w: "晴" }) };
for (const q of [
 "CREATE TABLE fish_board_agg(client_id TEXT PRIMARY KEY,name TEXT,total INTEGER,best INTEGER,legend INTEGER,trait INTEGER,heavy REAL,heavy_fish TEXT,week_count INTEGER,week_start INTEGER,score INTEGER)",
 "CREATE TABLE fish_catches(id INTEGER PRIMARY KEY,client_id TEXT,name TEXT,fish TEXT,rarity INTEGER,weight REAL,ts INTEGER)",
 "CREATE TABLE fishers(client_id TEXT PRIMARY KEY,name TEXT,total INTEGER,best INTEGER,last_cast INTEGER,rod INTEGER,bait INTEGER,spot INTEGER,combo INTEGER,rod_trait TEXT,bait_owned INTEGER,quest_day TEXT,quest_count INTEGER,quest_claimed INTEGER)",
 "CREATE TABLE fish_collection(client_id TEXT,fish TEXT,rarity INTEGER,n INTEGER,max_weight REAL,first_ts INTEGER,trait_mask INTEGER,PRIMARY KEY(client_id,fish,rarity))",
 "CREATE TABLE treasures(client_id TEXT,item TEXT,n INTEGER,PRIMARY KEY(client_id,item))",
 "CREATE TABLE points(client_id TEXT PRIMARY KEY,name TEXT,points INTEGER,streak INTEGER,last_day TEXT)",
]) db.execute("qa", "setup", q);
const now = Date.now(), wk = weekStartBeijing(now);
const qday = new Date(now + 8*3600e3).toISOString().slice(0,10);
// same-name pair A/B + C; agg rows settled state
for (const [cid, name, total, legend, trait, heavy, hf, week, score] of [
  ["qa-f-a","同名",100,3,2,9.5,"中华鲟",10,500],
  ["qa-f-b","同名",80,1,0,4.0,"鲤鱼",8,300],
  ["qa-f-c","丙",50,0,1,12.0,"鲥鱼",5,200]])
  db.execute("qa","setup","INSERT INTO fish_board_agg VALUES(?,?,?,?,?,?,?,?,?,?,?)",
    cid,name,total,4,legend,trait,heavy,hf,week,wk,score);
for (const [cid,total,pts] of [["qa-f-a",100,111],["qa-f-b",80,222]]) {
  db.execute("qa","setup","INSERT INTO fishers VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    cid,"同名",total,4,now,2,1,0,3,"",6,qday,7,1);
  db.execute("qa","setup","INSERT INTO points VALUES(?,?,?,?,?)",cid,"同名",pts,1,qday);
}
db.execute("qa","setup","INSERT INTO fish_collection VALUES('qa-f-a','鲤鱼',0,90,3.5,?,0)",now-1000);
db.execute("qa","setup","INSERT INTO fish_collection VALUES('qa-f-a','中华鲟',3,10,9.5,?,2)",now-2000);
db.execute("qa","setup","INSERT INTO fish_collection VALUES('qa-f-b','鲤鱼',0,80,2.0,?,0)",now-3000);
db.execute("qa","setup","INSERT INTO treasures VALUES('qa-f-a','金币',2)");
db.execute("qa","setup","INSERT INTO fish_catches VALUES(1,'qa-f-c','丙','鲥鱼',4,12.0,?)",now-5000);
db.execute("qa","setup","INSERT INTO fish_catches VALUES(2,'qa-f-a','同名','鲤鱼',0,1.0,?)",now-4000);

const freshState = () => ({ _recentCatches: undefined, _boardCache: null,
  _fishPersonalCache: undefined, _collectionCache: undefined, _fishBatch: new Map() });
let st = freshState();
// recent: push before cold load must not poison (v273), cold SQL once
pushRecent(st, [{ name:"同名", uid:"x", fish:"鲤鱼", rarity:0, weight:1, ts:now }]);
eq("push cold no init", st._recentCatches, undefined);
labels = [];
const recent1 = recentCatches(wdb, deps, st);
eq("recent cold sql", labels, ["fish/recent_cold_load"]);
eq("recent epic only", recent1.map(r => [r.fish, r.rarity]), [["鲥鱼",4]]);
labels = [];
recentCatches(wdb, deps, st);
eq("recent hot zero sql", labels, []);
pushRecent(st, [{ name:"丙", uid:"y", fish:"中华鲟", rarity:3, weight:9, ts:now }]);
eq("recent hot push visible", recentCatches(wdb, deps, st)[0].fish, "中华鲟");

// public boards cold: 6 board_public, no pending base (no batch)
labels = [];
const pub1 = publicBoards(wdb, deps, st);
eq("boards cold sql", labels, Array(6).fill("fish/board_public"));
eq("boards total order", pub1.boards.total.map(r => [r.name, r.n]), [["同名",100],["同名",80],["丙",50]]);
eq("boards same-name uid distinct", pub1.boards.total[0].uid !== pub1.boards.total[1].uid, true);
eq("boards heavy", pub1.boards.heavy[0].v, "鲥鱼 12 斤");
eq("shared no raw clientId/personal", /qa-f-|points|treasures|collection/.test(JSON.stringify(pub1)), false);
labels = [];
eq("boards hot same snapshot zero sql", [publicBoards(wdb, deps, st) === pub1, labels], [true, []]);

// pending unflushed batch merges into boards + personal, zero extra
// settle writes; board rebuild reads pending base once (IN chunk)
st._fishBatch.set("qa-f-a", { name:"同名", total:103, best:4, last_cast:now, combo:5,
  pointsDelta:30, quest_day:qday, quest_count:10, quest_claimed:1,
  aggEntries:new Map([["k1",{fish:"发光中华鲟",rarity:4,n:2,weight:11,ts:now,firstTs:now}],
                      ["k2",{fish:"鲤鱼",rarity:0,n:1,weight:1,ts:now,firstTs:now}]]) });
st._boardCache = null; // room invalidates on catch (existing path)
labels = [];
const pub2 = publicBoards(wdb, deps, st);
eq("boards pending sql", labels, ["fish/board_pending_base", ...Array(6).fill("fish/board_public")]);
eq("pending total merged", pub2.boards.total[0].n, 103);
eq("pending legend/trait/week/score", [pub2.boards.legend[0].n, pub2.boards.trait[0].n,
  pub2.boards.week[0].n, pub2.boards.score[0].n], [5, 4, 13, 500 + 2*50 + 1]);
eq("pending heavy merged", pub2.boards.heavy.find(r => r.name === "同名").v, "发光中华鲟 11 斤");

// personal payload A: batch merged, isolation from B
labels = [];
const payA = fishBoardPayload(wdb, deps, st, { clientId:"qa-f-a" });
eq("payload A cold sql", labels, ["fish/board_fisher","fish/board_collection","points/row","fish/board_treasures"]);
eq("A me/gear/points/quest", [payA.me.total, payA.gear.bait_owned, payA.gear.combo, payA.points, payA.quest],
  [103, 6, 5, 141, { count:10, claimed:1 }]);
eq("A species merged pending", [payA.species["鲤鱼"], payA.species["发光中华鲟"]], [91, 2]);
eq("A treasures", payA.treasures.map(t => [t.item, t.n]), [["金币", 2]]);
eq("A cached flag", [payA.cached, payA.retryAfterMs > 0], [false, false]);
labels = [];
const payA2 = fishBoardPayload(wdb, deps, st, { clientId:"qa-f-a" });
eq("A hot personal zero sql cached", [labels, payA2.cached, payA2.me.total, payA2.points], [[], true, 103, 141]);
const payB = fishBoardPayload(wdb, deps, st, { clientId:"qa-f-b" });
eq("B isolation same-name", [payB.me.total, payB.points, payB.species, payB.treasures],
  [80, 222, { "鲤鱼":80 }, []]);
eq("payload no raw clientId", JSON.stringify([payA, payB]).includes("qa-f-"), false);
// guest: public only, defaults, no personal SQL beyond shared/recent hot
labels = [];
const payG = fishBoardPayload(wdb, deps, st, { clientId:null });
eq("guest defaults", [payG.me, payG.gear.rod, payG.points, payG.collection, labels],
  [null, 1, 0, [], []]);
// invalidation: room deletes personal entry -> next payload re-reads
st._fishPersonalCache.delete("qa-f-a"); st._collectionCache.delete("qa-f-a");
labels = [];
fishBoardPayload(wdb, deps, st, { clientId:"qa-f-a" });
eq("invalidate personal re-read", labels,
  ["fish/board_fisher","fish/board_collection","points/row","fish/board_treasures"]);

// restart consistency: new state (caches+batch lost), same DB.
// Settled data identical; unflushed batch gone from boards/personal
// (recovery of durable batch is room/settle path, not this read path).
const st2 = freshState();
labels = [];
const payR = fishBoardPayload(wdb, deps, st2, { clientId:"qa-f-a" });
eq("restart cold sql", labels, ["fish/board_public","fish/board_public",
  "fish/board_public","fish/board_public","fish/board_public","fish/board_public","fish/recent_cold_load",
  "fish/board_fisher","fish/board_collection","points/row","fish/board_treasures"]);
eq("restart settled only", [payR.me.total, payR.points, payR.boards.total[0].n, payR.recent.map(r=>r.fish)],
  [100, 111, 100, ["鲥鱼"]]);
eq("restart boards equal settled", payR.boards.total.map(r => r.n), [100, 80, 50]);
// collection lazy backfill (pre-existing write on read path): row with
// n>0 first_ts null backfills once from catches, then no write
db.execute("qa","setup","INSERT INTO fish_collection VALUES('qa-f-c','鲥鱼',4,1,NULL,NULL,0)");
db.execute("qa","setup","INSERT INTO fishers VALUES('qa-f-c','丙',50,4,?,1,0,0,0,'',0,?,0,0)",now,qday);
labels = [];
const payC = fishBoardPayload(wdb, deps, st2, { clientId:"qa-f-c" });
eq("backfill sql once", labels.filter(l => l.includes("backfill")),
  ["fish/collection_backfill","fish/collection_backfill_update"]);
eq("backfill detail", [payC.speciesDetail["鲥鱼"].max, payC.speciesDetail["鲥鱼"].first, payC.speciesDetail["鲥鱼"].traitMask], [12, now-5000, 0]);
st2._fishPersonalCache.delete("qa-f-c"); st2._collectionCache.delete("qa-f-c");
labels = [];
fishBoardPayload(wdb, deps, st2, { clientId:"qa-f-c" });
eq("backfill not repeated", labels.filter(l => l.includes("backfill")), []);
console.log("ALL PASS", n);
