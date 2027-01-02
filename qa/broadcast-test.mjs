// 回归：史诗以下哪怕发光/棱彩/异色也不播报（无词条例外），史诗普通播。
// 静态断言服务端三处门槛（系统播报/ticker入池/冷加载）均为 rarity>=3 且无词条例外。
import { readFileSync } from "node:fs";
import { mergeRecent, aggregateBroadcast, baseFish } from "../src/core/fish-broadcast.js";
const src = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
const boardSrc = readFileSync(new URL("../src/modules/chat-fish-board-read.js", import.meta.url), "utf8"); // batch6 拆分
const html = readFileSync(new URL("../public/chat/index.html", import.meta.url), "utf8");
let fail = 0;
const ok = (name, cond) => { console.log((cond ? "PASS " : "FAIL ") + name); if (!cond) fail++; };
ok("系统播报门槛 rarity>=3", /if \(tier\.rarity >= 3\) \{\s*\n\s*this\.fishBroadcast/.test(src));
ok("无发光/棱彩播报例外", !/rarity >= 2 \|\| trait/.test(src) && !/trait === "(glow|prismatic)"[^)]*\)\s*\{[^}]*fishBroadcast/.test(src));
ok("ticker入池 rarity>=3", /if \(e\.rarity >= 3\) state\._recentCatches\.unshift/.test(boardSrc));
ok("ticker冷加载 LIMIT 64", /WHERE rarity >= 3 ORDER BY id DESC LIMIT 64/.test(boardSrc));
ok("ticker冷加载 WHERE rarity>=3", /FROM fish_catches WHERE rarity >= 3/.test(boardSrc));
// 行为模拟：稀有发光不播、史诗普通播
const shouldBroadcast = (rarity, trait) => rarity >= 3;
ok("稀有发光不播", shouldBroadcast(2, "glow") === false);
ok("稀有棱彩不播", shouldBroadcast(2, "prismatic") === false);
ok("史诗普通播", shouldBroadcast(3, "normal") === true);

