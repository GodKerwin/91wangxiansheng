// Service-interface batch 6: fishing panel + boards read path extracted
// verbatim from src/index.js (recent catches, shared public boards,
// fish_board personal assembly). Behavior frozen: same SQL labels/order/
// limits, shared 60s/120s snapshot vs per-client 30s/60s personal cache,
// pending (unflushed) batch increments merged in memory only, personal
// fields keyed by clientId and never in the shared snapshot. Settlement,
// rewards, alarm and offline caps stay in the room; opening the panel
// never flushes. One pre-existing write stays on this read path: the
// v278 lazy collection backfill (max/first) — unchanged; NOT once-per-user: rows whose fish has no matching fish_catches detail stay first_ts NULL and re-trigger the aggregate query on each collection-cache expiry (batch7 P2, cost assessed in review package).
// state: room-owned caches/batch (mutated in place, invalidation paths
// in the room keep working). deps injected by the room.
import { uidOf } from "../core/identity.js";
import { mergeRecent } from "../core/fish-broadcast.js";

// Recent catches: bounded in-memory list (24 raw), cold-loaded once,
// updated on every catch. Display collapse happens in fish_board.
export function pushRecent(state, entries) {
  // v273 冷加载毒化修复：缓存未冷加载时不初始化空数组——否则 recentCatches()
  // 误判缓存已热、永不查库，史诗播报条在 DO 重启后变空直至下次重启。
  // 两处调用点都在 fish_catches 落库之后，冷加载 SELECT 能读到这些行，不新增行读。
  if (!state._recentCatches) return;
  for (const e of entries) if (e.rarity >= 3) state._recentCatches.unshift(e);
  // v281 原始池 24→64：24 条同人同鱼合并成 1 行时更早异人异鱼被截断看似遗漏；
  // 补钓 ts 是模拟过去时刻，入池后按 ts 排序避免旧渔获插到 ticker 最前。
  state._recentCatches.sort((a, b) => b.ts - a.ts);
  if (state._recentCatches.length > 64) state._recentCatches.length = 64;
}
export function recentCatches(db, deps, state) {
  if (!state._recentCatches) {
    deps.metrics.cacheHit("fish", "recent_cache", false);
    state._recentCatches = db.queryAll("fish", "recent_cold_load",
      "SELECT client_id, name, fish, rarity, weight, ts FROM fish_catches WHERE rarity >= 3 ORDER BY id DESC LIMIT 64");
  } else {
    deps.metrics.cacheHit("fish", "recent_cache", true);
  }
  // v281 合并口径与全房汇总统一（core/fish-broadcast）：uid+基础鱼种、
  // 链式 5 分钟窗口、全量合并后截 8 行（旧逻辑词条不合并/锚点拆行/8行后丢计数）。
  return mergeRecent(state._recentCatches.map((r) => ({
    name: r.name, uid: r.uid || uidOf(r.client_id), fish: r.fish,
    rarity: r.rarity, weight: r.weight, ts: r.ts })));
}
// Public boards: one shared 60s snapshot for the whole room, however
// many users open the panel. Personal data is assembled separately.
export function publicBoards(db, deps, state) {
  const now = Date.now();
  // L1+ extends the shared snapshot 60s -> 120s (TTL cap). The
  // boardSharedCache grey flag off restores per-request rebuild.
  const boardTtl = deps.quotaLevel() >= 1 ? 120000 : 60000;
  if (deps.boardSharedCache() &&
      state._boardCache && now - state._boardCache.snapshotTs < boardTtl) {
    deps.metrics.cacheHit("fish", "board_public", true);
    return state._boardCache;
  }
  deps.metrics.cacheHit("fish", "board_public", false);
  const wkNow = deps.weekStartBeijing(now);
  // v275 计数一致：榜单合并未结算 batch 增量（此前 agg 只在 flush 后更新，
  // 挂机中榜单总条数比「我共钓」少最多 10 分钟的量）。batch 在内存，零新增 SQL。
  const batchDelta = new Map();
  if (state._fishBatch) for (const [cid, b] of state._fishBatch) {
    const d = batchDelta.get(cid) || { name: b.name, total: 0, legend: 0, trait: 0, week_count: 0, score: 0, heavy: 0, heavy_fish: null };
    for (const e of (b.aggEntries ? b.aggEntries.values() : [])) {
      d.total += e.n; if (e.ts >= wkNow) d.week_count += e.n;
      if (e.rarity >= 4) d.legend += e.n;
      if (/^(棱彩|发光|异色|闪光)/.test(e.fish)) d.trait += e.n;
      d.score += ((deps.tiers.find((t) => t.rarity === e.rarity) || {}).pts || 0) * e.n;
      if (e.weight > d.heavy) { d.heavy = e.weight; d.heavy_fish = e.fish; }
    }
    batchDelta.set(cid, d);
  }
  const basePending = new Map();
  const pendingIds = [...batchDelta.keys()];
  for (let offset=0; offset<pendingIds.length; offset+=80) {
    const ids=pendingIds.slice(offset,offset+80);
    for(const r of db.queryAll("fish","board_pending_base",
      "SELECT client_id,name,total,best,legend,trait,heavy,heavy_fish,week_count,week_start,score FROM fish_board_agg WHERE client_id IN ("+ids.map(()=>"?").join(",")+")",...ids))
      basePending.set(r.client_id,r);
  }
  const boardQ = (col, fmt, where = "", args = []) => {
    const rows = db.queryAll("fish", "board_public",
      "SELECT client_id, name, total, best, " + col + " AS v, heavy_fish FROM fish_board_agg " + where +
      " ORDER BY " + col + " DESC LIMIT 30", ...args);
    const byName = new Map(rows.map((r) => [r.client_id, r]));
    for (const [cid, d] of batchDelta) {
      if (!byName.has(cid)) {
        const base=basePending.get(cid);
        const v=col==="week_count"&&base?.week_start!==wkNow ? 0 : base?.[col]||0;
        byName.set(cid,{client_id:cid,name:d.name,total:base?.total||0,best:base?.best||0,v,heavy_fish:base?.heavy_fish||null});
      }
      const r = byName.get(cid); r.name = d.name;
      if (col === "heavy") { if (d.heavy > r.v) { r.v = d.heavy; r.heavy_fish = d.heavy_fish; } }
      else r.v += d[col] || 0;
    }
    return [...byName.values()].filter((r) => r.v > 0)
      .sort((x, y) => y.v - x.v).slice(0, 10).map((r) => ({ name: r.name, uid: uidOf(r.client_id), v: fmt(r), n: r.v, heavy_fish: r.heavy_fish || null })); // v277 数值字段供前端钓获增量同步六榜自有行
  };
  const boards = {
    total: boardQ("total", (r) => r.v + " 条"),
    legend: boardQ("legend", (r) => r.v + " 条传说+"), // 传说及以上（含神话）
    trait: boardQ("trait", (r) => r.v + " 条词条鱼"),
    heavy: boardQ("heavy", (r) => (r.heavy_fish || "") + " " + r.v + " 斤"),
    week: boardQ("week_count", (r) => "本周 " + r.v + " 条", "WHERE week_start = ?", [wkNow]),
    score: boardQ("score", (r) => "渔获价值 " + r.v + " 分"),
  };
  const top = boards.total.map((r) => ({ name: r.name, uid: r.uid, total: parseInt(r.v) || 0 }));
  state._boardCache = { boards, top, snapshotTs: now };
  return state._boardCache;
}

