import assert from "node:assert/strict";
import { LegacyObservation, LEGACY_TABLES, LEGACY_PATHS } from "../src/core/legacy-observation.js";
import { Db } from "../src/core/database.js";
import { SqlMetrics } from "../src/core/metrics.js";
import { makeSqlite } from "./sqlite-adapter.mjs";
import { migrateChatIdentity, toggleReaction, reactionCounts, deleteReactions } from "../src/modules/chat-reactions.js";

let n = 0;
const eq = (label, a, b) => { assert.deepEqual(a, b, label); n++; console.log("PASS", label); };

// Whitelist + counting semantics
const obs = new LegacyObservation(true, 1000);
obs.count("avatars", "read_fallback", 1);
obs.count("avatars", "read_fallback", 0);
obs.count("avatars", "write_dual", 1);
obs.count("mutes", "delete_dual", null);
obs.count("evil_table", "read_fallback", 5);      // rejected
obs.count("avatars", "evil_path", 5);             // rejected
obs.count("avatars", "read_fallback", 5, 0);      // zero calls ignored
const r = obs.report(3000);
eq("window", r.windowMs, 2000);
eq("avatars totals", r.byTable.avatars, { calls: 3, hits: 2, hitsUnknown: 0 });
eq("unknown hits tracked separately", r.byTable.mutes, { calls: 1, hits: 0, hitsUnknown: 1 });
eq("all tables present zero-filled", Object.keys(r.byTable).sort(), [...LEGACY_TABLES].sort());
eq("report keys carry no user data",
  Object.keys(r).sort(),
  ["byTable", "enabled", "enabledMs", "gapMs", "note", "rows", "since", "windowMs"]);
eq("enabledMs tracks live span", r.enabledMs, 2000);
eq("row keys are counts only",
  Object.keys(r.rows[0]).sort(),
  ["calls", "hits", "hitsUnknown", "path", "table"]);
for (const row of r.rows) {
  assert.ok(LEGACY_TABLES.includes(row.table) && LEGACY_PATHS.includes(row.path));
}
n++; console.log("PASS rows whitelist-only");

// Switch window semantics: initial disabled, off->on resets window+counts
// and records gap; repeating same state never resets; restart = fresh.
const off = new LegacyObservation(false, 1000);
off.count("avatars", "read_fallback", 1);
eq("initial disabled counts nothing", off.report(2000).byTable.avatars.calls, 0);
eq("initial disabled enabledMs 0", off.report(2000).enabledMs, 0);
off.setEnabled(true, 3000);
eq("off->on gap recorded", off.report(3000).gapMs, 2000);
eq("off->on window restarts", off.report(3000).since, 3000);
off.count("avatars", "read_fallback", 1);
off.setEnabled(true, 4000); // same state: no reset
eq("repeat enable does not reset", off.report(4000).byTable.avatars.calls, 1);
eq("repeat enable keeps since", off.report(4000).since, 3000);
off.setEnabled(false, 5000);
eq("enabledMs frozen at off", off.report(9000).enabledMs, 2000);
off.count("avatars", "read_fallback", 1);
eq("toggle off stops counting", off.report(9000).byTable.avatars.calls, 1);
off.setEnabled(false, 9500); // same state
off.setEnabled(true, 10000);
eq("re-enable resets counters", off.report(10000).byTable.avatars.calls, 0);
eq("re-enable gap = disabled span", off.report(10000).gapMs, 5000);
const restarted = new LegacyObservation(true, 20000);
eq("restart fresh window", [restarted.report(20000).since, restarted.report(20000).byTable.avatars.calls], [20000, 0]);

