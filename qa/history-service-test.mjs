// Batch5 history read-only对照: empty/cross-page/expired cursor/resync,
// recall+delete privacy, multi poll/mention/reaction batch SQL, same-name.
import assert from "node:assert/strict";
import { makeSqlite } from "./sqlite-adapter.mjs";
import { Db } from "../src/core/database.js";
import { SqlMetrics } from "../src/core/metrics.js";
import { uidOf } from "../src/core/identity.js";
import { IdentityDirectory } from "../src/core/identity-directory.js";
import { pollSnapshots } from "../src/modules/chat-poll-battle-read.js";
import { historyPage, historyAfter } from "../src/modules/chat-history-read.js";
const { sql, transactionSync } = makeSqlite();
const metrics = new SqlMetrics();
const db = new Db(sql, metrics, transactionSync);
let n = 0; const eq = (l, g, e) => { assert.deepEqual(g, e, l); console.log("PASS " + l); n++; };
let sqlCount = 0; const labels = [];
const wrap = f => (m, a, ...r) => { sqlCount++; labels.push(m + "/" + a); return f(m, a, ...r); };
const wdb = { queryAll: wrap(db.queryAll.bind(db)), queryOne: wrap(db.queryOne.bind(db)) };
const cap = (m, c) => { while (m.size > c) m.delete(m.keys().next().value); };
const pollCache = new Map(), dir = new IdentityDirectory(wdb, metrics);
const deps = { pollSnapshots: (ids, cid) => pollSnapshots(wdb, metrics, pollCache, cap, ids, cid),
  identityDirectory: () => dir };
for (const q of [
 "CREATE TABLE messages(id INTEGER PRIMARY KEY,name TEXT,client_id TEXT,text TEXT,ts INTEGER,kind TEXT,image_id INTEGER,reply_name TEXT,reply_text TEXT,reply_uid TEXT,recalled INTEGER,deleted_by TEXT,member INTEGER,poll_id INTEGER,mentions TEXT)",
 "CREATE TABLE reactions_by_client(msg_id INTEGER,client_id TEXT,emoji TEXT,PRIMARY KEY(msg_id,client_id,emoji))",
 "CREATE TABLE reactions(msg_id INTEGER,name TEXT,emoji TEXT,PRIMARY KEY(msg_id,name,emoji))",
 "CREATE TABLE polls(id INTEGER PRIMARY KEY,creator TEXT,creator_client_id TEXT,question TEXT,options TEXT,created INTEGER,ends INTEGER)",
 "CREATE TABLE poll_votes(poll_id INTEGER,client_id TEXT,choice INTEGER,PRIMARY KEY(poll_id,client_id))",
 "CREATE TABLE users(client_id TEXT PRIMARY KEY,uid TEXT,name TEXT)",
]) db.execute("qa", "setup", q);
// empty history: page + after resync, no batch queries beyond bounds/page
eq("empty page", historyPage(wdb, deps, 40), []);
const emptyAfter = historyAfter(wdb, deps, 5, 50);
eq("empty after resync", [emptyAfter.mode, emptyAfter.resync, emptyAfter.messages, emptyAfter.lastId], ["full", true, [], 0]);
// users: same-name pair + mention target (renamed current name)
for (const [cid, name] of [["qa-h-a", "同名"], ["qa-h-b", "同名"], ["qa-h-c", "新名"]])
  db.execute("qa", "setup", "INSERT INTO users VALUES(?,?,?)", cid, uidOf(cid), name);
const now = Date.now();
for (let i = 1; i <= 5; i++)
  db.execute("qa", "setup", "INSERT INTO polls VALUES(?,?,?,?,?,?,?)", i, "同名", "qa-h-a", "问题" + i,
    JSON.stringify(["甲", "乙"]), now, now + 600000);
for (const [p, c, ch] of [[1, "qa-h-a", 0], [1, "qa-h-b", 1], [2, "qa-h-a", 1], [3, "qa-h-b", 0], [3, "qa-h-c", 0], [4, "qa-h-a", 0], [5, "qa-h-b", 1]])
  db.execute("qa", "setup", "INSERT INTO poll_votes VALUES(?,?,?)", p, c, ch);
const mention = JSON.stringify([{ uid: uidOf("qa-h-c"), clientId: "qa-h-c", snapshot: "旧名", pos: 0 }]);
const ins = (id, name, cid, text, extra = {}) => db.execute("qa", "setup",
  "INSERT INTO messages VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", id, name, cid, text, now + id,
  extra.kind || "text", extra.image || null, extra.replyName || null, extra.replyText || null,
  extra.replyUid || null, extra.recalled || 0, extra.deleted || null, 0,
  extra.poll || null, extra.mentions || null);
for (let i = 1; i <= 55; i++) ins(i, i % 2 ? "同名" : "同名", i % 2 ? "qa-h-a" : "qa-h-b", "消息" + i);
ins(56, "同名", "qa-h-a", "@旧名 你好", { mentions: mention });
ins(57, "同名", "qa-h-b", "投票一", { kind: "poll", poll: 1 });
ins(58, "同名", "qa-h-a", "投票二", { kind: "poll", poll: 2 });
ins(59, "同名", "qa-h-b", "投票三", { kind: "poll", poll: 3 });
// Residual-field rows (batch5-fix P1): stored row still carries text,
 // image, reply, mentions and a live poll_id pointing at a real poll
 // with votes — output must be placeholder-only on every read path.