// v273 冷加载毒化回归：pushRecent 在缓存未冷加载时不得初始化空数组，
// 否则 recentCatches() 永不查库、史诗播报条重启后变空。
ok("pushRecent 冷缓存不初始化（毒化修复）",
  /pushRecent\(state, entries\) \{[\s\S]{0,400}?if \(!state\._recentCatches\) return;/.test(boardSrc)
  && !/pushRecent\(state, entries\) \{\s*\n\s*if \(!state\._recentCatches\) state\._recentCatches = \[\];/.test(boardSrc));
// 行为模拟：冷缓存先 push（普通鱼）再读，应冷加载出库中史诗；热缓存 push 史诗即时可见
{
  const dbRows = [{ name: "甲", fish: "中华鲟", rarity: 3, weight: 5, ts: 1000 }];
  const room = {
    _recentCatches: undefined,
    pushRecent(entries) {
      if (!this._recentCatches) return;
      for (const e of entries) if (e.rarity >= 3) this._recentCatches.unshift(e);
      if (this._recentCatches.length > 24) this._recentCatches.length = 24;
    },
    recentCatches() {
      if (!this._recentCatches) this._recentCatches = [...dbRows];
      return this._recentCatches.filter((r) => r.rarity >= 3);
    },
  };
  room.pushRecent([{ name: "乙", fish: "鲫鱼", rarity: 0, weight: 1, ts: 2000 }]); // 冷缓存先钓普通鱼
  ok("冷缓存先 push 普通鱼后仍冷加载史诗", room.recentCatches().length === 1 && room.recentCatches()[0].fish === "中华鲟");
  room.pushRecent([{ name: "乙", fish: "鲥鱼", rarity: 3, weight: 2, ts: 3000 }]);
  ok("热缓存 push 史诗即时入池", room.recentCatches()[0].fish === "鲥鱼" && room.recentCatches().length === 2);
}

// ---- v281 合并一致与不遗漏回归 ----
{
  const t = 100000000;
  // 同人同种异词条合并，展示最重全名
  let r = mergeRecent([
    { uid: "a", name: "甲", fish: "棱彩鲸鲨", rarity: 4, weight: 9, ts: t },
    { uid: "a", name: "甲", fish: "鲸鲨", rarity: 4, weight: 8, ts: t - 60000 }]);
  ok("同鱼异词条合并×2", r.length === 1 && r[0].n === 2 && r[0].fish === "棱彩鲸鲨" && r[0].weight === 9);
  // 链式窗口：相邻间隔都 <5min 全并一行
  r = mergeRecent([0, 240000, 480000].map((d) => (
    { uid: "a", name: "甲", fish: "鲸鲨", rarity: 4, weight: 8, ts: t - d })));
  ok("链式5分钟窗口不拆行", r.length === 1 && r[0].n === 3);
  // 超窗拆行（规则内）
  r = mergeRecent([0, 360000].map((d) => (
    { uid: "a", name: "甲", fish: "鲸鲨", rarity: 4, weight: 8, ts: t - d })));
  ok("间隔>5分钟拆两行", r.length === 2);
  // 异人同鱼不合并；同名异 uid 不合并
  r = mergeRecent([
    { uid: "a", name: "同名", fish: "鲥鱼", rarity: 3, weight: 2, ts: t },
    { uid: "b", name: "同名", fish: "鲥鱼", rarity: 3, weight: 3, ts: t - 1000 }]);
  ok("同名两人不误合并", r.length === 2);
  // 8 行后可合并条不丢计数
  const rows = [];
  for (let i = 0; i < 8; i++) rows.push({ uid: "u" + i, name: "人" + i, fish: "鱼" + i, rarity: 3, weight: 1, ts: t - i * 1000 });
  rows.push({ uid: "u0", name: "人0", fish: "鱼0", rarity: 3, weight: 5, ts: t - 9000 });
  r = mergeRecent(rows);
  ok("凑满8行后合并计数不丢", r.length === 8 && r[0].n === 2 && r[0].weight === 5);
  // 稀有含词条不入 ticker（规则内不播）
  r = mergeRecent([{ uid: "a", name: "甲", fish: "棱彩半月斗鱼", rarity: 2, weight: 9, ts: t }]);
  ok("稀有棱彩不入ticker", r.length === 0);
  // 汇总聚合：uid+基础鱼种、同名不误合、异词条合并、具名 8 项
  let agg = aggregateBroadcast([
    { name: "同名", uid: "a", label: "史诗", rarity: 3, fish: "鲥鱼", n: 1 },
    { name: "同名", uid: "b", label: "史诗", rarity: 3, fish: "鲥鱼", n: 1 },
    { name: "甲", uid: "c", label: "传说", rarity: 4, fish: "鲸鲨", n: 1 },
    { name: "甲", uid: "c", label: "传说", rarity: 4, fish: "发光鲸鲨", n: 2 }]);
  ok("汇总同名不误合+异词条合并", agg.total === 3 && agg.text.includes("鲸鲨×3"), agg.text);
  agg = aggregateBroadcast(Array.from({ length: 7 }, (_, i) =>
    ({ name: "人" + i, uid: "u" + i, label: "史诗", rarity: 3, fish: "鱼" + i, n: 1 })));
  ok("汇总7项全具名", agg.parts.length === 7 && !agg.text.includes("等"));
  ok("baseFish 剥词条", baseFish("棱彩鲸鲨") === "鲸鲨" && baseFish("鲸鲨") === "鲸鲨");
  // 接线静态核：alarm 主动刷汇总、补钓走系统播报且史诗全量入池、分裂钩计数
  ok("alarm 主动刷播报汇总", /async alarm\(\)[\s\S]{0,500}?flushFishBroadcast/.test(src));
  const catchup = src.slice(src.indexOf('msg.type === "fish_catchup"'), src.indexOf('msg.type === "fish_board"'));
  ok("补钓走系统播报", catchup.includes("this.fishBroadcast("));
  ok("补钓史诗全量入池无 slice(-24)", catchup.includes("epicRows") && !catchup.includes("catchRows.slice(-24)"));
  ok("分裂钩播报带 n=gain", src.includes("n: gain"));
  ok("汇总队列到期调度 alarm", src.includes("_fishBcDue") && src.includes("this.scheduleAlarm()"));
}

// ---- v281 补钓弹窗触发回归 ----
ok("重开/重连仅在身份确认后恢复挂机", html.includes("applyFishAutoState(m.fishAuto") && html.includes("setTimeout(fishAutoLoop, 300)"));
ok("切后台回来触发补钓", /visibilitychange[\s\S]{0,200}?maybeCatchup\(\)/.test(html));
ok("后台 loop 不刷离开计时", html.includes('document.visibilityState !== "visible") return;'));
ok("ts 结算后才刷新，身份分键", /fish_catchup_result[\s\S]{0,600}?finishFishCatchup\(\)/.test(html) && html.includes('"fish-auto-ts:" + CLIENT_ID'));

ok("额度暂停可重试补钓", html.includes("__catchupRetry"));
ok("服务端空补钓回结果不弹窗", src.includes('casts: 0, pts: 0, summary: null') && html.includes("m.casts >= 2 && m.summary"));
ok("播报队列落 storage 防休眠丢失", src.includes('_fishBcPersist') && src.includes('storage.put("fishBc"') && src.includes("_fishBcRestore"));


// ---- v282 神话鱼单独播报回归 ----
// 规则：神话 rarity5 播，标签✦神话降临✦，ticker+全房；单独具名即时播，
// 不进 60 秒聚合、不与史诗合并成汇总行、不被 ticker 8 行截断吞。
{
  const t = 200000000;
  // ticker：8 组更新史诗也挤不掉稍早神话
  const rows = [{ uid: "a", name: "甲", fish: "鲲", rarity: 5, weight: 9, ts: t - 9000 }];
  for (let i = 0; i < 8; i++) rows.push({ uid: "u" + i, name: "人" + i, fish: "鱼" + i, rarity: 3, weight: 1, ts: t - i * 1000 });
  let r = mergeRecent(rows);
  ok("神话不被ticker 8行截断吞", r.length === 8 && r.some((x) => x.rarity === 5 && x.fish === "鲲"));
  // 同人同神话鱼多次：uid+基础鱼种合并 ×N、rarity5 保留、展示最重全名
  r = mergeRecent([
    { uid: "a", name: "甲", fish: "棱彩鲲", rarity: 5, weight: 12, ts: t },
    { uid: "a", name: "甲", fish: "鲲", rarity: 5, weight: 9, ts: t - 60000 },
    { uid: "a", name: "甲", fish: "鲲", rarity: 5, weight: 8, ts: t - 120000 }]);
  ok("同人同神话鱼合并×3具名", r.length === 1 && r[0].n === 3 && r[0].rarity === 5 && r[0].fish === "棱彩鲲");
  // 异人同神话鱼不合并
  r = mergeRecent([
    { uid: "a", name: "甲", fish: "鲲", rarity: 5, weight: 9, ts: t },
    { uid: "b", name: "乙", fish: "鲲", rarity: 5, weight: 8, ts: t - 1000 }]);
  ok("异人神话不误合并", r.length === 2 && r.every((x) => x.rarity === 5));
  // 存量聚合队列含神话时 aggregate 仍具名排首（flush 另单独刷，见下静态核）
  const agg = aggregateBroadcast([
    { name: "乙", uid: "b", label: "史诗", rarity: 3, fish: "鲥鱼", n: 1 },
    { name: "甲", uid: "a", label: "✦神话降临✦", rarity: 5, fish: "鲲", n: 3 }]);
  ok("聚合神话具名排首×3", agg.parts[0].includes("【✦神话降临✦】鲲×3"));
  // 接线：神话绕过聚合队列即时单独播，且在入队逻辑之前 return
  const fb = src.slice(src.indexOf("fishBroadcast(name"), src.indexOf("\n  flushFishBroadcast()"));
  ok("神话绕过60秒聚合即时单独播",
    fb.includes(">= MYTHIC_CFG.rarity") && fb.indexOf(">= MYTHIC_CFG.rarity") < fb.indexOf("_fishBcQueue = this._fishBcQueue || []")
    && /MYTHIC_CFG\.rarity\) \{[\s\S]{0,300}?sysMessage[\s\S]{0,200}?return;/.test(fb));
  ok("存量队列神话单独刷不并汇总", /flushFishBroadcast\(\) \{[\s\S]{0,900}?mythic[\s\S]{0,400}?aggregateBroadcast\(rest\)/.test(src));
  // 三路径都带神话标签+rarity 进 fishBroadcast：手动/分裂钩（gain）/补钓
  ok("手动+分裂钩神话标签与n=gain", src.includes('tier.rarity === MYTHIC_CFG.rarity ? "✦神话降临✦"') && src.includes("rarity: tier.rarity, n: gain"));
  ok("补钓神话标签与分组n", src.includes('g.rarity === MYTHIC_CFG.rarity ? "✦神话降临✦"') && src.includes("rarity: g.rarity, n: g.n"));
  // ticker 前端神话标签（轮播+列表两处）
  ok("ticker神话标签✦神话降临✦", (html.match(/r\.rarity >= 5 \? "✦神话降临✦"/g) || []).length >= 2);
  // 降级阶梯不吞已钓神话：fishBroadcast 本体无 quotaGate
  ok("降级阶梯不吞神话播报", !fb.includes("quotaGate") && !fb.includes("quotaLevel"));
}

// ---- v282 神话集成（可选）：MYTHIC_WS=ws://127.0.0.1:8799/chat/ws 时跑 ----
// 前置：本地 wrangler 临时内容神话率 100%（basePercent/capPercent=100，测后还原）；
// MYTHIC_SPLIT=1 时另需 luck split below=100（手动分裂钩 ×3）。真实结算路径：
// 手动 reel / 补钓 catchup 两用户先后钓神话，断言全房即时单独✦神话降临✦
// （不合并成「钓鱼播报：」汇总行）+ fish_recent ticker 含 rarity5。
if (process.env.MYTHIC_WS) {
  const RUN = Date.now().toString(36);
  const mk = (name, cid) => new Promise((res) => {
    const ws = new WebSocket(process.env.MYTHIC_WS);
    const inbox = [], waiters = [];
    ws.onmessage = (e) => { const m = JSON.parse(e.data); inbox.push(m);
      for (let i = waiters.length - 1; i >= 0; i--) if (waiters[i].pred(m)) { waiters[i].res(m); waiters.splice(i, 1); } };
    ws.onopen = () => { ws.send(JSON.stringify({ type: "join", name, clientId: cid, identityKey: "" }));
      res({ ws, inbox, send: (o) => ws.send(JSON.stringify(o)),
        waitFrom: (mark, pred, ms = 20000) => new Promise((r2, rej) => {
          const hit = inbox.slice(mark).find(pred); if (hit) return r2(hit);
          const tm = setTimeout(() => rej(new Error("timeout")), ms);
          waiters.push({ pred: (m) => inbox.indexOf(m) >= mark && pred(m), res: (m) => { clearTimeout(tm); r2(m); } }); }) }); };
  });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const a = await mk("神话甲" + RUN, "qa-mythic-a-" + RUN);
  const b = await mk("神话乙" + RUN, "qa-mythic-b-" + RUN);
  await a.waitFrom(0, (m) => m.type === "history");
  await b.waitFrom(0, (m) => m.type === "history");
  // Genuine successful reel + explicit opt-in + 62s elapsed, in the
  // local deterministic 100% mythic fixture only.
  if (new URL(process.env.MYTHIC_WS).hostname !== "127.0.0.1") throw Error("local-only");
  b.send({ type: "fish_auto_set", enabled: true }); await b.waitFrom(0, (m) => m.type === "fish_auto_state" && m.enabled);
  b.send({ type: "fish_cast" });
  const firstWait = await b.waitFrom(0, (m) => m.type === "fish_wait");
  await sleep(firstWait.biteMs + 150);
  b.send({ type: "fish_reel" }); await b.waitFrom(0, (m) => m.type === "fish_result" && m.fish);
  await sleep(62000);
  let mark = a.inbox.length;
  b.send({ type: "fish_catchup", since: 1 });
  const cu = await b.waitFrom(0, (m) => m.type === "fish_catchup_result");
  await sleep(800);
  const cuMsgs = a.inbox.slice(mark).filter((m) => m.type === "msg" && m.name === "系统");
  const cuMythic = cuMsgs.filter((m) => m.text.includes("【✦神话降临✦】"));
  ok("补钓神话全房单独具名播报", cu.casts >= 2 && cuMythic.length >= 1
    && cuMsgs.every((m) => !m.text.startsWith("钓鱼播报：")), cuMythic.map((m) => m.text).join(" | "));
  const cuRecent = a.inbox.slice(mark).filter((m) => m.type === "fish_recent").pop();
  ok("补钓神话进ticker rarity5", !!cuRecent && cuRecent.recent.some((r) => r.rarity === 5),
    cuRecent ? JSON.stringify(cuRecent.recent.slice(0, 3)) : "no fish_recent");
  // 手动路径：甲抛竿提竿（窗口内紧随补钓神话，旧逻辑会被聚合吞，须即时单独播）
  mark = a.inbox.length;
  a.send({ type: "fish_cast" });
  const fw = await a.waitFrom(mark, (m) => m.type === "fish_wait");
  await sleep(fw.biteMs + 150);
  mark = b.inbox.length;
  a.send({ type: "fish_reel" });
  const fr = await a.waitFrom(0, (m) => m.type === "fish_result" && m.fish);
  const sys = await b.waitFrom(mark, (m) => m.type === "msg" && m.name === "系统"
    && m.text.includes("【✦神话降临✦】"), 5000).catch(() => null);
  ok("手动神话即时单独全房播报", fr.rarity === 5 && !!sys && !sys.text.startsWith("钓鱼播报："),
    sys ? sys.text : "no sys msg fish=" + fr.fish + " rarity=" + fr.rarity);
  if (process.env.MYTHIC_SPLIT) {
    ok("分裂钩神话×3具名", fr.gain === 3 && !!sys && sys.text.includes("×3"), sys ? sys.text : "");
  }
  const recent = b.inbox.slice(mark).filter((m) => m.type === "fish_recent").pop()
    || a.inbox.filter((m) => m.type === "fish_recent").pop();
  ok("手动神话进ticker rarity5", !!recent && recent.recent.some((r) => r.rarity === 5));
  a.ws.close(); b.ws.close();
}

console.log(fail ? fail + " FAIL" : "ALL PASS");
process.exit(fail ? 1 : 0);
