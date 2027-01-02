// Service-interface batch 1: feedback + react handlers, behavior frozen
// vs the pre-extraction inline code (order, auth, rate, replies, SQL count).
import assert from "node:assert/strict";
import { makeSqlite } from "./sqlite-adapter.mjs";
import { Db } from "../src/core/database.js";
import { SqlMetrics } from "../src/core/metrics.js";
import { handleFeedback, handleFeedbackList, handleFeedbackDone } from "../src/modules/chat-feedback.js";
import { handleReact } from "../src/modules/chat-reactions.js";

const { sql, transactionSync } = makeSqlite();
const db = new Db(sql, new SqlMetrics(), transactionSync);
let n = 0;
const eq = (label, got, exp) => { assert.deepEqual(got, exp, label); console.log("PASS " + label); n++; };
for (const q of [
  "CREATE TABLE messages(id INTEGER PRIMARY KEY,recalled INTEGER DEFAULT 0)",
  "INSERT INTO messages VALUES(1,0),(2,1)",
  "CREATE TABLE reactions(msg_id INTEGER NOT NULL,name TEXT NOT NULL,emoji TEXT NOT NULL,client_id TEXT,PRIMARY KEY(msg_id,name,emoji))",
  "CREATE UNIQUE INDEX idx_reactions_client ON reactions(msg_id,client_id,emoji)",
  "CREATE TABLE reactions_by_client(msg_id INTEGER NOT NULL,client_id TEXT NOT NULL,emoji TEXT NOT NULL,PRIMARY KEY(msg_id,client_id,emoji))",
  "CREATE TABLE feedback(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT,kind TEXT,text TEXT,ts INTEGER,done INTEGER DEFAULT 0,client_id TEXT)",
]) db.execute("qa", "setup", q);

const clean = (v, max) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
function ctx(opts = {}) {
  const events = [], sent = [], casts = [];
  let sqlCount = 0;
  const wrap = (fn) => (m, a, ...rest) => { sqlCount++; events.push("sql:" + a); return fn(m, a, ...rest); };
  const c = {
    db: { execute: wrap(db.execute.bind(db)), queryAll: wrap(db.queryAll.bind(db)),
      queryOne: wrap(db.queryOne.bind(db)), transaction: db.transaction.bind(db), legacyObs: null },
    clean, textBlocked: (t) => t.includes("BLOCK"),
    quotaGate: (lvl, label) => { events.push("quota:" + lvl + ":" + label); return !!opts.quota; },
    rateOk: (k, lim, win) => { events.push("rate:" + k + ":" + lim + ":" + win); return opts.rate !== false; },
    serialize: () => events.push("serialize"),
    send: (o) => { events.push("send:" + o.type); sent.push(o); },
    broadcast: (o) => { events.push("cast:" + o.type); casts.push(o); },
  };
  return { c, events, sent, casts, sql: () => sqlCount };
}
const A = { name: "same", clientId: "a", verifiedClientId: "a" };
const B = { name: "same", clientId: "b", verifiedClientId: "b" };
const rows = (q, ...p) => db.queryAll("qa", "check", q, ...p);

// feedback: quota gate first, nothing else runs
let t = ctx({ quota: true });
handleFeedback(t.c, A, { kind: "bug", text: "x" });
eq("feedback quota first only", t.events, ["quota:4:问题反馈"]);
eq("feedback quota no sql", t.sql(), 0);
// empty / blocked: silent vs error, no rate, no sql
t = ctx(); handleFeedback(t.c, A, { kind: "bug", text: "  " });
eq("feedback empty silent", [t.sent.length, t.sql()], [0, 0]);
t = ctx(); handleFeedback(t.c, A, { kind: "bug", text: "BLOCK this" });
eq("feedback blocked error", t.sent, [{ type: "error", text: "这类内容不能发" }]);
eq("feedback blocked no rate/sql", [t.events.includes("rate:fbAt:3:60000"), t.sql()], [false, 0]);
// rate reject: serialize + error, no insert
t = ctx({ rate: false }); handleFeedback(t.c, A, { kind: "bug", text: "hi" });
eq("feedback rate order", t.events, ["quota:4:问题反馈", "rate:fbAt:3:60000", "serialize", "send:error"]);
eq("feedback rate no insert", rows("SELECT COUNT(*) n FROM feedback")[0].n, 0);
// ok: order quota->rate->serialize->sql->ok; invalid kind -> other; same-name distinct client_id
t = ctx(); handleFeedback(t.c, A, { kind: "weird", text: " hello   world " });
eq("feedback ok order", t.events, ["quota:4:问题反馈", "rate:fbAt:3:60000", "serialize", "sql:insert_feedback", "send:feedback_ok"]);
t = ctx(); handleFeedback(t.c, B, { kind: "bug", text: "second" });
eq("feedback same-name rows", rows("SELECT name,kind,text,client_id FROM feedback ORDER BY id")
  .map(r => [r.name, r.kind, r.text, r.client_id]),
  [["same", "other", "hello world", "a"], ["same", "bug", "second", "b"]]);
