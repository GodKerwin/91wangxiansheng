// Mute dual-write independent scenarios (admin + bot cnt===2 paths).
import assert from "node:assert/strict";
import { writeMuteDual, deleteMuteDual, writeBotStrikeDual,
  moveLegacyPunishmentOnRename, migratePunishmentQuarantine } from "../src/core/punishment.js";
import { classifyCanonicalMissing, reconcilePunishmentLegacy } from "../src/core/legacy-exit.js";
import { Db } from "../src/core/database.js";
import { SqlMetrics } from "../src/core/metrics.js";
import { makeSqlite } from "./sqlite-adapter.mjs";
let n = 0;
const eq = (label, a, b) => { assert.deepEqual(a, b, label); n++; console.log("PASS", label); };
function fixture() {
  const { sql, transactionSync } = makeSqlite();
  const metrics = new SqlMetrics(); const db = new Db(sql, metrics, transactionSync);
  const e = (q, ...a) => db.execute("qa", "fx", q, ...a);
  e("CREATE TABLE users (client_id TEXT PRIMARY KEY, uid TEXT, name TEXT, avatar_image_id INTEGER, sig TEXT, poke_txt TEXT)");
  e("CREATE INDEX idx_users_name ON users(name)");
  e("CREATE TABLE mutes (name TEXT PRIMARY KEY, until INTEGER)");
  e("CREATE TABLE mutes_by_client (client_id TEXT PRIMARY KEY, name TEXT, until INTEGER)");
  e("CREATE TABLE bot_strikes (name TEXT PRIMARY KEY, cnt INTEGER, ts INTEGER)");
  e("CREATE TABLE bot_strikes_by_client (client_id TEXT PRIMARY KEY, cnt INTEGER, ts INTEGER)");
  e("CREATE TABLE schema_meta (key TEXT PRIMARY KEY, value TEXT)");
  migratePunishmentQuarantine(db);
  return { db, e, metrics };
}
const one = (db, q, ...a) => db.queryOne("qa", "chk", q, ...a);
const UNTIL = Date.now() + 600000;

