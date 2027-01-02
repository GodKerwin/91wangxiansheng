// v267 fishing settlement events.
//
// Asset rule: a catch detail row and its settle event are written in the
// SAME transaction before the success response. Points / board aggregate /
// collection / fisher state are applied later (batch flush or restart
// recovery) in a transaction that also marks the events settled, so each
// event pays out exactly once even if the DO recycles in between.
//
// Payload: { v:1, kind, clientId, name, pointsDelta,
//   aggEntries:[{fish,rarity,weight,n,ts}],
//   fisher:{mode:"absolute",last_cast,total,best,combo,quest_day,quest_count,quest_claimed}
//        | {mode:"catchup",casts,best,quest_day,now} }

export function weekStartBeijing(now) {
  const bj = new Date(now + 8 * 3600e3);
  const dow = (bj.getUTCDay() + 6) % 7; // Monday = 0
  return Date.UTC(bj.getUTCFullYear(), bj.getUTCMonth(), bj.getUTCDate() - dow) - 8 * 3600e3;
}

export function addPoints(db, clientId, name, delta) {
  const row = db.queryOne("points", "row",
    "SELECT name, points, streak, last_day FROM points WHERE client_id = ?", clientId);
  const points = (row ? row.points : 0) + delta;
  db.execute("points", "add",
    "INSERT INTO points (client_id, name, points, streak, last_day) VALUES (?, ?, ?, 0, NULL) " +
    "ON CONFLICT(client_id) DO UPDATE SET name = excluded.name, points = excluded.points",
    clientId, name, points);
  return points;
}

// v278 词条位掩码：异色1/发光2/棱彩4（闪光为旧称按异色计）。鱼名带词条前缀。
export function traitMaskOf(fish) {
  return fish.startsWith("棱彩") ? 4 : fish.startsWith("发光") ? 2
    : (fish.startsWith("异色") || fish.startsWith("闪光")) ? 1 : 0;
}

// Incremental aggregate: 1 fish_board_agg row + 1 fish_collection row per species.
// v278 详情记录同行合并写：max_weight/first_ts/trait_mask 随 collection upsert
// 一次写，不新增行写次数。first_ts 只在插入时写，冲突保留旧值（存量 NULL
// 留给 fish_board 懒回填算真实最早，不被新渔获冒充首次）。
export function recordCatchAgg(db, tiers, clientId, name, entries) {
  if (!clientId || !entries.length) return;
  const wk = weekStartBeijing(Date.now());
  // v269: legend 榜 = 传说及以上（rarity>=4，含神话），不能用 tiers.length-1（那会变成只数神话）。
  const ptsByRarity = Object.fromEntries(tiers.map((t) => [t.rarity, t.pts]));
  let total = 0, legend = 0, trait = 0, week = 0, score = 0, best = 0, heavy = 0, heavyFish = null;
  const collection = [];
  for (const e of entries) {
    total += e.n;
    if (e.rarity >= 4) legend += e.n;
    if (/^(棱彩|发光|异色|闪光)/.test(e.fish)) trait += e.n;
    if ((e.ts || Date.now()) >= wk) week += e.n;
    score += (ptsByRarity[e.rarity] || 0) * e.n;
    best = Math.max(best, e.rarity);
    if (e.weight > heavy) { heavy = e.weight; heavyFish = e.fish; }
    collection.push([clientId, e.fish, e.rarity, e.n, e.weight || 0, e.firstTs || e.ts || Date.now(), traitMaskOf(e.fish)]);
  }
  // 7 bind parameters per row; 12 rows stay below 100 and bounded SQL.
  // A legacy NULL first_ts intentionally stays NULL for historical backfill.
  for (let i = 0; i < collection.length; i += 12) {
    const batch = collection.slice(i, i + 12);
    db.execute("fish", "collection_upsert",
      "INSERT INTO fish_collection (client_id, fish, rarity, n, max_weight, first_ts, trait_mask) VALUES " +
      batch.map(() => "(?,?,?,?,?,?,?)").join(",") +
      " ON CONFLICT(client_id, fish, rarity) DO UPDATE SET n = n + excluded.n, " +
      "max_weight = MAX(COALESCE(max_weight, 0), excluded.max_weight), " +
      "first_ts = CASE WHEN first_ts IS NULL THEN NULL ELSE MIN(first_ts, excluded.first_ts) END, " +
      "trait_mask = COALESCE(trait_mask, 0) | excluded.trait_mask",
      ...batch.flat());
  }
  db.execute("fish", "agg_upsert",
    "INSERT INTO fish_board_agg (client_id, name, total, legend, trait, heavy, heavy_fish, week_count, week_start, score, best) " +
    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(client_id) DO UPDATE SET name = excluded.name, " +
    "total = total + excluded.total, legend = legend + excluded.legend, trait = trait + excluded.trait, " +
    "heavy_fish = CASE WHEN excluded.heavy > heavy THEN excluded.heavy_fish ELSE heavy_fish END, " +
    "heavy = MAX(heavy, excluded.heavy), " +
    "week_count = CASE WHEN week_start < excluded.week_start THEN excluded.week_count ELSE week_count + excluded.week_count END, " +
    "week_start = excluded.week_start, score = score + excluded.score, best = MAX(best, excluded.best)",
    clientId, name, total, legend, trait, heavy, heavyFish, week, wk, score, best);
}

export function insertSettleEvent(db, eventId, payload, settled = 0) {
  db.execute("fish", "settle_insert",
    "INSERT INTO fish_settle_events (event_id, client_id, name, kind, payload, settled, created, settled_at) " +
    "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    eventId, payload.clientId, payload.name, payload.kind || "reel",
    JSON.stringify(payload), settled, Date.now(), settled ? Date.now() : null);
}

