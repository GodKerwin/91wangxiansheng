// 投票/签到/积分榜测试：本地 wrangler 起在 8799 后运行 node qa/poll-test.mjs
const URL_ = process.env.CHAT_WS || "ws://127.0.0.1:8799/chat/ws";
let pass = 0, fail = 0;
const ok = (name, cond) => { cond ? pass++ : fail++; console.log((cond ? "PASS" : "FAIL") + " " + name); };
const identityKeys = globalThis.__identityKeys ||= new Map(); // v272 身份绑定 key 跨连接复用
function client(name, clientId) {
  const ws = new WebSocket(URL_);
  const waiters = [], inbox = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    inbox.push(m); if (m.type === "identity_key") identityKeys.set(clientId, m.key);
    for (let i = waiters.length - 1; i >= 0; i--) {
      if (waiters[i].pred(m)) { waiters[i].res(m); waiters.splice(i, 1); }
    }
  };
  const wait = (pred) => new Promise((res, rej) => {
    const hit = inbox.find(pred);
    if (hit) return res(hit);
    const t = setTimeout(() => rej(new Error("timeout")), 5000);
    waiters.push({ pred, res: (m) => { clearTimeout(t); res(m); } });
  });
  return new Promise((res) => {
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: "join", name, clientId, identityKey: identityKeys.get(clientId) || "" }));
      res({ ws, wait, send: (o) => ws.send(JSON.stringify(o)) });
    };
  });
}
const RUN = Date.now().toString(36);
const A = "投票测试甲" + RUN;
const a = await client(A, "qa-poll-a-" + RUN);
const you = await a.wait((m) => m.type === "you");
ok("join 未签到", you.checkedToday === false && you.points === 0);

a.send({ type: "checkin" });
const c1 = await a.wait((m) => m.type === "checkin_result");
ok("签到得积分", c1.already === false && c1.reward >= 10 && c1.points === c1.reward && c1.streak === 1);

a.send({ type: "checkin" });
await new Promise((r) => setTimeout(r, 200));
a.send({ type: "points_board" });
const board = await a.wait((m) => m.type === "points_board");
ok("积分榜含本人", board.rows.some((r) => r.name === A) && board.me.checkedToday === true);

const b = await client("投票测试乙" + RUN, "qa-poll-b-" + RUN);
await b.wait((m) => m.type === "you");
a.send({ type: "poll_create", question: "今晚听什么？", options: ["流行", "摇滚", "民谣"], hours: 6 });
const pollMsg = await b.wait((m) => m.type === "msg" && m.kind === "poll");
ok("投票卡广播", pollMsg.poll.question === "今晚听什么？" && pollMsg.poll.options.length === 3 && pollMsg.poll.total === 0);
const pollId = pollMsg.poll.id;

b.send({ type: "poll_vote", pollId, choice: 1 });
const upd = await a.wait((m) => m.type === "poll_update" && m.pollId === pollId);
ok("投票计票", upd.total === 1 && upd.counts[1] === 1);

b.send({ type: "poll_vote", pollId, choice: 2 });
await new Promise((r) => setTimeout(r, 300));
a.send({ type: "poll_vote", pollId, choice: 2 });
const upd2 = await b.wait((m) => m.type === "poll_update" && m.total === 2);
ok("改票不重复计", upd2.counts[1] === 0 && upd2.counts[2] === 2);

a.send({ type: "profile", target: A });
const prof = await a.wait((m) => m.type === "profile");
ok("资料卡积分", prof.points >= 10 && prof.streak === 1);

console.log(fail ? `${fail} FAIL` : "ALL PASS");
process.exit(fail ? 1 : 0);