// Admin unique: both tables same until; +1 statement / +1 row-write for legacy leg
{
  const { db, metrics } = fixture();
  const m0 = metrics.report().totals;
  writeMuteDual(db, { clientId: "c1", name: "甲", until: UNTIL, nameUnique: true });
  const m1 = metrics.report().totals;
  eq("admin unique canonical until", one(db, "SELECT until FROM mutes_by_client WHERE client_id='c1'").until, UNTIL);
  eq("admin unique legacy until identical", one(db, "SELECT until FROM mutes WHERE name='甲'").until, UNTIL);
  console.log(`admin dual: statements=${m1.sqlCount-m0.sqlCount} rowsWritten=${m1.rowsWritten-m0.rowsWritten} (legacy leg = +1 stmt/+1 row-write vs canonical-only below)`);
  const m2 = metrics.report().totals;
  writeMuteDual(db, { clientId: "c2", name: "乙", until: UNTIL, nameUnique: false });
  const m3 = metrics.report().totals;
  console.log(`canonical-only: statements=${m3.sqlCount-m2.sqlCount} rowsWritten=${m3.rowsWritten-m2.rowsWritten}`);
  eq("legacy leg +4 statements no-archive (legacy+link PK reads/writes; adapter caliber, not CF billing)", (m1.sqlCount-m0.sqlCount) - (m3.sqlCount-m2.sqlCount), 4);
  eq("legacy leg +2 adapter rowsWritten no-archive (legacy+link; CF also counts index maintenance)", (m1.rowsWritten-m0.rowsWritten) - (m3.rowsWritten-m2.rowsWritten), 2);
  eq("same-name canonical written", one(db, "SELECT until FROM mutes_by_client WHERE client_id='c2'").until, UNTIL);
  eq("same-name legacy untouched", one(db, "SELECT until FROM mutes WHERE name='乙'"), null);
}
// Same-name: pre-existing legacy row not overwritten; unmute doesn't delete it; reconnect guard is nameUnique=false fallback skip (index.js)
{
  const { db, e } = fixture();
  e("INSERT INTO mutes VALUES ('同名', ?)", UNTIL + 9999);
  writeMuteDual(db, { clientId: "target", name: "同名", until: UNTIL, nameUnique: false });
  eq("same-name legacy not overwritten", one(db, "SELECT until FROM mutes WHERE name='同名'").until, UNTIL + 9999);
  deleteMuteDual(db, { clientId: "target", name: "同名", nameUnique: false });
  eq("unmute canonical gone", one(db, "SELECT until FROM mutes_by_client WHERE client_id='target'"), null);
  eq("unmute same-name legacy preserved (other's)", one(db, "SELECT until FROM mutes WHERE name='同名'").until, UNTIL + 9999);
}
// Unmute unique + reconnect: both gone, no legacy resurrection
{
  const { db } = fixture();
  writeMuteDual(db, { clientId: "c1", name: "甲", until: UNTIL, nameUnique: true });
  deleteMuteDual(db, { clientId: "c1", name: "甲", nameUnique: true });
  eq("unmute unique both gone", [one(db, "SELECT * FROM mutes_by_client WHERE client_id='c1'"),
    one(db, "SELECT * FROM mutes WHERE name='甲'")], [null, null]);
}
// Bot cnt===2 unique: strikes+mutes both tables, same until
{
  const { db } = fixture();
  writeBotStrikeDual(db, { clientId: "c1", name: "甲", cnt: 1, ts: 100, muteUntil: null, nameUnique: true });
  const r = writeBotStrikeDual(db, { clientId: "c1", name: "甲", cnt: 2, ts: 200, muteUntil: UNTIL, nameUnique: true });
  eq("bot cnt2 legacy legs", [r.legacyStrike, r.legacyMute], [true, true]);
  eq("bot strikes both cnt2", [one(db, "SELECT cnt FROM bot_strikes_by_client WHERE client_id='c1'").cnt,
    one(db, "SELECT cnt FROM bot_strikes WHERE name='甲'").cnt], [2, 2]);
  eq("bot mute until identical", one(db, "SELECT until FROM mutes_by_client WHERE client_id='c1'").until,
    one(db, "SELECT until FROM mutes WHERE name='甲'").until);
}
// Bot same-name: legacy strike/mute not overwritten
{
  const { db, e } = fixture();
  e("INSERT INTO bot_strikes VALUES ('同名',1,50)"); e("INSERT INTO mutes VALUES ('同名',?)", UNTIL + 7777);
  const r = writeBotStrikeDual(db, { clientId: "t", name: "同名", cnt: 2, ts: 200, muteUntil: UNTIL, nameUnique: false });
  eq("bot same-name no legacy legs", [r.legacyStrike, r.legacyMute], [false, false]);
  eq("bot same-name legacy strike preserved", {...one(db, "SELECT cnt,ts FROM bot_strikes WHERE name='同名'")}, { cnt: 1, ts: 50 });
  eq("bot same-name legacy mute preserved", one(db, "SELECT until FROM mutes WHERE name='同名'").until, UNTIL + 7777);
  eq("bot same-name canonical mute", one(db, "SELECT until FROM mutes_by_client WHERE client_id='t'").until, UNTIL);
}
// Rename: legacy moves, old name reuse inherits nothing; clash deletes old
{
  const { db, e } = fixture();
  writeMuteDual(db, { clientId: "c1", name: "旧名", until: UNTIL, nameUnique: true });
  e("INSERT INTO bot_strikes VALUES ('旧名',2,200)");
  db.transaction("qa", "rename", () =>
    moveLegacyPunishmentOnRename(db, { clientId: "c1", oldName: "旧名", newName: "新名", oldNameUnique: true }));
  eq("rename old legacy gone (reuse safe)", [one(db, "SELECT * FROM mutes WHERE name='旧名'"),
    one(db, "SELECT * FROM bot_strikes WHERE name='旧名'")], [null, null]);
  eq("rename new legacy moved", one(db, "SELECT until FROM mutes WHERE name='新名'").until, UNTIL);
  // clash: new name legacy exists -> old deleted, clash preserved
  writeMuteDual(db, { clientId: "c2", name: "丙", until: UNTIL, nameUnique: true });
  e("INSERT INTO mutes VALUES ('丁', ?)", UNTIL + 5555);
  moveLegacyPunishmentOnRename(db, { clientId: "c2", oldName: "丙", newName: "丁", oldNameUnique: true });
  eq("rename clash old deleted clash kept", [one(db, "SELECT * FROM mutes WHERE name='丙'"),
    one(db, "SELECT until FROM mutes WHERE name='丁'").until], [null, UNTIL + 5555]);
  // ambiguous old name: untouched
  e("INSERT INTO mutes VALUES ('重名', ?)", UNTIL);
  moveLegacyPunishmentOnRename(db, { clientId: "c3", oldName: "重名", newName: "戊", oldNameUnique: false });
  eq("rename ambiguous legacy untouched", one(db, "SELECT until FROM mutes WHERE name='重名'").until, UNTIL);
}
// Second-write failure: whole transaction rolls back, no one-sided canonical
{
  const { db, e } = fixture();
  e("DROP TABLE mutes");
  assert.throws(() => writeMuteDual(db, { clientId: "c1", name: "甲", until: UNTIL, nameUnique: true }));
  n++; console.log("PASS admin second-write failure throws");
  eq("admin failure canonical rolled back", one(db, "SELECT * FROM mutes_by_client WHERE client_id='c1'"), null);
}
{
  const { db, e } = fixture();
  e("DROP TABLE mutes"); // bot cnt2 mute leg fails -> strikes also roll back
  assert.throws(() => writeBotStrikeDual(db, { clientId: "c1", name: "甲", cnt: 2, ts: 1, muteUntil: UNTIL, nameUnique: true }));
  n++; console.log("PASS bot second-write failure throws");
  eq("bot failure strikes rolled back", [one(db, "SELECT * FROM bot_strikes_by_client WHERE client_id='c1'"),
    one(db, "SELECT * FROM bot_strikes WHERE name='甲'")], [null, null]);
}
// canonicalMissing classification read-only
{
  const { db, e, metrics } = fixture();
  e("INSERT INTO users VALUES ('c1','uid1','甲',NULL,NULL,NULL)");
  e("INSERT INTO users VALUES ('c2','uid2','乙',NULL,NULL,NULL)");
  e("INSERT INTO mutes VALUES ('甲', ?)", Date.now() - 1000);
  e("INSERT INTO mutes VALUES ('乙', ?)", UNTIL);
  e("INSERT INTO bot_strikes VALUES ('甲',2,?)", Date.now());
  const m0 = metrics.report().totals;
  const pun = reconcilePunishmentLegacy(db);
  const cls = classifyCanonicalMissing({ punishment: pun });
  const m1 = metrics.report().totals;
  eq("missing classes mutes", pun.mutes.missingClasses,
    { expired_mute_no_canonical: 1, active_mute_no_canonical: 1 });
  eq("missing classes strikes", pun.bot_strikes.missingClasses, { recent_strike_no_canonical: 1 });
  eq("classify summary", cls.mutes.canonicalMissing, 2);
  eq("classification zero row-write (no backfill)", m1.rowsWritten - m0.rowsWritten, 0);
  eq("classification did not backfill", one(db, "SELECT * FROM mutes_by_client WHERE client_id='c1'"), null);
}

