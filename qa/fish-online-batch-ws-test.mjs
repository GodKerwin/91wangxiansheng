// Single local identity. Real reel/cooldown, process restart, actual alarm
// after a deliberately shortened deadline in a disposable local DB.
import assert from "node:assert/strict";
import {readFileSync,writeFileSync} from "node:fs";
const url=new URL(process.env.CHAT_WS||"ws://127.0.0.1:8811/chat/ws");
assert.equal(url.hostname,"127.0.0.1");
const phase=process.env.PHASE,file=process.env.FIXTURE;
assert.ok(file&&["seed","resume","alarm"].includes(phase));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const u=phase==="seed"?{id:"qa-online-batch",name:"在线批次测试"}:JSON.parse(readFileSync(file));
const ws=new WebSocket(url),inbox=[];
ws.onmessage=e=>inbox.push(JSON.parse(e.data));
await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
async function call(o,type,timeout=15000){
  const mark=inbox.length;ws.send(JSON.stringify(o));
  const end=Date.now()+timeout;
  while(Date.now()<end){
    const v=inbox.slice(mark).find(m=>m.type===type);if(v)return v;
    const err=inbox.slice(mark).find(m=>m.type==="error");if(err)throw Error(JSON.stringify(err));await sleep(15);
  }
  throw Error("timeout "+type);
}
let n=0;
const eq=(label,a,b)=>{assert.deepEqual(a,b,label);console.log("PASS",label,a);n++};
try{
 const you=await call({type:"join",clientId:u.id,name:u.name,identityKey:u.key||""},"you");
 if(phase==="seed"){
   u.key=inbox.find(m=>m.type==="identity_key")?.key;
   await call({type:"fish_auto_set",enabled:true},"fish_auto_state");
 } else {
   eq("join includes pending balance",you.points,u.points);
   eq("restart pending count",(await call({type:"metrics"},"metrics")).report.settlePending,1);
   const bd=await call({type:"fish_board"},"fish_board");
   eq("restart board includes batch",bd.me.total,u.total);
   eq("restart board points",bd.points,u.points);
 }
 if(phase!=="alarm"){
   if(phase==="resume") await sleep(Math.max(0,u.lastAt+31000-Date.now()));
   const w=await call({type:"fish_cast",auto:true},"fish_wait");
   await sleep(w.biteMs+120);
   const r=await call({type:"fish_reel",auto:true},"fish_result");assert.ok(r.fish);
   if(phase==="resume"){eq("second reel incremental",r.total,u.total+r.gain);eq("second reel points",r.points,u.points+r.pts);}
   u.total=r.total;u.points=r.points;u.lastAt=Date.now();
   const shop=await call({type:"shop_state"},"shop_state");eq("readonly balance",shop.points,u.points);
   const gear=await call({type:"fish_gear"},"fish_gear");eq("readonly gear total",gear.gear.total,u.total);eq("readonly gear points",gear.points,u.points);
   const rep=(await call({type:"metrics"},"metrics")).report;
   eq("one pending event after readonly shop",rep.settlePending,1);
   eq("one batch mirror",rep.fishBatchClients,1);
   writeFileSync(file,JSON.stringify(u),{mode:0o600});
 } else {
   ws.close();
   console.log("Waiting for real local alarm (shortened fixture deadline)");
   await sleep(Math.max(0,u.alarmDue-Date.now())+4000);
 }
 console.log("PHASE_PASS",phase,n);
} finally {if(ws.readyState<2)ws.close();}
