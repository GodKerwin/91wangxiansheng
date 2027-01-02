import assert from "node:assert/strict";
import {IdentityDirectory,renameDisplayProjections} from "../src/core/identity-directory.js";
import {Db} from "../src/core/database.js";
import {SqlMetrics} from "../src/core/metrics.js";
import {makeSqlite} from "./sqlite-adapter.mjs";
const {sql,transactionSync}=makeSqlite(),metrics=new SqlMetrics(),db=new Db(sql,metrics,transactionSync);
const exec=(q,...a)=>db.execute("qa","fixture",q,...a);
exec("CREATE TABLE users(client_id TEXT PRIMARY KEY,uid TEXT,name TEXT)");
exec("CREATE INDEX idx_users_uid ON users(uid)");
exec("CREATE INDEX idx_users_name ON users(name)");
const uidA="aaaaaaaaaaaaaaaa",uidB="bbbbbbbbbbbbbbbb",uidC="cccccccccccccccc";
const insert=(id,uid,name)=>exec("INSERT INTO users VALUES(?,?,?)",id,uid,name);
insert("a",uidA,"甲");insert("b",uidB,"乙");
const dir=new IdentityDirectory(db,metrics,2);let n=0;
function eq(label,a,b){assert.deepEqual(a,b,label);n++;console.log("PASS",label);}
const count=action=>metrics.report().byModuleAction.find(x=>x.module==="identity"&&x.action===action)?.sqlCount||0;
eq("cold client PK",dir.client("a").name,"甲");
for(let i=0;i<100;i++)assert.equal(dir.client("a").name,"甲");
eq("client SQL once",count("directory_client"),1);
eq("first uid reverse lookup validates uniqueness",dir.uid(uidA).client_id,"a");
for(let i=0;i<100;i++)assert.equal(dir.uid(uidA).name,"甲");
eq("100 uid lookups one SQL",count("directory_uid"),1);
eq("only stable fields",Object.keys(dir.client("a")),["client_id","uid","name"]);
assert.throws(()=>{dir.client("a").name="篡改"},TypeError);n++;
exec("UPDATE users SET name=? WHERE client_id=?","新甲","a");dir.changed({client_id:"a",uid:uidA,name:"新甲"});
eq("rename client immediate",dir.client("a").name,"新甲");
eq("rename uid immediate",dir.uid(uidA).name,"新甲");
eq("old name not mapped",dir.name("甲").row,null);
eq("new name maps original client",dir.name("新甲").row.client_id,"a");
eq("missing not cached",dir.uid(uidC),null);insert("c",uidC,"新甲");
dir.changed({client_id:"c",uid:uidC,name:"新甲"});
eq("new uid visible",dir.uid(uidC).client_id,"c");
eq("historical duplicate name unresolved",dir.name("新甲"),{row:null,ambiguous:true});
dir.client("b");eq("bounded primary",dir.byClient.size,2);eq("evicted reverse removed",dir.byUid.has(uidA),false);
const before=count("directory_uid");dir.uid(uidA);eq("eviction reload",count("directory_uid"),before+1);
insert("collision",uidA,"冲突");dir.changed({client_id:"collision",uid:uidA,name:"冲突"});
eq("uid collision refuses target",dir.uid(uidA),null);
eq("invalid uid no result",dir.uid("bad"),null);
const fresh=new IdentityDirectory(db,metrics);
eq("restart cold reload",fresh.client("a").name,"新甲");
eq("restart collision refuses",fresh.uid(uidA),null);
for(const [col,val] of [["client_id","a"],["uid",uidC],["name","新甲"]]){
 const rows=db.queryAll("qa","explain","EXPLAIN QUERY PLAN SELECT client_id,uid,name FROM users WHERE "+col+"=? LIMIT 2",val);
 eq("indexed "+col,rows.some(r=>/SEARCH .*USING INDEX/.test(r.detail)),true);
}
for(const table of ["points","members","fishers","cosmetics","fish_board_agg"]){
 exec("CREATE TABLE "+table+"(client_id TEXT PRIMARY KEY,name TEXT,balance INTEGER)");
 exec("INSERT INTO "+table+" VALUES('a','新甲',123),('b','乙',456)");
}
const change=(name)=>db.transaction("identity","qa_rename",()=>{
 exec("UPDATE users SET name=? WHERE client_id='a'",name);
 renameDisplayProjections(db,"a",name);
});
exec("CREATE TRIGGER fail_rename BEFORE UPDATE ON fishers BEGIN SELECT RAISE(ABORT,'forced'); END");
assert.throws(()=>change("失败名"),/forced/);n++;
for(const table of ["users","points","members","fishers","cosmetics","fish_board_agg"])
 eq("rollback "+table,db.queryOne("qa","verify","SELECT name FROM "+table+" WHERE client_id='a'").name,"新甲");
exec("DROP TRIGGER fail_rename");
change("事务改名");dir.changed({client_id:"a",uid:uidA,name:"事务改名"});
eq("cache refresh after commit",dir.client("a").name,"事务改名");
for(const table of ["points","members","fishers","cosmetics","fish_board_agg"]){
 const row=db.queryOne("qa","verify","SELECT name,balance FROM "+table+" WHERE client_id='a'");
 eq("rename only name "+table,[row.name,row.balance],["事务改名",123]);
 eq("other untouched "+table,db.queryOne("qa","verify","SELECT name FROM "+table+" WHERE client_id='b'").name,"乙");
}
console.log("ALL PASS",n);