// guest (unverified) client_id NULL, never claimed id
t = ctx(); handleFeedback(t.c, { name: "guest", clientId: "claimed" }, { kind: "bug", text: "g" });
eq("feedback guest null client", rows("SELECT client_id FROM feedback WHERE name='guest'")[0].client_id, null);
// list/done: non-admin silent zero sql; admin list; done toggles, repeat toggles back
t = ctx(); handleFeedbackList(t.c, A); handleFeedbackDone(t.c, A, { id: 1 });
eq("feedback admin-only silent", [t.sent.length, t.sql()], [0, 0]);
t = ctx(); handleFeedbackList(t.c, { ...A, admin: true });
eq("feedback admin list", [t.sent[0].type, t.sent[0].rows.length, t.sql()], ["feedback_list", 3, 1]);
t = ctx(); handleFeedbackDone(t.c, { ...A, admin: true }, { id: 1 });
eq("feedback done sql count", t.sql(), 2);
eq("feedback done set", t.sent[0].rows.find(r => r.id === 1).done, 1);
t = ctx(); handleFeedbackDone(t.c, { ...A, admin: true }, { id: 1 });
eq("feedback done repeat toggles back", t.sent[0].rows.find(r => r.id === 1).done, 0);

// react: rate reject serialize only, zero sql/cast
const ALLOWED = new Set(["👍", "❤️", "😂", "🎉", "😮", "🙏"]);
t = ctx({ rate: false }); handleReact(t.c, A, { msgId: 1, emoji: "👍" }, ALLOWED);
eq("react rate order", t.events, ["rate:reactAt:10:10000", "serialize"]);
eq("react rate no sql/cast", [t.sql(), t.casts.length], [0, 0]);
// invalid emoji / id: serialize, silent, zero sql
for (const bad of [{ msgId: 1, emoji: "💣" }, { msgId: "x", emoji: "👍" }, { msgId: 1.5, emoji: "👍" }, {}]) {
  t = ctx(); handleReact(t.c, A, bad, ALLOWED);
  eq("react invalid silent " + JSON.stringify(bad), [t.casts.length, t.sql()], [0, 0]);
}
// add -> broadcast counts; repeat toggles off; same-name independent
t = ctx(); handleReact(t.c, A, { msgId: 1, emoji: "👍" }, ALLOWED);
eq("react add cast", JSON.parse(JSON.stringify(t.casts)), [{ type: "reactions", msgId: 1, reactions: { "👍": 1 } }]);
const addSql = t.sql();
t = ctx(); handleReact(t.c, B, { msgId: 1, emoji: "👍" }, ALLOWED);
eq("react same-name independent", t.casts[0].reactions["👍"], 2);
eq("react sql count stable", t.sql(), addSql);
t = ctx(); handleReact(t.c, A, { msgId: 1, emoji: "👍" }, ALLOWED);
eq("react repeat toggles own off", t.casts[0].reactions["👍"], 1);
// recalled / missing / unverified-claimed: silent, no cast
for (const [label, att, msg] of [["recalled", A, { msgId: 2, emoji: "👍" }],
    ["missing", A, { msgId: 999, emoji: "👍" }],
    ["unverified", { name: "same", clientId: "b", verifiedClientId: "a" }, { msgId: 1, emoji: "🔥" }]]) {
  t = ctx(); handleReact(t.c, att, msg, new Set([...ALLOWED, "🔥"]));
  eq("react " + label + " silent", t.casts.length, 0);
}
eq("react recalled state unchanged", rows("SELECT COUNT(*) n FROM reactions_by_client WHERE msg_id=1")[0].n, 1);
console.log("service-layer: " + n + " assertions passed");
