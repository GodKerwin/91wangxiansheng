// @ UID 化 fix5 unit tests: verified binding / position / batch resolve /
// skip-votes identity / legacy-exit reconcile. No WS, no remote endpoint.
import assert from "node:assert/strict";
import { verifyMentions, outboundMentions, parseStoredMentions,
  displayMentionText, migrateMentions, mentionTokenAt, MAX_MENTIONS, MAX_MENTION_CANDIDATES }
  from "../src/core/mentions.js";
import { IdentityDirectory, renameDisplayProjections } from "../src/core/identity-directory.js";
import { hasSkipVoted, addSkipVote } from "../src/core/skip-votes.js";
import { legacyExitSwitches, reconcileProfileLegacy, reconcileStatsLegacy } from "../src/core/legacy-exit.js";
import { uidOf } from "../src/core/identity.js";
import { Db } from "../src/core/database.js";
import { SqlMetrics } from "../src/core/metrics.js";
import { makeSqlite } from "./sqlite-adapter.mjs";

let n = 0;
const eq = (label, a, b) => { assert.deepEqual(a, b, label); n++; console.log("PASS", label); };
const U1 = "0123456789abcdef", U2 = "fedcba9876543210", ME = "aaaaaaaaaaaaaaaa";
const ROWS = { [U1]: { client_id: "cid-1", uid: U1, name: "小明" },
               [U2]: { client_id: "cid-2", uid: U2, name: "小明" } };
const resolve = (uid) => ROWS[uid] || null;

eq("valid binding persists clientId", verifyMentions(
  [{ uid: U1, name: "小明", pos: 0 }], "@小明 hi", ME, resolve),
  [{ clientId: "cid-1", uid: U1, snapshot: "小明", pos: 0 }]);
eq("uid/nickname mismatch dropped", verifyMentions(
  [{ uid: U1, name: "小红", pos: 0 }], "@小红 hi", ME, resolve), []);
eq("unknown uid dropped, text only", verifyMentions(
  [{ uid: "1111111111111111", name: "小明", pos: 0 }], "@小明", ME, resolve), []);
eq("same-name targets distinguished by uid", verifyMentions(
  [{ uid: U1, name: "小明", pos: 0 }, { uid: U2, name: "小明", pos: 4 }],
  "@小明 @小明", ME, resolve).map((m) => m.clientId), ["cid-1", "cid-2"]);
eq("same position multi-target ambiguous: all dropped", verifyMentions(
  [{ uid: U1, name: "小明", pos: 0 }, { uid: U2, name: "小明", pos: 0 }],
  "@小明 hi", ME, resolve), []);
eq("rename race: stale snapshot dropped", verifyMentions(
  [{ uid: U1, name: "旧名", pos: 0 }], "@旧名 hi", ME, resolve), []);
eq("prefix name never binds (@小王子 vs 小王)", verifyMentions(
  [{ uid: U1, name: "小王", pos: 0 }], "@小王子 hi", ME,
  () => ({ client_id: "cid-9", uid: U1, name: "小王" })), []);
eq("no pos = no binding (old client text only)", verifyMentions(
  [{ uid: U1, name: "小明" }], "@小明 hi", ME, resolve), []);
eq("wrong pos dropped", verifyMentions(
  [{ uid: U1, name: "小明", pos: 3 }], "@小明 hi", ME, resolve), []);
eq("self dropped", verifyMentions(
  [{ uid: ME, name: "我", pos: 0 }], "@我", ME, resolve), []);
eq("token boundary email-like rejected", mentionTokenAt("a@小明", 1, "小明"), false);
eq("cap", verifyMentions(
  Array.from({ length: 9 }, (_, i) => ({ uid: String(i).padStart(16, "0"), name: "n" + i,
    pos: Array.from({ length: i }, (_, j) => ("@n" + j).length + 1).reduce((a, b) => a + b, 0) })),
  Array.from({ length: 9 }, (_, i) => "@n" + i).join(" "), ME,
  (uid) => ({ client_id: "c" + uid, uid, name: "n" + Number(uid) })).length, MAX_MENTIONS);
eq("outbound strips clientId", outboundMentions(
  [{ clientId: "cid-1", uid: U1, snapshot: "旧名", pos: 0 }],
  new Map([["cid-1", "新名"]]), new Map()),
  [{ uid: U1, name: "新名", snapshot: "旧名", pos: 0 }]);
eq("display rewrite at pos only",
  displayMentionText("@旧名 @旧名", [{ uid: U1, name: "新名", snapshot: "旧名", pos: 4 }]),
  "@旧名 @新名");
