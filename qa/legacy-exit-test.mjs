// Legacy-exit reconcile: users(name IN) hard cap + overflow probe
// (GPT fix3 #1), punishment dry-run reconcile. Local sqlite only.
import assert from "node:assert/strict";
import { reconcileProfileLegacy, reconcileStatsLegacy,
  reconcilePunishmentLegacy, USERS_LOOKUP_CAP } from "../src/core/legacy-exit.js";
import { Db } from "../src/core/database.js";
import { SqlMetrics } from "../src/core/metrics.js";
import { makeSqlite } from "./sqlite-adapter.mjs";

let n = 0;
const eq = (label, a, b) => { assert.deepEqual(a, b, label); n++; console.log("PASS", label); };

function fixture() {
  const { sql, transactionSync } = makeSqlite();
  const metrics = new SqlMetrics();
  const db = new Db(sql, metrics, transactionSync);
  const e = (q, ...a) => db.execute("qa", "fx", q, ...a);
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
  e("CREATE TABLE legacy_punishment_quarantine (id INTEGER PRIMARY KEY AUTOINCREMENT, source_table TEXT, name TEXT, cnt INTEGER, ts INTEGER, until INTEGER, reason TEXT, state TEXT DEFAULT 'pending', created INTEGER, owner_client_id TEXT)");
  e("CREATE INDEX idx_quarantine_pending ON legacy_punishment_quarantine(state, source_table, name)");
  return { db, e, metrics };
}
const user = (e, cid, name, avatar = null) =>
  e("INSERT INTO users VALUES (?,?,?,?,NULL,NULL)", cid, cid.padEnd(16, "0").slice(0, 16), name, avatar);

// --- 501 same-name fan-out: one legacy row, 501 owners ---
{
  const { db, e, metrics } = fixture();
  db.transaction("qa", "seed", () => {
    for (let i = 0; i < 501; i++) user(e, "dup-" + i, "高扇出", 7);
    user(e, "solo-1", "独一", 7);
    e("INSERT INTO avatars VALUES ('高扇出',7,1)");
    e("INSERT INTO avatars VALUES ('独一',7,1)");
    e("INSERT INTO profile_stats VALUES ('高扇出',3,1)");
    e("INSERT INTO profile_stats VALUES ('独一',3,1)");
    e("INSERT INTO profile_stats_by_client VALUES ('solo-1',3,1)");
    // poison: if stats lookup touched a dup owner it would still match;
    // query-count assertion below proves it never runs for ambiguous.
    e("INSERT INTO profile_stats_by_client VALUES ('dup-0',3,1)");
  });
  const q0 = metrics.report().totals, t0 = Date.now();
  const rec = reconcileProfileLegacy(db).avatars;
  const st = reconcileStatsLegacy(db).profile_stats;
  const q1 = metrics.report().totals;
  console.log(`fanout501 profile+stats: sql=${q1.sqlCount - q0.sqlCount} rowsRead=${q1.rowsRead - q0.rowsRead} rowsWritten=${q1.rowsWritten - q0.rowsWritten} ms=${Date.now() - t0}`);
  // Page = 2 names, cap = 5; 501+1 owners overflow the probe.
  eq("cap formula 2n+1", USERS_LOOKUP_CAP(2), 5);
  eq("501 fan-out overflow flagged incomplete", [rec.overflowPages, rec.incomplete, rec.exitReady], [1, true, false]);
  eq("501 fan-out ambiguous definite", rec.ambiguous, 1);
  eq("truncated sighting not unique (solo unverified)", [rec.unique, rec.unverified, rec.valueMatch], [0, 1, 0]);
  eq("stats overflow same classification", [st.ambiguous, st.unverified, st.unique, st.exitReady], [1, 1, 0, false]);
  eq("reconcile zero row-write", q1.rowsWritten - q0.rowsWritten, 0);
  // Bounded reads: page(2)+users capped(5) per table x2 tables, no 501 scan return.
  eq("fan-out rowsRead bounded by cap", (q1.rowsRead - q0.rowsRead) <= 20, true);
  const plan = db.queryAll("qa", "plan",
    "EXPLAIN QUERY PLAN SELECT client_id,name,avatar_image_id AS v FROM users WHERE name IN (?,?) LIMIT ?",
    "a", "b", 5).map((r) => r.detail).join(" | ");
  console.log("EXPLAIN users capped lookup (no ORDER BY):", plan);
  eq("EXPLAIN capped lookup SEARCH idx_users_name", /SEARCH.*idx_users_name/.test(plan), true);
  eq("EXPLAIN capped lookup no TEMP B-TREE", /TEMP B-TREE/.test(plan), false);
}

