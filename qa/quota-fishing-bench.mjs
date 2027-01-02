// Local-only smoke workload: 5 concurrent fishers, 1 successful reel each,
// then flush via explicit set_spot and check shop_state. Metrics proxy only, not the platform bill.
import assert from "node:assert/strict";
const base = new URL(process.env.CHAT_BASE || "http://127.0.0.1:8799");
assert.equal(base.hostname, "127.0.0.1", "local-only benchmark");
assert.equal(base.protocol, "http:");
const wsUrl = "ws://" + base.host + "/chat/ws";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const peers = [];
async function peer(i) {
  const ws = new WebSocket(wsUrl);
  const messages = [];
  ws.onmessage = e => messages.push(JSON.parse(e.data));
  await new Promise((res,rej) => {
    const t=setTimeout(()=>rej(Error("open timeout")),5000);
    ws.onopen=()=>{clearTimeout(t);res();};
    ws.onerror=()=>{clearTimeout(t);rej(Error("local websocket error"));};
  });
  async function call(msg,pred) {
    const start=messages.length;
    ws.send(JSON.stringify(msg));
    for(let n=0;n<250;n++){const m=messages.slice(start).find(pred);if(m)return m;await sleep(20);}
    throw Error("timeout "+msg.type);
  }
  const p={ws,call}; peers.push(p);
  await call({type:"join",name:"基准"+i,clientId:"quota-bench-"+i},m=>m.type==="you");
  return p;
}
async function metrics(){
  const r=await fetch(new URL("/chat/metrics",base),{method:"POST",headers:{"content-type":"application/json"},body:"{}"});
  assert.equal(r.status,200);
  return r.json();
}
function diff(a,b) {
  assert.equal(a.since,b.since,"DO recycled; cannot subtract instance totals");
  return {read:b.totals.rowsRead-a.totals.rowsRead,write:b.totals.rowsWritten-a.totals.rowsWritten,
    checkpointWrites:(b.byModuleAction.find(x=>x.module==="quota"&&x.action==="daily_flush")?.rowsWritten||0)-(a.byModuleAction.find(x=>x.module==="quota"&&x.action==="daily_flush")?.rowsWritten||0),
    pending:b.settlePending,ledger:b.quota.rowsWritten};
}
try{
  const cs=await Promise.all(Array.from({length:5},(_,i)=>peer(i)));
  const a=await metrics();
  const results=await Promise.all(cs.map(async p=>{
    const w=await p.call({type:"fish_cast",auto:true},m=>m.type==="fish_wait");
    await sleep(w.biteMs+100);
    const r=await p.call({type:"fish_reel",auto:true},m=>m.type==="fish_result");
    assert.ok(r.fish&&r.pts>0);
    return {gain:r.gain,rarity:r.rarity,pts:r.pts,points:r.points};
  }));
  const b=await metrics();
  await Promise.all(cs.map(p=>p.call({type:"fish_gear",action:"set_spot",spot:0},m=>m.type==="fish_gear")));
  const checks=await Promise.all(cs.map(p=>p.call({type:"shop_state"},m=>m.type==="shop_state")));
  for(let i=0;i<5;i++)assert.equal(checks[i].points,results[i].points,"settled points");
  const c=await metrics();
  console.log(JSON.stringify({casters:5,reels:5,fish:results.reduce((n,x)=>n+x.gain,0),rarities:results.map(x=>x.rarity),reel:diff(a,b),settlement:diff(b,c),total:diff(a,c),before:a.quota.rowsWritten,after:c.quota.rowsWritten}));
}finally{for(const p of peers)p.ws.close();}
