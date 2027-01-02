// Service-interface batch 2: profile read-only handler extracted verbatim
// from src/index.js. Behavior frozen: rate limit first, resolveTarget
// identity (uid authoritative, unknown UID never falls back to a name),
// profile/song caches, quota-level TTLs, legacy read fallbacks, payload
// fields. ctx injects room primitives; ctx.state holds the room caches
// so invalidation elsewhere (rename/set_*) keeps working on same Maps.
import { songHistory } from "./chat-music.js";
export function handleProfile(ctx, att, msg) {
  if (!ctx.rateOk("profileAt", 30, 60000)) return;
  // v280 资料目标按 uid 定位 clientId，昵称仅展示；旧客户端按昵称兜底。
  const tgt = ctx.resolveTarget(msg);
  if (!tgt || !tgt.name) return;
  const target = tgt.name;
  const nowP = Date.now();
  if (!ctx.state._profileCache) ctx.state._profileCache = new Map();
  if (!ctx.state._profileRate) ctx.state._profileRate = new Map();
  const cacheKey = tgt.uid || ("name:" + target);
  const rateKey = (att.clientId || att.name) + "|" + cacheKey;
  const lastAsk = ctx.state._profileRate.get(rateKey) || 0;
  const cachedP = ctx.state._profileCache.get(cacheKey);
  const online = tgt.online;
  const profileMs = ctx.quotaLevel() >= 2 ? 30000 : 10000; // L2 expensive-query limit
  if (cachedP && nowP - cachedP.ts < profileMs) {
    ctx.metrics.cacheHit("profile", "profile_cache", true);
    ctx.send({ ...cachedP.payload, online,
      cached: true, retryAfterMs: Math.max(0, profileMs - (nowP - lastAsk)) });
    return;
  }
  if (nowP - lastAsk < profileMs && cachedP) {
    ctx.send({ ...cachedP.payload, online,
      cached: true, retryAfterMs: profileMs - (nowP - lastAsk) });
    return;
  }
  ctx.metrics.cacheHit("profile", "profile_cache", false);
  ctx.state._profileRate.set(rateKey, nowP);
  ctx.capMap(ctx.state._profileRate, 500);
  // 消息统计：client_id 为准 + 历史 NULL 行按昵称兜底合并（idx_messages_client/name 双索引）
  let agg = { n: 0, imgs: 0, first_ts: null, last_ts: null };
  const mergeAgg = (r) => {
    if (!r) return;
    agg.n += r.n || 0; agg.imgs += r.imgs || 0;
    if (r.first_ts && (!agg.first_ts || r.first_ts < agg.first_ts)) agg.first_ts = r.first_ts;
    if (r.last_ts && (!agg.last_ts || r.last_ts > agg.last_ts)) agg.last_ts = r.last_ts;
  };
  if (tgt.clientId) mergeAgg(ctx.db.queryOne("profile", "msg_agg_client",
    "SELECT COUNT(*) AS n, SUM(kind = 'image') AS imgs, MIN(ts) AS first_ts, MAX(ts) AS last_ts FROM messages WHERE client_id = ?",
    tgt.clientId));
  const legacyAgg = ctx.db.queryOne("profile", "msg_agg_legacy",
    "SELECT COUNT(*) AS n, SUM(kind = 'image') AS imgs, MIN(ts) AS first_ts, MAX(ts) AS last_ts FROM messages WHERE name = ? AND client_id IS NULL",
    target);
  ctx.legacyObs.count("messages", "read_fallback", legacyAgg ? legacyAgg.n || 0 : 0);
  mergeAgg(legacyAgg);
  if (!ctx.state._songCache) ctx.state._songCache = new Map();
  const sc = ctx.state._songCache.get(cacheKey);
  const songTtl = ctx.quotaLevel() >= 1 ? 120000 : 60000;
  let songs;
  if (sc && nowP - sc.ts < songTtl) songs = sc.songs;
  else {
    songs = songHistory(ctx.db, ctx.legacyObs, { clientId: tgt.clientId, name: target, limit: 5 });
    ctx.state._songCache.set(cacheKey, { ts: nowP, songs });
  }
  const ps = tgt.clientId ? ctx.db.queryOne("profile", "battle_stats_client",
    "SELECT wins, losses FROM profile_stats_by_client WHERE client_id = ?", tgt.clientId) : null;
  const psLegacy = !ps ? ctx.db.queryOne("profile", "battle_stats",
    "SELECT wins, losses FROM profile_stats WHERE name = ?", target) : null;
  if (!ps) ctx.legacyObs.count("profile_stats", "read_fallback", psLegacy ? 1 : 0);
  // sig/avatar：users 优先，NULL（未迁移重名）旧表兜底；presence 缓存热时零查询
  const pres = tgt.clientId && ctx.state._presenceByClient ? ctx.state._presenceByClient.get(tgt.clientId) : null;
  const urow = tgt.clientId && !pres ? ctx.userRow(tgt.clientId) : null;
  let sig = pres ? (pres.sig || "") : (urow && urow.sig != null ? urow.sig : null);
  if (sig == null) {
    const sigRow = ctx.db.queryOne("profile", "sig", "SELECT sig FROM signatures WHERE name = ?", target);
    ctx.legacyObs.count("signatures", "read_fallback", sigRow ? 1 : 0);
    sig = (sigRow || {}).sig || "";
  }
  let avatarId = pres ? (pres.avatarId || null)
    : (urow && urow.avatar_image_id != null ? (urow.avatar_image_id || null) : undefined);
  if (avatarId === undefined) {
    const avRow = ctx.db.queryOne("profile", "avatar", "SELECT image_id FROM avatars WHERE name = ?", target);
    ctx.legacyObs.count("avatars", "read_fallback", avRow ? 1 : 0);
    avatarId = (avRow || {}).image_id || null;
  }
  const memRow = tgt.clientId ? ctx.memberRow(tgt.clientId) : null;
  const mem = memRow ? { u: memRow.until, l: memRow.until > nowP ? memRow.level : 0 } : {};
  const ptsRow = tgt.clientId ? ctx.pointsRow(tgt.clientId) : null;
  const pts = tgt.clientId ? { p: (ptsRow?.points || 0) + (ctx.state._fishBatch?.get(tgt.clientId)?.pointsDelta || 0), s: ptsRow?.streak || 0 }
    : {};
  const payload = {
    type: "profile", name: target, uid: tgt.uid,
    msgCount: agg.n || 0, imageCount: agg.imgs || 0,
    firstSeen: agg.first_ts || null, lastSeen: agg.last_ts || null,
    online, songs, sig, avatarId,
    wins: (ps || psLegacy) ? (ps || psLegacy).wins : 0,
    losses: (ps || psLegacy) ? (ps || psLegacy).losses : 0,
    memberUntil: mem.u || null, memberLevel: mem.l || 0,
    points: pts.p || 0, streak: pts.s || 0,
  };
  ctx.state._profileCache.set(cacheKey, { ts: nowP, payload });
  ctx.capMap(ctx.state._profileCache, 200);
  ctx.send(payload);
  return;
}