function applyFisher(db, clientId, name, fisher) {
  if (!fisher) return;
  if (fisher.mode === "catchup") {
    db.execute("fish", "fisher_catchup",
      "UPDATE fishers SET last_cast = MAX(COALESCE(last_cast,0), ?), last_catchup = MAX(COALESCE(last_catchup,0), COALESCE(?,0)), total = total + ?, best = MAX(best, ?), " +
      "quest_count = CASE WHEN quest_day = ? THEN quest_count + ? ELSE ? END, " +
      "quest_claimed = CASE WHEN quest_day = ? THEN quest_claimed ELSE 0 END, quest_day = ? WHERE client_id = ?",
      fisher.final === false ? (fisher.cursor || fisher.now) : fisher.now,
      fisher.final === false ? (fisher.cursor || null) : fisher.now, fisher.casts, fisher.best || 0,
      fisher.quest_day, fisher.casts, fisher.casts, fisher.quest_day, fisher.quest_day, clientId);
  } else {
    db.execute("fish", "fisher_upsert",
      "INSERT INTO fishers (client_id, name, last_cast, total, best, combo, quest_day, quest_count, quest_claimed) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(client_id) DO UPDATE SET name = excluded.name, " +
      "last_cast = excluded.last_cast, total = excluded.total, best = excluded.best, combo = excluded.combo, " +
      "quest_day = excluded.quest_day, quest_count = excluded.quest_count, quest_claimed = excluded.quest_claimed",
      clientId, name, fisher.last_cast, fisher.total, fisher.best, fisher.combo,
      fisher.quest_day, fisher.quest_count, fisher.quest_claimed);
  }
}

// Apply a list of payloads for one client. Caller wraps in a transaction
// together with marking the events settled.
export function applySettlePayloads(db, tiers, clientId, name, payloads) {
  let pointsDelta = 0;
  const agg = new Map();
  let pendingAbsolute = null;
  const flushAbsolute = () => {
    if (pendingAbsolute) { applyFisher(db, clientId, name, pendingAbsolute); pendingAbsolute = null; }
  };
  for (const p of payloads) {
    pointsDelta += p.pointsDelta || 0;
    for (const e of p.aggEntries || []) {
      const k = e.fish + "|" + e.rarity;
      const cur = agg.get(k) || { fish: e.fish, rarity: e.rarity, weight: 0, n: 0, ts: e.ts || 0, firstTs: e.firstTs || e.ts || 0 };
      cur.n += e.n;
      cur.weight = Math.max(cur.weight, e.weight || 0);
      cur.ts = Math.max(cur.ts || 0, e.ts || 0);
      const ft = e.firstTs || e.ts || 0;
      if (ft && (!cur.firstTs || ft < cur.firstTs)) cur.firstTs = ft;
      agg.set(k, cur);
    }
    // Consecutive absolute fisher snapshots collapse to the latest one.
    if (p.fisher && p.fisher.mode === "catchup") { flushAbsolute(); applyFisher(db, clientId, name, p.fisher); }
    else if (p.fisher) pendingAbsolute = p.fisher;
  }
  flushAbsolute();
  if (agg.size) recordCatchAgg(db, tiers, clientId, name, [...agg.values()]);
  if (pointsDelta) addPoints(db, clientId, name, pointsDelta);
  return { pointsDelta, entries: agg.size };
}

// Settle pending events (one client, or all when clientId is null).
// Idempotent: settled flag is re-checked inside the applying transaction,
// so running recovery twice pays once.
export function settlePending(db, tiers, clientId = null, nameOverride = null) {
  const head = clientId
    ? db.queryAll("fish", "settle_pending_client",
        "SELECT event_id FROM fish_settle_events WHERE settled = 0 AND client_id = ? LIMIT 1",
        clientId)
    : db.queryAll("fish", "settle_pending_all",
        "SELECT DISTINCT client_id FROM fish_settle_events WHERE settled = 0 LIMIT 200");
  const clientIds = clientId
    ? (head.length ? [clientId] : [])
    : head.map((r) => r.client_id);
  let events = 0;
  const settledClients = [];
  for (const cid of clientIds) {
    let clientEvents = 0;
    // Chunked: <=80 events per transaction (IN placeholders and statement
    // count stay bounded); each chunk marks settled atomically with applying.
    for (;;) {
      const n = db.transaction("fish", "settle_flush", () => {
        const rows = db.queryAll("fish", "settle_load",
          "SELECT event_id, name, payload FROM fish_settle_events " +
          "WHERE settled = 0 AND client_id = ? ORDER BY created, event_id LIMIT 80", cid);
        if (!rows.length) return 0;
        const payloads = rows.map((r) => JSON.parse(r.payload));
        const name = nameOverride || payloads[payloads.length - 1].name || rows[rows.length - 1].name;
        applySettlePayloads(db, tiers, cid, name, payloads);
        const ids = rows.map((r) => r.event_id);
        db.execute("fish", "settle_mark",
          "UPDATE fish_settle_events SET settled = 1, settled_at = ? WHERE settled = 0 AND event_id IN (" +
          ids.map(() => "?").join(",") + ")", Date.now(), ...ids);
        return rows.length;
      });
      clientEvents += n;
      if (n < 80) break;
    }
    if (clientEvents) { events += clientEvents; settledClients.push(cid); }
  }
  return { events, clients: settledClients };
}

export function pendingSettleCount(db) {
  const r = db.queryOne("fish", "settle_pending_count",
    "SELECT COUNT(*) AS n FROM fish_settle_events WHERE settled = 0");
  return r ? r.n : 0;
}
