// v269 钓鱼扩展包蒙特卡洛：神话独立判定概率验证（10 万竿/场景，固定种子可复现）
// 公式与 src/index.js rollFishTier/mythicChancePercent 一致：
//   神话% = min(capPercent, basePercent + max(0,装备boost)/gearBoostDivisor*gearBoostPercentPerDivisor)
//   装备boost = (rod-1)*rodPerLevel + bait*baitPerTier + spot*spotPerTier（天气/连击/UP/季节不计）
//   未中神话才走 cuts（普通→传说 5 档）。用法：node qa/fish-expansion-sim.mjs
import { readFileSync } from "node:fs";
const cfg = JSON.parse(readFileSync(new URL("../content/fish-content.json", import.meta.url), "utf8"));
const M = cfg.mythic, B = cfg.boost;
const mythicNames = cfg.species.filter((s) => s.rarity === M.rarity).map((s) => s.name);
function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const chance = (gearBoost) => Math.min(M.capPercent,
  M.basePercent + Math.max(0, gearBoost) / M.gearBoostDivisor * M.gearBoostPercentPerDivisor);
const scenarios = [
  ["裸装 rod1/bait0/spot0", 1, 0, 0],
  ["中期 rod5/bait2/spot2", 5, 2, 2],
  ["旧满装 rod8/bait4/spot4", 8, 4, 4],
  ["新满装 rod10/bait6/spot6", 10, 6, 6],
];
const N = 100000;
let fail = 0;
for (const [label, rod, bait, spot] of scenarios) {
  const gearBoost = (rod - 1) * B.rodPerLevel + bait * B.baitPerTier + spot * B.spotPerTier;
  const p = chance(gearBoost); // percent
  const rnd = mulberry32(269);
  let mythic = 0, legend = 0;
  const perSpecies = Object.fromEntries(mythicNames.map((n) => [n, 0]));
  // cuts 路径（normal 质量，boost 只含装备，作对照看传说率未被神话判定吃掉）
  const eff = gearBoost > 0 ? B.diminishScale * (1 - Math.exp(-gearBoost / B.diminishDivisor)) : gearBoost;
  const cuts = cfg.cuts.normal.map((c) => Math.max(B.cutFloor, c - eff));
  for (let i = 0; i < N; i++) {
    if (rnd() * 100 < p) {
      mythic++;
      perSpecies[mythicNames[Math.floor(rnd() * mythicNames.length)]]++;
      continue;
    }
    const roll = rnd() * 100;
    const idx = cuts.findIndex((c) => roll < c);
    if (idx === -1) legend++;
  }
  const expected = (N * p) / 100;
  const sd = Math.sqrt(N * (p / 100) * (1 - p / 100));
  const within = Math.abs(mythic - expected) <= 3 * sd;
  if (!within) fail++;
  console.log(`${label}: 装备boost=${gearBoost} 理论神话=${p.toFixed(3)}%/竿 期望=${expected.toFixed(1)} 实测=${mythic} (${(mythic / N * 100).toFixed(3)}%, 3σ=±${(3 * sd).toFixed(1)} ${within ? "OK" : "OUT"}) 传说=${legend} (${(legend / N * 100).toFixed(2)}%) 神话物种=${JSON.stringify(perSpecies)}`);
}
console.log(fail ? `${fail} FAIL` : "ALL PASS");
process.exit(fail ? 1 : 0);