// --- Legacy-preserve (GPT 2027-01-02): unattributed rows quarantined ---
const quar = (db, t, name) => db.queryAll("qa", "q",
  "SELECT * FROM legacy_punishment_quarantine WHERE source_table=? AND name=? AND state='pending'", t, name);
// Bot first violation: old cnt=2/ts + old mute until preserved, new cnt=1 independent
{
  const { db, e, metrics } = fixture();
  e("INSERT INTO users VALUES ('new1','u1','新人',NULL,NULL,NULL)");
  e("INSERT INTO bot_strikes VALUES ('新人',2,111)"); e("INSERT INTO mutes VALUES ('新人',?)", UNTIL + 4242);
  const m0 = metrics.report().totals;
  const r = writeBotStrikeDual(db, { clientId: "new1", name: "新人", cnt: 1, ts: 222, muteUntil: null, nameUnique: true });
  const m1 = metrics.report().totals;
  eq("bot first: quarantined 1 (strike only, no mute write)", r.quarantined, 1);
  eq("bot first: canonical independent cnt1", {...one(db, "SELECT cnt,ts FROM bot_strikes_by_client WHERE client_id='new1'")}, { cnt: 1, ts: 222 });
  eq("bot first: legacy now own cnt1", {...one(db, "SELECT cnt,ts FROM bot_strikes WHERE name='新人'")}, { cnt: 1, ts: 222 });
  eq("bot first: old cnt/ts preserved pending", quar(db, "bot_strikes", "新人").map((x) => [x.cnt, x.ts, x.reason]),
    [[2, 111, "bot_strike_overwrite"]]);
  eq("bot first: old mute untouched in place", one(db, "SELECT until FROM mutes WHERE name='新人'").until, UNTIL + 4242);
  console.log(`bot-first quarantine cost: statements=${m1.sqlCount-m0.sqlCount} rowsWritten=${m1.rowsWritten-m0.rowsWritten} rowsRead(adapter)=${m1.rowsRead-m0.rowsRead}`);
  // exitReady blocked by pending even though name table reconciles
  const pun = reconcilePunishmentLegacy(db);
  eq("quarantine pending blocks exitReady", [pun.bot_strikes.quarantinedPending, pun.bot_strikes.exitReady], [1, false]);
  // second violation cnt2: own rows provable, no new quarantine, mute leg quarantines old mute
  const r2 = writeBotStrikeDual(db, { clientId: "new1", name: "新人", cnt: 2, ts: 333, muteUntil: UNTIL, nameUnique: true });
  eq("bot cnt2: only old mute quarantined", r2.quarantined, 1);
  eq("bot cnt2: old until preserved", quar(db, "mutes", "新人").map((x) => x.until), [UNTIL + 4242]);
  eq("bot cnt2: own mute dual", one(db, "SELECT until FROM mutes WHERE name='新人'").until, UNTIL);
}
// Admin mute/unmute over unattributed: preserved; provable unmute deletes, no quarantine
{
  const { db, e } = fixture();
  e("INSERT INTO users VALUES ('c9','u9','乙',NULL,NULL,NULL)");
  e("INSERT INTO mutes VALUES ('乙',?)", UNTIL + 999);
  const r = writeMuteDual(db, { clientId: "c9", name: "乙", until: UNTIL, nameUnique: true });
  eq("admin mute quarantined old", [r.quarantined, quar(db, "mutes", "乙").map((x) => x.until)], [1, [UNTIL + 999]]);
  const d = deleteMuteDual(db, { clientId: "c9", name: "乙", nameUnique: true });
  eq("admin unmute provable deletes no quarantine", [d.legacyDeleted, d.quarantined,
    one(db, "SELECT * FROM mutes WHERE name='乙'"), one(db, "SELECT * FROM mutes_by_client WHERE client_id='c9'")],
    [true, 0, null, null]);
  // unmute with only unattributed row: quarantined, not deleted silently
  e("INSERT INTO mutes VALUES ('乙',?)", UNTIL + 555);
  const d2 = deleteMuteDual(db, { clientId: "c9", name: "乙", nameUnique: true });
  eq("unmute unattributed quarantined preserved", [d2.legacyDeleted, d2.quarantined,
    quar(db, "mutes", "乙").map((x) => x.until)], [false, 1, [UNTIL + 999, UNTIL + 555]]);
}
// Rename twice: provable moves each time; unattributed quarantined not claimed;
// original canonical punishment intact on reconnect (canonical read)
{
  const { db, e } = fixture();
  writeMuteDual(db, { clientId: "orig", name: "原名", until: UNTIL, nameUnique: true });
  e("INSERT INTO bot_strikes VALUES ('原名',2,777)"); // unattributed (no canonical)
  const mv1 = db.transaction("qa", "rename1", () => moveLegacyPunishmentOnRename(db,
    { clientId: "orig", oldName: "原名", newName: "中名", oldNameUnique: true }));
  eq("rename1 provable moved unattributed quarantined", [mv1.moved, mv1.quarantined], [1, 1]);
  eq("rename1 old strike preserved not claimed", [one(db, "SELECT * FROM bot_strikes WHERE name='中名'"),
    quar(db, "bot_strikes", "原名").map((x) => [x.cnt, x.ts])], [null, [[2, 777]]]);
  const mv2 = db.transaction("qa", "rename2", () => moveLegacyPunishmentOnRename(db,
    { clientId: "orig", oldName: "中名", newName: "终名", oldNameUnique: true }));
  eq("rename2 provable moved again", [mv2.moved, mv2.quarantined,
    one(db, "SELECT until FROM mutes WHERE name='终名'").until], [1, 0, UNTIL]);
  eq("original canonical intact reconnect", one(db,
    "SELECT until FROM mutes_by_client WHERE client_id='orig'").until, UNTIL);
  // new holder of freed old name: independent, old rows gone/quarantined
  eq("freed old name clean", [one(db, "SELECT * FROM mutes WHERE name='原名'"),
    one(db, "SELECT * FROM bot_strikes WHERE name='原名'")], [null, null]);
}
// Pre-launch effective legacy punishment, no canonical: impact classification
{
  const { db, e } = fixture();
  e("INSERT INTO users VALUES ('h1','uh','持有人',NULL,NULL,NULL)");
  e("INSERT INTO mutes VALUES ('持有人',?)", Date.now() + 600000); // active, no canonical
  e("INSERT INTO bot_strikes VALUES ('持有人',2,?)", Date.now()); // recent, no canonical
  const pun = reconcilePunishmentLegacy(db);
  eq("prelaunch active missing classified", [pun.mutes.missingClasses, pun.bot_strikes.missingClasses,
    pun.mutes.exitReady, pun.bot_strikes.exitReady],
    [{ active_mute_no_canonical: 1 }, { recent_strike_no_canonical: 1 }, false, false]);
  console.log("prelaunch impact: verified holder canonical-only (not acted on); guest/rollback name-read would act; no auto-backfill by current name");
}