// --- Boundary: total owners < cap (5) proven complete; == cap is
// conservatively overflow (probe row may hide truncation) ---
for (const [owners, overflow] of [[3, false], [4, true]]) {
  const { db, e } = fixture();
  db.transaction("qa", "seed", () => {
    for (let i = 0; i < owners; i++) user(e, "b-" + i, "边界名", 1);
    user(e, "b-solo", "边界独", 1);
    e("INSERT INTO avatars VALUES ('边界名',1,1)");
    e("INSERT INTO avatars VALUES ('边界独',1,1)");
  });
  const rec = reconcileProfileLegacy(db).avatars;
  eq(`boundary owners=${owners} overflow=${overflow}`,
    [rec.overflowPages > 0, rec.ambiguous, rec.unique, rec.unverified],
    [overflow, 1, overflow ? 0 : 1, overflow ? 1 : 0]);
}

// --- No overflow: unique-only by_client lookup (stats + punishment) ---
{
  const { db, e, metrics } = fixture();
  db.transaction("qa", "seed", () => {
    user(e, "u-1", "甲"); user(e, "u-2", "乙"); user(e, "u-3", "乙");
    e("INSERT INTO profile_stats VALUES ('甲',2,0)");
    e("INSERT INTO profile_stats VALUES ('乙',9,9)");
    e("INSERT INTO profile_stats VALUES ('丙',1,1)");
    e("INSERT INTO profile_stats_by_client VALUES ('u-1',2,0)");
    e("INSERT INTO mutes VALUES ('甲',9999999999999)");
    e("INSERT INTO mutes VALUES ('乙',9999999999999)");
    e("INSERT INTO mutes VALUES ('丙',1)"); // expired orphan still blocks
    e("INSERT INTO mutes_by_client VALUES ('u-1','甲',9999999999999)");
    e("INSERT INTO bot_strikes VALUES ('甲',2,12345)");
    e("INSERT INTO bot_strikes_by_client VALUES ('u-1',2,12345)");
  });
  const st = reconcileStatsLegacy(db).profile_stats;
  eq("stats unique/ambiguous/orphan/match", [st.unique, st.ambiguous, st.orphan, st.valueMatch, st.incomplete],
    [1, 1, 1, 1, false]);
  const pun = reconcilePunishmentLegacy(db);
  eq("mutes reconcile counts", [pun.mutes.rows, pun.mutes.unique, pun.mutes.ambiguous,
    pun.mutes.orphan, pun.mutes.valueMatch, pun.mutes.exitReady], [3, 1, 1, 1, 1, false]);
  eq("bot_strikes reconcile match exitReady", [pun.bot_strikes.valueMatch, pun.bot_strikes.exitReady], [1, true]);
  // mismatch + missing
  e("UPDATE mutes_by_client SET until=1 WHERE client_id='u-1'");
  eq("mutes value mismatch", reconcilePunishmentLegacy(db).mutes.valueMismatch, 1);
  e("DELETE FROM bot_strikes_by_client WHERE client_id='u-1'");
  eq("bot_strikes canonical missing", reconcilePunishmentLegacy(db).bot_strikes.canonicalMissing, 1);
  console.log("punishment+stats sql totals", JSON.stringify(metrics.report().totals));
}

console.log(`legacy-exit: ${n} passed`);

