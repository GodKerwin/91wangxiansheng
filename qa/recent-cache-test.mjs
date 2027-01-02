// v273 最近上鱼缓存链路复现：部署/冷启动后先钓鱼再看列表。
// 两阶段（中间重启 wrangler、同一 persist 目录，模拟 DO 冷启动）：
//   PHASE=seed   node qa/recent-cache-test.mjs   # 用本地确定性神话配置种史诗进库（见下）
//   PHASE=verify node qa/recent-cache-test.mjs   # 冷启动后先抛一竿，再开列表
// 服务端需 LOCAL_DEV:1 + QA_METRICS:1（读 recent_cold_load 计量，证明只查库一次）。
const URL_ = process.env.CHAT_WS || "ws://127.0.0.1:8799/chat/ws";
const PHASE = process.env.PHASE || "seed";
if (new URL(URL_).hostname !== "127.0.0.1") throw Error("local-only");
let pass = 0, fail = 0;
const ok = (n, c, extra = "") => { c ? pass++ : fail++; console.log((c ? "PASS " : "FAIL ") + n + (extra ? " " + extra : "")); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const RUN = Date.now().toString(36);
function client(name, clientId) {
  const ws = new WebSocket(URL_);
  const waiters = [], inbox = [];
  let identityKey = "";
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    inbox.push(m);
    if (m.type === "identity_key") identityKey = m.key;
    for (let i = waiters.length - 1; i >= 0; i--)
      if (waiters[i].pred(m)) { waiters[i].res(m); waiters.splice(i, 1); }
  };
  const wait = (pred, ms = 15000) => new Promise((res, rej) => {
    const hit = inbox.find(pred);
    if (hit) return res(hit);
    const t = setTimeout(() => rej(new Error("timeout")), ms);
    waiters.push({ pred, res: (m) => { clearTimeout(t); res(m); } });
  });
  const waitFrom = (mark, pred, ms = 15000) => new Promise((res, rej) => {
    const hit = inbox.slice(mark).find(pred);
    if (hit) return res(hit);
    const t = setTimeout(() => rej(new Error("timeout")), ms);
    waiters.push({ pred: (m) => inbox.indexOf(m) >= mark && pred(m), res: (m) => { clearTimeout(t); res(m); } });
  });
  return new Promise((res) => {
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: "join", name, clientId, identityKey: "" }));
      res({ ws, wait, waitFrom, inbox, send: (o) => ws.send(JSON.stringify(o)) });
    };
  });
}
async function coldLoadCount(c) {
  const mark = c.inbox.length;
  c.send({ type: "metrics" });
  const rep = (await c.waitFrom(mark, (m) => m.type === "metrics")).report;
  const row = (rep.byModuleAction || []).find((r) => r.module === "fish" && r.action === "recent_cold_load");
  const cache = (rep.cache || {})["fish/recent_cache"] || { hit: 0, miss: 0 };
  return { sql: row ? row.sqlCount : 0, rowsRead: row ? row.rowsRead : 0, cache };
}

if (PHASE === "seed") {
  const c = await client("缓存种鱼甲" + RUN, "qa-recent-seed-" + RUN);
  await c.wait((m) => m.type === "history");
  // Seed with deterministic local content config (mythic rate=100%) only.
  // No fake timestamp or production path. Restore temp config before verify.
  c.send({ type: "fish_auto_set", enabled: true });
  await c.wait((m) => m.type === "fish_auto_state" && m.enabled);
  c.send({ type: "fish_cast" });
  const w = await c.wait((m) => m.type === "fish_wait");
  await sleep(w.biteMs+120);
  c.send({ type: "fish_reel" });
  await c.wait((m)=>m.type==="fish_result"&&m.fish);
  await sleep(62000);
  const mark = c.inbox.length;
  c.send({ type: "fish_catchup", since: 1 });
  const r = await c.waitFrom(mark, (m) => m.type === "fish_catchup_result");
  const epicN = (r.summary?.epic || []).reduce((a, e) => a + e.n, 0);
  ok("seed 补钓产生史诗+渔获入池", epicN > 0, "casts=" + r.casts + " epic=" + epicN);
  const pushed = c.inbox.slice(mark).find((m) => m.type === "fish_recent");
  ok("seed 补钓史诗推送 fish_recent", !!pushed && pushed.recent.length > 0,
    pushed ? "recent=" + pushed.recent.length : "no push");
  const mark2 = c.inbox.length;
  c.send({ type: "fish_board" });
  const board = await c.waitFrom(mark2, (m) => m.type === "fish_board");
  ok("seed 列表可见史诗", (board.recent || []).length > 0, "recent=" + (board.recent || []).length);
  console.log("SEED_DONE recent=" + JSON.stringify(board.recent));
  c.ws.close();
} else {
  // verify：DO 冷启动后（内存缓存为空），先钓鱼（pushRecent 冷路径）再看列表
  const c = await client("缓存验证乙" + RUN, "qa-recent-verify-" + RUN);
  await c.wait((m) => m.type === "history");
  const before = await coldLoadCount(c);
  ok("冷启动后 recent 缓存未查库", before.sql === 0, JSON.stringify(before));
  // 先抛一竿（大概率普通鱼，走 pushRecent 冷缓存路径——原毒化场景）
  c.send({ type: "fish_cast", auto: false });
  const wait1 = await c.wait((m) => m.type === "fish_wait" || m.type === "fish_result").catch(() => null);
  if (wait1 && wait1.type === "fish_wait") {
    await sleep(Math.min(wait1.biteMs + 60, 20000));
    const mark = c.inbox.length;
    c.send({ type: "fish_reel" });
    const res = await c.waitFrom(mark, (m) => m.type === "fish_result").catch(() => null);
    console.log("first cast result:", res ? (res.fish || "escaped") + " rarity=" + res.rarity : "none");
  }
  const mid = await coldLoadCount(c);
  ok("先钓鱼未触发查库（pushRecent 冷缓存不初始化）", mid.sql === 0, JSON.stringify(mid));
  // 打开列表：应冷加载一次并看到历史史诗
  let mark = c.inbox.length;
  c.send({ type: "fish_board" });
  const board = await c.waitFrom(mark, (m) => m.type === "fish_board");
  ok("冷启动后打开列表可见历史史诗", (board.recent || []).length > 0,
    "recent=" + (board.recent || []).length + " " + JSON.stringify((board.recent || [])[0] || null));
  ok("列表全部史诗+（rarity>=3）", (board.recent || []).every((r) => r.rarity >= 3));
  // 无新鱼反复打开：走内存，不再查库
  for (let i = 0; i < 3; i++) {
    mark = c.inbox.length;
    c.send({ type: "fish_board" });
    await c.waitFrom(mark, (m) => m.type === "fish_board");
    await sleep(300);
  }
  const after = await coldLoadCount(c);
  ok("冷加载只查库一次（计量证明）", after.sql === 1, JSON.stringify(after));
  ok("之后走内存缓存命中", after.cache.hit >= 3, JSON.stringify(after.cache));
  c.ws.close();
}
console.log(fail ? fail + " FAIL / " + pass + " PASS" : "ALL PASS (" + pass + ")");
process.exit(fail ? 1 : 0);
