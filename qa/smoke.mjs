// Core two-user WS regression. Never accepts a remote endpoint.
import assert from "node:assert/strict";
const url=new URL(process.env.CHAT_WS||"ws://127.0.0.1:8799/chat/ws");
assert.equal(url.hostname,"127.0.0.1");
const sleep=ms=>new Promise(r=>setTimeout(r,ms)),sockets=[];
let checks=0;
const eq=(label,a,b)=>{assert.deepEqual(a,b,label);checks++;console.log("PASS",label);};
async function peer(id,name,key=""){
 const ws=new WebSocket(url),inbox=[];sockets.push(ws);
 ws.onmessage=e=>inbox.push(JSON.parse(e.data));
 await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});
 const mark=()=>inbox.length,send=o=>ws.send(JSON.stringify(o));
 async function wait(from,pred,ms=10000){
   const until=Date.now()+ms;
   while(Date.now()<until){const m=inbox.slice(from).find(pred);if(m)return m;await sleep(15);}
   throw Error("timeout waiting for "+pred);
 }
 async function call(o,type){const from=mark();send(o);return wait(from,m=>m.type===type);}
 const you=await call({type:"join",clientId:id,name,identityKey:key},"you");
 return {ws,inbox,send,wait,mark,call,you,key:inbox.find(m=>m.type==="identity_key")?.key||key,id};
}
try{
 const a=await peer("qa-smoke-a","回归甲"),b=await peer("qa-smoke-b","回归乙");
 const chk=await a.call({type:"checkin"},"checkin_result");assert.ok(chk.points>0);
 const again=await a.call({type:"checkin"},"checkin_result");eq("checkin idempotent",again.points,chk.points);
 const tab=await peer(a.id,"回归甲",a.key);eq("same identity points",tab.you.points,chk.points);
 await a.call({type:"fish_auto_set",enabled:true},"fish_auto_state");
 const mark=tab.mark();
 const rename=await a.call({type:"join",clientId:a.id,name:"回归新甲",identityKey:a.key},"you");
 eq("rename preserves uid",rename.myUid,a.you.myUid);
 const other=await tab.wait(mark,m=>m.type==="you"&&m.name==="回归新甲");
 eq("other tab updates name",other.name,"回归新甲");eq("other tab retains auto",other.fishAuto.enabled,true);
 eq("other tab retains checkin",other.checkedToday,true);
 let m=b.mark();tab.send({type:"msg",text:"核心测试发言"});
 const msg=await b.wait(m,x=>x.type==="msg"&&x.text==="核心测试发言");
 eq("message uses current name",msg.name,"回归新甲");eq("message identity stable",msg.uid,a.you.myUid);
 eq("no raw client id in message",Object.hasOwn(msg,"client_id")||Object.hasOwn(msg,"clientId"),false);
 const err=await b.call({type:"recall",msgId:msg.id},"error");assert.match(err.text,/只能撤回/);checks++;
 m=b.mark();tab.send({type:"recall",msgId:msg.id});await b.wait(m,x=>x.type==="recalled"&&x.msgId===msg.id);checks++;
 const wrong=await b.call({type:"gift",target:"回归新甲",targetUid:"ffffffffffffffff",gift:"heart"},"error");
 eq("unknown uid no name fallback",wrong.code,"target_unresolved");
 a.ws.close();tab.ws.close();await sleep(300);
 const p=await b.call({type:"profile",target:"旧名字",targetUid:a.you.myUid},"profile");
 eq("offline UID resolves current name",p.name,"回归新甲");eq("offline profile points",p.points,chk.points);
 const againP=await b.call({type:"profile",target:"其他名字",targetUid:a.you.myUid},"profile");
 eq("cached offline uid stable",againP.uid,a.you.myUid);
 const noUid=await b.call({type:"profile",target:"不存在历史名"},"profile");
 eq("unknown historical no balance",noUid.points,0);eq("unknown historical no membership",noUid.memberLevel,0);
 console.log("ALL PASS",checks);
}finally{for(const ws of sockets)if(ws.readyState<2)ws.close();}
