// v272 安全止血回归：本地 wrangler 起在 8799 后运行 node qa/security-test.mjs
// 主实例需 LOCAL_DEV:1（本地 /chat/* 兼容）；隔离实例 8800 不带 LOCAL_DEV，
// 模拟生产主页域（wrangler 把 Host 改写成路由域名 91wangjian.com）。
//   npx wrangler@4 dev --local --port 8799 --persist-to /tmp/chat-sec-state \
//     --var ADMIN_TOKEN:<测试口令> --var MUSIC_TOKEN:qa-fake --var LOCAL_DEV:1
//   npx wrangler@4 dev --local --port 8800 --persist-to /tmp/chat-iso-state \
//     --var ADMIN_TOKEN:<测试口令> --var MUSIC_TOKEN:qa-fake
//   QA_ADMIN_TOKEN=<测试口令> CHAT_BASE_ISO=http://127.0.0.1:8800 node qa/security-test.mjs
const BASE = process.env.CHAT_BASE || "http://127.0.0.1:8799";
const WS_URL = BASE.replace("http", "ws") + "/chat/ws";
const RUN = Date.now().toString(36);
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { cond ? pass++ : fail++; console.log((cond ? "PASS " : "FAIL ") + name + (extra ? " " + extra : "")); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const identityKeys = new Map();

function rawClient() {
  const ws = new WebSocket(WS_URL);
  const waiters = [], inbox = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data); inbox.push(m);
    for (let i = waiters.length - 1; i >= 0; i--)
      if (waiters[i].pred(m)) { waiters[i].res(m); waiters.splice(i, 1); }
  };
  const wait = (pred, ms = 6000) => new Promise((res, rej) => {
    const hit = inbox.find(pred);
    if (hit) return res(hit);
    const t = setTimeout(() => rej(new Error("timeout")), ms);
    waiters.push({ pred, res: (m) => { clearTimeout(t); res(m); } });
  });
  const waitFrom = (mark, pred, ms = 6000) => new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error("timeout")), ms);
    const check = () => {
      const hit = inbox.slice(mark).find(pred);
      if (hit) { clearTimeout(t); res(hit); }
      else waiters.push({ pred: () => { check(); return false; }, res: () => {} });
    };
    check();
  });
  return new Promise((res) => {
    ws.onopen = () => res({ ws, wait, waitFrom, inbox,
      send: (o) => ws.send(JSON.stringify(o)),
      join: (name, clientId, extra = {}) =>
        ws.send(JSON.stringify({ type: "join", name, clientId, identityKey: identityKeys.get(clientId) || "", ...extra })) });
  });
}
async function joinClient(name, clientId) {
  const c = await rawClient();
  c.join(name, clientId);
  const you = await c.wait((m) => m.type === "you");
  const keyMsg = c.inbox.find((m) => m.type === "identity_key");
  if (keyMsg) identityKeys.set(clientId, keyMsg.key);
  return { c, you };
}

// 1. 未 join 先冒名被拒（不 join 直接发 msg 冒充系统）
{
  const c = await rawClient();
  c.send({ type: "msg", name: "系统", text: "冒充测试" + RUN });
  const err = await c.wait((m) => m.type === "error");
  ok("未join冒名被拒", !!err && !c.inbox.some((m) => m.type === "msg" && m.text === "冒充测试" + RUN));
  c.ws.close();
}

// 2. 保留名（哆啦A梦/全角变体）join 被随机改名
{
  const { c, you } = await joinClient("哆啦A梦", "qa-sec-reserved-" + RUN);
  ok("保留名哆啦A梦被改名", you.name !== "哆啦A梦", you.name);
  c.ws.close();
  const r2 = await joinClient("系​统", "qa-sec-reserved2-" + RUN);
  ok("零宽变体保留名被改名", r2.you.name.replace(/[​-‏﻿\s]/g, "") !== "系统", r2.you.name);
  r2.c.ws.close();
}