// --- Query plans: every reconcile query (profile/stats/punishment),
// no TEMP B-TREE, no SCAN. SQL shapes mirror src/core/legacy-exit.js;
// legacy keyset page keeps ORDER BY name (PK order, no sort). ---
{
  const { db } = fixture();
  const shapes = [
    ["profile page", "SELECT name, image_id AS v FROM avatars WHERE name > ? ORDER BY name LIMIT ?", ["", 91]],
    ["users lookup", "SELECT client_id, name, sig AS v FROM users WHERE name IN (?,?) LIMIT ?", ["a", "b", 5]],
    ["stats page", "SELECT name, wins, losses FROM profile_stats WHERE name > ? ORDER BY name LIMIT ?", ["", 91]],
    ["stats by_client", "SELECT client_id, wins, losses FROM profile_stats_by_client WHERE client_id IN (?,?)", ["a", "b"]],
    ["mutes page", "SELECT name, until FROM mutes WHERE name > ? ORDER BY name LIMIT ?", ["", 91]],
    ["mutes by_client", "SELECT client_id, until FROM mutes_by_client WHERE client_id IN (?,?)", ["a", "b"]],
    ["strikes page", "SELECT name, cnt, ts FROM bot_strikes WHERE name > ? ORDER BY name LIMIT ?", ["", 91]],
    ["strikes by_client", "SELECT client_id, cnt, ts FROM bot_strikes_by_client WHERE client_id IN (?,?)", ["a", "b"]],
  ];
  for (const [label, q, args] of shapes) {
    const plan = db.queryAll("qa", "plan", "EXPLAIN QUERY PLAN " + q, ...args)
      .map((r) => r.detail).join(" | ");
    console.log(`EXPLAIN ${label}: ${plan}`);
    eq(`plan ${label} SEARCH no TEMP B-TREE no SCAN`,
      [/SEARCH/.test(plan), /TEMP B-TREE/.test(plan), /(^|\| )SCAN /.test(plan)],
      [true, false, false]);
  }
}

// --- High fan-out scale contrast 5/501/5001 same-name owners: work is
// bounded by the cap, independent of fan-out (instruction/returned rows).
// Local adapter rowsRead == returned rows; engine index-scan reads are
// the DO cursor caliber (see WS metrics evidence), not claimed here. ---
for (const fan of [5, 501, 5001]) {
  const { db, e, metrics } = fixture();
  db.transaction("qa", "seed", () => {
    for (let i = 0; i < fan; i++) user(e, "f-" + i, "扇出名", 7);
    user(e, "f-solo", "扇出独", 7);
    e("INSERT INTO avatars VALUES ('扇出名',7,1)");
    e("INSERT INTO avatars VALUES ('扇出独',7,1)");
  });
  const q0 = metrics.report().totals, t0 = Date.now();
  const rec = reconcileProfileLegacy(db).avatars;
  const q1 = metrics.report().totals, ms = Date.now() - t0;
  console.log(`fanout${fan}: sql=${q1.sqlCount - q0.sqlCount} returnedRows=${rec.returnedRows} adapterRowsRead=${q1.rowsRead - q0.rowsRead} rowsWritten=${q1.rowsWritten - q0.rowsWritten} ms=${ms} overflow=${rec.overflowPages} ambiguous=${rec.ambiguous} unverified=${rec.unverified}`);
  eq(`fanout${fan} overflow conservative`, [rec.overflowPages, rec.ambiguous, rec.unverified, rec.unique, rec.exitReady],
    [1, 1, 1, 0, false]);
  eq(`fanout${fan} work bounded by cap`, [q1.sqlCount - q0.sqlCount, rec.returnedRows <= 2 + USERS_LOOKUP_CAP(2),
    q1.rowsWritten - q0.rowsWritten], [4, true, 0]);
}

