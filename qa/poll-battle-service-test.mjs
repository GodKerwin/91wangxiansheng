// Batch4 poll+battle read-only对照: multi-identity myChoice isolation,
// ended-poll cache (anonymous only), empty list, replay id/missing,
// pagination offset cap, SQL labels/counts. Writes untouched.
import assert from "node:assert/strict";
import { makeSqlite } from "./sqlite-adapter.mjs";
import { Db } from "../src/core/database.js";
import { SqlMetrics } from "../src/core/metrics.js";
import { uidOf } from "../src/core/identity.js";
import { pollSnapshots, pollSnapshot, battleList, battleReplay } from "../src/modules/chat-poll-battle-read.js";
const { sql, transactionSync } = makeSqlite();
const metrics = new SqlMetrics();
const db = new Db(sql, metrics, transactionSync);
let n = 0; const eq = (l, g, e) => { assert.deepEqual(g, e, l); console.log("PASS " + l); n++; };
let sqlCount = 0; const labels = [];
const wrap = f => (m, a, ...r) => { sqlCount++; labels.push(m + "/" + a); return f(m, a, ...r); };
const wdb = { queryAll: wrap(db.queryAll.bind(db)), queryOne: wrap(db.queryOne.bind(db)) };
const cap = (m, c) => { while (m.size > c) m.delete(m.keys().next().value); };
const now = Date.now();
for (const q of [
 "CREATE TABLE polls(id INTEGER PRIMARY KEY,creator TEXT,creator_client_id TEXT,question TEXT,options TEXT,created INTEGER,ends INTEGER)",
 "CREATE TABLE poll_votes(poll_id INTEGER,client_id TEXT,choice INTEGER,PRIMARY KEY(poll_id,client_id))",
 "CREATE TABLE battles(id INTEGER PRIMARY KEY,data TEXT,ts INTEGER)",
]) db.execute("qa", "setup", q);
db.execute("qa", "setup", "INSERT INTO polls VALUES(1,'甲','qa-a','去哪玩',?, ?, ?)", JSON.stringify(["海边", "山里"]), now - 1000, now + 600000);
db.execute("qa", "setup", "INSERT INTO polls VALUES(2,'乙','qa-b','吃什么',?, ?, ?)", JSON.stringify(["火锅", "烧烤", "面"]), now - 2000, now - 1000);
for (const [p, c, ch] of [[1, "qa-a", 0], [1, "qa-b", 1], [1, "qa-c", 1], [2, "qa-a", 2], [2, "qa-b", 2]])
  db.execute("qa", "setup", "INSERT INTO poll_votes VALUES(?,?,?)", p, c, ch);
// multi-identity: same poll, each sees only own myChoice; counts shared
const cache = new Map();
sqlCount = 0; labels.length = 0;
const sa = pollSnapshot(wdb, metrics, cache, cap, 1, "qa-a");
eq("poll A snapshot", [sa.counts, sa.total, sa.myChoice, sa.creatorUid === uidOf("qa-a")], [[1, 2], 3, 0, true]);
eq("poll A sql", [sqlCount, labels], [3, ["poll/snapshot_batch_polls", "poll/snapshot_batch_votes", "poll/snapshot_batch_mine"]]);
const sb = pollSnapshot(wdb, metrics, cache, cap, 1, "qa-b");
eq("poll B myChoice isolated", [sb.myChoice, sb.counts], [1, [1, 2]]);
const sc = pollSnapshot(wdb, metrics, cache, cap, 1, "qa-d");
eq("poll non-voter myChoice null", sc.myChoice, null);
eq("poll raw clientId absent", JSON.stringify(sa).includes("qa-a"), false);
// anonymous ended poll: cached after first read, second read 0 SQL,
// and cached snapshot carries myChoice null (no identity leak)
sqlCount = 0; labels.length = 0;
const e1 = pollSnapshot(wdb, metrics, cache, cap, 2, null);
eq("ended poll counts", [e1.counts, e1.total, e1.myChoice], [[0, 0, 2], 2, null]);
eq("ended first sql", sqlCount, 2);
sqlCount = 0;
const e2 = pollSnapshot(wdb, metrics, cache, cap, 2, null);
eq("ended cached 0 sql", [sqlCount, e2.counts], [0, [0, 0, 2]]);
// identified read of ended poll bypasses cache (own choice), still isolated
sqlCount = 0;
const e3 = pollSnapshot(wdb, metrics, cache, cap, 2, "qa-a");
eq("ended identified bypass", [sqlCount, e3.myChoice], [3, 2]);
eq("cache still anonymous", cache.get(2).myChoice, null);
// batch + missing/empty
eq("empty ids", pollSnapshots(wdb, metrics, cache, cap, [], "qa-a").size, 0);
eq("missing poll null", pollSnapshot(wdb, metrics, cache, cap, 999, "qa-a"), null);
const batch = pollSnapshots(wdb, metrics, cache, cap, [1, 1, 2], "qa-b");
eq("batch dedupe choices", [batch.size, batch.get(1).myChoice, batch.get(2).myChoice], [2, 1, 2]);
// battle empty list / replay missing
sqlCount = 0; labels.length = 0;
eq("battle empty list", battleList(wdb, 0), { rows: [], offset: 0, done: true });
eq("battle empty sql", [sqlCount, labels], [1, ["battle/select_battles"]]);
eq("replay missing null", battleReplay(wdb, 999, 123), null);
eq("replay bad id null", battleReplay(wdb, "x", 123), null);
// battles: 20 rows + 1 malformed, pagination 15/page, offset cap 300
for (let i = 1; i <= 20; i++)
  db.execute("qa", "setup", "INSERT INTO battles VALUES(?,?,?)", i,
    JSON.stringify({ a: { name: "甲" + i }, b: { name: "乙" + i }, fromUid: "ua" + i, toUid: "ub" + i, winner: "甲" + i, winnerUid: "ua" + i }), now + i);
db.execute("qa", "setup", "INSERT INTO battles VALUES(21,'not-json',?)", now + 21);
const p1 = battleList(wdb, 0);
eq("battle page1", [p1.rows.length, p1.rows[0].id, p1.done, p1.offset], [14, 20, true, 0]); // malformed 21 dropped
eq("battle row fields", p1.rows[0], { id: 20, a: "甲20", aUid: "ua20", b: "乙20", bUid: "ub20", winner: "甲20", winnerUid: "ua20", ts: now + 20 });
const p2 = battleList(wdb, 15);
eq("battle page2", [p2.rows.map(r => r.id), p2.done], [[6, 5, 4, 3, 2, 1], true]);
eq("battle offset cap", battleList(wdb, 999999).offset, 300);
eq("battle offset floor", battleList(wdb, -5).offset, 0);
// replay by id: markers set, stored fields preserved
sqlCount = 0; labels.length = 0;
const rep = battleReplay(wdb, 20, 4242);
eq("replay fields", [rep.a.name, rep.winnerUid, rep.startedAt, rep.replay], ["甲20", "ua20", 4242, true]);
eq("replay sql", [sqlCount, labels], [1, ["battle/select_battles"]]);
console.log("ALL PASS", n);