// Observation itself issues zero SQL (zero incremental row read/write)
const { sql, transactionSync } = makeSqlite();
const metrics = new SqlMetrics();
const db = new Db(sql, metrics, transactionSync);
db.legacyObs = new LegacyObservation(true);
const exec = (q, ...a) => db.execute("qa", "fixture", q, ...a);
exec("CREATE TABLE messages (id INTEGER PRIMARY KEY, recalled INTEGER NOT NULL DEFAULT 0)");
exec("CREATE TABLE reactions (msg_id INTEGER NOT NULL, name TEXT NOT NULL, emoji TEXT NOT NULL, client_id TEXT, PRIMARY KEY (msg_id, name, emoji))");
exec("CREATE TABLE feedback (id INTEGER PRIMARY KEY, name TEXT, kind TEXT, text TEXT, ts INTEGER, done INTEGER DEFAULT 0)");
exec("CREATE TABLE schema_meta (key TEXT PRIMARY KEY, value TEXT)");
migrateChatIdentity(db);
exec("INSERT INTO messages (id) VALUES (1), (2)");
const sqlBefore = metrics.report().totals.sqlCount;
for (let i = 0; i < 1000; i++) db.legacyObs.count("avatars", "read_fallback", 1);
db.legacyObs.report();
eq("1000 counts + report = 0 SQL", metrics.report().totals.sqlCount, sqlBefore);

// Reactions integration: guest write/read/delete + verified dual-read
const guest = { name: "游客甲", clientId: null, verifiedClientId: null };
const member = { name: "会员乙", clientId: "cid-b", verifiedClientId: "cid-b" };
toggleReaction(db, guest, 1, "👍");
let rep = db.legacyObs.report();
eq("guest write counted", rep.byTable.reactions.calls >= 2, true);
const guestRow = rep.rows.find((x) => x.table === "reactions" && x.path === "write_guest");
eq("write_guest 1/1", [guestRow.calls, guestRow.hits], [1, 1]);
toggleReaction(db, member, 1, "👍"); // canonical write + legacy existence check
rep = db.legacyObs.report();
eq("verified legacy existence read counted",
  rep.rows.find((x) => x.table === "reactions" && x.path === "read_fallback").calls, 1);
const counts = reactionCounts(db, [1, 2]);
eq("dual-read counts unchanged behavior", counts[1]["👍"], 2);
rep = db.legacyObs.report();
const dual = rep.rows.find((x) => x.table === "reactions" && x.path === "read_dual");
eq("read_dual hits = legacy rows", dual.hits >= 1, true);
toggleReaction(db, guest, 1, "👍"); // guest toggle off -> delete_guest, NOT cleanup
rep = db.legacyObs.report();
eq("guest cancel counted as delete_guest",
  rep.rows.find((x) => x.table === "reactions" && x.path === "delete_guest").hits, 1);
eq("guest cancel not in delete_cleanup",
  rep.rows.find((x) => x.table === "reactions" && x.path === "delete_cleanup"), undefined);
// Conflict: PK (msg_id,name,emoji) held by a different client_id row;
// existence check by legacy key misses, INSERT OR IGNORE silently no-ops.
// RETURNING must count calls+1 hits+0, never fabricate hit=1.
exec("INSERT INTO reactions (msg_id,name,client_id,emoji) VALUES (2,'游客甲','someone-else','🔥')");
toggleReaction(db, guest, 2, "🔥");
rep = db.legacyObs.report();
let wg = rep.rows.find((x) => x.table === "reactions" && x.path === "write_guest");
eq("conflict guest write hits=0", [wg.calls, wg.hits], [2, 1]);
toggleReaction(db, guest, 2, "💧"); // normal guest add
rep = db.legacyObs.report();
wg = rep.rows.find((x) => x.table === "reactions" && x.path === "write_guest");
eq("normal guest write hits verified", [wg.calls, wg.hits], [3, 2]);
deleteReactions(db, 1); // retention cleanup, affected rows unknown
rep = db.legacyObs.report();
eq("cleanup unknown-hits counted",
  rep.rows.find((x) => x.table === "reactions" && x.path === "delete_cleanup").hitsUnknown, 1);

// Disabled observer attached: behavior identical, nothing counted
db.legacyObs = new LegacyObservation(false);
toggleReaction(db, guest, 2, "❤️");
eq("disabled: reaction still works", reactionCounts(db, [2])[2]["❤️"], 1);
eq("disabled: zero counts", db.legacyObs.report().byTable.reactions.calls, 0);

// No observer attached (old callers): must not throw
delete db.legacyObs;
toggleReaction(db, member, 2, "❤️");
eq("no observer: no throw, counts work", reactionCounts(db, [2])[2]["❤️"], 2);

console.log(`legacy-observation: ${n} passed`);
