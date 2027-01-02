// Batch3 music public read paths: behavior-freeze对照 (empty state,
// snapshot privacy/vote count/queue, song history canonical+legacy cap,
// SQL counts). Writes/alarm/broadcast stay in the room, untouched here.
import assert from "node:assert/strict";
import { makeSqlite } from "./sqlite-adapter.mjs";
import { Db } from "../src/core/database.js";
import { SqlMetrics } from "../src/core/metrics.js";
import { loadMusicState, publicMusicSnapshot, songHistory } from "../src/modules/chat-music.js";
const { sql, transactionSync } = makeSqlite();
const db = new Db(sql, new SqlMetrics(), transactionSync);
let n = 0; const eq = (l, g, e) => { assert.deepEqual(g, e, l); console.log("PASS " + l); n++; };
let sqlCount = 0; const labels = [];
const wrap = f => (m, a, ...r) => { sqlCount++; labels.push(m + "/" + a); return f(m, a, ...r); };
const wdb = { queryAll: wrap(db.queryAll.bind(db)), queryOne: wrap(db.queryOne.bind(db)) };
for (const q of [
 "CREATE TABLE music_state(id INTEGER PRIMARY KEY CHECK(id=1),data TEXT NOT NULL)",
 "CREATE TABLE song_log(id INTEGER PRIMARY KEY,name TEXT,client_id TEXT,title TEXT)",
 "INSERT INTO song_log VALUES(1,'same','a','songA1'),(2,'same','a','songA2'),(3,'same',NULL,'legacy1'),(4,'same',NULL,'legacy2'),(5,'other','b','songB')",
]) db.execute("qa", "setup", q);
// empty queue state, 1 SQL
eq("empty state", loadMusicState(wdb), { current: null, queue: [], startedAt: 0, pausedAt: 0, playing: false });
eq("empty load sql", [sqlCount, labels], [1, ["music/select_music_state"]]);
eq("empty snapshot", publicMusicSnapshot(loadMusicState(wdb)),
  { current: null, queue: [], startedAt: 0, pausedAt: 0, playing: false, skipVoteCount: 0 });
// playing + queue + votes: snapshot strips voter identities/token/clientId
const state = { current: { id: "s1", title: "T", by: "甲", byUid: "uidA", duration: 180 },
  queue: [{ id: "s2", title: "Q", by: "乙", byUid: "uidB" }],
  startedAt: 1000, pausedAt: 0, playing: true,
  skipVotes: [{ uid: "uidB" }, { uid: "uidC" }], musicToken: "secret", clientId: "raw-a" };
db.execute("qa", "setup", "INSERT INTO music_state VALUES(1,?)", JSON.stringify(state));
sqlCount = 0; labels.length = 0;
const snap = publicMusicSnapshot(loadMusicState(wdb));
eq("snapshot fields", [snap.current.id, snap.queue.length, snap.queue[0].byUid, snap.playing, snap.skipVoteCount],
  ["s1", 1, "uidB", true, 2]);
eq("snapshot no votes/token/clientId",
  ["skipVotes" in snap, "musicToken" in snap, "clientId" in snap,
   JSON.stringify(snap).includes("uidC"), JSON.stringify(snap).includes("secret")],
  [false, false, false, false, false]);
eq("snapshot load sql", [sqlCount, labels], [1, ["music/select_music_state"]]);
// normal vs admin: same public snapshot, no privilege fields either way
eq("admin snapshot identical", publicMusicSnapshot(state), snap);
// legacy string votes counted, identities still stripped
eq("legacy votes count only",
  publicMusicSnapshot({ ...state, skipVotes: ["旧昵称"] }).skipVoteCount, 1);
// song history: canonical first + legacy NULL merge, cap 5, obs counted
const obs = []; const legacyObs = { count: (t, p, h) => obs.push([t, p, h]) };
sqlCount = 0; labels.length = 0;
eq("history merge order", songHistory(wdb, legacyObs, { clientId: "a", name: "same" }),
  ["songA2", "songA1", "legacy2", "legacy1"]);
eq("history sql labels", labels, ["profile/songs_client", "profile/songs_legacy"]);
eq("history legacy obs", obs, [["song_log", "read_fallback", 2]]);
// guest (no clientId): legacy only, 1 SQL
sqlCount = 0; labels.length = 0;
eq("guest history", songHistory(wdb, legacyObs, { clientId: null, name: "same" }), ["legacy2", "legacy1"]);
eq("guest history sql", [sqlCount, labels], [1, ["profile/songs_legacy"]]);
// limit clamp: >5 capped, canonical full page skips legacy query
for (let i = 6; i <= 10; i++)
  db.execute("qa", "setup", "INSERT INTO song_log VALUES(?,'same','a',?)", i, "songA" + i);
sqlCount = 0; labels.length = 0;
eq("history cap 5", songHistory(wdb, legacyObs, { clientId: "a", name: "same", limit: 99 }).length, 5);
eq("full canonical skips legacy sql", labels, ["profile/songs_client"]);
console.log(`music-service ${n} assertions passed`);
