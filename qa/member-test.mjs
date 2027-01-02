// 会员全链路测试：本地 wrangler 起在 8799 后运行 node qa/member-test.mjs
const BASE = process.env.CHAT_BASE || "http://127.0.0.1:8799";
let pass = 0, fail = 0;
const ok = (name, cond) => { cond ? pass++ : fail++; console.log((cond ? "PASS" : "FAIL") + " " + name); };

const identityKeys = globalThis.__identityKeys ||= new Map(); // v272 身份绑定 key 跨连接复用
function client(name, clientId) {
  const ws = new WebSocket(BASE.replace("http", "ws") + "/chat/ws");
  const waiters = [];
  const inbox = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    inbox.push(m); if (m.type === "identity_key") identityKeys.set(clientId, m.key);
    for (let i = waiters.length - 1; i >= 0; i--) {
      if (waiters[i].pred(m)) { waiters[i].res(m); waiters.splice(i, 1); }
    }
  };
  const wait = (pred, ms = 5000) => new Promise((res, rej) => {
    const hit = inbox.find(pred);
    if (hit) return res(hit);
    const t = setTimeout(() => rej(new Error("timeout")), ms);
    waiters.push({ pred, res: (m) => { clearTimeout(t); res(m); } });
  });
  return new Promise((res) => {
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: "join", name, clientId, identityKey: identityKeys.get(clientId) || "" }));
      res({ ws, wait, inbox, send: (o) => ws.send(JSON.stringify(o)) });
    };
  });
}

const RUN = Date.now().toString(36);
const A = "会员测试甲" + RUN, B = "普通测试乙" + RUN;
const a = await client(A, "qa-member-a-" + RUN);
const you = await a.wait((m) => m.type === "you");
ok("join 非会员", !you.member);

a.send({ type: "member_order", channel: "wechat", tier: 3 });
const order = await a.wait((m) => m.type === "member_order");
ok("订单 token 钻石档", !!order.token && order.tier === 3);

const claim = await (await fetch(`${BASE}/chat/member/claim?token=${order.token}`)).text();
ok("扫码页支付成功钻石", claim.includes("支付成功") && claim.includes("钻石"));

const granted = await a.wait((m) => m.type === "member");
ok("会员广播钻石", granted.level === 3 && granted.until > Date.now() + 300 * 864e5);

const pres = await a.wait((m) => m.type === "presence" && m.members && m.members[A] === 3);
ok("在线列表会员等级", !!pres);

a.send({ type: "msg", text: "会员消息测试" });
const msg = await a.wait((m) => m.type === "msg" && m.text === "会员消息测试");
ok("消息带钻石标记", msg.member === 3);

a.send({ type: "profile", target: A });
const prof = await a.wait((m) => m.type === "profile");
ok("资料卡钻石到期", prof.memberLevel === 3 && prof.memberUntil > Date.now());

const again = await (await fetch(`${BASE}/chat/member/claim?token=${order.token}`)).text();
ok("重复扫码提示已开通", again.includes("已开通"));

const bad = await (await fetch(`${BASE}/chat/member/claim?token=invalid-token`)).text();
ok("无效 token", bad.includes("无效"));

const b = await client(B, "qa-member-b-" + RUN);
await b.wait((m) => m.type === "you");
b.send({ type: "msg", text: "普通消息测试" });
const bmsg = await a.wait((m) => m.type === "msg" && m.text === "普通消息测试");
ok("非会员无标记", !bmsg.member);

a.ws.close();
await new Promise((r) => setTimeout(r, 300));
const a2 = await client(A, "qa-member-a-" + RUN);
await a2.wait((m) => m.type === "you");
await new Promise((r) => setTimeout(r, 800));
ok("无钻石进场播报(v272去掉)", !b.inbox.some((m) => m.type === "msg" && m.name === "系统" && m.text.includes("进入了聊天室")));

console.log(fail ? `${fail} FAIL` : "ALL PASS");
process.exit(fail ? 1 : 0);
