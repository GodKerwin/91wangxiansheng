// Release rehearsal (local only): stock-fixture migration 20270108 ->
// 20270111/12/13, idempotent rerun, data preservation, and rollback
// compatibility (old code reads/writes ignoring new cols/tables).
// No production, no push. Save-password NOT implemented.
import assert from "node:assert/strict";
import { Db } from "../src/core/database.js";
import { SqlMetrics } from "../src/core/metrics.js";
import { makeSqlite } from "./sqlite-adapter.mjs";
import { migrateFishAuto, migrateOfflineCursor } from "../src/modules/fish-auto.js";
import { migrateChatIdentity } from "../src/modules/chat-reactions.js";
import { migrateMentions } from "../src/core/mentions.js";
import { migratePunishmentQuarantine } from "../src/core/punishment.js";
import { reconcileProfileLegacy, reconcileStatsLegacy,
  reconcilePunishmentLegacy } from "../src/core/legacy-exit.js";

let n = 0;
const eq = (label, a, b) => { assert.deepEqual(a, b, label); n++; console.log("PASS", label); };

const { sql, transactionSync } = makeSqlite();
const metrics = new SqlMetrics();
const db = new Db(sql, metrics, transactionSync);
const e = (q, ...a) => db.execute("qa", "fx", q, ...a);
const one = (q, ...a) => db.queryOne("qa", "fx", q, ...a);

