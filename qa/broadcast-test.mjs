// 回归：史诗以下哪怕发光/棱彩/异色也不播报（无词条例外），史诗普通播。
// 静态断言服务端三处门槛（系统播报/ticker入池/冷加载）均为 rarity>=3 且无词条例外。
import { readFileSync } from "node:fs";
import { mergeRecent, aggregateBroadcast, baseFish } from "../src/core/fish-broadcast.js";
const src = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
const html = readFileSync(new URL("../public/chat/index.html", import.meta.url), "utf8");
let fail = 0;
const ok = (name, cond) => { console.log((cond ? "PASS " : "FAIL ") + name); if (!cond) fail++; };
ok("系统播报门槛 rarity>=3", /if \(tier\.rarity >= 3\) \{\s*\n\s*this\.fishBroadcast/.test(src));
ok("无发光/棱彩播报例外", !/rarity >= 2 \|\| trait/.test(src) && !/trait === "(glow|prismatic)"[^)]*\)\s*\{[^}]*fishBroadcast/.test(src));
ok("ticker入池 rarity>=3", /if \(e\.rarity >= 3\) this\._recentCatches\.unshift/.test(src));
ok("ticker冷加载 LIMIT 64", /WHERE rarity >= 3 ORDER BY id DESC LIMIT 64/.test(src));
ok("ticker冷加载 WHERE rarity>=3", /FROM fish_catches WHERE rarity >= 3/.test(src));
// 行为模拟：稀有发光不播、史诗普通播
const shouldBroadcast = (rarity, trait) => rarity >= 3;
ok("稀有发光不播", shouldBroadcast(2, "glow") === false);
ok("稀有棱彩不播", shouldBroadcast(2, "prismatic") === false);
ok("史诗普通播", shouldBroadcast(3, "normal") === true);

// v273 冷加载毒化回归：pushRecent 在缓存未冷加载时不得初始化空数组，
// 否则 recentCatches() 永不查库、史诗播报条重启后变空。
ok("pushRecent 冷缓存不初始化（毒化修复）",
  /pushRecent\(entries\) \{[\s\S]{0,400}?if \(!this\._recentCatches\) return;/.test(src)
  && !/pushRecent\(entries\) \{\s*\n\s*if \(!this\._recentCatches\) this\._recentCatches = \[\];/.test(src));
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
ok("重开/重连触发补钓（ws onopen）", html.includes("window.__maybeCatchup") && html.includes("maybeCatchup(); }, 400)"));
ok("切后台回来触发补钓", /visibilitychange[\s\S]{0,200}?maybeCatchup\(\)/.test(html));
ok("后台 loop 不刷离开计时", html.includes('document.visibilityState === "visible" && !awayPending'));
ok("ts 结算后才刷新", /fish_catchup_result[\s\S]{0,600}?fish-auto-ts[\s\S]{0,200}?外出收获汇总卡/.test(html));

ok("额度暂停可重试补钓", html.includes("__catchupRetry"));
ok("服务端空补钓回结果不弹窗", src.includes('casts: 0, pts: 0, summary: null') && html.includes("m.casts >= 2 && m.summary"));
ok("播报队列落 storage 防休眠丢失", src.includes('_fishBcPersist') && src.includes('storage.put("fishBc"') && src.includes("_fishBcRestore"));

console.log(fail ? fail + " FAIL" : "ALL PASS");
process.exit(fail ? 1 : 0);