// 3. 身份绑定 v276：首绑下发 key；带对 key 重连即 authed 锁定，之后无/错 key 冒领被拒；
//    从未 authed 的绑定（v272 旧页面丢 key）无 key 可限频重绑轮换，带错 key 不走重绑。
const victimId = "qa-sec-victim-" + RUN;
{
  const { c, you } = await joinClient("受害者" + RUN, victimId);
  ok("首绑下发 identity_key", !!identityKeys.get(victimId));
  ok("join 下发 musicToken", typeof you.musicToken === "string" && you.musicToken.includes("."));
  var musicToken = you.musicToken;
  c.ws.close(); await sleep(300);

  const back = await joinClient("受害者" + RUN, victimId);
  ok("带对key重连成功(authed锁定)", !!back.you);
  back.c.ws.close(); await sleep(300);

  const thief = await rawClient();
  thief.send({ type: "join", name: "小偷" + RUN, clientId: victimId });
  const err = await thief.wait((m) => m.type === "error" && m.text.includes("身份验证失败"));
  ok("authed后无key冒领被拒", !!err && !thief.inbox.some((m) => m.type === "you"));
  thief.ws.close();

  const thief2 = await rawClient();
  thief2.send({ type: "join", name: "小偷二" + RUN, clientId: victimId, identityKey: "wrong-key" });
  const err2 = await thief2.wait((m) => m.type === "error" && m.text.includes("身份验证失败"));
  ok("错key冒领被拒", !!err2);
  thief2.ws.close();

  // 丢 key 受害者：首绑后 key 未保存（不带 key 重连）→ 重绑轮换新 key
  const lostId = "qa-sec-lost-" + RUN;
  const first = await rawClient();
  first.send({ type: "join", name: "丢钥匙" + RUN, clientId: lostId });
  await first.wait((m) => m.type === "you");
  first.ws.close(); await sleep(300);
  const rebind = await rawClient();
  rebind.send({ type: "join", name: "丢钥匙" + RUN, clientId: lostId });
  const you2 = await rebind.wait((m) => m.type === "you" || m.type === "error");
  const newKey = rebind.inbox.find((m) => m.type === "identity_key")?.key;
  ok("未authed无key重绑成功+轮换新key", you2.type === "you" && !!newKey);
  rebind.ws.close(); await sleep(300);
  if (newKey) identityKeys.set(lostId, newKey);
  const back2 = await joinClient("丢钥匙" + RUN, lostId);
  ok("重绑后带新key重连成功", !!back2.you);
  back2.c.ws.close();
}

// 4. typing 服务端节流：连发 5 次，旁观者最多收到 1 次
{
  const a = await joinClient("打字甲" + RUN, "qa-sec-typing-a-" + RUN);
  const b = await joinClient("打字乙" + RUN, "qa-sec-typing-b-" + RUN);
  await sleep(300);
  const mark = b.c.inbox.length;
  for (let i = 0; i < 5; i++) a.c.send({ type: "typing" });
  await sleep(600);
  const n = b.c.inbox.slice(mark).filter((m) => m.type === "typing").length;
  ok("typing节流5发收1", n === 1, "n=" + n);
  a.c.ws.close(); b.c.ws.close();
}

// 5. 上传魔数：HTML 伪装 png 被拒，真 PNG 头通过
{
  const { c } = await joinClient("传图甲" + RUN, "qa-sec-img-" + RUN);
  const htmlB64 = Buffer.from("<html><script>alert(1)</script></html>").toString("base64");
  let mark = c.inbox.length;
  c.send({ type: "image", mime: "image/png", data: htmlB64 });
  const err = await c.waitFrom(mark, (m) => m.type === "error" && m.text.includes("格式不对"));
  ok("HTML伪装PNG被拒", !!err);
  const pngB64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString("base64");
  mark = c.inbox.length;
  c.send({ type: "image", mime: "image/png", data: pngB64 });
  const img = await c.waitFrom(mark, (m) => m.type === "msg" && m.kind === "image");
  ok("真PNG头通过", !!img.imageId);
  const resp = await fetch(BASE + "/chat/img/" + img.imageId);
  ok("/img nosniff+CSP sandbox",
    resp.headers.get("x-content-type-options") === "nosniff" &&
    (resp.headers.get("content-security-policy") || "").includes("sandbox"));
  c.ws.close();
}

