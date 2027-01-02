// v268 quota ladder + grey flags + module split.
// Unit part always runs (sqlite-adapter, no server). Integration part
// runs when CHAT_WS is set; server must run with --var QA_METRICS:1
// (local drill bypass for admin_quota/metrics, never set in prod):
//   CHAT_WS=ws://127.0.0.1:8898/chat/ws node qa/v268-test.mjs
import { QuotaGovernor, levelForRatio, utcDay } from "../src/core/quota.js";
import { Db } from "../src/core/database.js";
import { SqlMetrics } from "../src/core/metrics.js";
import { fairQueue, advanceQueue } from "../src/modules/music.js";
import { simulateBattle } from "../src/modules/battle.js";
import { makeSqlite } from "./sqlite-adapter.mjs";

let pass = 0, fail = 0;
const ok = (n, c, extra = "") => { c ? pass++ : fail++; console.log((c ? "PASS " : "FAIL ") + n + (extra ? " " + extra : "")); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- unit: level thresholds ----------
ok("level thresholds 50/70/80/90",
  levelForRatio(0.49) === 0 && levelForRatio(0.5) === 1 && levelForRatio(0.7) === 2 &&
  levelForRatio(0.8) === 3 && levelForRatio(0.9) === 4 && levelForRatio(1.5) === 4);

// ---------- unit: persistence, restart recovery, config, stepwise ----------
{
  const { sql, transactionSync } = makeSqlite();
  const db = new Db(sql, new SqlMetrics(), transactionSync);
  db.execute("schema", "create", "CREATE TABLE quota_daily (day TEXT PRIMARY KEY, rows_read INTEGER NOT NULL DEFAULT 0, rows_written INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0)");
  db.execute("schema", "create", "CREATE INDEX idx_quota_daily_updated ON quota_daily(updated_at)");
  db.execute("schema", "create", "CREATE TABLE quota_config (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL DEFAULT 0)");
  db.execute("schema", "create", "CREATE INDEX idx_quota_config_updated ON quota_config(updated_at)");
  const now = Date.now();
  const g = new QuotaGovernor(db, now);
  db.onRecord = (m, rr, rw) => g.observe(rr, rw);
  g.load(now);
  ok("quota defaults on", g.enabled && g.flags.degradeEnabled && g.flags.boardSharedCache && g.level === 0);
  g.observe(3000000, 1000, now); // 60% of read limit
  ok("observe accumulates pending, no per-SQL flush",
    g.totals().rowsRead >= 3000000 && g.pendingRead >= 3000000);
  ok("flush writes batched base", g.maybeFlush(now, true) === true && g.pendingRead < 10);
  const persisted = db.queryOne("quota", "check", "SELECT rows_read FROM quota_daily WHERE day = ?", utcDay(now));
  ok("quota_daily persisted", persisted && persisted.rows_read >= 3000000, `(${persisted && persisted.rows_read})`);

  // simulate restart: new governor over the same DB recovers the base
  const g2 = new QuotaGovernor(db, now);
  g2.load(now);
  ok("restart recovers daily cumulative", g2.totals().rowsRead >= 3000000 && g2.level === 1,
    `(read=${g2.totals().rowsRead} level=${g2.level})`);

  // config persistence: simulate + flags + stepDown survive restart
  g2.configure({ simulate: 85, flags: { boardSharedCache: false }, stepDownMs: 1000 }, now);
  ok("simulate 85 -> L3, flag off", g2.level === 3 && g2.flags.boardSharedCache === false);
  const g3 = new QuotaGovernor(db, now);
  g3.load(now);
  ok("config survives restart", g3.simulate === 85 && g3.flags.boardSharedCache === false &&
    g3.stepDownMs === 1000 && g3.level === 3);
  // stepwise recovery: clear simulate -> target L1 (real 60%), one rung
  // per cooldown, never straight 3 -> 1
  g3.configure({ simulate: null }, now);
  ok("clear simulate keeps applied level until cooldown", g3.level === 3 && g3.targetLevel() === 1);
  g3.tick(now + 1001);
  ok("recovery steps one rung", g3.level === 2);
  g3.tick(now + 2002);
  ok("recovery reaches target", g3.level === 1);
  // disable ladder entirely
  g3.configure({ enabled: false }, now + 3000);
  g3.tick(now + 4001);
  ok("enabled=false -> L0 after step", g3.level === 0 && g3.targetLevel() === 0);
  g3.configure({ enabled: true, flags: { degradeEnabled: false } }, now + 5000);
  ok("degradeEnabled flag off -> target 0", g3.targetLevel() === 0);
  // flush deferral inside transaction
  const g4 = new QuotaGovernor(db, now);
  g4.load(now);
  g4.observe(999999, 0, now);
  let flushedInTx = null;
  db.transaction("quota", "tx", () => { flushedInTx = g4.maybeFlush(now, true); });
  ok("flush deferred inside transaction", flushedInTx === false);
}

// ---------- unit: extracted modules ----------
{
  const q = [{ id: 1, by: "甲" }, { id: 2, by: "甲" }, { id: 3, by: "乙" }, { id: 4, by: "甲" }];
  ok("fairQueue round-robin", fairQueue(q).map((x) => x.id).join(",") === "1,3,2,4");
  const m = advanceQueue({ current: { id: 1 }, queue: [{ id: 2 }, { id: 3 }], playing: true, skipVotes: ["x"] }, 12345);
  ok("advanceQueue transition", m.current.id === 2 && m.queue.length === 1 && m.startedAt === 12345 &&
    m.playing === true && m.skipVotes.length === 0);
  const empty = advanceQueue({ current: { id: 1 }, queue: [] }, 1);
  ok("advanceQueue empty stops", empty.current === null && empty.playing === false);
  let seed = 42;
  const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const sim = simulateBattle("甲", "乙", rand);
  ok("simulateBattle shape", !!sim.winner && sim.events.length > 2 &&
    sim.events[0].kind === "intro" && sim.events.at(-1).kind === "ko" &&
    sim.a.skills.length === 4 && sim.b.skills.length === 4);
}

// ---------- integration ----------
const URL_ = process.env.CHAT_WS;
if (!URL_) {
  console.log("(CHAT_WS unset: unit only)");
} else {
  const RUN = Date.now().toString(36);
  const identityKeys = globalThis.__identityKeys ||= new Map(); // v272 身份绑定 key 跨连接复用
function client(name, clientId) {
    const ws = new WebSocket(URL_);
    const waiters = [], inbox = [];
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data); inbox.push(m); if (m.type === "identity_key") identityKeys.set(clientId, m.key);
      for (let i = waiters.length - 1; i >= 0; i--)
        if (waiters[i].pred(m)) { waiters[i].res(m); waiters.splice(i, 1); }
    };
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
      ws.onopen = () => res({ ws, inbox, waitFrom,
        join: () => ws.send(JSON.stringify({ type: "join", name, clientId, identityKey: identityKeys.get(clientId) || "" })),
        send: (o) => ws.send(JSON.stringify({ name, clientId, ...o })) });
    });
  }
  const a = await client("额度甲" + RUN, "qa-v268-a-" + RUN);
  a.join();
  const hist = await a.waitFrom(0, (m) => m.type === "history");
  ok("history carries quota", !!hist.quota && typeof hist.quota.level === "number" && !!hist.quota.flags);
  const b = await client("额度乙" + RUN, "qa-v268-b-" + RUN);
  b.join();
  await b.waitFrom(0, (m) => m.type === "you");

  const setQuota = async (patch) => {
    const mark = a.inbox.length;
    a.send({ type: "admin_quota", ...patch });
    await a.waitFrom(mark, (x) => x.type === "quota_state");
    await sleep(120); // entry-tick broadcast may precede the response; take latest
    const states = a.inbox.slice(mark).filter((x) => x.type === "quota_state");
    return states.at(-1).quota;
  };
  // fast stepwise recovery for the drill (persisted admin knob)
  let q = await setQuota({ stepDownMs: 1000, simulate: null, enabled: true,
    flags: { degradeEnabled: true, boardSharedCache: true } });
  // wait out any previous level from an earlier run on this persist
  for (let i = 0; i < 8 && q.level > 0; i++) { await sleep(1100); q = await setQuota({}); }
  ok("baseline L0", q.level === 0, `(level=${q.level} ratio=${q.ratio})`);

  q = await setQuota({ simulate: 50 });
  ok("simulate 50 -> L1", q.level === 1 && q.simulate === 50);
  let mark = b.inbox.length;
  await b.waitFrom(0, (m) => m.type === "quota_state" && m.quota.level === 1).catch(() => null);
  ok("quota_state broadcast to others",
    b.inbox.some((m) => m.type === "quota_state" && m.quota.level === 1));

  q = await setQuota({ simulate: 70 });
  ok("simulate 70 -> L2", q.level === 2);
  // L2: fish_board personal interval 60s (retryAfter beyond old 30s cap
  // is only observable right after a rebuild; assert cached + interval)
  mark = a.inbox.length;
  a.send({ type: "fish_board" });
  const bd1 = await a.waitFrom(mark, (m) => m.type === "fish_board");
  mark = a.inbox.length;
  a.send({ type: "fish_board", force: true });
  const bd2 = await a.waitFrom(mark, (m) => m.type === "fish_board");
  ok("L2 fish_board personal cached, force ignored",
    bd2.cached === true && bd2.retryAfterMs > 30000, `(retryAfterMs=${bd2.retryAfterMs})`);
  ok("L1+ public board snapshot shared", bd2.snapshotTs === bd1.snapshotTs);

  q = await setQuota({ simulate: 80 });
  ok("simulate 80 -> L3", q.level === 3);
  mark = a.inbox.length;
  a.send({ type: "fish_catchup", since: Date.now() - 3600000 });
  const e3 = await a.waitFrom(mark, (m) => ["error","fish_catchup_result","fish_catchup_deferred"].includes(m.type));
  ok("L3 fish_catchup never issues new rewards",
    e3.type === "fish_catchup_deferred" || (e3.type === "fish_catchup_result" && e3.casts === 0) ||
    (e3.type === "error" && /额度保护/.test(e3.text)));
  mark = a.inbox.length;
  a.send({ type: "fish_cast", auto: true });
  const e3b = await a.waitFrom(mark, (m) => m.type === "error");
  ok("L3 auto cast paused", /挂机垂钓/.test(e3b.text));
  // manual cast still allowed at L3 (wait or cooldown, not quota error)
  mark = a.inbox.length;
  a.send({ type: "fish_cast", auto: false });
  const manual = await a.waitFrom(mark, (m) => m.type === "fish_wait" || m.type === "fish_result" || m.type === "error");
  ok("L3 manual cast allowed", manual.type !== "error", `(${manual.type})`);

  q = await setQuota({ simulate: 90 });
  ok("simulate 90 -> L4", q.level === 4);
  // chat still works at L4
  const chatText = "L4聊天" + RUN;
  mark = b.inbox.length;
  a.send({ type: "msg", text: chatText });
  const chat = await b.waitFrom(mark, (m) => m.type === "msg" && m.text === chatText);
  ok("L4 chat allowed", !!chat.id);
  for (const [label, msg] of [
    ["fish_cast", { type: "fish_cast" }],
    ["shop_buy", { type: "shop_buy", item: "color_rose" }],
    ["battle_invite", { type: "battle_invite", target: "额度乙" + RUN }],
    ["gift", { type: "gift", target: "额度乙" + RUN, gift: "heart" }],
    ["poll_create", { type: "poll_create", question: "q", options: ["x", "y"] }],
    ["member_order", { type: "member_order", channel: "wechat", tier: 1 }],
    ["checkin", { type: "checkin" }],
    ["music_add", { type: "music_add", song: { id: "qa268" + RUN, title: "歌", duration: 60 } }],
  ]) {
    mark = a.inbox.length;
    a.send(msg);
    const e = await a.waitFrom(mark, (m) => m.type === "error");
    ok("L4 rejects " + label, e.quotaLevel === 4 && /额度保护/.test(e.text));
  }
  // settlement path stays open: quest claim answers (ok or not-ok), no quota error
  mark = a.inbox.length;
  a.send({ type: "fish_quest_claim" });
  const quest = await a.waitFrom(mark, (m) => m.type === "fish_quest" || m.type === "error");
  ok("L4 settlement (quest claim) allowed", quest.type === "fish_quest");

  // grey flag: boardSharedCache off -> public snapshot rebuilds
  q = await setQuota({ simulate: 50, flags: { boardSharedCache: false } });
  // level steps down one rung per second from L4; wait to L1
  for (let i = 0; i < 8 && q.level > 1; i++) { await sleep(1100); q = await setQuota({}); }
  ok("stepwise recovery 4 -> 1", q.level === 1, `(level=${q.level})`);
  mark = a.inbox.length;
  a.send({ type: "fish_board" });
  const fb1 = await a.waitFrom(mark, (m) => m.type === "fish_board");
  await sleep(50);
  mark = a.inbox.length;
  a.send({ type: "fish_board" });
  const fb2 = await a.waitFrom(mark, (m) => m.type === "fish_board");
  ok("boardSharedCache off rebuilds snapshot", fb2.snapshotTs > fb1.snapshotTs,
    `(${fb1.snapshotTs} -> ${fb2.snapshotTs})`);
  q = await setQuota({ flags: { boardSharedCache: true } });
  ok("boardSharedCache back on", q.flags.boardSharedCache === true);

  // degradeEnabled off kills the ladder even under simulate
  q = await setQuota({ simulate: 95, flags: { degradeEnabled: false } });
  for (let i = 0; i < 4 && q.level > 0; i++) { await sleep(1100); q = await setQuota({}); }
  ok("degradeEnabled off -> L0 despite simulate 95", q.level === 0 && q.targetLevel === 0);

  // clear everything, stepwise back to normal, persisted totals visible
  q = await setQuota({ simulate: null, enabled: true,
    flags: { degradeEnabled: true, boardSharedCache: true }, stepDownMs: 60000 });
  ok("clear simulate restores config", q.simulate === null && q.flags.degradeEnabled === true &&
    q.flags.boardSharedCache === true && q.stepDownMs === 60000, JSON.stringify(q));
  ok("persisted daily totals in state", q.rowsRead > 0 && q.day === utcDay(),
    `(read=${q.rowsRead} write=${q.rowsWritten} pending=${q.pendingRead}/${q.pendingWrite})`);
  mark = a.inbox.length;
  a.send({ type: "metrics" });
  const rep = (await a.waitFrom(mark, (m) => m.type === "metrics")).report;
  ok("metrics report carries quota", /^\d{4}-\d{2}-\d{2}\.\d+$/.test(rep.version || "") && !!rep.quota &&
    rep.quota.rowsRead >= q.rowsRead);
  a.ws.close(); b.ws.close();
}

console.log(fail ? `\n${fail} FAIL` : "\nALL PASS");
process.exit(fail ? 1 : 0);