// fish_board payload assembly (rate limit stays in the room handler,
// before any SQL). att: {clientId}; guest (no clientId) gets public
// boards + defaults, no personal rows.
export function fishBoardPayload(db, deps, state, att) {
  const nowB = Date.now();
  const batchB = att.clientId && state._fishBatch ? state._fishBatch.get(att.clientId) : null;
  const pub = publicBoards(db, deps, state);
  const recent = recentCatches(db, deps, state);
  if (!state._fishPersonalCache) state._fishPersonalCache = new Map();
  if (!state._collectionCache) state._collectionCache = new Map();
  let personal = att.clientId ? state._fishPersonalCache.get(att.clientId) : null;
  let cached = false, retryAfterMs = 0;
  const personalMs = deps.quotaLevel() >= 2 ? 60000 : 30000; // L2 board refresh slows
  if (personal && nowB - personal.ts < personalMs) {
    cached = true;
    retryAfterMs = personalMs - (nowB - personal.ts);
    deps.metrics.cacheHit("fish", "board_personal", true);
  } else {
    deps.metrics.cacheHit("fish", "board_personal", false);
    const fisherRow = att.clientId ? db.queryOne("fish", "board_fisher",
      "SELECT total, best, last_cast, rod, bait, spot, combo, rod_trait, bait_owned, quest_day, quest_count, quest_claimed FROM fishers WHERE client_id = ?",
      att.clientId) : null;
    let collectionRows = att.clientId ? state._collectionCache.get(att.clientId) : null;
    const collectionTtl = deps.quotaLevel() >= 1 ? 120000 : 60000; // L1 cache extension
    if (collectionRows && nowB - collectionRows.ts < collectionTtl) {
      deps.metrics.cacheHit("fish", "collection_cache", true);
      collectionRows = collectionRows.rows;
    } else {
      deps.metrics.cacheHit("fish", "collection_cache", false);
      collectionRows = att.clientId ? db.queryAll("fish", "board_collection",
        "SELECT fish, rarity, n, max_weight, first_ts, trait_mask FROM fish_collection WHERE client_id = ?", att.clientId) : [];
      // v278 存量懒回填：详情列为空的行按 fish_catches 明细算 max/first，
      // 走 idx_fish_client_ts 前缀；仅明细匹配的行回填后不再触发——无匹配明细/鱼名不匹配的行 first_ts 保持 NULL，图鉴缓存过期后会反复跑聚合（批次7 P2 更正「每用户一次」表述；不编造历史、不用稀疏明细重建资产）。
      // 词条掩码不回填历史，从 v278 上线起累计（不造假）。
      if (att.clientId && collectionRows.some((r) => r.n > 0 && !r.first_ts)) {
        const hist = db.queryAll("fish", "collection_backfill",
          "SELECT fish, MAX(weight) AS mw, MIN(ts) AS ft FROM fish_catches WHERE client_id = ? GROUP BY fish",
          att.clientId);
        const byFish = Object.fromEntries(hist.map((h) => [h.fish, h]));
        for (const r of collectionRows) {
          if (r.n > 0 && !r.first_ts && byFish[r.fish]) {
            r.max_weight = Math.max(r.max_weight || 0, byFish[r.fish].mw || 0);
            r.first_ts = byFish[r.fish].ft;
            db.execute("fish", "collection_backfill_update",
              "UPDATE fish_collection SET max_weight = ?, first_ts = ? WHERE client_id = ? AND fish = ? AND rarity = ?",
              r.max_weight, r.first_ts, att.clientId, r.fish, r.rarity);
          }
        }
      }
      if (att.clientId) {
        state._collectionCache.set(att.clientId, { ts: nowB, rows: collectionRows });
        deps.capMap(state._collectionCache, 200);
      }
    }
    personal = {
      ts: nowB, fisherRow, collectionRows,
      pointsBase: att.clientId ? (deps.pointsRow(att.clientId) || {}).points || 0 : 0,
      treasures: att.clientId ? db.queryAll("fish", "board_treasures",
        "SELECT item, n FROM treasures WHERE client_id = ?", att.clientId) : [],
    };
    if (att.clientId) {
      state._fishPersonalCache.set(att.clientId, personal);
      deps.capMap(state._fishPersonalCache, 200);
    }
  }
  const { fisherRow, collectionRows, treasures } = personal;
  const qday2 = new Date(nowB + 8*3600e3).toISOString().slice(0,10);
  let meCount = 0;
  const collectionMap = {}, species = {};
  // v278 详情记录按基础鱼种聚合（剥词条前缀、别名归一）：最大一条/首次/词条掩码。
  const speciesDetail = {};
  const aliasRev = deps.aliasRev;
  const detailOf = (fishName) => {
    const base0 = fishName.replace(/^(棱彩|发光|异色|闪光)/, "");
    const base = aliasRev[base0] || base0;
    return speciesDetail[base] || (speciesDetail[base] = { max: 0, first: 0, traitMask: 0 });
  };
  const traitBit = (fishName) => fishName.startsWith("棱彩") ? 4 : fishName.startsWith("发光") ? 2
    : (fishName.startsWith("异色") || fishName.startsWith("闪光")) ? 1 : 0;
  for (const r of collectionRows) {
    meCount += r.n;
    collectionMap[r.rarity] = (collectionMap[r.rarity] || 0) + r.n;
    species[r.fish] = (species[r.fish] || 0) + r.n;
    const d = detailOf(r.fish);
    if (r.max_weight > d.max) d.max = r.max_weight;
    if (r.first_ts && (!d.first || r.first_ts < d.first)) d.first = r.first_ts;
    d.traitMask |= (r.trait_mask || 0);
  }
  if (batchB && batchB.aggEntries) for (const e of batchB.aggEntries.values()) {
    meCount += e.n;
    collectionMap[e.rarity] = (collectionMap[e.rarity] || 0) + e.n;
    species[e.fish] = (species[e.fish] || 0) + e.n;
    const d = detailOf(e.fish);
    if (e.weight > d.max) d.max = e.weight;
    const ft = e.firstTs || e.ts;
    if (ft && (!d.first || ft < d.first)) d.first = ft;
    d.traitMask |= traitBit(e.fish);
  }
  const todayCount = batchB && batchB.quest_day === qday2 ? batchB.quest_count
    : fisherRow && fisherRow.quest_day === qday2 ? (fisherRow.quest_count || 0) : 0;
  const collection = Object.entries(collectionMap).map(([rarity, n]) => ({ rarity: Number(rarity), n }));
  // v277 计数同源：me/gear total 用 fishers/batch 绝对值（与 fish_result.total 同源），
  // collection 合计只供图鉴；历史三源差 1 条时不再刷新跳变 -1。无 fisher 行才回退 meCount。
  const fisherTotal = batchB ? batchB.total : fisherRow ? fisherRow.total : meCount;
  const me = fisherRow || batchB ? { total: fisherTotal,
    best: Math.max(fisherRow ? fisherRow.best : 0, batchB ? batchB.best : 0),
    last_cast: batchB ? batchB.last_cast : fisherRow.last_cast } : null;
  // bait_owned 必须随 fish_board 下发：此前 gearRow 漏此字段，开面板已购态永不显示，
  // 直到点装备触发 fish_gear 才出现（用户实报「已购加载非常慢」）。同 PK 行多一列，零新增行读。
  const gearRow = fisherRow
    ? { total: fisherTotal, rod: fisherRow.rod, bait: fisherRow.bait, spot: fisherRow.spot,
        combo: batchB ? batchB.combo : fisherRow.combo, rod_trait: fisherRow.rod_trait,
        bait_owned: fisherRow.bait_owned || 0 }
    : { total: fisherTotal, rod: 1, bait: 0, spot: 0, combo: batchB ? batchB.combo : 0, rod_trait: "", bait_owned: 0 };
  const quest = { count: todayCount,
    claimed: batchB && batchB.quest_day === qday2 ? batchB.quest_claimed
      : fisherRow && fisherRow.quest_day === qday2 ? (fisherRow.quest_claimed || 0) : 0 };
  return { type: "fish_board", treasures, top: pub.top, recent,
    me: me || null, collection, species, speciesDetail, gear: gearRow, weather: deps.fishWeather(), quest,
    points: personal.pointsBase + (batchB ? batchB.pointsDelta : 0),
    boards: pub.boards, snapshotTs: pub.snapshotTs, cached, retryAfterMs };
}
