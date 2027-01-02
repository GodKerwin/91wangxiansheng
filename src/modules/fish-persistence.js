// Fish catch history is no longer the source of truth for all catches.
// Existing aggregate tables + settlement receipt carry quantities, scores,
// first/maximum and asset deltas. Legacy history remains untouched.
import { applySettlePayloads, insertSettleEvent } from "../core/settle.js";

export function keepCatchDetail(rarity, legacy = false) {
  return legacy || rarity >= 3;
}

// Bounded server-generated input; json_each scans the input array, not a
// stored table. One statement even for the 1440-rod all-epic stress case.
export function insertCatchDetails(db, clientId, name, eventId, rows, legacy = false) {
  const details = rows.filter(r => keepCatchDetail(r.rarity, legacy));
  if (!details.length) return 0;
  if (details.length > 1440) throw Error("catch detail bound exceeded");
  db.execute("fish", "catch_insert",
    "INSERT INTO fish_catches (client_id,name,fish,rarity,weight,ts,event_id) " +
    "SELECT ?,?,json_extract(value,'$[0]'),json_extract(value,'$[1]'),json_extract(value,'$[2]'),json_extract(value,'$[3]'),? FROM json_each(?)",
    clientId, name, eventId, JSON.stringify(details.map(r => [r.fish,r.rarity,r.weight,r.ts])));
  return details.length;
}

export function catchupWritePlan(rows, now, legacy = false) {
  if (rows.length > 1440) throw Error("catchup bound exceeded");
  const agg = new Map(), treasure = new Map(), broadcast = new Set();
  let pointsDelta = 0, best = 0, detailCount = 0;
  for (const r of rows) {
    const key = r.fish + "|" + r.rarity;
    const e = agg.get(key) || { fish:r.fish, rarity:r.rarity, n:0, weight:0, ts:now, firstTs:r.ts };
    e.n++; e.weight = Math.max(e.weight,r.weight); e.firstTs = Math.min(e.firstTs,r.ts);
    agg.set(key,e);
    pointsDelta += r.pts;
    best = Math.max(best,r.rarity);
    if (keepCatchDetail(r.rarity,legacy)) detailCount++;
    if (r.rarity >= 3) broadcast.add(r.fish.replace(/^(棱彩|发光|异色|闪光)/,""));
    if (r.treasure) treasure.set(r.treasure,(treasure.get(r.treasure)||0)+1);
  }
  const K = agg.size, T = treasure.size, G = broadcast.size, H = detailCount;
  return { aggEntries:[...agg.values()], treasures:[...treasure.entries()], pointsDelta, best, detailCount,
    // Protection only, not measured billing. Include downstream broadcasts
    // and quota checkpoint overhead. Recalibrate from workerd metrics.
    reserve:{ rowsWritten:5*H+3*K+5*T+20*G+150, rowsRead:8*H+8*K+8*T+20*G+1000 } };
}

export function commitCatchup(db, tiers, clientId, name, eventId, rows, plan, { now, questDay, expected, legacy = false }) {
  const prepared=prepareOffline(rows,plan,{now,since:rows[0]?.ts-30000,bestFish:null,legacy});
  return commitPreparedOffline(db,tiers,clientId,name,eventId,prepared,{now,questDay,expected});
}

