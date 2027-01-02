// Local-only reaction, music metadata/control and battle protocol regression.
// Does not fetch or play music, use a real media provider, or wait for a battle animation.
import assert from "node:assert/strict";
const url=new URL(process.env.CHAT_WS||"ws://127.0.0.1:8812/chat/ws");
assert.equal(url.hostname,"127.0.0.1");
const sleep=ms=>new Promise(r=>setTimeout(r,ms)),peers=[];let n=0;
const eq=(label,a,b)=>{assert.deepEqual(a,b,label);n++;console.log("PASS",label)};
async function peer(id,name){
 const ws=new WebSocket(url),inbox=[];peers.push(ws);ws.onmessage=e=>inbox.push(JSON.parse(e.data));
 await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});
 const mark=()=>inbox.length,send=o=>ws.send(JSON.stringify(o));
 async function wait(from,pred){const until=Date.now()+10000;while(Date.now()<until){const m=inbox.slice(from).find(pred);if(m)return m;const err=inbox.slice(from).find(x=>x.type==="error");if(err)throw Error("WS error "+err.text);await sleep(15);}throw Error("timeout "+pred);}
 const call=(o,type)=>{const m=mark();send(o);return wait(m,x=>x.type===type)};
 const you=await call({type:"join",clientId:id,name},"you");
 return {ws,inbox,mark,send,wait,call,you};
}
try{
 const a=await peer("qa-social-a","社交测试甲"),b=await peer("qa-social-b","社交测试乙"),c=await peer("qa-social-c","社交测试丙");
 let mark=b.mark();a.send({type:"msg",text:"社交回归"});
 const msg=await b.wait(mark,m=>m.type==="msg"&&m.text==="社交回归");
 const r=await b.call({type:"react",msgId:msg.id,emoji:"👍"},"reactions");
 eq("reaction toggle add",r.reactions["👍"],1);
 const rr=await b.call({type:"react",msgId:msg.id,emoji:"👍"},"reactions");
 eq("reaction toggle remove",rr.reactions["👍"]||0,0);
 const song1={id:"qa-fake-track-a",title:"测试曲目甲",artist:"本地测试",duration:300},song2={...song1,id:"qa-fake-track-b",title:"测试曲目乙"};
 const m1=await a.call({type:"music_add",song:song1},"music");
 eq("queue current owner uid",m1.music.current.byUid,a.you.myUid);
 const m2=await b.call({type:"music_add",song:song2},"music");
 eq("queue second track",m2.music.queue[0].id,song2.id);
 const duplicate=await b.call({type:"music_add",song:song2},"error");assert.match(duplicate.text,/已经在播/);n++;
 const denied=await b.call({type:"music_pause"},"error");assert.match(denied.text,/只有点歌人/);n++;
 const paused=await a.call({type:"music_pause"},"music");eq("owner pause",paused.music.playing,false);
 const resumed=await a.call({type:"music_resume"},"music");eq("owner resume",resumed.music.playing,true);
 const vote=await b.call({type:"music_skip"},"music");
 eq("skip vote count public",vote.music.skipVoteCount,1);
 eq("skip vote clientId not exposed",JSON.stringify(vote).includes("qa-social-b"),false);
 const hist=await c.call({type:"history_after",lastId:msg.id},"history");
 eq("history vote count public",hist.music.skipVoteCount,1);
 eq("history raw vote identity not exposed",JSON.stringify(hist.music).includes("qa-social-b"),false);
 const voteAgain=await b.call({type:"music_skip"},"error");assert.match(voteAgain.text,/已经投过/);n++;
 const skipped=await a.call({type:"music_skip"},"music");eq("owner skip next",skipped.music.current.id,song2.id);
 eq("next track owner",skipped.music.current.byUid,b.you.myUid);
 const inv=await a.call({type:"battle_invite",target:"社交测试乙",targetUid:b.you.myUid},"battle");
 eq("invite target uid",inv.battle.toUid,b.you.myUid);
 const start=c.mark();c.send({type:"battle_respond",accept:true});await sleep(200);
 eq("nonparticipant cannot accept",c.inbox.slice(start).some(m=>m.type==="battle"&&m.battle?.phase==="fighting"),false);
 mark=a.mark();b.send({type:"battle_respond",accept:true});
 const battle=await a.wait(mark,m=>m.type==="battle"&&m.battle?.phase==="fighting");
 eq("fight participants", [battle.battle.fromUid,battle.battle.toUid],[a.you.myUid,b.you.myUid]);
 eq("winner uid known",[a.you.myUid,b.you.myUid].includes(battle.battle.winnerUid),true);
 const card=await a.wait(mark,m=>m.type==="msg"&&m.kind==="battle");
 const battleId=JSON.parse(card.text).battleId;assert.ok(battleId);
 const replay=await c.call({type:"battle_replay",battleId},"battle");eq("replay original winner",replay.battle.winnerUid,battle.battle.winnerUid);eq("replay flag",replay.battle.replay,true);
 const p=await c.call({type:"profile",target:"社交测试甲",targetUid:a.you.myUid},"profile");
 eq("battle stats exactly one",p.wins+p.losses,1);
 console.log("ALL PASS",n);
}finally{for(const ws of peers)if(ws.readyState<2)ws.close();}