ins(60, "同名", "qa-h-a", "撤回残留秘密", { recalled: 1, mentions: mention, poll: 4,
  image: 777, replyName: "同名", replyText: "引用秘密", replyUid: uidOf("qa-h-b") });
ins(61, "同名", "qa-h-b", "删除残留秘密", { deleted: "admin", mentions: mention, poll: 5,
  image: 888, replyName: "同名", replyText: "引用秘密二", replyUid: uidOf("qa-h-a") });
db.execute("qa", "setup", "INSERT INTO reactions_by_client VALUES(56,'qa-h-b','👍'),(60,'qa-h-b','👍'),(61,'qa-h-a','🔥')");
db.execute("qa", "setup", "INSERT INTO reactions VALUES(56,'访客','👍'),(57,'访客','❤️'),(60,'访客','🔥'),(61,'访客','👍')");
// initial page 40: cross-page boundary + batch SQL constant
sqlCount = 0; labels.length = 0;
const page = historyPage(wdb, deps, 40);
eq("initial 40 ids", [page.length, page[0].id, page[39].id], [40, 22, 61]);
eq("initial sql labels", labels, ["chat/history_latest", "chat/history_reactions", "chat/history_reactions",
  "poll/snapshot_batch_polls", "poll/snapshot_batch_votes", "identity/directory_clients"]);
const at = page.find(m => m.id === 56);
eq("mention current name+uid", [at.mentions[0].name, at.mentions[0].snapshot, at.mentions[0].uid],
  ["新名", "旧名", uidOf("qa-h-c")]);
eq("reactions canonical+legacy merged", at.reactions["👍"], 2);
eq("multi poll counts", [57, 58, 59].map(id => page.find(m => m.id === id).poll.counts), [[1, 1], [0, 1], [2, 0]]);
eq("poll myChoice anonymous", page.find(m => m.id === 57).poll.myChoice, null);
const rec = page.find(m => m.id === 60), del = page.find(m => m.id === 61);
const placeholder = (m, kind) => [m.kind, m.text, m.imageId, m.reply, m.poll, m.mentions, m.reactions,
  typeof m.id, typeof m.ts, !!m.uid];
eq("recalled placeholder only", placeholder(rec, "recalled"),
  ["recalled", "", null, null, null, undefined, {}, "number", "number", true]);
eq("deleted placeholder only", placeholder(del, "deleted"),
  ["deleted", "", null, null, null, undefined, {}, "number", "number", true]);
eq("hidden residual absent raw", /残留秘密|引用秘密|问题[45]|777|888/.test(JSON.stringify([rec, del])), false);
eq("same-name uid distinct", page[0].uid !== page[1].uid, true);
eq("raw clientId absent", JSON.stringify(page).includes("qa-h-"), false);
// paging before cursor: 30 then remainder, no overlap
const more = historyPage(wdb, deps, 30, 22);
eq("page before", [more.length, more[0].id, more[20].id], [21, 1, 21]);
const tailPage = historyPage(wdb, deps, 3, 62);
eq("paging hidden placeholder", tailPage.map(m => [m.id, m.kind, m.text, m.poll]),
  [[59, "poll", "投票三", tailPage[0].poll], [60, "recalled", "", null], [61, "deleted", "", null]]);
eq("paging normal poll intact", tailPage[0].poll.counts, [2, 0]);
// reconnect catch-up: bounded 50 + hasMore, then rest
const after1 = historyAfter(wdb, deps, 5, 50);
eq("after page", [after1.mode, after1.resync, after1.messages.length, after1.hasMore, after1.lastId],
  ["after", false, 50, true, 55]);
const after2 = historyAfter(wdb, deps, after1.lastId, 50);
eq("after rest", [after2.messages.map(m => m.id), after2.hasMore], [[56, 57, 58, 59, 60, 61], false]);
eq("after hidden placeholder", after2.messages.filter(m => m.id >= 60).map(m => [m.kind, m.text, m.poll, m.reactions]),
  [["recalled", "", null, {}], ["deleted", "", null, {}]]);
eq("after normal poll intact", after2.messages.find(m => m.id === 57).poll.question, "问题1");
eq("after at head empty", historyAfter(wdb, deps, 61, 50).messages, []);
// expired/future cursor resync to latest 40
for (const bad of [9999]) {
  const r = historyAfter(wdb, deps, bad, 50);
  eq("future cursor resync", [r.mode, r.resync, r.messages.length, r.lastId], ["full", true, 40, 61]);
}
db.execute("qa", "setup", "DELETE FROM messages WHERE id<=30");
const gap = historyAfter(wdb, deps, 10, 50);
eq("pruned gap resync", [gap.mode, gap.resync, gap.messages[0].id], ["full", true, 31]);
eq("gap edge cursor ok", historyAfter(wdb, deps, 30, 50).resync, false);
// Hidden-only page: batch lookups collect visible rows only, so no
// poll/reaction/mention SQL at all despite residual poll_id/mentions.
ins(62, "同名", "qa-h-a", "仅隐藏撤回", { recalled: 1, mentions: mention, poll: 4 });
ins(63, "同名", "qa-h-b", "仅隐藏删除", { deleted: "admin", mentions: mention, poll: 5 });
sqlCount = 0; labels.length = 0;
const hiddenOnly = historyPage(wdb, deps, 2);
eq("hidden-only placeholders", hiddenOnly.map(m => [m.id, m.kind, m.text, m.poll, m.reactions]),
  [[62, "recalled", "", null, {}], [63, "deleted", "", null, {}]]);
eq("hidden-only no batch sql", labels, ["chat/history_latest"]);
console.log("ALL PASS", n);