// --- Complete admin request composition: all six legacy tables
// non-empty, one profile+stats+punishment call set (same composition as
// WS legacy_reconcile handler), SQL/read/write delta + elapsed. ---
{
  const { db, e, metrics } = fixture();
  db.transaction("qa", "seed", () => {
    user(e, "six-1", "六表甲", 11);
    e("UPDATE users SET sig='签', poke_txt='戳' WHERE client_id='six-1'");
    e("INSERT INTO avatars VALUES ('六表甲',11,1)");
    e("INSERT INTO signatures VALUES ('六表甲','签',1)");
    e("INSERT INTO poke_texts VALUES ('六表甲','戳',1)");
    e("INSERT INTO profile_stats VALUES ('六表甲',4,2)");
    e("INSERT INTO profile_stats_by_client VALUES ('six-1',4,2)");
    e("INSERT INTO mutes VALUES ('六表甲',9999999999999)");
    e("INSERT INTO mutes_by_client VALUES ('six-1','六表甲',9999999999999)");
    e("INSERT INTO bot_strikes VALUES ('六表甲',1,123)");
    e("INSERT INTO bot_strikes_by_client VALUES ('six-1',1,123)");
  });
  const q0 = metrics.report().totals, t0 = Date.now();
  const profile = reconcileProfileLegacy(db), stats = reconcileStatsLegacy(db),
    punishment = reconcilePunishmentLegacy(db);
  const ms = Date.now() - t0, q1 = metrics.report().totals;
  const all = { ...profile, ...stats, ...punishment };
  const returned = Object.values(all).reduce((n, r) => n + r.returnedRows, 0);
  console.log(`six-table admin reconcile: sql=${q1.sqlCount - q0.sqlCount} adapterRowsRead(returned caliber)=${q1.rowsRead - q0.rowsRead} returnedRows=${returned} rowsWritten=${q1.rowsWritten - q0.rowsWritten} ms=${ms}`);
  for (const [t, r] of Object.entries(all))
    console.log(`  ${t}: rows=${r.rows} unique=${r.unique} match=${r.valueMatch} returnedRows=${r.returnedRows} exitReady=${r.exitReady}`);
  eq("six tables all non-empty unique match exitReady",
    Object.values(all).map((r) => [r.rows, r.unique, r.valueMatch, r.exitReady]),
    Array(6).fill([1, 1, 1, true]));
  eq("six-table zero row-write", q1.rowsWritten - q0.rowsWritten, 0);
  eq("six-table sql bounded (6 pages+6 lookups+3 by_client+2 quarantine counts)",
    q1.sqlCount - q0.sqlCount, 17);
}

// --- Pending count strict validation: unknown != zero ---
{
  const bad=[null,undefined,"",false,true,"0","2",1.5,-1,NaN,Infinity,{},[]];
  for(const v of bad){
    const {db}=fixture(); const orig=db.queryOne.bind(db);
    db.queryOne=(m,a,q,...rest)=>a==="quarantine_pending_count"?{n:v}:orig(m,a,q,...rest);
    const pun=reconcilePunishmentLegacy(db);
    eq(`pending bad count ${String(v)} unavailable incomplete not ready`,
      [pun.mutes.quarantinedPending,pun.mutes.quarantinedPendingUnavailable,pun.mutes.incomplete,pun.mutes.exitReady],
      [null,true,true,false]);
  }
  for(const v of [0,2]){
    const {db}=fixture(); const orig=db.queryOne.bind(db);
    db.queryOne=(m,a,q,...rest)=>a==="quarantine_pending_count"?{n:v}:orig(m,a,q,...rest);
    const pun=reconcilePunishmentLegacy(db);
    eq(`pending legal count ${v} available`,[pun.mutes.quarantinedPending,
      pun.mutes.quarantinedPendingUnavailable,pun.mutes.incomplete],[v,false,false]);
  }
  const {db}=fixture(); const orig=db.queryOne.bind(db);
  db.queryOne=(m,a,q,...rest)=>{ if(a==="quarantine_pending_count") throw new Error("pending boom"); return orig(m,a,q,...rest); };
  const pun=reconcilePunishmentLegacy(db);
  eq("pending query throw unavailable",[pun.mutes.quarantinedPending,
    pun.mutes.quarantinedPendingUnavailable,pun.mutes.incomplete,pun.mutes.exitReady],[null,true,true,false]);
  const {db:db2}=fixture(); const orig2=db2.queryOne.bind(db2);
  db2.queryOne=(m,a,q,...rest)=>a==="quarantine_pending_count"?null:orig2(m,a,q,...rest);
  eq("pending missing row unavailable",reconcilePunishmentLegacy(db2).mutes.quarantinedPendingUnavailable,true);
  console.log(`legacy-exit total: ${n} passed`);
}
