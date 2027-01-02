// Local SQLite schema/plan audit; no production or remote API. Node 24.
// Loader only adds JSON import attribute for Node; Wrangler owns production import.
import { registerHooks } from "node:module";
import assert from "node:assert/strict";
registerHooks({load(url,context,next){
  const r=next(url,context);
  if(url.endsWith("/src/index.js")) return {...r,source:String(r.source)
    .replace('from "../content/fish-content.json";','from "../content/fish-content.json" with { type: "json" };')};
  return r;
}});
const { ChatRoom }=await import("../src/index.js");
const { makeSqlite }=await import("./sqlite-adapter.mjs");
const storage=makeSqlite();
const room=new ChatRoom({storage}, {});
const db=room.db;
const all=(q,...args)=>db.queryAll("audit","query",q,...args);
const one=(q,...args)=>db.queryOne("audit","query",q,...args);
const exec=(q,...args)=>db.execute("audit","fixture",q,...args);
const tables=all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
console.log("SCHEMA",JSON.stringify({tables:tables.length,indexes:one("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='index'").n}));
for(const {name} of tables){
  const columns=all("PRAGMA table_info("+name+")");
  const indexes=all("PRAGMA index_list("+name+")").map(x=>({name:x.name,unique:!!x.unique,cols:all("PRAGMA index_info("+x.name+")").map(c=>c.name)}));
  console.log("TABLE",JSON.stringify({name,pk:columns.filter(c=>c.pk).sort((a,b)=>a.pk-b.pk).map(c=>c.name),indexes}));
}
const recent="SELECT client_id,name,fish,rarity,weight,ts FROM fish_catches WHERE rarity >= 3 ORDER BY id DESC LIMIT 64";
const cases=[
  ["recent_cold",recent,[]],
  ["collection_backfill","SELECT fish,MAX(weight) AS mw,MIN(ts) AS ft FROM fish_catches WHERE client_id=? GROUP BY fish",["audit0"]],
  ["profile_msg","SELECT COUNT(*),SUM(kind='image'),MIN(ts),MAX(ts) FROM messages WHERE client_id=?",["audit0"]],
  ["profile_legacy","SELECT COUNT(*),SUM(kind='image'),MIN(ts),MAX(ts) FROM messages WHERE name=? AND client_id IS NULL",["模拟0"]],
  ["song_history","SELECT title FROM song_log WHERE client_id=? ORDER BY id DESC LIMIT 5",["audit0"]],
  ["board_total","SELECT client_id,name,total,best,total AS v,heavy_fish FROM fish_board_agg ORDER BY total DESC LIMIT 30",[]],
  ["board_week","SELECT client_id,name,total,best,week_count AS v,heavy_fish FROM fish_board_agg WHERE week_start=? ORDER BY week_count DESC LIMIT 30",[0]],
  ["settle_pending_all","SELECT DISTINCT client_id FROM fish_settle_events WHERE settled=0 LIMIT 200",[]],
  ["settle_pending_client","SELECT event_id,name,payload FROM fish_settle_events WHERE settled=0 AND client_id=? ORDER BY created,event_id LIMIT 80",["audit0"]],
  ["settle_prune","DELETE FROM fish_settle_events WHERE settled=1 AND created<?",[0]],
  ["users_uid","SELECT client_id,uid,name FROM users WHERE uid=? LIMIT 1",["0000000000000000"]],
  ["users_name","SELECT client_id FROM users WHERE name=? LIMIT 2",["模拟0"]],
  ["fish_auto_state","SELECT auto_since,last_cast,last_catchup FROM fishers WHERE client_id=?",["audit0"]]
];
for(const [tag,q,args] of cases)console.log("PLAN",JSON.stringify({tag,steps:all("EXPLAIN QUERY PLAN "+q,...args).map(x=>x.detail)}));
let start=1;
for(const count of [10000,100000]){
  db.transaction("audit","seed",()=>{
    // Dense rowids, only the first 64 rows are epic. 10x stress (not
    // production rarity distribution); ten balanced owners.
    for(let i=start;i<=count;i++)exec("INSERT INTO fish_catches(client_id,name,fish,rarity,weight,ts) VALUES(?,?,?,?,?,?)","audit"+i%10,"模拟"+i%10,"fish"+i%20,i<=64?3:0,1,i);
  });
  start=count+1;
  const result=all(recent);
  const tail=one("SELECT MAX(id) AS maxId FROM fish_catches").maxId;
  const kth=one("SELECT MIN(id) AS minId FROM (SELECT id FROM fish_catches WHERE rarity>=3 ORDER BY id DESC LIMIT 64)").minId;
  const owned=one("SELECT COUNT(*) AS n FROM fish_catches WHERE client_id=?","audit0").n;
  console.log("SCALE",JSON.stringify({rows:count,returned:result.length,denseRowidSpan:tail-kth+1,ownerRows:owned,collectionGroups:all(cases[1][1],...cases[1][2]).length}));
}
exec("CREATE INDEX audit_experiment_epic_only ON fish_catches(id DESC) WHERE rarity>=3");
console.log("EXPERIMENT",JSON.stringify({candidate:"partial epic index (in-memory only)",plan:all("EXPLAIN QUERY PLAN "+recent).map(x=>x.detail),indexEligibleRows:one("SELECT COUNT(*) AS n FROM fish_catches WHERE rarity>=3").n}));
exec("DROP INDEX audit_experiment_epic_only");
// Reproduce ranking error when a pending user's persisted total is just
// outside SQL top30. Actual total 70+35 > leader 100, merged total is 35.
for(let i=0;i<31;i++)exec("INSERT INTO fish_board_agg(client_id,name,total) VALUES(?,?,?)","rank"+i,"Rank"+i,100-i);
room._fishBatch=new Map([["rank30",{name:"Rank30",aggEntries:new Map([["test",{fish:"fish",rarity:0,n:35,weight:1}]])}]]);
const rank=room.publicBoards().boards.total;
const correct=70+35;
console.log("RANK_REPRO",JSON.stringify({expectedLeader:"Rank30",expectedTotal:correct,actualLeader:rank[0].name,actualTotal:rank[0].n,rank30Visible:rank.some(x=>x.name==="Rank30")}));
assert.equal(rank[0].name,"Rank0","known baseline defect changed; update audit");
console.log("Audit completed; synthetic fixtures only, not billed rows.");
