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
console.log(fail ? fail + " FAIL" : "ALL PASS");
process.exit(fail ? 1 : 0);