// 6. 音乐代理门：无签名 403、假签名 403、真签名非 403
{
  const noTok = await fetch(BASE + "/chat/music/search?q=test");
  ok("音乐无签名403", noTok.status === 403, "status=" + noTok.status);
  const badTok = await fetch(BASE + "/chat/music/search?q=test&mt=9999999999999.00000000000000000000000000000000");
  ok("音乐假签名403", badTok.status === 403, "status=" + badTok.status);
  const good = await fetch(BASE + "/chat/music/ping?mt=" + encodeURIComponent(musicToken));
  ok("音乐真签名放行(非403)", good.status !== 403, "status=" + good.status);
}

// 7. 会员 token 不广播：旁观者收到的 member 消息无 token
{
  const a = await joinClient("会员甲" + RUN, "qa-sec-member-a-" + RUN);
  const b = await joinClient("旁观乙" + RUN, "qa-sec-member-b-" + RUN);
  a.c.send({ type: "member_order", channel: "wechat", tier: 1 });
  const order = await a.c.wait((m) => m.type === "member_order");
  const mark = b.c.inbox.length;
  await fetch(BASE + "/chat/member/claim?token=" + encodeURIComponent(order.token));
  const granted = await b.c.waitFrom(mark, (m) => m.type === "member");
  ok("会员广播无token", granted && !("token" in granted));
  a.c.ws.close(); b.c.ws.close();
}

// 8. battle_list OFFSET 封顶：offset=999999 返回 offset<=300
{
  const { c } = await joinClient("擂台甲" + RUN, "qa-sec-battle-" + RUN);
  c.send({ type: "battle_list", offset: 999999 });
  const list = await c.wait((m) => m.type === "battle_list");
  ok("battle_list offset封顶300", list.offset <= 300, "offset=" + list.offset);
  c.ws.close();
}

// 9. WS Origin 伪造被拒（带 Origin 且 host 不符 -> 403，握手失败）
{
  const bad = await new Promise((resolve) => {
    const ws = new WebSocket(WS_URL, { headers: { Origin: "https://evil.example.com" } });
    const t = setTimeout(() => resolve("timeout"), 4000);
    ws.onopen = () => { clearTimeout(t); ws.close(); resolve("open"); };
    ws.onerror = () => { clearTimeout(t); resolve("error"); };
  });
  ok("WS伪造Origin被拒", bad === "error", bad);
}

// 10. 入场播报已去掉 + 挂机🎣 presence
{
  const a = await joinClient("钓鱼甲" + RUN, "qa-sec-fish-a-" + RUN);
  const b = await joinClient("看鱼乙" + RUN, "qa-sec-fish-b-" + RUN);
  await sleep(400);
  ok("无入场播报", !b.c.inbox.some((m) => m.type === "msg" && /进入了聊天室/.test(m.text || "")));
  const mark = b.c.inbox.length;
  a.c.send({ type: "fish_cast", auto: true });
  const pres = await b.c.waitFrom(mark, (m) => m.type === "presence" && m.fishing && m.fishing["钓鱼甲" + RUN] > Date.now());
  ok("挂机垂钓presence带🎣标记", !!pres);
  a.c.ws.close(); b.c.ws.close();
}

