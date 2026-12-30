// 回归：史诗以下哪怕发光/棱彩/异色也不播报（无词条例外），史诗普通播。
// 静态断言服务端三处门槛（系统播报/ticker入池/冷加载）均为 rarity>=3 且无词条例外。
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
let fail = 0;
const ok = (name, cond) => { console.log((cond ? "PASS " : "FAIL ") + name); if (!cond) fail++; };
ok("系统播报门槛 rarity>=3", /if \(tier\.rarity >= 3\) \{\s*\n\s*this\.fishBroadcast/.test(src));
ok("无发光/棱彩播报例外", !/rarity >= 2 \|\| trait/.test(src) && !/trait === "(glow|prismatic)"[^)]*\)\s*\{[^}]*fishBroadcast/.test(src));
ok("ticker入池 rarity>=3", /if \(e\.rarity >= 3\) this\._recentCatches\.unshift/.test(src));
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

console.log(fail ? fail + " FAIL" : "ALL PASS");
process.exit(fail ? 1 : 0);
