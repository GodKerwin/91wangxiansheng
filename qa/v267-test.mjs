// v267 integration: board cache/rate-limit, recent, lastId catch-up,
// profile cache, poll batch, presence/fish_cast zero-SQL hot paths, metrics.
// Server must run with --var QA_METRICS:1 for the metrics message.
//   CHAT_WS=ws://127.0.0.1:8897/chat/ws node qa/v267-test.mjs
const URL_ = process.env.CHAT_WS || "ws://127.0.0.1:8897/chat/ws";
const RUN = Date.now().toString(36);
let pass = 0, fail = 0;
const ok = (n, c, extra = "") => { c ? pass++ : fail++; console.log((c ? "PASS " : "FAIL ") + n + (extra ? " " + extra : "")); };
const identityKeys = globalThis.__identityKeys ||= new Map(); // v272 身份绑定 key 跨连接复用
function client(name, clientId) {
  const ws = new WebSocket(URL_);
  const waiters = [], inbox = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data); inbox.push(m); if (m.type === "identity_key") identityKeys.set(clientId, m.key);
    for (let i = waiters.length - 1; i >= 0; i--)
      if (waiters[i].pred(m)) { waiters[i].res(m); waiters.splice(i, 1); }
  };
  const wait = (pred, ms = 8000) => new Promise((res, rej) => {
    const hit = inbox.find(pred);
    if (hit) return res(hit);
    const t = setTimeout(() => rej(new Error("timeout")), ms);
    waiters.push({ pred, res: (m) => { clearTimeout(t); res(m); } });
  });
  const waitFrom = (mark, pred, ms = 8000) => new Promise((res, rej) => {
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
      join: (lastId = 0) => ws.send(JSON.stringify({ type: "join", name, clientId, identityKey: identityKeys.get(clientId) || "", lastId })),
      send: (o) => ws.send(JSON.stringify({ name, clientId, ...o })) });
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function metrics(c) {
  const mark = c.inbox.length;
  c.send({ type: "metrics" });
  const m = await c.waitFrom(mark, (x) => x.type === "metrics");
  return m.report;
}
const sqlCount = (rep, module, action) => {
  const row = rep.byModuleAction.find((x) => x.module === module && x.action === action);
  return row ? row.sqlCount : 0;
};

const a = await client("优化甲" + RUN, "qa-v267-a-" + RUN);
a.join();
const histA = await a.wait((m) => m.type === "history");
await a.wait((m) => m.type === "you");
ok("首连 history full 40 上限", histA.mode === "full" && histA.messages.length <= 40);
const baseLastId = histA.lastId || (histA.messages.at(-1) || {}).id || 0;

const b = await client("优化乙" + RUN, "qa-v267-b-" + RUN);
b.join();
await b.wait((m) => m.type === "you");

// --- fish board: public snapshot shared, personal 30s, force ignored ---
let mark = a.inbox.length;
a.send({ type: "fish_board" });
const bd1 = await a.waitFrom(mark, (m) => m.type === "fish_board");
ok("fish_board 含 snapshotTs/boards/recent", !!bd1.snapshotTs && !!bd1.boards && Array.isArray(bd1.recent));
const repBefore = await metrics(a);
mark = b.inbox.length;
b.send({ type: "fish_board", force: true });
const bdB = await b.waitFrom(mark, (m) => m.type === "fish_board");
const repAfterB = await metrics(a);
ok("第二人开榜公共快照相同", bdB.snapshotTs === bd1.snapshotTs);
ok("公共榜 60s 内零重建 SQL",
  sqlCount(repAfterB, "fish", "board_public") === sqlCount(repBefore, "fish", "board_public"),
  `(${sqlCount(repBefore, "fish", "board_public")} -> ${sqlCount(repAfterB, "fish", "board_public")})`);
mark = a.inbox.length;
a.send({ type: "fish_board", force: true });
const bd2 = await a.waitFrom(mark, (m) => m.type === "fish_board");
ok("个人 30s 限频 force 不跳过", bd2.cached === true && bd2.retryAfterMs > 0,
  `(retryAfterMs=${bd2.retryAfterMs})`);

