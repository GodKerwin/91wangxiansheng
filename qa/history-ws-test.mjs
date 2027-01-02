// Batch5 real-WS: history initial/paging/catch-up/resync, same-identity
// reconnect, same-name, recall privacy. Local only.
import assert from "node:assert/strict";
const url = new URL(process.env.CHAT_WS || "ws://127.0.0.1:8799/chat/ws");
assert.equal(url.hostname, "127.0.0.1");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), sockets = [];
let checks = 0;
const eq = (l, a, b) => { assert.deepEqual(a, b, l); checks++; console.log("PASS", l); };
async function peer(id, name, key = "", lastId = 0) {
  const ws = new WebSocket(url), inbox = []; sockets.push(ws);
  ws.onmessage = (e) => inbox.push(JSON.parse(e.data));
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  const mark = () => inbox.length, send = (o) => ws.send(JSON.stringify(o));
  async function wait(from, pred, ms = 10000) {
    const until = Date.now() + ms;
    while (Date.now() < until) { const m = inbox.slice(from).find(pred); if (m) return m; await sleep(15); }
    throw Error("timeout waiting inbox=" + JSON.stringify(inbox.slice(from).map(m=>m.type+":"+(m.text||""))));
  }
  async function call(o, type) { const from = mark(); send(o); return wait(from, (m) => m.type === type); }
  const you = await call({ type: "join", clientId: id, name, identityKey: key, lastId }, "you");
  const history = await wait(0, (m) => m.type === "history");
  return { ws, inbox, send, wait, mark, call, you, history,
    key: inbox.find((m) => m.type === "identity_key")?.key || key, id };
}
try {
  const a = await peer("qa-hist-a", "历史甲");
  eq("empty initial", [a.history.mode, a.history.resync, a.history.messages], ["full", false, []]);
  const b = await peer("qa-hist-b", "历史乙");
  eq("peer uid distinct", a.you.myUid !== b.you.myUid, true);
  const senders = [a, b];
  for (let i = 3; i <= 6; i++) senders.push(await peer("qa-hist-s" + i, "历史发送" + i));
  let last;
  for (let i = 1; i <= 45; i++) {
    if (i === 25) await sleep(11000); // sentAt/strike window
    const m = b.mark();
    senders[i % senders.length].send({ type: "msg", text: "批次五消息" + i });
    last = await b.wait(m, (x) => x.type === "msg" && x.text === "批次五消息" + i);
  }
  // paging: before first of latest40
  const c = await peer("qa-hist-c", "历史丙");
  eq("initial 40", [c.history.messages.length, c.history.lastId], [40, last.id]);
  const more = await c.call({ type: "history_more", before: c.history.messages[0].id }, "history_more");
  eq("more page", [more.messages.length, more.done, more.messages.at(-1).id < c.history.messages[0].id], [5, true, true]);
  // catch-up after cursor + expired cursor resync
  const after = await c.call({ type: "history_after", lastId: last.id - 3 }, "history");
  eq("after catchup", [after.mode, after.resync, after.messages.length, after.lastId], ["after", false, 3, last.id]);
  const expired = await c.call({ type: "history_after", lastId: last.id + 9999 }, "history");
  eq("expired resync", [expired.mode, expired.resync, expired.messages.length], ["full", true, 40]);
  // recall privacy in history_after
  const m = a.mark();
  a.send({ type: "msg", text: "批次五撤回" });
  const rec = await a.wait(m, (x) => x.type === "msg" && x.text === "批次五撤回");
  const rm = a.mark();
  a.send({ type: "recall", msgId: rec.id });
  await a.wait(rm, (x) => x.type === "recalled" && x.msgId === rec.id);
  const afterRec = await c.call({ type: "history_after", lastId: rec.id - 1 }, "history");
  const row = afterRec.messages.find((x) => x.id === rec.id);
  eq("recall row privacy", [row.kind, row.mentions, JSON.stringify(row).includes("qa-hist")], ["recalled", undefined, false]);
  // same-identity reconnect with lastId: only catch-up, uid stable
  const a2 = await peer("qa-hist-a", "历史甲", a.key, rec.id);
  eq("reconnect catchup empty", [a2.history.mode, a2.history.messages], ["after", []]);
  eq("reconnect same uid", a2.you.myUid, a.you.myUid);
  // batch5-fix P1 real paths: owner recalls a poll message (with votes
  // + reactions), admin soft-deletes another; every history read path
  // returns placeholder-only, raw payload carries no question/options.
  let pm = b.mark();
  a.send({ type: "poll_create", question: "撤回投票秘密", options: ["秘密甲", "秘密乙"], hours: 1 });
  const pollCard = await b.wait(pm, (x) => x.type === "msg" && x.kind === "poll");
  await b.call({ type: "poll_vote", pollId: pollCard.poll.id, choice: 0 }, "poll_mine");
  pm = a.mark();
  b.send({ type: "react", msgId: pollCard.id, emoji: "👍" });
  await a.wait(pm, (x) => x.type === "reactions" && x.msgId === pollCard.id);
  await a.call({ type: "recall", msgId: pollCard.id }, "recalled");
  const afterPollRec = await c.call({ type: "history_after", lastId: pollCard.id - 1 }, "history");
  const recPoll = afterPollRec.messages.find((x) => x.id === pollCard.id);
  eq("recalled poll placeholder", [recPoll.kind, recPoll.text, recPoll.imageId, recPoll.reply,
    recPoll.poll, recPoll.mentions, recPoll.reactions],
    ["recalled", "", null, null, null, undefined, {}]);
  eq("recalled poll raw clean", /撤回投票秘密|秘密甲|秘密乙/.test(JSON.stringify(recPoll)), false);
  // normal poll contrast stays intact in history
  pm = a.mark();
  b.send({ type: "poll_create", question: "正常投票对照", options: ["海边", "山里"], hours: 1 });
  const normalCard = await a.wait(pm, (x) => x.type === "msg" && x.kind === "poll");
  const afterNormal = await c.call({ type: "history_after", lastId: normalCard.id - 1 }, "history");
  const normalRow = afterNormal.messages.find((x) => x.id === normalCard.id);
  eq("normal poll history intact", [normalRow.kind, normalRow.text, normalRow.poll.question,
    normalRow.poll.options, normalRow.poll.counts], ["poll", "正常投票对照", "正常投票对照", ["海边", "山里"], [0, 0]]);
  // admin soft-delete of a voted poll message
  pm = a.mark();
  b.send({ type: "poll_create", question: "删除投票秘密", options: ["删甲", "删乙"], hours: 1 });
  const delCard = await a.wait(pm, (x) => x.type === "msg" && x.kind === "poll");
  await a.call({ type: "poll_vote", pollId: delCard.poll.id, choice: 1 }, "poll_mine");
  await a.call({ type: "admin_login", token: "qa-local-only" }, "admin_ok");
  await a.call({ type: "admin", action: "delete_msg", msgId: delCard.id }, "recalled");
  const afterDel = await c.call({ type: "history_after", lastId: delCard.id - 1 }, "history");
  const delPoll = afterDel.messages.find((x) => x.id === delCard.id);
  eq("deleted poll placeholder", [delPoll.kind, delPoll.text, delPoll.poll, delPoll.reactions],
    ["deleted", "", null, {}]);
  eq("deleted poll raw clean", /删除投票秘密|删甲|删乙/.test(JSON.stringify(delPoll)), false);
  // initial page (fresh peer) + paging page both placeholder-only
  const d = await peer("qa-hist-d", "历史丁");
  const initHidden = d.history.messages.filter((x) => [pollCard.id, delCard.id].includes(x.id));
  eq("initial hidden placeholders", initHidden.map((x) => [x.kind, x.text, x.poll]),
    [["recalled", "", null], ["deleted", "", null]]);
  eq("initial raw clean", /撤回投票秘密|删除投票秘密/.test(JSON.stringify(initHidden)), false);
  const tail = await d.call({ type: "history_more", before: delCard.id + 1 }, "history_more");
  const tailHidden = tail.messages.filter((x) => [pollCard.id, delCard.id].includes(x.id));
  eq("paging hidden placeholders", tailHidden.map((x) => [x.kind, x.text, x.poll, x.reactions]),
    [["recalled", "", null, {}], ["deleted", "", null, {}]]);
  console.log("ALL PASS", checks);
} finally { for (const ws of sockets) if (ws.readyState < 2) ws.close(); }
