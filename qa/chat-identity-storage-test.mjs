import assert from "node:assert/strict";
import { makeSqlite } from "./sqlite-adapter.mjs";
import { Db } from "../src/core/database.js";
import { SqlMetrics } from "../src/core/metrics.js";
import { migrateChatIdentity, verifiedClient, reactionCounts, toggleReaction, deleteReactions, cleanupSystemDuplicates } from "../src/modules/chat-reactions.js";
const {sql,transactionSync}=makeSqlite();
const db=new Db(sql,new SqlMetrics(),transactionSync);
const run=(q,...p)=>db.execute("qa","test",q,...p);
const one=(q,...p)=>db.queryOne("qa","test",q,...p);
const all=(q,...p)=>db.queryAll("qa","test",q,...p);
let n=0;
const eq=(label,got,expected)=>{assert.deepEqual(got,expected,label); console.log("PASS "+label); n++;};
for(const q of [
 "CREATE TABLE schema_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL)",
 "INSERT INTO schema_meta VALUES('version','20270111')",
 "CREATE TABLE messages(id INTEGER PRIMARY KEY,recalled INTEGER DEFAULT 0,name TEXT,text TEXT)",
 "CREATE TABLE reactions(msg_id INTEGER NOT NULL,name TEXT NOT NULL,emoji TEXT NOT NULL,client_id TEXT,PRIMARY KEY(msg_id,name,emoji))",
 "CREATE UNIQUE INDEX idx_reactions_client ON reactions(msg_id,client_id,emoji)",
 "CREATE TABLE feedback(id INTEGER PRIMARY KEY,name TEXT,kind TEXT,text TEXT,ts INTEGER,done INTEGER DEFAULT 0)",
 "INSERT INTO feedback(name,kind,text,ts) VALUES('same','bug','old',1)",
 "INSERT INTO messages(id) VALUES(1),(2),(3),(4)",
 "INSERT INTO reactions VALUES(1,'same','👍','a'),(1,'unknown','👍',NULL),(1,'old','👍','legacy:old')"
]) run(q);
const a={clientId:"a",verifiedClientId:"a",name:"same"}, b={clientId:"b",verifiedClientId:"b",name:"same"};
const counts=id=>reactionCounts(db,[id])[id]?.["👍"]||0;
// Inject a failure after DDL but before marker, prove rollback of schema and data.
const exec=db.execute.bind(db);
db.execute=(m,action,...args)=>{if(action==="chat_identity_version")throw Error("fault"); return exec(m,action,...args);};
assert.throws(()=>migrateChatIdentity(db),/fault/); n++; console.log("PASS migration injected failure");
db.execute=exec;
eq("migration rollback marker",one("SELECT value FROM schema_meta").value,"20270111");
eq("migration rollback table",one("SELECT name FROM sqlite_master WHERE name='reactions_by_client'"),null);
eq("migration rollback feedback column",all("PRAGMA table_info(feedback)").some(r=>r.name==="client_id"),false);
migrateChatIdentity(db);
eq("migration marker",one("SELECT value FROM schema_meta").value,"20270112");
eq("old feedback remains NULL",one("SELECT client_id FROM feedback").client_id,null);
eq("old historical counts unchanged",counts(1),3);
eq("no copy on migration",one("SELECT COUNT(*) AS n FROM reactions_by_client").n,0);
eq("verified ownership",verifiedClient(a),"a");
eq("claimed ownership rejected",verifiedClient({...a,verifiedClientId:"b"}),null);
eq("guest ownership NULL",verifiedClient({name:"same"}),null);
eq("legacy exact id toggle removes own only",toggleReaction(db,a,1,"👍")["👍"],2);
eq("legacy NULL and synthetic preserved",one("SELECT COUNT(*) AS n FROM reactions WHERE msg_id=1").n,2);
eq("new reaction canonical",toggleReaction(db,a,1,"👍")["👍"],3);
eq("same name independently reacts",toggleReaction(db,b,1,"👍")["👍"],4);
eq("same name distinct physical keys",all("SELECT client_id FROM reactions_by_client WHERE msg_id=1 ORDER BY client_id").map(r=>r.client_id),["a","b"]);
eq("renamed same client cancels",toggleReaction(db,{...a,name:"new"},1,"👍")["👍"],3);
eq("mixed historical counts",counts(1),3);
eq("unknown claimed client rejected",toggleReaction(db,{clientId:"b",verifiedClientId:"a",name:"same"},1,"👍"),null);
eq("missing message rejected",toggleReaction(db,b,999,"👍"),null);
run("UPDATE messages SET recalled=1 WHERE id=2");
eq("recalled message rejected",toggleReaction(db,b,2,"👍"),null);
eq("actual prefix client cannot claim legacy owner",toggleReaction(db,{clientId:"legacy:old",verifiedClientId:"legacy:old",name:"old"},1,"👍")["👍"],4);
eq("guest legacy compatibility",toggleReaction(db,{name:"guest"},3,"👍")["👍"],1);
eq("guest toggle removes only guest",toggleReaction(db,{name:"guest"},3,"👍")["👍"]||0,0);
eq("guest not in canonical",one("SELECT COUNT(*) AS n FROM reactions_by_client WHERE msg_id=3").n,0);
migrateChatIdentity(db);
eq("schema rerun idempotent",counts(1),4);
db.transaction("chat","recall",()=>{run("UPDATE messages SET recalled=1 WHERE id=1");deleteReactions(db,1);});
eq("recall clears both",counts(1),0);
toggleReaction(db,a,3,"👍"); toggleReaction(db,b,4,"👍");
assert.throws(()=>db.transaction("chat","fault",()=>{deleteReactions(db,3,true);run("DELETE FROM messages WHERE id<=3");throw Error("fault")}),/fault/); n++; console.log("PASS cleanup injected rollback");
eq("cleanup rollback retains reaction",counts(3),1);
db.transaction("chat","prune",()=>{deleteReactions(db,3,true);run("DELETE FROM messages WHERE id<=3");});
eq("prune deletes old range",counts(3),0);
eq("prune preserves newer",counts(4),1);
for(const q of [
 "SELECT 1 FROM reactions_by_client WHERE msg_id=4 AND client_id='b' AND emoji='👍'",
 "SELECT 1 FROM reactions WHERE msg_id=4 AND client_id='b' AND emoji='👍'",
 "SELECT msg_id,emoji,COUNT(*) FROM reactions_by_client WHERE msg_id IN (1,2,3) GROUP BY msg_id,emoji",
 "SELECT msg_id,emoji,COUNT(*) FROM reactions WHERE msg_id IN (1,2,3) GROUP BY msg_id,emoji",
 "SELECT recalled FROM messages WHERE id=4",
 "DELETE FROM reactions_by_client WHERE msg_id<=3"
]){
 const plan=all("EXPLAIN QUERY PLAN "+q).map(r=>r.detail).join("; ");
 eq("indexed query "+q,/SEARCH/.test(plan)&&!(/SCAN (?:reactions|messages)/.test(plan)),true);
 console.log("PLAN "+plan);
}

run("CREATE INDEX idx_messages_name ON messages(name)");
for(let i=100;i<=191;i++)run("INSERT INTO messages(id,name,text) VALUES(?,'系统','duplicate')",i);
run("INSERT INTO messages(id,name,text) VALUES(192,'user','duplicate')");
toggleReaction(db,a,100,"👍"); toggleReaction(db,b,101,"👍"); toggleReaction(db,a,191,"👍");
run("INSERT INTO reactions VALUES(101,'old','👍','legacy:old')");
eq("admin cleanup bounded 90",cleanupSystemDuplicates(db),{removed:90,hasMore:true});
eq("admin cleanup canonical and legacy",counts(101),0);
eq("admin cleanup keeps first duplicate and later batch",counts(100)+counts(191),2);
eq("admin cleanup resumes last batch",cleanupSystemDuplicates(db),{removed:1,hasMore:false});
eq("admin cleanup leaves non-system message",one("SELECT id FROM messages WHERE id=192").id,192);
eq("admin cleanup no remainder",cleanupSystemDuplicates(db),{removed:0,hasMore:false});
console.log("CHAT IDENTITY STORAGE "+n+" passed");