eq("display no-pos never rewrites",
  displayMentionText("@旧名", [{ uid: U1, name: "新名", snapshot: "旧名" }]), "@旧名");

const { sql, transactionSync } = makeSqlite();
const metrics = new SqlMetrics();
const db = new Db(sql, metrics, transactionSync);
const exec = (q, ...a) => db.execute("qa", "fixture", q, ...a);
exec("CREATE TABLE users (client_id TEXT PRIMARY KEY, uid TEXT, name TEXT, avatar_image_id INTEGER, sig TEXT, poke_txt TEXT)");
exec("CREATE INDEX idx_users_uid ON users(uid)");
exec("CREATE INDEX idx_users_name ON users(name)");
exec("CREATE TABLE messages (id INTEGER PRIMARY KEY, name TEXT, text TEXT, ts INTEGER)");
exec("CREATE TABLE schema_meta (key TEXT PRIMARY KEY, value TEXT)");
exec("CREATE TABLE avatars (name TEXT PRIMARY KEY, image_id INTEGER, ts INTEGER)");
exec("CREATE TABLE signatures (name TEXT PRIMARY KEY, sig TEXT, ts INTEGER)");
exec("CREATE TABLE poke_texts (name TEXT PRIMARY KEY, txt TEXT, ts INTEGER)");
for (const t of ["points", "members", "fishers", "cosmetics", "fish_board_agg"])
  exec(`CREATE TABLE ${t} (client_id TEXT PRIMARY KEY, name TEXT)`);
for (let i = 0; i < 250; i++)
  exec("INSERT INTO users VALUES (?,?,?,?,?,?)", "cid-" + i,
    String(i).padStart(16, "0"), "用户" + i, null, null, null);
exec("INSERT INTO users VALUES ('cid-dup1','dddddddddddddddd','重名',NULL,NULL,NULL)");
exec("INSERT INTO users VALUES ('cid-dup2','dddddddddddddddd','重名',NULL,NULL,NULL)");
const dir = new IdentityDirectory(db, metrics);
const ids250 = Array.from({ length: 250 }, (_, i) => "cid-" + i);
let before = metrics.report().totals.sqlCount;
const cold = dir.clients(ids250);
eq("cold batch 250 clients = 3 IN queries", metrics.report().totals.sqlCount - before, 3);
eq("cold batch all resolved", [...cold.values()].filter(Boolean).length, 250);
before = metrics.report().totals.sqlCount;
dir.clients(ids250);
eq("hot batch = 0 SQL", metrics.report().totals.sqlCount - before, 0);
const uidCold = new IdentityDirectory(db, metrics);
before = metrics.report().totals.sqlCount;
const byUid = uidCold.uids(ids250.map((_, i) => String(i).padStart(16, "0")));
eq("cold batch 250 uids = 3 IN queries", metrics.report().totals.sqlCount - before, 3);
eq("uid batch resolved", [...byUid.values()].filter(Boolean).length, 250);
eq("uid collision resolves null", uidCold.uids(["dddddddddddddddd"]).get("dddddddddddddddd"), null);
const planC = db.queryAll("qa", "plan",
  "EXPLAIN QUERY PLAN SELECT client_id,uid,name FROM users WHERE client_id IN (?,?)", "a", "b")
  .map((r) => r.detail).join(" ");
console.log("EXPLAIN clients:", planC);
eq("EXPLAIN clients SEARCH", /SEARCH/.test(planC), true);
const planU = db.queryAll("qa", "plan",
  "EXPLAIN QUERY PLAN SELECT client_id,uid,name FROM users WHERE uid IN (?,?)", "a", "b")
  .map((r) => r.detail).join(" ");
console.log("EXPLAIN uids:", planU);
eq("EXPLAIN uids uses idx_users_uid", /idx_users_uid/.test(planU), true);

exec("INSERT INTO users VALUES ('cid-r',?,'旧名',NULL,NULL,NULL)", U1);
exec("INSERT INTO users VALUES ('cid-b',?,'旁人',NULL,NULL,NULL)", U2);
for (const t of ["points", "members", "fishers", "cosmetics", "fish_board_agg"]) {
  exec(`INSERT INTO ${t} VALUES ('cid-r','旧名')`);
  exec(`INSERT INTO ${t} VALUES ('cid-b','旁人')`);
}
eq("directory resolves uid", dir.uid(U1).name, "旧名");
const bystander = dir.uid(U2);
db.transaction("identity", "rename", () => {
  exec("UPDATE users SET name='新名' WHERE client_id='cid-r'");
  renameDisplayProjections(db, "cid-r", "新名");
});
dir.changed({ client_id: "cid-r", uid: U1, name: "新名" });
eq("mention name current after rename", dir.uid(U1).name, "新名");
eq("bystander cache untouched", dir.uid(U2), bystander);
migrateMentions(db); migrateMentions(db);
eq("mentions column once", db.queryAll("qa", "p", "PRAGMA table_info(messages)")
  .filter((r) => r.name === "mentions").length, 1);
