import { insertSettleEvent, settlePending } from "../core/settle.js";

export const MAX_PENDING_ONLINE_BATCHES = 199;

export function onlineBatchPolicy(lowActive, quotaLevel) {
  return lowActive || quotaLevel >= 1 ? {windowMs:600000,maxReels:20} : {windowMs:300000,maxReels:12};
}
export function batchDue(batch, now) {
  return !!batch && (now >= batch.dueAt || batch.reels >= batch.maxReels);
}
export function nextBatchDue(batches, now=Date.now()) {
  let due=0;
  for(const b of batches?.values()||[]) { const t=b.reels>=b.maxReels?Math.min(b.dueAt,now):b.dueAt; if(!due||t<due) due=t; }
  return due;
}

// Build a new object/map; if a later SQLite write fails the previous
// in-memory mirror must not change. No acknowledged reward only in memory.
export function buildOnlineBatch(prior, {eventId,clientId,name,now,policy,pointsBase,gear,fisher,entry,pointsDelta,treasure}) {
  const agg=new Map([...prior?.aggEntries||[]].map(([k,v])=>[k,{...v}]));
  const k=entry.fish+"|"+entry.rarity;
  const e=agg.get(k)||{...entry,n:0,weight:0};
  e.n+=entry.n;e.weight=Math.max(e.weight,entry.weight);e.ts=Math.max(e.ts,entry.ts);
  e.firstTs=Math.min(e.firstTs||e.ts,entry.firstTs||entry.ts);
  agg.set(k,e);
  const treasures=new Map(prior?.treasures||[]);
  if(treasure) treasures.set(treasure,(treasures.get(treasure)||0)+1);
  // Keep the original boundary despite changing activity, quota or restart.
  return {eventId:prior?.eventId||eventId,clientId,name,
    created:prior?.created||now,dueAt:prior?.dueAt||now+policy.windowMs,
    maxReels:prior?.maxReels||policy.maxReels,reels:(prior?.reels||0)+1,
    pointsBase,pointsDelta:(prior?.pointsDelta||0)+pointsDelta,
    gear:{...gear},...fisher,aggEntries:agg,treasures:[...treasures]};
}
export function batchPayload(b) {
  const {last_cast,total,best,combo,quest_day,quest_count,quest_claimed}=b;
  return {v:3,kind:"reel",clientId:b.clientId,name:b.name,
    pointsDelta:b.pointsDelta,treasures:b.treasures,aggEntries:[...b.aggEntries.values()],
    fisher:{mode:"absolute",last_cast,total,best,combo,quest_day,quest_count,quest_claimed},
    batch:{created:b.created,dueAt:b.dueAt,reels:b.reels,maxReels:b.maxReels,pointsBase:b.pointsBase,gear:b.gear}};
}
export function persistOnlineBatch(db,b,prior) {
  const p=batchPayload(b);
  if(!prior) {insertSettleEvent(db,b.eventId,p,0);return;}
  // Stable event PK; settled/created/client_id indexes never change here.
  const changed=db.queryOne("fish","settle_batch_update",
    "UPDATE fish_settle_events SET payload=?,name=? WHERE event_id=? AND client_id=? AND settled=0 RETURNING event_id",
    JSON.stringify(p),b.name,b.eventId,b.clientId);
  if(!changed) throw Error("online batch cursor changed");
}
export function decodeOnlineBatch(row) {
  const p=JSON.parse(row.payload), b=p.batch;
  if(p.v!==3) {
    if(![1,2].includes(p.v)||p.clientId!==row.client_id||
      !["absolute","catchup"].includes(p.fisher?.mode)||
      !Number.isFinite(p.pointsDelta)||!Array.isArray(p.aggEntries))
      throw Error("invalid legacy settlement event");
    return null;
  }
  if(!b||p.clientId!==row.client_id||p.fisher?.mode!=="absolute"||
      !Number.isFinite(b.created)||!Number.isFinite(b.dueAt)||b.dueAt<=b.created||b.dueAt-b.created>600000||
      !Number.isInteger(b.reels)||b.reels<1||![12,20].includes(b.maxReels)||b.reels>b.maxReels||
      !Number.isFinite(b.pointsBase)||!Number.isFinite(p.pointsDelta)||!b.gear||
      !Array.isArray(p.aggEntries)||!p.aggEntries.length||p.aggEntries.length>b.reels)
    throw Error("invalid durable online batch");
  return {...b,...p.fisher,eventId:row.event_id,clientId:row.client_id,name:p.name,
    pointsDelta:p.pointsDelta,treasures:p.treasures||[],
    aggEntries:new Map(p.aggEntries.map(e=>[e.fish+"|"+e.rarity,{...e}]))};
}
export function recoverOnlineBatches(db,tiers) {
  const rows=db.queryAll("fish","settle_rehydrate",
    "SELECT event_id,client_id,payload FROM fish_settle_events WHERE settled=0 ORDER BY created LIMIT 200");
  // Fail closed, rather than silently omit accepted events after LIMIT.
  if(rows.length>MAX_PENDING_ONLINE_BATCHES) throw Error("pending recovery exceeds bounded room capacity");
  const batches=new Map(), legacy=new Set();
  for(const row of rows){
    const b=decodeOnlineBatch(row);
    if(!b||batches.has(row.client_id)){legacy.add(row.client_id);batches.delete(row.client_id);}
    else if(!legacy.has(row.client_id)) batches.set(row.client_id,b);
  }
  // A mixed/legacy client does not have enough snapshot fields to hydrate.
  // Finish it using the older idempotent settlement path before new rewards.
  for(const cid of legacy) settlePending(db,tiers,cid);
  return batches;
}