// One frozen claim per client_id, no timers and no ordinary fish detail.
// Current auto opt-in/gear may change after freeze; already accepted rewards
// are independent and must not be canceled or rerolled.
export function readOfflinePending(db,clientId) {
  const row=db.queryOne("fish","offline_pending_read",
    "SELECT event_id,created,casts,payload FROM fish_offline_pending WHERE client_id=?",clientId);
  return row ? {eventId:row.event_id,created:row.created,casts:row.casts,...JSON.parse(row.payload)} : null;
}
export function prepareOffline(rows, plan, {now,since,bestFish,legacy=false}) {
  if (rows.length<2||rows.length>1440) throw Error("invalid catchup size");
  return {castCount:rows.length,claimAt:now,since,bestFish,legacy,plan,
    details:rows.filter(r=>keepCatchDetail(r.rarity,legacy)).map(({fish,rarity,weight,ts,pts})=>({fish,rarity,weight,ts,pts}))};
}
function checkCursor(db,clientId,expected) {
  const current=db.queryOne("fish","catchup_cursor",
    "SELECT last_cast,last_catchup,auto_since,total FROM fishers WHERE client_id=?",clientId);
  if (!current||!expected||!(current.total>0)||!(current.auto_since>0)||
      ["last_cast","last_catchup","auto_since","total"].some(k=>current[k]!==expected[k]))
    throw Error("catchup cursor changed");
}
function validatePrepared(prepared) {
  const {castCount,plan,details}=prepared;
  if(!Number.isInteger(castCount)||castCount<2||castCount>1440||details.length>castCount ||
      plan.aggEntries.reduce((n,e)=>n+e.n,0)!==castCount||plan.aggEntries.length>480)
    throw Error("invalid prepared catchup");
}
export function freezeOffline(db,clientId,eventId,prepared,expected) {
  validatePrepared(prepared);
  return db.transaction("fish","offline_freeze",()=>{
    const prior=readOfflinePending(db,clientId);
    if(prior) return prior;
    checkCursor(db,clientId,expected);
    db.execute("fish","offline_pending_insert",
      "INSERT INTO fish_offline_pending (client_id,event_id,created,casts,payload) VALUES (?,?,?,?,?)",
      clientId,eventId,prepared.claimAt,prepared.castCount,JSON.stringify(prepared));
    // Consume the frozen interval in the legacy cursor in the SAME
    // transaction: v282 rollback computes since=max(last_catchup,last_cast)
    // and does not know fish_offline_pending, so without this it re-grants
    // the frozen interval and the pending claim then pays a second time.
    // Monotonic MAX only; time after claimAt stays claimable (not swallowed),
    // and a failure here rolls the pending insert back with it.
    db.execute("fish","offline_freeze_cursor",
      "UPDATE fishers SET last_catchup = MAX(COALESCE(last_catchup,0), ?) WHERE client_id = ?",
      prepared.claimAt, clientId);
    return {eventId,created:prepared.claimAt,casts:prepared.castCount,...prepared};
  });
}
export function commitPreparedOffline(db,tiers,clientId,name,eventId,prepared,{now,questDay,expected,frozen=false}) {
  const {castCount,claimAt,plan,details,legacy}=prepared;
  validatePrepared(prepared);
  return db.transaction("fish","catchup_settle",()=>{
    if(frozen) {
      const lock=db.queryOne("fish","offline_pending_guard","SELECT event_id FROM fish_offline_pending WHERE client_id=?",clientId);
      if(!lock||lock.event_id!==eventId) throw Error("offline pending changed");
      if(!db.queryOne("fish","offline_pending_fisher","SELECT client_id FROM fishers WHERE client_id=?",clientId))
        throw Error("offline fisher missing");
    } else checkCursor(db,clientId,expected);
    insertCatchDetails(db,clientId,name,eventId,details,legacy);
    if(plan.treasures.length) db.execute("fish","treasure_upsert",
      "INSERT INTO treasures (client_id,item,n) SELECT ?,json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?) WHERE 1 ON CONFLICT(client_id,item) DO UPDATE SET n=n+excluded.n",
      clientId,JSON.stringify(plan.treasures));
    const payload={v:2,kind:"catchup",clientId,name,pointsDelta:plan.pointsDelta,
      aggEntries:plan.aggEntries.map(e=>({...e,ts:now})),treasures:plan.treasures,
      interval:{since:prepared.since,claimAt},
      fisher:{mode:"catchup",casts:castCount,best:plan.best,quest_day:questDay,now,
        cursor:claimAt,final:!frozen}};
    insertSettleEvent(db,eventId,payload,1);
    applySettlePayloads(db,tiers,clientId,name,[payload]);
    if(frozen) db.execute("fish","offline_pending_delete",
      "DELETE FROM fish_offline_pending WHERE client_id=? AND event_id=?",clientId,eventId);
  });
}