eq("parse junk", parseStoredMentions("{bad"), []);

const voterA = { uid: U1, name: "小明" }, voterB = { uid: U2, name: "小明" };
let votes = addSkipVote([], voterA);
eq("same-name other identity not blocked", hasSkipVoted(votes, voterB, uidOf), false);
eq("renamed same uid still blocked", hasSkipVoted(votes, { uid: U1, name: "新名" }, uidOf), true);
eq("legacy nickname entry does not block verified", hasSkipVoted(["小明"], voterA, uidOf), false);
eq("legacy uid entry blocks owner", hasSkipVoted([U1], voterA, uidOf), true);
eq("legacy uid entry not same-name other", hasSkipVoted([U1], voterB, uidOf), false);
const rawCid = "0123456789abcdef0123456789abcdef";
eq("legacy raw clientId blocks owner uid",
  hasSkipVoted([rawCid], { uid: uidOf(rawCid), name: "x" }, uidOf), true);
eq("guest legacy name blocks guest", hasSkipVoted(["访客甲"], { uid: null, name: "访客甲" }, uidOf), true);
eq("song change clears votes", hasSkipVoted([], voterA, uidOf), false);

eq("exit switches default none dry-run", legacyExitSwitches({}),
  { dryRun: true, proposed: [], active: [] });
eq("exit switches parse proposed only",
  legacyExitSwitches({ LEGACY_EXIT_PROFILE: "avatars,bogus" }).proposed, ["avatars"]);
exec("UPDATE users SET avatar_image_id=7 WHERE client_id='cid-r'");
exec("INSERT INTO avatars VALUES ('新名',7,1)");
exec("INSERT INTO avatars VALUES ('重名',8,1)");
exec("INSERT INTO avatars VALUES ('不存在',9,1)");
exec("INSERT INTO signatures VALUES ('旁人','hi',1)");
const rec = reconcileProfileLegacy(db);
eq("reconcile avatars counts", [rec.avatars.rows, rec.avatars.unique,
  rec.avatars.ambiguous, rec.avatars.orphan, rec.avatars.canonicalPresent], [3, 1, 1, 1, 1]);
eq("reconcile avatars not exit-ready", rec.avatars.exitReady, false);
eq("reconcile signatures canonical missing", rec.signatures.canonicalMissing, 1);
eq("reconcile empty table exit-ready", rec.poke_texts.exitReady, true);


// ---- GPT fix4: input bounds, dedupe, resolver budget ----
{
  let calls = 0;
  const counting = (uid) => { calls++; return ROWS[uid] || null; };
  const over = Array.from({ length: MAX_MENTION_CANDIDATES + 1 },
    () => ({ uid: U1, name: "小明", pos: 0 }));
  eq("over-limit group plain, zero resolve", [verifyMentions(over, "@小明", ME, counting), calls], [[], 0]);
  calls = 0;
  const dup9 = Array.from({ length: 9 }, (_, i) =>
    ({ uid: "1111111111111111", name: "n" + i, pos: i * 4 }));
  eq("9 duplicate unknown: resolver once (miss cached)",
    [verifyMentions(dup9, dup9.map((_, i) => "@n" + i).join(" "), ME, counting), calls], [[], 1]);
  calls = 0;
  const distinct9 = Array.from({ length: 9 }, (_, i) =>
    ({ uid: String(i + 1).padStart(16, "f"), name: "n" + i, pos: i * 4 }));
  eq("9 distinct unknown: resolver budget = 5",
    [verifyMentions(distinct9, distinct9.map((_, i) => "@n" + i).join(" "), ME, counting), calls], [[], 5]);
  calls = 0;
  eq("wrong-name candidates resolve once per uid",
    [verifyMentions([{ uid: U1, name: "小红", pos: 0 }, { uid: U1, name: "小红", pos: 4 }],
      "@小红 @小红", ME, counting), calls], [[], 1]);
  eq("oversized name field skipped pre-parse", verifyMentions(
    [{ uid: U1, name: "x".repeat(5000), pos: 0 }], "@x", ME, counting), []);
}
// ---- GPT fix4: reconcile value-level + pagination + stats ----
exec("CREATE TABLE profile_stats (name TEXT PRIMARY KEY, wins INTEGER, losses INTEGER)");
exec("CREATE TABLE profile_stats_by_client (client_id TEXT PRIMARY KEY, wins INTEGER, losses INTEGER)");
exec("UPDATE users SET sig='real' WHERE client_id='cid-b'");
exec("INSERT INTO signatures VALUES ('新名','',1)"); // legacy empty, canonical NULL => match
const rec2 = reconcileProfileLegacy(db);
eq("reconcile sig value mismatch blocks exit", [rec2.signatures.valueMismatch, rec2.signatures.exitReady], [1, false]);
eq("reconcile avatar value match", rec2.avatars.valueMatch, 1);
exec("INSERT INTO profile_stats VALUES ('新名',3,1)");
exec("INSERT INTO profile_stats VALUES ('重名',1,1)");
exec("INSERT INTO profile_stats VALUES ('不存在',2,0)");
exec("INSERT INTO profile_stats_by_client VALUES ('cid-r',3,1)");
const st = reconcileStatsLegacy(db).profile_stats;
eq("stats reconcile counts", [st.rows, st.unique, st.ambiguous, st.orphan, st.valueMatch, st.exitReady],
  [3, 1, 1, 1, 1, false]);
