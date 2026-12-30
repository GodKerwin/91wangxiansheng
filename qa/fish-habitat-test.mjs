// v277 栖息地合理性：枚举全覆盖（无绝版鱼）+ 7 钓点蒙特卡洛（零错配/稀有度3σ/神话封顶）
// 逻辑与 src/index.js rollFishTier/pickSpeciesForTier/pickSpecies/habitatPool 一致。
// 用法：node qa/fish-habitat-test.mjs
import { readFileSync } from "node:fs";
const cfg = JSON.parse(readFileSync(new URL("../content/fish-content.json", import.meta.url), "utf8"));
const html = readFileSync(new URL("../public/chat/index.html", import.meta.url), "utf8");
const src = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
let fail = 0;
const ok = (label, cond, extra = "") => { console.log((cond ? "PASS " : "FAIL ") + label + (extra ? " " + extra : "")); if (!cond) fail++; };

// ---- 枚举：每鱼至少一个钓点可达、每钓点×稀有度池非空、UP 原生 ----
const habOf = Object.fromEntries(cfg.species.map((s) => [s.name, s.habitats || []]));
const spotHabs = cfg.spots.map((s) => s.habitat);
ok("7 钓点均有 habitat", spotHabs.every(Boolean) && new Set(spotHabs).size === 7, spotHabs.join(","));
const unreachable = cfg.species.filter((s) => !s.habitats?.some((h) => spotHabs.includes(h)));
ok("50 鱼全覆盖无绝版", unreachable.length === 0, unreachable.map((s) => s.name).join(","));
let emptyCells = [];
for (const spot of cfg.spots) for (let r = 0; r <= 5; r++) {
  const pool = cfg.species.filter((s) => s.rarity === r && s.habitats.includes(spot.habitat));
  if (!pool.length) emptyCells.push(spot.name + "/R" + r);
}
ok("7 钓点×6 稀有度池全非空", emptyCells.length === 0, emptyCells.join(","));
const badUp = cfg.spots.flatMap((spot) => spot.up.filter((n) => !(habOf[n] || []).includes(spot.habitat)).map((n) => spot.name + ":" + n));
ok("UP 名单全为本钓点原生种", badUp.length === 0, badUp.join(","));
const mythicInUp = cfg.spots.flatMap((s) => s.up).filter((n) => cfg.species.find((x) => x.name === n)?.rarity === 5);
ok("神话不在 UP 名单（不放大定规）", mythicInUp.length === 0);
ok("服务端 habitatPool 硬过滤", src.includes("function habitatPool") && src.includes("habitatPool(allNames, spot)") && src.includes("habitatPool(tier.names, spot)"));
ok("图鉴产地小标（首字+悬停全名）", html.includes("d-hab") && html.includes("FISH_HABITAT_SHORT") && html.includes('cell.title = "出没："'));

// ---- 模拟：每钓点 10 万竿，normal 质量，装备 boost 按钓点档位估（rod=spot+3,bait=spot）----
function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const B = cfg.boost, M = cfg.mythic;
const tiers = cfg.rarities.map((r) => cfg.species.filter((s) => s.rarity === r.id).map((s) => s.name));
const month = 11; // 12 月冬汛（季节 UP 只在原生池内加权，不跨栖息地）
const N = 100000;
const seenSpecies = new Set();
cfg.spots.forEach((spot, si) => {
  const rod = Math.min(10, si + 3), bait = si;
  const gearBoost = (rod - 1) * B.rodPerLevel + bait * B.baitPerTier + si * B.spotPerTier;
  const mythicP = Math.min(M.capPercent, M.basePercent + Math.max(0, gearBoost) / M.gearBoostDivisor * M.gearBoostPercentPerDivisor);
  const eff = B.diminishScale * (1 - Math.exp(-gearBoost / B.diminishDivisor));
  const cuts = cfg.cuts.normal.map((c) => Math.max(B.cutFloor, c - eff));
  // 理论稀有度分布（神话独立判定后走 cuts）
  const theory = [];
  let prev = 0;
  for (const c of cuts) { theory.push(((c - prev) / 100) * (1 - mythicP / 100)); prev = c; }
  theory.push(((100 - prev) / 100) * (1 - mythicP / 100));
  theory.push(mythicP / 100);
  const rnd = mulberry32(277 + si);
  const counts = [0, 0, 0, 0, 0, 0];
  let violations = 0;
  const seasonUp = cfg.seasons[month].up;
  for (let i = 0; i < N; i++) {
    let rarity;
    if (rnd() * 100 < mythicP) rarity = 5;
    else { const roll = rnd() * 100; const idx = cuts.findIndex((c) => roll < c); rarity = idx === -1 ? 4 : idx; }
    counts[rarity]++;
    const pool = tiers[rarity].filter((n) => habOf[n].includes(spot.habitat));
    let name;
    if (rarity === 5) name = pool[Math.floor(rnd() * pool.length)];
    else {
      let total = 0;
      const weights = pool.map((n) => { const w = (spot.up.includes(n) ? cfg.spotUpMultiplier : 1) * (seasonUp.includes(n) ? cfg.seasonUpMultiplier : 1); total += w; return w; });
      let r = rnd() * total; name = pool[pool.length - 1];
      for (let j = 0; j < pool.length; j++) { r -= weights[j]; if (r < 0) { name = pool[j]; break; } }
    }
    if (!habOf[name].includes(spot.habitat)) violations++;
    seenSpecies.add(name);
  }
  const within = counts.every((c, r) => {
    const exp = N * theory[r], sd = Math.sqrt(N * theory[r] * (1 - theory[r]));
    return Math.abs(c - exp) <= 3 * sd + 1;
  });
  ok(`${spot.name} 10万竿零栖息地错配`, violations === 0, `violations=${violations}`);
  ok(`${spot.name} 稀有度分布 3σ 内`, within,
    counts.map((c, r) => `R${r}:${(c / N * 100).toFixed(2)}%/${(theory[r] * 100).toFixed(2)}%`).join(" "));
  ok(`${spot.name} 神话率≤0.05%`, counts[5] / N * 100 <= 0.05 + 3 * Math.sqrt(mythicP / 100 / N) * 100,
    `实测${(counts[5] / N * 100).toFixed(3)}% 理论${mythicP.toFixed(3)}%`);
});
console.log(`模拟实际钓到物种 ${seenSpecies.size}/50（未钓到多为神话/传说低概率，枚举已证全可达）`);
console.log(fail ? `${fail} FAIL` : "ALL PASS");
process.exit(fail ? 1 : 0);