// --- Provable link (GPT 2027-01-02): value equality alone proves nothing ---
const arch = (db,t,name)=>db.queryAll("qa","a","SELECT * FROM legacy_punishment_quarantine WHERE source_table=? AND name=? AND state='archived'",t,name);
{
  // Different subject, SAME until, link belongs to other => quarantine, not claim
  const {db,e}=fixture();
  writeMuteDual(db,{clientId:"owner",name:"同值",until:UNTIL,nameUnique:true});
  // new holder coincidentally same canonical until (seeded), then unmute
  e("INSERT INTO mutes_by_client VALUES ('newholder','同值',?)",UNTIL);
  const d=deleteMuteDual(db,{clientId:"newholder",name:"同值",nameUnique:true});
  eq("diff subject same until: quarantined not deleted-as-own",[d.legacyDeleted,d.quarantined],[false,1]);
  eq("diff subject same until: original traceable pending owner",quar(db,"mutes","同值").map(x=>[x.until,x.owner_client_id]),[[UNTIL,"owner"]]);
  eq("diff subject: owner canonical intact",one(db,"SELECT until FROM mutes_by_client WHERE client_id='owner'").until,UNTIL);
}
{
  // Different subject, SAME cnt+ts, link other => quarantine
  const {db,e}=fixture();
  writeBotStrikeDual(db,{clientId:"owner",name:"同击",cnt:1,ts:100,muteUntil:null,nameUnique:true});
  e("INSERT INTO bot_strikes_by_client VALUES ('newholder',1,100)");
  const r=writeBotStrikeDual(db,{clientId:"newholder",name:"同击",cnt:1,ts:100,muteUntil:null,nameUnique:true});
  eq("diff subject same cnt/ts quarantined",r.quarantined,1);
  eq("diff subject strike original pending owner",quar(db,"bot_strikes","同击").map(x=>[x.cnt,x.ts,x.owner_client_id]),[[1,100,"owner"]]);
}
{
  // Historical no-link row, values equal own canonical => still quarantine
  const {db,e}=fixture();
  e("INSERT INTO mutes VALUES ('历史',?)",UNTIL);
  e("INSERT INTO mutes_by_client VALUES ('c1','历史',?)",UNTIL);
  const d=deleteMuteDual(db,{clientId:"c1",name:"历史",nameUnique:true});
  eq("no-link equal values quarantined (conservative)",[d.legacyDeleted,d.quarantined],[false,1]);
}
{
  // Same subject normal dual-write: link recorded; overwrite/unmute/rename-clash traceable archived
  const {db,e}=fixture();
  writeMuteDual(db,{clientId:"c1",name:"甲",until:UNTIL,nameUnique:true});
  eq("link recorded same subject",{...one(db,"SELECT client_id,until FROM legacy_punishment_link WHERE source_table='mutes' AND name='甲'")},{client_id:"c1",until:UNTIL});
  writeMuteDual(db,{clientId:"c1",name:"甲",until:UNTIL+1000,nameUnique:true});
  eq("overwrite provable original archived traceable",arch(db,"mutes","甲").map(x=>[x.until,x.owner_client_id,x.reason]),[[UNTIL,"c1","admin_mute_overwrite_provable"]]);
  eq("overwrite no pending",quar(db,"mutes","甲").length,0);
  deleteMuteDual(db,{clientId:"c1",name:"甲",nameUnique:true});
  eq("unmute provable archived traceable",arch(db,"mutes","甲").map(x=>x.until),[UNTIL,UNTIL+1000]);
  eq("unmute link removed",one(db,"SELECT * FROM legacy_punishment_link WHERE name='甲'"),null);
  // rename clash archived
  writeMuteDual(db,{clientId:"c2",name:"丙",until:UNTIL,nameUnique:true});
  e("INSERT INTO mutes VALUES ('丁',?)",UNTIL+5);
  moveLegacyPunishmentOnRename(db,{clientId:"c2",oldName:"丙",newName:"丁",oldNameUnique:true});
  eq("rename clash provable archived traceable",arch(db,"mutes","丙").map(x=>[x.until,x.owner_client_id]),[[UNTIL,"c2"]]);
  // link cost: EXPLAIN PK search
  const plan=db.queryAll("qa","plan","EXPLAIN QUERY PLAN SELECT * FROM legacy_punishment_link WHERE source_table='mutes' AND name='甲'").map(x=>x.detail).join(";");
  eq("link lookup SEARCH no SCAN",/SEARCH/.test(plan)&&!/SCAN legacy/.test(plan),true);
  console.log("link plan:",plan);
}
// Pending count unavailable: missing table / zero / pending
{
  const {db,e}=fixture();
  let pun=reconcilePunishmentLegacy(db);
  eq("pending zero available",[pun.mutes.quarantinedPending,pun.mutes.quarantinedPendingUnavailable],[0,false]);
  e("INSERT INTO legacy_punishment_quarantine (source_table,name,until,reason,state,created) VALUES ('mutes','x',1,'r','pending',1)");
  pun=reconcilePunishmentLegacy(db);
  eq("pending present blocks",[pun.mutes.quarantinedPending,pun.mutes.exitReady],[1,false]);
  e("DROP TABLE legacy_punishment_quarantine");
  pun=reconcilePunishmentLegacy(db);
  eq("pending missing table unavailable not zero",[pun.mutes.quarantinedPending,pun.mutes.quarantinedPendingUnavailable,pun.mutes.incomplete,pun.mutes.exitReady],[null,true,true,false]);
  eq("pending missing strikes too",[pun.bot_strikes.quarantinedPendingUnavailable,pun.bot_strikes.exitReady],[true,false]);
}

