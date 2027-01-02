// Local-only workerd test. Seed legitimate catches, stop workerd, backdate
// only test identities' SQLite clocks, restart same persist, verify 12h.
// CLOCK FIXTURE is synthetic, not 12 hours elapsed or production behavior.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
const url = new URL(process.env.CHAT_WS || "ws://127.0.0.1:8810/chat/ws");
assert.equal(url.hostname,"127.0.0.1");
const phase=process.env.PHASE, fixture=process.env.FIXTURE;
assert.ok(fixture&&["seed","verify"].includes(phase));
const sleep=ms=>new Promise(r=>setTimeout(r,ms)), peers=[];
async function connect(u){
  const ws=new WebSocket(url), inbox=[]; peers.push(ws);
  ws.onmessage=e=>inbox.push(JSON.parse(e.data));
  await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
  async function call(o,type,timeout=25000){
    const mark=inbox.length;ws.send(JSON.stringify(o));
    const deadline=Date.now()+timeout;
    while(Date.now()<deadline){
      const v=inbox.slice(mark).find(m=>m.type===type);
      if(v)return v;
      const err=inbox.slice(mark).find(m=>m.type==="error");
      if(err)throw Error(JSON.stringify(err));
      await sleep(10);
    }
    throw Error("timeout "+type);
  }
  const you=await call({type:"join",clientId:u.id,name:u.name,identityKey:u.key||""},"you");
  return {ws,inbox,call,you,key:inbox.find(m=>m.type==="identity_key")?.key||u.key};
}
let n=0;
function eq(label,a,b){assert.deepEqual(a,b,label);console.log("PASS",label,a);n++}
try {
  if(phase==="seed"){
    const users=Array.from({length:5},(_,i)=>({id:"qa-aggregate-"+i,name:"聚合测试"+i}));
    await Promise.all(users.map(async u=>{
      const c=await connect(u);
      u.key=c.key;
      await c.call({type:"fish_auto_set",enabled:true},"fish_auto_state");
      const w=await c.call({type:"fish_cast",auto:true},"fish_wait");
      await sleep(w.biteMs+120);
      const r=await c.call({type:"fish_reel",auto:true},"fish_result");
      assert.ok(r.fish&&r.total>0);
      await c.call({type:"fish_gear",action:"set_spot",spot:0},"fish_gear");
      u.total=r.total;u.points=r.points;
    }));
    writeFileSync(fixture,JSON.stringify(users),{mode:0o600});
    console.log("SEED_DONE",users.length);
  } else {
    const users=JSON.parse(readFileSync(fixture)), clients=await Promise.all(users.map(connect));
    const pre=(await clients[0].call({type:"metrics"},"metrics")).report;
    const started=performance.now();
    const results=await Promise.all(clients.map(async(c,i)=>{
      assert.equal(c.you.fishAuto.enabled,true);
      const t=performance.now();
      const r=await c.call({type:"fish_catchup",since:1},"fish_catchup_result");
      const ms=Math.round(performance.now()-t);
      eq("12h rods "+i,r.casts,1440);
      eq("total "+i,r.total,users[i].total+1440);
      eq("summary "+i,r.summary.common+r.summary.rare.reduce((n,x)=>n+x.n,0)+r.summary.epic.reduce((n,x)=>n+x.n,0),1440);
      return {ms,epic:r.summary.epic.reduce((n,x)=>n+x.n,0),pts:r.pts};
    }));
    const elapsed=performance.now()-started;
    const post=(await clients[0].call({type:"metrics"},"metrics")).report;
    const actions=(post.byModuleAction||[]).map(a=>{
      const b=(pre.byModuleAction||[]).find(x=>x.module===a.module&&x.action===a.action)||{};
      return {module:a.module,action:a.action,sql:(a.sqlCount||0)-(b.sqlCount||0),r:(a.rowsRead||0)-(b.rowsRead||0),w:(a.rowsWritten||0)-(b.rowsWritten||0)};
    }).filter(x=>x.sql||x.r||x.w);
    console.log("WORKERD",JSON.stringify({elapsedMs:Math.round(elapsed),results,actions,quotaBefore:pre.quota,quotaAfter:post.quota}));
    for(let i=0;i<clients.length;i++){
      const c=clients[i], s=await c.call({type:"shop_state"},"shop_state");
      eq("points "+i,s.points,users[i].points+results[i].pts);
      const r=await c.call({type:"fish_catchup",since:1},"fish_catchup_result");
      eq("replay "+i,r.casts,0);
    }
    console.log("ALL PASS",n);
  }
} finally {for(const ws of peers)ws.close()}
