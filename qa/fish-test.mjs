// 钓鱼/商城测试：本地 wrangler 起在 8799 后运行 node qa/fish-test.mjs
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
      res({ ws, wait, inbox, send: (o) => ws.send(JSON.stringify(o)) });
    };
  });
}
const RUN = Date.now().toString(36); // v272 身份绑定后固定 clientId 不可复跑
const a = await client("钓鱼测试甲" + RUN, "qa-fish-a-" + RUN);
await a.wait((m) => m.type === "you");

a.send({ type: "fish_cast" });
const fw = await a.wait((m) => m.type === "fish_wait");
ok("抛竿等咬钩", fw.biteMs >= 1800 && fw.biteMs <= 4200);
await new Promise((r) => setTimeout(r, fw.biteMs + 120));
a.send({ type: "fish_reel" });
const r1 = await a.wait((m) => m.type === "fish_result" && m.fish);
ok("咬钩提竿上鱼得积分", !!r1.fish && r1.pts >= 2 && r1.points >= r1.pts && r1.total >= 1 && r1.quality === "perfect");

a.send({ type: "fish_cast" });
const r2 = await a.wait((m) => m.type === "fish_result" && m.cooldown && !m.fish);
ok("冷却拦截", r2.cooldown > 0 && r2.cooldown <= 30);

a.send({ type: "fish_board" });
const board = await a.wait((m) => m.type === "fish_board");
ok("钓鱼榜与图鉴", board.me.total >= 1 && Array.isArray(board.recent) && board.collection.length >= 1);

a.send({ type: "shop_state" });
const shop = await a.wait((m) => m.type === "shop_state");
ok("商城初始状态", shop.points === r1.points && shop.owned.length === 0);

a.send({ type: "shop_buy", item: "color_rainbow" });
const err = await a.wait((m) => m.type === "error" && m.text.includes("积分不够"));
ok("积分不够拦截", !!err);

// 签到攒分后仍不够 100，验证扣分逻辑用管理员无关路径：直接多次签到不可行，改验 equip 未拥有不生效
a.send({ type: "shop_equip", kind: "color", value: "#e85d9e" });
await new Promise((r) => setTimeout(r, 300));
a.send({ type: "shop_state" });
await new Promise((r) => setTimeout(r, 300));
const states = a.inbox.filter((m) => m.type === "shop_state");
ok("未拥有装备不生效", states[states.length - 1].color === null);

console.log(fail ? `${fail} FAIL` : "ALL PASS");
process.exit(fail ? 1 : 0);
