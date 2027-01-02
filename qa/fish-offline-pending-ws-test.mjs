// Single-user local workerd functional test. Runner backdates own fixture,
// restarts the DO between freezing and redeeming; no production endpoint.
import assert from "node:assert/strict";
import {readFileSync,writeFileSync} from "node:fs";
const url=new URL(process.env.CHAT_WS||"ws://127.0.0.1:8810/chat/ws");
assert.equal(url.hostname,"127.0.0.1");
const phase=process.env.PHASE,fixture=process.env.FIXTURE;
assert.ok(fixture&&["seed","freeze","verify"].includes(phase));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const ws=new WebSocket(url),inbox=[];
ws.onmessage=e=>inbox.push(JSON.parse(e.data));
await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
async function call(o,type,timeout=15000){
  const mark=inbox.length;ws.send(JSON.stringify(o));
  const end=Date.now()+timeout;
  while(Date.now()<end){const v=inbox.slice(mark).find(m=>m.type===type);if(v)return v;
    const err=inbox.slice(mark).find(m=>m.type==="error");if(err)throw Error(JSON.stringify(err));await sleep(15);}
  throw Error("timeout "+type);
}
let count=0;
const eq=(n,a,b)=>{assert.deepEqual(a,b,n);console.log("PASS",n,a);count++};
try {
  const u=phase==="seed"?{id:"qa-aggregate-0",name:"冻结测试甲"}:JSON.parse(readFileSync(fixture))[0];
  const you=await call({type:"join",clientId:u.id,name:u.name,identityKey:u.key||""},"you");
  const claim={type:"fish_catchup",since:1};
  if(phase==="seed"){
    u.key=inbox.find(m=>m.type==="identity_key")?.key;
    await call({type:"fish_auto_set",enabled:true},"fish_auto_state");
    const w=await call({type:"fish_cast",auto:true},"fish_wait");await sleep(w.biteMs+120);
    const r=await call({type:"fish_reel",auto:true},"fish_result");assert.ok(r.fish);
    await call({type:"fish_gear",action:"set_spot",spot:0},"fish_gear");
    u.total=r.total;u.points=r.points;writeFileSync(fixture,JSON.stringify([u]),{mode:0o600});
    console.log("SEED_DONE");
  } else if(phase==="freeze") {
    const q=await call({type:"admin_quota",simulate:80,stepDownMs:1000},"quota_state");eq("L3",q.quota.level,3);
    let r=await call(claim,"fish_catchup_deferred");eq("accepted 12h claim",r.casts,1440);
    r=await call(claim,"fish_catchup_deferred");eq("same pending claim",r.casts,1440);
    const s=await call({type:"shop_state"},"shop_state");eq("not awarded yet",s.points,u.points);
    const off=await call({type:"fish_auto_set",enabled:false},"fish_auto_state");
    eq("disable preserves pending",off.pending,1440);eq("disabled",off.enabled,false);
    const q4=await call({type:"admin_quota",simulate:90},"quota_state");eq("L4",q4.quota.level,4);
    r=await call(claim,"fish_catchup_deferred");eq("L4 preserves acknowledged pending",r.casts,1440);
    console.log("FREEZE_PASS",count);
  } else {
    eq("restart preserved pending",you.fishAuto.pending,1440);
    eq("restart preserved disabled",you.fishAuto.enabled,false);
    eq("restart before payout",you.points,u.points);
    await call({type:"admin_quota",simulate:null,stepDownMs:1000},"quota_state");
    let report;
    for(let i=0;i<5;i++){await sleep(1150);report=(await call({type:"metrics"},"metrics")).report;if(report.quota.level<3)break;}
    assert.ok(report.quota.level<3,"quota recovered");
    const r=await call(claim,"fish_catchup_result");
    eq("redeem original 1440",r.casts,1440);eq("total",r.total,u.total+1440);
    eq("summary",r.summary.common+r.summary.rare.reduce((n,x)=>n+x.n,0)+r.summary.epic.reduce((n,x)=>n+x.n,0),1440);
    const s=await call({type:"shop_state"},"shop_state");eq("points",s.points,u.points+r.pts);
    const replay=await call(claim,"fish_catchup_result");eq("replay zero",replay.casts,0);
    console.log("VERIFY_PASS",count);
  }
} finally{ws.close();}
