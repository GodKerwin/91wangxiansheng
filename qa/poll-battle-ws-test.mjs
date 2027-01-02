// Batch4 real-WS: poll create/vote isolation + reconnect history snapshot,
// battle empty list / replay missing / offset cap. Local only.
import assert from "node:assert/strict";
const url = new URL(process.env.CHAT_WS || "ws://127.0.0.1:8799/chat/ws");
assert.equal(url.hostname, "127.0.0.1");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), sockets = [];
let checks = 0;
const eq = (l, a, b) => { assert.deepEqual(a, b, l); checks++; console.log("PASS", l); };
async function peer(id, name, key = "") {
  const ws = new WebSocket(url), inbox = []; sockets.push(ws);
  ws.onmessage = (e) => inbox.push(JSON.parse(e.data));
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  const mark = () => inbox.length, send = (o) => ws.send(JSON.stringify(o));
  async function wait(from, pred, ms = 10000) {
    const until = Date.now() + ms;
    while (Date.now() < until) { const m = inbox.slice(from).find(pred); if (m) return m; await sleep(15); }
    throw Error("timeout waiting");
  }
  async function call(o, type) { const from = mark(); send(o); return wait(from, (m) => m.type === type); }
  const you = await call({ type: "join", clientId: id, name, identityKey: key }, "you");
  const history = await wait(0, (m) => m.type === "history");
  return { ws, inbox, send, wait, mark, call, you, history,
    key: inbox.find((m) => m.type === "identity_key")?.key || key, id };
}
try {
  const a = await peer("qa-pb-a", "投票甲"), b = await peer("qa-pb-b", "投票乙");
  // battle empty list + replay missing + offset cap (fresh persist)
  const list = await a.call({ type: "battle_list", offset: 0 }, "battle_list");
  eq("battle empty list", [list.rows, list.offset, list.done], [[], 0, true]);
  const capped = await a.call({ type: "battle_list", offset: 999999 }, "battle_list");
  eq("battle offset cap", capped.offset, 300);
  const miss = await a.call({ type: "battle_replay", battleId: 999999 }, "error");
  eq("replay missing error", miss.text, "这场回放找不到了");
  // poll create: broadcast snapshot anonymous (myChoice null for everyone)
  let m = b.mark();
  a.send({ type: "poll_create", question: "批次四去哪", options: ["海边", "山里"], hours: 1 });
  const card = await b.wait(m, (x) => x.type === "msg" && x.kind === "poll");
  const pollId = card.poll.id;
  eq("poll card snapshot", [card.poll.counts, card.poll.total, card.poll.myChoice], [[0, 0], 0, null]);
  // b votes: poll_mine only to b; a gets counts only, no choice identity
  m = a.mark();
  const mine = await b.call({ type: "poll_vote", pollId, choice: 1 }, "poll_mine");
  eq("poll_mine to voter", [mine.pollId, mine.choice], [pollId, 1]);
  const upd = await a.wait(m, (x) => x.type === "poll_update");
  eq("poll_update counts only", [upd.counts, upd.total, "choice" in upd, "myChoice" in upd], [[0, 1], 1, false, false]);
  eq("no poll_mine to other", a.inbox.some((x) => x.type === "poll_mine"), false);
  // a votes other option; reconnect same identity b: history poll counts
  // reflect both, myChoice stays null in shared history snapshot
  await a.call({ type: "poll_vote", pollId, choice: 0 }, "poll_mine");
  const b2 = await peer("qa-pb-b", "投票乙", b.key);
  const histPoll = b2.history.messages.find((x) => x.kind === "poll")?.poll;
  eq("reconnect history poll", [histPoll.counts, histPoll.total, histPoll.myChoice], [[1, 1], 2, null]);
  eq("reconnect same uid", b2.you.myUid, b.you.myUid);
  console.log("ALL PASS", checks);
} finally { for (const ws of sockets) if (ws.readyState < 2) ws.close(); }