// --- Stock fixture at schema 20270108 (pre-candidate shapes) ---
e("CREATE TABLE schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
e("INSERT INTO schema_meta VALUES ('version','20270108')");
e("CREATE TABLE fishers (client_id TEXT PRIMARY KEY, name TEXT, total INTEGER DEFAULT 0)");
e("CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, text TEXT, ts INTEGER, recalled INTEGER DEFAULT 0)");
e("CREATE TABLE feedback (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, kind TEXT, text TEXT, ts INTEGER, done INTEGER DEFAULT 0)");
e("CREATE TABLE reactions (msg_id INTEGER, name TEXT, client_id TEXT, emoji TEXT, PRIMARY KEY (msg_id, name, emoji))");
e("CREATE TABLE users (client_id TEXT PRIMARY KEY, uid TEXT, name TEXT, avatar_image_id INTEGER, sig TEXT, poke_txt TEXT)");
e("CREATE INDEX idx_users_name ON users(name)");
e("CREATE TABLE avatars (name TEXT PRIMARY KEY, image_id INTEGER, ts INTEGER)");
e("CREATE TABLE signatures (name TEXT PRIMARY KEY, sig TEXT, ts INTEGER)");
e("CREATE TABLE poke_texts (name TEXT PRIMARY KEY, txt TEXT, ts INTEGER)");
e("CREATE TABLE profile_stats (name TEXT PRIMARY KEY, wins INTEGER, losses INTEGER)");
e("CREATE TABLE profile_stats_by_client (client_id TEXT PRIMARY KEY, wins INTEGER, losses INTEGER)");
e("CREATE TABLE mutes (name TEXT PRIMARY KEY, until INTEGER)");
e("CREATE TABLE mutes_by_client (client_id TEXT PRIMARY KEY, name TEXT, until INTEGER)");
e("CREATE TABLE bot_strikes (name TEXT PRIMARY KEY, cnt INTEGER, ts INTEGER)");
e("CREATE TABLE bot_strikes_by_client (client_id TEXT PRIMARY KEY, cnt INTEGER, ts INTEGER)");
db.transaction("qa", "seed", () => {
  e("INSERT INTO fishers VALUES ('c1','存量甲',42)");
  e("INSERT INTO messages (name,text,ts) VALUES ('存量甲','旧消息',1)");
  e("INSERT INTO feedback (name,kind,text,ts) VALUES ('存量甲','bug','旧反馈',1)");
  e("INSERT INTO reactions VALUES (1,'存量甲','legacy:存量甲','👍')");
  e("INSERT INTO users VALUES ('c1','aaaaaaaaaaaaaaaa','存量甲',5,'签','戳')");
  e("INSERT INTO avatars VALUES ('存量甲',5,1)");
  e("INSERT INTO signatures VALUES ('存量甲','签',1)");
  e("INSERT INTO poke_texts VALUES ('存量甲','戳',1)");
  e("INSERT INTO profile_stats VALUES ('存量甲',3,1)");
  e("INSERT INTO profile_stats_by_client VALUES ('c1',3,1)");
  e("INSERT INTO mutes VALUES ('存量甲',9999999999999)");
  e("INSERT INTO mutes_by_client VALUES ('c1','存量甲',9999999999999)");
  e("INSERT INTO bot_strikes VALUES ('存量甲',1,9)");
  e("INSERT INTO bot_strikes_by_client VALUES ('c1',1,9)");
});

// --- Migration sequence exactly as constructor gate (>=20270108) ---
const q0 = metrics.report().totals, t0 = Date.now();
migrateFishAuto(db); migrateChatIdentity(db); migrateMentions(db); migratePunishmentQuarantine(db); migrateOfflineCursor(db);
const q1 = metrics.report().totals;
console.log(`migration 20270108->20270117: sql=${q1.sqlCount - q0.sqlCount} adapterRowsRead=${q1.rowsRead - q0.rowsRead} rowsWritten=${q1.rowsWritten - q0.rowsWritten} ms=${Date.now() - t0}`);
eq("schema version 20270117", one("SELECT value FROM schema_meta WHERE key='version'").value, "20270117");
eq("fishers stock preserved + auto_since default",
  {...one("SELECT total, auto_since FROM fishers WHERE client_id='c1'")}, { total: 42, auto_since: 0 });
eq("messages stock preserved, mentions NULL",
  {...one("SELECT text, mentions FROM messages WHERE id=1")}, { text: "旧消息", mentions: null });
eq("feedback stock preserved, client_id NULL (no guessed owner)",
  {...one("SELECT text, client_id FROM feedback WHERE id=1")}, { text: "旧反馈", client_id: null });
eq("legacy reaction preserved",
  one("SELECT COUNT(*) AS n FROM reactions").n, 1);
eq("new tables exist empty",
  [one("SELECT COUNT(*) AS n FROM reactions_by_client").n,
   one("SELECT COUNT(*) AS n FROM fish_offline_pending").n], [0, 0]);

// Idempotent rerun (constructor gate would skip, direct rerun must be safe)
migrateFishAuto(db); migrateChatIdentity(db); migrateMentions(db); migratePunishmentQuarantine(db); migrateOfflineCursor(db);
eq("migration rerun idempotent, version stable",
  one("SELECT value FROM schema_meta WHERE key='version'").value, "20270117");
eq("rerun preserves stock", one("SELECT total FROM fishers WHERE client_id='c1'").total, 42);

// Six-table reconcile on migrated stock: all match, exitReady per table
// (evidence only; this rehearsal does NOT stop dual-write or drop).
const all = { ...reconcileProfileLegacy(db), ...reconcileStatsLegacy(db),
  ...reconcilePunishmentLegacy(db) };
eq("migrated stock six-table reconcile match",
  Object.values(all).map((r) => [r.rows, r.valueMatch, r.exitReady]),
  Array(6).fill([1, 1, true]));

// --- Rollback rehearsal: old code (pre-20270111 shapes) against migrated
// DB. Old reads/writes name only old cols/tables; new cols/tables are
// additive and ignored. No DROP needed to roll back code. ---
e("INSERT INTO messages (name,text,ts) VALUES ('存量甲','回滚期消息',2)");
e("INSERT INTO feedback (name,kind,text,ts) VALUES ('存量甲','other','回滚期反馈',2)");
e("INSERT INTO reactions VALUES (2,'存量甲','legacy:存量甲','🎉')");
e("UPDATE fishers SET total = total + 1 WHERE client_id='c1'");
eq("old-code writes succeed on migrated DB",
  [one("SELECT COUNT(*) AS n FROM messages").n,
   one("SELECT COUNT(*) AS n FROM feedback").n,
   one("SELECT total FROM fishers WHERE client_id='c1'").total], [2, 2, 43]);
eq("old-code history read shape intact",
  db.queryAll("qa", "old", "SELECT id,name,text,ts FROM messages ORDER BY id").length, 2);
// Rollback-period NEW data (old code only knows legacy shapes): a new
// user appears, old code writes legacy six + message/feedback/reaction.
// Re-upgrade must keep every row readable; reconcile must surface the
// missing canonical values (exitReady=false), never silently lose them.
db.transaction("qa", "rollback_new_user", () => {
  e("INSERT INTO users (client_id,uid,name) VALUES ('c2','bbbbbbbbbbbbbbbb','回滚乙')");
  e("INSERT INTO avatars VALUES ('回滚乙',7,3)");
  e("INSERT INTO signatures VALUES ('回滚乙','新签',3)");
  e("INSERT INTO poke_texts VALUES ('回滚乙','新戳',3)");
  e("INSERT INTO profile_stats VALUES ('回滚乙',1,0)");
  e("INSERT INTO mutes VALUES ('回滚乙',9999999999999)");
  e("INSERT INTO bot_strikes VALUES ('回滚乙',1,10)");
  e("INSERT INTO messages (name,text,ts) VALUES ('回滚乙','回滚期新用户消息',3)");
  e("INSERT INTO feedback (name,kind,text,ts) VALUES ('回滚乙','bug','回滚期新反馈',3)");
  e("INSERT INTO reactions VALUES (3,'回滚乙','legacy:回滚乙','👍')");
  e("INSERT INTO fishers (client_id,name,total) VALUES ('c2','回滚乙',5)");
});
// Re-upgrade after rollback period: migrations rerun clean, version back.
migrateFishAuto(db); migrateChatIdentity(db); migrateMentions(db); migratePunishmentQuarantine(db); migrateOfflineCursor(db);
eq("re-upgrade after rollback clean",
  one("SELECT value FROM schema_meta WHERE key='version'").value, "20270117");
eq("rollback-period assets readable after re-upgrade",
  [one("SELECT total FROM fishers WHERE client_id='c2'").total,
   one("SELECT COUNT(*) AS n FROM messages WHERE name='回滚乙'").n,
   one("SELECT COUNT(*) AS n FROM feedback WHERE name='回滚乙'").n,
   one("SELECT COUNT(*) AS n FROM reactions WHERE name='回滚乙'").n],
  [5, 1, 1, 1]);
const after = { ...reconcileProfileLegacy(db), ...reconcileStatsLegacy(db),
  ...reconcilePunishmentLegacy(db) };
eq("rollback-period legacy rows preserved, canonical gap surfaced",
  Object.values(after).map((r) => [r.rows, r.unique, r.valueMatch, r.canonicalMissing, r.exitReady]),
  Array(6).fill([2, 2, 1, 1, false]));
eq("rollback mute legacy fallback readable (old shape)",
  one("SELECT until FROM mutes WHERE name='回滚乙'").until, 9999999999999);

console.log(`release-rehearsal: ${n} passed`);
