// Batch2 profile read-only: behavior-freeze对照 (self/other/same-name/
// unknown UID/rename/multi-tab/cold-hot cache/rate/payload/SQL/privacy).
import assert from "node:assert/strict";
import { makeSqlite } from "./sqlite-adapter.mjs";
import { Db } from "../src/core/database.js";
import { SqlMetrics } from "../src/core/metrics.js";
import { handleProfile } from "../src/modules/chat-profile.js";
const { sql, transactionSync } = makeSqlite();
const db = new Db(sql, new SqlMetrics(), transactionSync);
let n = 0; const eq = (l, g, e) => { assert.deepEqual(g, e, l); console.log("PASS " + l); n++; };
for (const q of [
 "CREATE TABLE messages(id INTEGER PRIMARY KEY,name TEXT,client_id TEXT,kind TEXT,ts INTEGER)",
 "INSERT INTO messages VALUES(1,'same','a','text',100),(2,'same','a','image',200),(3,'same','b','text',300),(4,'same',NULL,'text',50)",
 "CREATE TABLE song_log(id INTEGER PRIMARY KEY,name TEXT,client_id TEXT,title TEXT)",
 "INSERT INTO song_log VALUES(1,'same','a','songA'),(2,'same',NULL,'legacySong')",
 "CREATE TABLE profile_stats(name TEXT PRIMARY KEY,wins INT,losses INT)",
 "INSERT INTO profile_stats VALUES('same',9,9)",
 "CREATE TABLE profile_stats_by_client(client_id TEXT PRIMARY KEY,wins INT,losses INT)",
 "INSERT INTO profile_stats_by_client VALUES('a',3,1),('b',5,2)",
 "CREATE TABLE signatures(name TEXT PRIMARY KEY,sig TEXT)", "INSERT INTO signatures VALUES('same','legacySig')",
 "CREATE TABLE avatars(name TEXT PRIMARY KEY,image_id TEXT)", "INSERT INTO avatars VALUES('same','legacyAv')",
]) db.execute("qa", "setup", q);
const users = { a: { client_id: "a", uid: "uidA", name: "same", sig: "sigA", avatar_image_id: "avA" },
  b: { client_id: "b", uid: "uidB", name: "same", sig: null, avatar_image_id: null } };
function ctx(opts = {}) {
  const events = [], sent = [], obs = []; let sqlCount = 0;
  const wrap = f => (m, a, ...r) => { sqlCount++; events.push("sql:" + a); return f(m, a, ...r); };
  const state = opts.state || {};
  const c = { db: { queryOne: wrap(db.queryOne.bind(db)), queryAll: wrap(db.queryAll.bind(db)) },
    metrics: { cacheHit: (m, a, hit) => events.push("cache:" + hit) },
    legacyObs: { count: (t, p, h) => obs.push([t, p, h]) }, state,
    quotaLevel: () => opts.level || 0,
    rateOk: (k, lim, win) => { events.push("rate:" + k + ":" + lim + ":" + win); return opts.rate !== false; },
    resolveTarget: (m) => { events.push("resolve");
      if (m.targetUid === "uidA") return { clientId: "a", uid: "uidA", name: users.a.name, online: true };
      if (m.targetUid === "uidB") return { clientId: "b", uid: "uidB", name: "same", online: false };
      if (m.targetUid) return null; // unknown UID: no name fallback
      if (m.target === "same") return null; // ambiguous same-name
      if (m.target === "guest") return { clientId: null, uid: null, name: "guest", online: true };
      return null; },
    capMap: (map, cap) => { while (map.size > cap) map.delete(map.keys().next().value); },
    userRow: id => users[id] || null,
    memberRow: id => id === "a" ? { level: 2, until: Date.now() + 1e6 } : null,
    pointsRow: id => id === "a" ? { points: 10, streak: 3 } : { points: 7, streak: 1 },
    send: o => { events.push("send"); sent.push(o); } };
  return { c, events, sent, obs, state, sql: () => sqlCount };
}
const A = { name: "same", clientId: "a" }, B = { name: "same", clientId: "b" };
// rate first, reject silent zero sql
let t = ctx({ rate: false }); handleProfile(t.c, A, { targetUid: "uidA" });
eq("rate reject first silent", [t.events, t.sent.length, t.sql()], [["rate:profileAt:30:60000"], 0, 0]);
// unknown UID + ambiguous same-name: silent, no sql, no fallback to other person
t = ctx(); handleProfile(t.c, A, { targetUid: "nope", target: "same" }); handleProfile(t.c, A, { target: "same" });
eq("unknown uid/ambiguous silent", [t.sent.length, t.sql()], [0, 0]);
// self cold: fields, legacy NULL merge, canonical sig/avatar/stats, no clientId leak
t = ctx(); handleProfile(t.c, A, { targetUid: "uidA" });
const p = t.sent[0];
eq("self payload", [p.type, p.name, p.uid, p.msgCount, p.imageCount, p.firstSeen, p.lastSeen, p.online, p.songs, p.sig, p.avatarId, p.wins, p.losses, p.memberLevel, p.points, p.streak],
  ["profile", "same", "uidA", 3, 1, 50, 200, true, ["songA", "legacySong"], "sigA", "avA", 3, 1, 2, 10, 3]);
eq("payload no clientId/privacy", ["clientId" in p, "client_id" in p, JSON.stringify(p).includes('"a"')], [false, false, false]);
eq("cold sql count", t.sql(), 5); // msg client+legacy, songs client+legacy, stats client
eq("legacy obs", t.obs, [["messages", "read_fallback", 1], ["song_log", "read_fallback", 1]]);
// hot cache: same state, zero sql, cached flag; multi-tab same client same rateKey
const state = t.state; const t2 = ctx({ state }); handleProfile(t2.c, A, { targetUid: "uidA" });
eq("hot cache zero sql", [t2.sql(), t2.sent[0].cached, t2.sent[0].msgCount], [0, true, 3]);
// other same-name person distinct: b stats/sig fallback legacy, points own
t = ctx(); handleProfile(t.c, A, { targetUid: "uidB" });
eq("same-name other distinct", [t.sent[0].uid, t.sent[0].msgCount, t.sent[0].wins, t.sent[0].sig, t.sent[0].avatarId, t.sent[0].points, t.sent[0].online],
  ["uidB", 2, 5, "legacySig", "legacyAv", 7, false]);
// guest target: no client aggregates beyond legacy name, zeroed member/points
t = ctx(); handleProfile(t.c, A, { target: "guest" });
eq("guest payload", [t.sent[0].uid, t.sent[0].msgCount, t.sent[0].wins, t.sent[0].points], [null, 0, 0, 0]);
// rename: cache invalidated by uid (room invalidateIdentityDisplay), new name served, uid stable
users.a = { ...users.a, name: "renamed" };
const t3 = ctx({ state }); state._profileCache.delete("uidA"); state._songCache.delete("uidA");
handleProfile(t3.c, A, { targetUid: "uidA" });
eq("rename new name same uid", [t3.sent[0].name, t3.sent[0].uid, t3.sql() > 0], ["renamed", "uidA", true]);
// quota L2: fresh cache within 30s window still cached (TTL switch only)
const t4 = ctx({ state, level: 2 }); handleProfile(t4.c, B, { targetUid: "uidA" });
eq("L2 hot cache", [t4.sql(), t4.sent[0].cached], [0, true]);
console.log(`profile-service ${n} assertions passed`);