// 11. 机器人单用户限频：同身份连问两次，第二次被冷却文案拦（不烧全局额度）
{
  const { c } = await joinClient("问答甲" + RUN, "qa-sec-bot-" + RUN);
  c.send({ type: "msg", text: "@哆啦A梦 你好" });
  await sleep(1500);
  const mark = c.inbox.length;
  c.send({ type: "msg", text: "@哆啦A梦 再问一次" });
  const cool = await c.waitFrom(mark, (m) => m.type === "msg" && m.name === "哆啦A梦" && /问太快/.test(m.text || ""), 8000).catch(() => null);
  ok("机器人单用户30s冷却", !!cool);
  c.ws.close();
}

// 12. 主页域隔离：需第二个不带 LOCAL_DEV 的实例（CHAT_BASE_ISO），
// wrangler 会把 Host 改写成路由域名，天然模拟生产主页域。
{
  const ISO = process.env.CHAT_BASE_ISO;
  if (!ISO) {
    console.log("SKIP 主页域隔离（未设 CHAT_BASE_ISO）");
  } else {
    const home = await fetch(ISO + "/");
    const homeText = await home.text();
    ok("主页200未受影响", home.status === 200 && homeText.length > 1000, "status=" + home.status);
    const chatApiOnHome = await fetch(ISO + "/chat/music/search?q=x");
    ok("主页域/chat/music不可达404", chatApiOnHome.status === 404, "status=" + chatApiOnHome.status);
    const chatWsOnHome = await fetch(ISO + "/chat/ws");
    ok("主页域/chat/ws不可达404", chatWsOnHome.status === 404, "status=" + chatWsOnHome.status);
    const chatPageOnHome = await fetch(ISO + "/chat/", { redirect: "manual" });
    ok("主页域/chat/重定向聊天室域", chatPageOnHome.status === 302 &&
      (chatPageOnHome.headers.get("location") || "").includes("chat.91wangjian.com"));
  }
}

// 13. 外出收获汇总卡数据：模拟离开 2 小时补钓，summary 分布合计=casts、best 带重量/词条；
//     短离开（<2 竿）不下发结果（前端不弹窗）
{
  const { c } = await joinClient("补钓甲" + RUN, "qa-sec-catchup-" + RUN);
  c.send({ type: "fish_gear" }); // 建 fisher 行（last_cast=0）
  await c.wait((m) => m.type === "fish_gear");
  let mark = c.inbox.length;
  c.send({ type: "fish_catchup", since: Date.now() - 2 * 3600000 });
  const r = await c.waitFrom(mark, (m) => m.type === "fish_catchup_result", 15000);
  const s = r.summary || {};
  const sum = (s.epic || []).reduce((a, e) => a + e.n, 0) +
    (s.rare || []).reduce((a, e) => a + e.n, 0) + (s.common || 0);
  ok("补钓汇总分布合计=竿数", sum === r.casts && r.casts >= 200, "casts=" + r.casts + " sum=" + sum);
  ok("补钓汇总离开时长约2小时", s.awayMs > 1.9 * 3600000 && s.awayMs <= 2 * 3600000 + 5000, "awayMs=" + s.awayMs);
  ok("本段最佳带重量与词条字段", !!r.best && typeof r.best.weight === "number" && "trait" in r.best &&
    (s.epic.length ? r.best.rarity >= 3 : true), JSON.stringify(r.best));
  ok("宝物计数与明细一致", s.treasureCount === (s.treasures || []).reduce((a, t) => a + t.n, 0),
    "treasures=" + s.treasureCount);
  // 结算后 last_catchup=now，短离开再报不重复补钓（前端不弹窗）
  mark = c.inbox.length;
  c.send({ type: "fish_catchup", since: Date.now() - 60000 });
  await sleep(600);
  // v281 短离开回空结果（casts=0，前端不弹窗），不再沉默导致客户端反复重试
  const empty = c.inbox.slice(mark).find((m) => m.type === "fish_catchup_result");
  ok("短离开不补钓不弹窗", !!empty && empty.casts === 0 && !empty.summary);
  c.ws.close();
}

console.log(fail ? fail + " FAIL / " + pass + " PASS" : "ALL PASS (" + pass + ")");
process.exit(fail ? 1 : 0);