// --- cast/reel, then board: recent fresh + personal merge despite cache ---
a.send({ type: "fish_cast" });
const fw = await a.waitFrom(a.inbox.length - 0, (m) => m.type === "fish_wait" || (m.type === "fish_result" && m.cooldown));
if (fw.type === "fish_wait") {
  await sleep(fw.biteMs + 120);
  mark = a.inbox.length;
  a.send({ type: "fish_reel" });
  const r1 = await a.waitFrom(mark, (m) => m.type === "fish_result" && m.fish);
  ok("上鱼", !!r1.fish);
  mark = a.inbox.length;
  a.send({ type: "fish_board" });
  const bd3 = await a.waitFrom(mark, (m) => m.type === "fish_board");
  ok("缓存期内 recent 含新鱼(史诗+才进recent)", r1.rarity < 3 ? bd3.recent.every((r) => r.rarity >= 3) : bd3.recent.some((r) => r.name === "优化甲" + RUN && r.fish === r1.fish));
  ok("缓存期内个人合并批次", bd3.me.total >= 1 && bd3.points >= r1.pts);
  // fish_cast with active batch: cooldown check zero SQL
  const rep1 = await metrics(a);
  mark = a.inbox.length;
  a.send({ type: "fish_cast" });
  // blessing 清零冷却时第二次抛竿合法进入等待，不应等 cooldown 回包
  const cd = await a.waitFrom(mark, (m) => m.type === "fish_wait" || (m.type === "fish_result" && m.cooldown));
  const rep2 = await metrics(a);
  ok("冷却拦截", r1.cooldown > 0 ? cd.type === "fish_result" && cd.cooldown > 0 : cd.type === "fish_wait");
  ok("fish_cast 批次优先零 SQL",
    sqlCount(rep2, "fish", "cast_last_cast") === sqlCount(rep1, "fish", "cast_last_cast"));
} else {
  ok("上鱼(冷却中跳过)", true);
}

// --- presence hot cache zero SQL on re-join ---
{
  const rep1 = await metrics(a);
  a.join(baseLastId);
  await sleep(600);
  const rep2 = await metrics(a);
  const loads = ["load_signatures", "load_avatars", "load_cosmetics", "load_members"]
    .reduce((n, act) => n + (sqlCount(rep2, "presence", act) - sqlCount(rep1, "presence", act)), 0);
  ok("presence 热缓存广播零 SQL", loads === 0, `(delta=${loads})`);
}

// --- profile 10s cache ---
{
  mark = a.inbox.length;
  a.send({ type: "profile", target: "优化乙" + RUN });
  const p1 = await a.waitFrom(mark, (m) => m.type === "profile");
  mark = a.inbox.length;
  a.send({ type: "profile", target: "优化乙" + RUN });
  const p2 = await a.waitFrom(mark, (m) => m.type === "profile");
  ok("profile 短缓存", p2.cached === true && p2.name === p1.name);
}

// --- poll batch: 3 polls, new join history = 1 batch query ---
{
  for (let i = 0; i < 3; i++) {
    b.send({ type: "poll_create", question: "批查" + RUN + "-" + i, options: ["甲", "乙"], hours: 1 });
    await sleep(250);
  }
  const rep1 = await metrics(a);
  const c = await client("优化丙" + RUN, "qa-v267-c-" + RUN);
  c.join();
  const histC = await c.wait((m) => m.type === "history");
  const rep2 = await metrics(a);
  const pollsInHist = histC.messages.filter((m) => m.poll).length;
  const delta = sqlCount(rep2, "poll", "snapshot_batch_polls") - sqlCount(rep1, "poll", "snapshot_batch_polls");
  ok("history 投票批量查不随投票数线性", pollsInHist >= 3 && delta <= 1,
    `(polls=${pollsInHist} batchQueries=${delta})`);
  c.ws.close();
}

// --- lastId catch-up ---
{
  // a's cursor: latest id a has seen
  const seen = Math.max(0, ...a.inbox.filter((m) => m.id).map((m) => m.id),
    ...a.inbox.filter((m) => m.type === "history").flatMap((m) => m.messages.map((x) => x.id)));
  a.ws.close();
  await sleep(400);
  const t1 = "补齐一" + RUN, t2 = "补齐二" + RUN;
  b.send({ type: "msg", text: t1 });
  await sleep(300);
  b.send({ type: "msg", text: t2 });
  await sleep(300);
  const a2 = await client("优化甲" + RUN, "qa-v267-a-" + RUN);
  a2.join(seen);
  const hist = await a2.wait((m) => m.type === "history");
  const texts = hist.messages.map((m) => m.text);
  ok("重连 lastId 只补漏消息", hist.mode === "after" && texts.includes(t1) && texts.includes(t2) &&
    hist.messages.every((m) => m.id > seen), `(mode=${hist.mode} n=${hist.messages.length})`);
  // invalid cursor falls back
  const d = await client("优化丁" + RUN, "qa-v267-d-" + RUN);
  d.join(999999999);
  const histD = await d.wait((m) => m.type === "history");
  ok("失效游标回退 40 条 resync", histD.mode === "full" && histD.resync === true && histD.messages.length <= 40);
  d.ws.close(); a2.ws.close();
}

// --- metrics report shape ---
{
  const rep = await metrics(b);
  ok("metrics 报表", /^\d{4}-\d{2}-\d{2}\.\d+$/.test(rep.version || "") && rep.totals.sqlCount > 0 &&
    Array.isArray(rep.byModuleAction) && rep.settlePending !== null && !!rep.cache);
  console.log("metrics totals", JSON.stringify(rep.totals),
    "top", rep.byModuleAction.slice(0, 3).map((x) => `${x.module}/${x.action}:${x.rowsRead}r/${x.rowsWritten}w`).join(" "));
}

b.ws.close();
console.log(fail ? `\n${fail} FAIL` : "\nALL PASS");
process.exit(fail ? 1 : 0);