// --- Exception propagation / residual link / owner-column validation ---
{
  // Link READ failure (table dropped): propagates, canonical+legacy intact
  const {db,e}=fixture();
  e("INSERT INTO mutes VALUES ('甲',?)",UNTIL);
  e("DROP TABLE legacy_punishment_link");
  assert.throws(()=>writeMuteDual(db,{clientId:"c1",name:"甲",until:UNTIL+1,nameUnique:true})); n++;
  console.log("PASS link read failure propagates");
  eq("link read failure rollback",[one(db,"SELECT * FROM mutes_by_client WHERE client_id='c1'"),
    one(db,"SELECT until FROM mutes WHERE name='甲'").until],[null,UNTIL]);
}
{
  // Link WRITE failure (trigger abort): whole dual-write rolls back
  const {db,e}=fixture();
  e("CREATE TRIGGER fail_link_ins BEFORE INSERT ON legacy_punishment_link BEGIN SELECT RAISE(ABORT,'link write fail'); END");
  assert.throws(()=>writeMuteDual(db,{clientId:"c1",name:"甲",until:UNTIL,nameUnique:true}),/link write fail/); n++;
  console.log("PASS link write failure propagates");
  eq("link write failure no one-sided state",[one(db,"SELECT * FROM mutes_by_client WHERE client_id='c1'"),
    one(db,"SELECT * FROM mutes WHERE name='甲'")],[null,null]);
}
{
  // Link DELETE failure on unmute: archive+deletes roll back
  const {db,e}=fixture();
  writeMuteDual(db,{clientId:"c1",name:"甲",until:UNTIL,nameUnique:true});
  e("CREATE TRIGGER fail_link_del BEFORE DELETE ON legacy_punishment_link BEGIN SELECT RAISE(ABORT,'link delete fail'); END");
  assert.throws(()=>deleteMuteDual(db,{clientId:"c1",name:"甲",nameUnique:true}),/link delete fail/); n++;
  console.log("PASS link delete failure propagates");
  eq("link delete failure rollback all",[one(db,"SELECT until FROM mutes_by_client WHERE client_id='c1'").until,
    one(db,"SELECT until FROM mutes WHERE name='甲'").until,
    one(db,"SELECT client_id FROM legacy_punishment_link WHERE name='甲'").client_id,
    arch(db,"mutes","甲").length],[UNTIL,UNTIL,"c1",0]);
}
{
  // Residual links: old-name link w/o legacy cleaned on rename;
  // target-name residual link w/o legacy cleaned, provable move succeeds
  const {db,e}=fixture();
  writeMuteDual(db,{clientId:"c1",name:"旧名",until:UNTIL,nameUnique:true});
  e("INSERT INTO legacy_punishment_link VALUES ('bot_strikes','旧名','ghost',2,1,NULL,1)");
  e("INSERT INTO legacy_punishment_link VALUES ('mutes','新名','ghost',NULL,NULL,?,1)",UNTIL+9);
  const mv=db.transaction("qa","rename",()=>moveLegacyPunishmentOnRename(db,
    {clientId:"c1",oldName:"旧名",newName:"新名",oldNameUnique:true}));
  eq("residual target link cleaned provable moved",[mv.moved,
    one(db,"SELECT until FROM mutes WHERE name='新名'").until,
    one(db,"SELECT client_id FROM legacy_punishment_link WHERE source_table='mutes' AND name='新名'").client_id],
    [1,UNTIL,"c1"]);
  eq("residual old link cleaned",one(db,"SELECT * FROM legacy_punishment_link WHERE name='旧名'"),null);
}
{
  // Link move UPDATE failure: rename txn rolls back legacy+link
  const {db,e}=fixture();
  writeMuteDual(db,{clientId:"c1",name:"旧名",until:UNTIL,nameUnique:true});
  e("CREATE TRIGGER fail_link_upd BEFORE UPDATE ON legacy_punishment_link BEGIN SELECT RAISE(ABORT,'link move fail'); END");
  assert.throws(()=>db.transaction("qa","rename",()=>moveLegacyPunishmentOnRename(db,
    {clientId:"c1",oldName:"旧名",newName:"新名",oldNameUnique:true})),/link move fail/); n++;
  console.log("PASS link move failure propagates");
  eq("link move failure rollback",[one(db,"SELECT until FROM mutes WHERE name='旧名'").until,
    one(db,"SELECT * FROM mutes WHERE name='新名'"),
    one(db,"SELECT client_id FROM legacy_punishment_link WHERE name='旧名'").client_id],[UNTIL,null,"c1"]);
}
{
  // Archive metering contrast (adapter caliber, NOT CF billing)
  const {db,metrics}=fixture();
  writeMuteDual(db,{clientId:"c1",name:"甲",until:UNTIL,nameUnique:true});
  const m0=metrics.report().totals;
  writeMuteDual(db,{clientId:"c1",name:"甲",until:UNTIL+1000,nameUnique:true});
  const m1=metrics.report().totals;
  console.log(`archive overwrite adapter: statements=${m1.sqlCount-m0.sqlCount} rowsWritten=${m1.rowsWritten-m0.rowsWritten} (quarantine index entry not in adapter changes; CF billing counts index maintenance separately)`);
  eq("archive path extra statement+write vs no-archive leg",[(m1.sqlCount-m0.sqlCount)>4,(m1.rowsWritten-m0.rowsWritten)>2],[true,true]);
}
// Owner column migration validation
function rawFixture(setup){
  const {sql,transactionSync}=makeSqlite(); const metrics=new SqlMetrics();
  const db=new Db(sql,metrics,transactionSync); const e=(q,...a)=>db.execute("qa","fx",q,...a);
  e("CREATE TABLE schema_meta (key TEXT PRIMARY KEY, value TEXT)");
  e("INSERT INTO schema_meta VALUES ('version','20270114')");
  setup(e); return {db,e};
}
{
  const {db,e}=rawFixture((e)=>e("CREATE TABLE legacy_punishment_quarantine (id INTEGER PRIMARY KEY, source_table TEXT, name TEXT, cnt INTEGER, ts INTEGER, until INTEGER, reason TEXT, state TEXT, created INTEGER)"));
  migratePunishmentQuarantine(db);
  eq("owner col added then version 20270116",[db.queryAll("qa","p","PRAGMA table_info(legacy_punishment_quarantine)").find(c=>c.name==="owner_client_id")?.type,
    one(db,"SELECT value FROM schema_meta WHERE key='version'").value],["TEXT","20270116"]);
  migratePunishmentQuarantine(db); // idempotent, existing TEXT column
  eq("owner col migration idempotent",one(db,"SELECT value FROM schema_meta WHERE key='version'").value,"20270116");
}
{
  const {db}=rawFixture((e)=>e("CREATE TABLE legacy_punishment_quarantine (id INTEGER PRIMARY KEY, source_table TEXT, name TEXT, cnt INTEGER, ts INTEGER, until INTEGER, reason TEXT, state TEXT, created INTEGER, owner_client_id INTEGER)"));
  assert.throws(()=>migratePunishmentQuarantine(db),/owner_client_id/); n++;
  console.log("PASS owner col wrong type throws");
  eq("wrong type no version bump",one(db,"SELECT value FROM schema_meta WHERE key='version'").value,"20270114");
}
{
  // Non-duplicate ALTER error (view) must NOT be swallowed
  const {db}=rawFixture((e)=>e("CREATE VIEW legacy_punishment_quarantine AS SELECT 1 AS id,'mutes' AS source_table,'x' AS name,1 AS cnt,1 AS ts,1 AS until,'r' AS reason,'pending' AS state,1 AS created"));
  assert.throws(()=>migratePunishmentQuarantine(db)); n++;
  console.log("PASS non-duplicate alter error propagates");
  eq("alter failure no version bump",one(db,"SELECT value FROM schema_meta WHERE key='version'").value,"20270114");
}
{
  // Duplicate-column error tolerated ONLY if column then validates:
  // injected duplicate while column absent => validation fails, rollback
  const {db}=rawFixture((e)=>e("CREATE TABLE legacy_punishment_quarantine (id INTEGER PRIMARY KEY, source_table TEXT, name TEXT, cnt INTEGER, ts INTEGER, until INTEGER, reason TEXT, state TEXT, created INTEGER)"));
  const orig=db.execute.bind(db); let injected=false;
  db.execute=(m,a,q,...rest)=>{ if(a==="quarantine_owner_col"&&!injected){injected=true; throw new Error("duplicate column name: owner_client_id");} return orig(m,a,q,...rest); };
  assert.throws(()=>migratePunishmentQuarantine(db),/owner_client_id/); n++;
  console.log("PASS fake duplicate without column rejected");
  eq("fake duplicate no version bump",one(db,"SELECT value FROM schema_meta WHERE key='version'").value,"20270114");
}

console.log(`mute-dual-write: ${n} assertions passed`);