exec("UPDATE profile_stats_by_client SET wins=9 WHERE client_id='cid-r'");
eq("stats value mismatch", reconcileStatsLegacy(db).profile_stats.valueMismatch, 1);
{
  // 5000-row table: batched pages, query count bounded (was 15003 for 3x5000)
  const { sql: s2, transactionSync: t2 } = makeSqlite();
  const m2 = new SqlMetrics(); const db2 = new Db(s2, m2, t2);
  const e2 = (q, ...a) => db2.execute("qa", "fx", q, ...a);
  e2("CREATE TABLE users (client_id TEXT PRIMARY KEY, uid TEXT, name TEXT, avatar_image_id INTEGER, sig TEXT, poke_txt TEXT)");
  e2("CREATE INDEX idx_users_name ON users(name)");
  e2("CREATE TABLE avatars (name TEXT PRIMARY KEY, image_id INTEGER, ts INTEGER)");
  e2("CREATE TABLE signatures (name TEXT PRIMARY KEY, sig TEXT, ts INTEGER)");
  e2("CREATE TABLE poke_texts (name TEXT PRIMARY KEY, txt TEXT, ts INTEGER)");
  db2.transaction("qa", "seed", () => {
    for (let i = 0; i < 5000; i++) {
      const nm = "u" + String(i).padStart(5, "0");
      e2("INSERT INTO avatars VALUES (?,1,1)", nm);
      e2("INSERT INTO users VALUES (?,?,?,1,NULL,NULL)", "c" + i, String(i).padStart(16, "0"), nm);
    }
  });
  const q0 = m2.report().totals.sqlCount, r0 = m2.report().totals.rowsRead;
  const big = reconcileProfileLegacy(db2).avatars;
  const qUsed = m2.report().totals.sqlCount - q0;
  const rUsed = m2.report().totals.rowsRead - r0;
  console.log(`reconcile 5000 rows: queries=${qUsed} rowsRead=${rUsed} pages=${big.pages}`);
  eq("reconcile 5000 complete+exitReady", [big.rows, big.truncated, big.valueMatch, big.exitReady],
    [5000, false, 5000, true]);
  eq("reconcile 5000 queries bounded <200", qUsed < 200, true);
  const trunc = reconcileProfileLegacy(db2, 100).avatars;
  eq("reconcile cap truncation flagged", [trunc.rows, trunc.truncated, trunc.exitReady], [100, true, false]);
  const plan = db2.queryAll("qa", "plan",
    "EXPLAIN QUERY PLAN SELECT client_id,name,avatar_image_id AS v FROM users WHERE name IN (?,?)", "a", "b")
    .map((r) => r.detail).join(" ");
  console.log("EXPLAIN reconcile users:", plan);
  eq("EXPLAIN reconcile SEARCH idx", /SEARCH/.test(plan), true);
  const planP = db2.queryAll("qa", "plan",
    "EXPLAIN QUERY PLAN SELECT name,image_id AS v FROM avatars WHERE name > ? ORDER BY name LIMIT ?", "", 90)
    .map((r) => r.detail).join(" ");
  console.log("EXPLAIN reconcile page:", planP);
  eq("EXPLAIN page keyset SEARCH", /SEARCH/.test(planP), true);
}

console.log(`mentions-fix5+fix4: ${n} passed`);
