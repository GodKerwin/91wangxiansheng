// v281 钓鱼播报合并/聚合纯逻辑（ticker 与全房汇总共用同一口径）。
// 规则：只有史诗及以上（rarity>=3）播报，稀有含发光/棱彩也不播、无例外；
// 同人同鱼 5 分钟合并 ×N 取最大重量。合并键 = uid + 基础鱼种（剥词条前缀），
// 棱彩鲸鲨与鲸鲨算同鱼合并（此前键含词条全名，有时合有时不合）；
// 展示名取最重一条的全名。窗口链式判定：与上一条同组渔获间隔 <5 分钟即并入
// （此前以最新条 ts 为锚，相邻都在 5 分钟内也会被拆成两行）。

export const TRAIT_PREFIX = /^(棱彩|发光|异色|闪光)/;
export const baseFish = (fish) => String(fish || "").replace(TRAIT_PREFIX, "");
export const MERGE_WINDOW_MS = 300000;

// rows: 原始史诗行（任意顺序），字段 {name, uid, fish, rarity, weight, ts}
// 返回合并后展示行（ts 降序，最多 limit 行）。先全量合并再截断——
// 此前凑满 8 行即 break，后续本可并入已有行的渔获被丢弃、×N 少计。
export function mergeRecent(rows, limit = 8) {
  const sorted = [...rows].filter((r) => r.rarity >= 3)
    .sort((a, b) => b.ts - a.ts);
  const groups = [];
  for (const r of sorted) {
    const key = (r.uid || "name:" + r.name) + "|" + baseFish(r.fish);
    const g = groups.find((x) => x.key === key && x.lastTs - r.ts < MERGE_WINDOW_MS);
    if (g) {
      g.n++;
      g.lastTs = r.ts;
      if (r.weight > g.weight) { g.weight = r.weight; g.fish = r.fish; }
      g.rarity = Math.max(g.rarity, r.rarity);
    } else {
      groups.push({ key, name: r.name, uid: r.uid || null, fish: r.fish,
        rarity: r.rarity, weight: r.weight, ts: r.ts, lastTs: r.ts, n: 1 });
    }
  }
  // v282 神话不被截断吞：8 行外有神话组时顶掉末位非神话组（同人同神话鱼
  // 仍按 uid+基础鱼种合并 ×N 展示，不拆行刷屏）。
  const picked = groups.slice(0, limit);
  for (const g of groups.slice(limit)) {
    if (g.rarity < 5) continue;
    let idx = -1;
    for (let i = picked.length - 1; i >= 0; i--) if (picked[i].rarity < 5) { idx = i; break; }
    if (idx >= 0) picked[idx] = g; else if (picked.length < limit) picked.push(g);
  }
  return picked.map(({ key, lastTs, ...rest }) => rest);
}

// queue: 60 秒聚合队列条目 {name, uid, label, rarity, fish, n}
// 合并键 uid+基础鱼种（此前 name|fish 全名：同名两人误合并、异词条不合并）；
// 按稀有度降序具名最多 8 项（此前 5 项，其余只报「等N项」看似遗漏）。
export function aggregateBroadcast(queue, maxParts = 8) {
  const by = new Map();
  for (const e of queue) {
    const k = (e.uid || "name:" + e.name) + "|" + baseFish(e.fish);
    const v = by.get(k) || { name: e.name, label: e.label, rarity: e.rarity || 3, fish: e.fish, n: 0 };
    v.n += e.n || 1;
    if ((e.rarity || 3) > v.rarity) { v.rarity = e.rarity; v.label = e.label; v.fish = e.fish; }
    by.set(k, v);
  }
  const items = [...by.values()].sort((a, b) => b.rarity - a.rarity || b.n - a.n);
  const parts = items.slice(0, maxParts)
    .map((e) => e.name + "【" + e.label + "】" + e.fish + (e.n > 1 ? "×" + e.n : ""));
  return { parts, total: items.length,
    text: "钓鱼播报：" + parts.join("、") + (items.length > maxParts ? " 等" + items.length + "项" : "") };
}
