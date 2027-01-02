// Genuine local workerd integration; no time injection or production endpoint.
// Wait 62 real seconds after an actual first catch. Only localhost allowed.
import assert from "node:assert/strict";
const url=new URL(process.env.CHAT_WS || "ws://127.0.0.1:8799/chat/ws");
assert.equal(url.hostname,"127.0.0.1");
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const peers=[];
const cid="qa-auto-"+Date.now().toString(36), name="挂机测试"+Date.now().toString(36);
async function client(id,n,key=""){
  const ws=new WebSocket(url); peers.push(ws);
  const inbox=[];
  ws.onmessage=e=>inbox.push(JSON.parse(e.data));
  await new Promise((res,rej)=>{ws.onopen=res;ws.onerror=rej;});
  async function wait(mark,pred,ms=12000){
    const end=Date.now()+ms;
    while(Date.now()<end){const v=inbox.slice(mark).find(pred);if(v)return v;await sleep(25);}
    throw Error("timeout");
  }
  async function call(o,type){const mark=inbox.length;ws.send(JSON.stringify(o));return wait(mark,m=>m.type===type);}
  const you=await call({type:"join",name:n,clientId:id,identityKey:key},"you");
  return {ws,inbox,you,wait,call,key:inbox.find(m=>m.type==="identity_key")?.key||key};
}
let count=0;
function ok(label,cond){assert.ok(cond,label);console.log("PASS",label);count++;}
try{
  let a=await client(cid,name);
  const b=await client(cid+"b",name+"乙");
  const claim={type:"fish_catchup",since:1};
  ok("new login server defaults off",a.you.fishAuto.enabled===false);
  await a.call({type:"fish_gear"},"fish_gear");
  let r=await a.call(claim,"fish_catchup_result");
  ok("gear-only forged since denied",r.casts===0&&!r.eligible);
  const on=await a.call({type:"fish_auto_set",enabled:true},"fish_auto_state");
  ok("explicit enable server ack",on.enabled&&on.enabledAt>0);
  const a2=await client(cid,name,a.key);
  ok("same identity tab restores state",a2.you.fishAuto.enabled===true);
  ok("other identity never inherits",b.you.fishAuto.enabled===false);
  r=await a.call(claim,"fish_catchup_result");
  ok("enabled without success still denied",r.casts===0&&!r.eligible);
  const w=await a.call({type:"fish_cast",auto:true},"fish_wait");
  await sleep(w.biteMs+100);
  const fish=await a.call({type:"fish_reel",auto:true},"fish_result");
  ok("real first catch",!!fish.fish&&fish.total>0);
  r=await a.call(claim,"fish_catchup_result");
  ok("recent catch cannot backdate",r.casts===0&&r.eligible===true);
  a.ws.close(); a2.ws.close();
  console.log("Waiting 62s real offline time");
  await sleep(62000);
  a=await client(cid,name,a.key);
  ok("reconnect opt-in survives",a.you.fishAuto.enabled===true);
  r=await a.call(claim,"fish_catchup_result");
  ok("legitimate offline catchup",r.casts===2&&r.total===fish.total+2);
  const summary=r.summary;
  ok("summary sum matches",summary.common+summary.rare.reduce((n,x)=>n+x.n,0)+summary.epic.reduce((n,x)=>n+x.n,0)===r.casts);
  const shop=await a.call({type:"shop_state"},"shop_state");
  ok("points settled exactly",shop.points===fish.points+r.pts);
  const r2=await a.call(claim,"fish_catchup_result");
  ok("same claim replay zero",r2.casts===0);
  const tab=await client(cid,name,a.key);
  const mark=tab.inbox.length;
  const off=await a.call({type:"fish_auto_set",enabled:false},"fish_auto_state");
  ok("disable acknowledged",!off.enabled);
  const tabOff=await tab.wait(mark,m=>m.type==="fish_auto_state");
  ok("other same-identity tab receives disable",!tabOff.enabled);
  ok("other identity remains off",!b.inbox.some(m=>m.type==="fish_auto_state"));
  r=await a.call(claim,"fish_catchup_result");
  ok("after disabling catchup denied",r.casts===0&&!r.eligible);
  console.log("ALL PASS",count);
}finally{for(const ws of peers)ws.close();}
