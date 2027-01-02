// v277 钓鱼计数同步对账：补钓/手动/装备/刷新四方一致。
// 根因：前端钓中不更新榜单行（少 1 条）、三计数源混用刷新跳变、
// 补钓回包无 total/quest、fish_gear 不同步 total。
// 本地 wrangler 起在 8799（LOCAL_DEV=1）后运行 node qa/fish-count-sync-test.mjs
import { readFileSync } from "node:fs";
const html = readFileSync(new URL("../public/chat/index.html", import.meta.url), "utf8");
let pass = 0, fail = 0;
const ok = (n, c, extra = "") => { c ? pass++ : fail++; console.log((c ? "PASS " : "FAIL ") + n + (extra ? " " + extra : "")); };

// 前端静态：六榜增量、补钓/装备同步、全区重渲染
ok("前端六榜自有行增量同步", html.includes("六榜自有行增量同步") && html.includes("row.n = m.total"));
ok("钓获后全区重渲染", html.includes("if (fishBoardCache) renderFishBoard(fishBoardCache); else renderDex();"));
ok("补钓回包同步 total/quest 写缓存", html.includes("补钓回包带 total/quest") && html.includes("if (m.quest) fishQuest = m.quest;"));
ok("装备回包同步 total", html.includes("装备回包同步 total 到顶部/排行标题/缓存"));

const URL_ = process.env.CHAT_WS || "ws://127.0.0.1:8799/chat/ws";
if (new URL(URL_).hostname !== "127.0.0.1") throw Error("local-only");
const RUN = Date.now().toString(36);
const NAME = "计数对账甲" + RUN;
function client(name, clientId) {
  const ws = new WebSocket(URL_);
  const waiters = [], inbox = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data); inbox.push(m);
    for (let i = waiters.length - 1; i >= 0; i--)
      if (waiters[i].pred(m)) { waiters[i].res(m); waiters.splice(i, 1); }
  };
  const waitFrom = (mark, pred, ms = 15000) => new Promise((res, rej) => {
    const hit = inbox.slice(mark).find(pred);
    if (hit) return res(hit);
    const t = setTimeout(() => rej(new Error("timeout")), ms);
    waiters.push({ pred: (m) => inbox.indexOf(m) >= mark && pred(m), res: (m) => { clearTimeout(t); res(m); } });
  });
  return new Promise((res) => {
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: "join", name, clientId, identityKey: "" }));
      res({ ws, inbox, waitFrom, send: (o) => ws.send(JSON.stringify(o)) });
    };
  });
}
const speciesSum = (b) => Object.values(b.species || {}).reduce((x, n) => x + n, 0);
const collSum = (b) => (b.collection || []).reduce((x, r) => x + r.n, 0);
const ownRow = (b, key, name = NAME) => ((b.boards || {})[key] || []).find((r) => r.name === name);

const a = await client(NAME, "qa-count-" + RUN);
await a.waitFrom(0, (m) => m.type === "you");
let mark = a.inbox.length;
a.send({ type: "fish_gear" });
await a.waitFrom(mark, (m) => m.type === "fish_gear");

// First actual catch, explicit enabled state, then genuine 62s away.
mark = a.inbox.length;
a.send({ type: "fish_auto_set", enabled: true });
await a.waitFrom(mark, m => m.type === "fish_auto_state" && m.enabled);
mark = a.inbox.length; a.send({ type: "fish_cast" });
const aw = await a.waitFrom(mark, m => m.type === "fish_wait");
await new Promise(r=>setTimeout(r,aw.biteMs+120));
mark=a.inbox.length; a.send({type:"fish_reel"});
const ar = await a.waitFrom(mark,m=>m.type==="fish_result"&&m.fish);
await new Promise(r=>setTimeout(r,62000));
mark = a.inbox.length; a.send({ type: "fish_catchup", since: 1 });
const cu = await a.waitFrom(mark, (m) => m.type === "fish_catchup_result");
const expected = ar.total + cu.casts;
ok("补钓回包 total/quest", cu.casts === 2 && cu.total === expected && cu.quest && cu.quest.count === expected);
mark = a.inbox.length;
a.send({ type: "fish_board" });
const b1 = await a.waitFrom(mark, (m) => m.type === "fish_board");
ok("补钓后四方一致", b1.me.total === expected && b1.gear.total === expected && speciesSum(b1) === expected &&
  collSum(b1) === expected && b1.quest.count === expected && ownRow(b1, "total")?.n === expected && ownRow(b1, "week")?.n === expected);
// 手动一竿（新用户乙，补钓会把 last_cast 置 now 触发冷却）：
// result total/gain/scoreGain，榜单数值字段跟上（batch 未 flush）
const NAME_B = "计数对账乙" + RUN;
const b = await client(NAME_B, "qa-count-b-" + RUN);
await b.waitFrom(0, (m) => m.type === "you");
mark = b.inbox.length;
b.send({ type: "fish_cast" });
const fw = await b.waitFrom(mark, (m) => m.type === "fish_wait");
await new Promise((r) => setTimeout(r, fw.biteMs + 120));
mark = b.inbox.length;
b.send({ type: "fish_reel" });
const r1 = await b.waitFrom(mark, (m) => m.type === "fish_result" && m.fish);
ok("手动回包 gain/scoreGain/total", r1.gain >= 1 && r1.scoreGain >= 2 && r1.total === r1.gain && r1.quest.count === r1.gain,
  `gain=${r1.gain} scoreGain=${r1.scoreGain} total=${r1.total}`);

mark = b.inbox.length;
b.send({ type: "fish_board" });
const b2 = await b.waitFrom(mark, (m) => m.type === "fish_board");
ok("手动后四方一致（未 flush）", b2.me.total === r1.total && b2.gear.total === r1.total &&
  speciesSum(b2) === r1.total && collSum(b2) === r1.total && ownRow(b2, "total", NAME_B)?.n === r1.total &&
  ownRow(b2, "week", NAME_B)?.n === r1.total && b2.quest.count === r1.quest.count,
  `me=${b2.me.total} gear=${b2.gear.total} species=${speciesSum(b2)} board=${ownRow(b2, "total", NAME_B)?.n} expect=${r1.total}`);

// 装备操作回包 total 同步（甲补钓 20 条）
mark = a.inbox.length;
a.send({ type: "fish_gear", action: "set_spot", spot: 0 });
const g = await a.waitFrom(mark, (m) => m.type === "fish_gear");
ok("装备回包 total 一致", g.gear.total === expected, `gear.total=${g.gear.total} expect=${expected}`);

// 乙装备 flush 后刷新仍一致（无 -1 跳变）
mark = b.inbox.length;
b.send({ type: "fish_gear", action: "set_spot", spot: 0 });
await b.waitFrom(mark, (m) => m.type === "fish_gear");
mark = b.inbox.length;
b.send({ type: "fish_board" });
const b3 = await b.waitFrom(mark, (m) => m.type === "fish_board");
ok("flush 后刷新无跳变", b3.me.total === r1.total && b3.gear.total === r1.total &&
  speciesSum(b3) === r1.total && ownRow(b3, "total", NAME_B)?.n === r1.total,
  `me=${b3.me.total} board=${ownRow(b3, "total", NAME_B)?.n} expect=${r1.total}`);

a.ws.close(); b.ws.close();
console.log(fail ? `\n${fail} FAIL` : "\nALL PASS");
process.exit(fail ? 1 : 0);
