// Service-interface batch 7: points board / shop state / member status
// read paths extracted verbatim from src/index.js. Behavior frozen: same
// SQL labels/order/limits, points-board shared cache TTL by quota level,
// pending (unflushed) fish-batch points merged in memory only for the
// requester, shared rows carry uid never raw clientId, personal fields
// keyed by clientId. Asset writes (shop_buy/equip, checkin, member_order,
// claim) stay in the room with original transaction boundaries.
// One pre-existing write stays on the shop_state read path: first-open
// cosmetics row insert (unchanged, disclosed in review package).
import { uidOf } from "../core/identity.js";

export function memberRowRead(db, clientId) {
  if (!clientId) return null;
  return db.queryOne("presence", "member_row",
    "SELECT name, level, until FROM members WHERE client_id = ?", clientId);
}
export function memberStatusRead(db, clientId) {
  const row = memberRowRead(db, clientId);
  const active = !!(row && row.until > Date.now());
  return {
    member: active ? Math.min(3, Math.max(1, row.level || 1)) : 0,
    memberUntil: active ? row.until : null,
  };
}

// deps: metrics, quotaLevel, pointsRow, beijingDay. state: room-owned
// _pointsBoardCache/_fishBatch (mutated in place; checkin clears cache).
export function pointsBoardPayload(db, deps, state, att) {
  let rows;
  const pointsTtl = deps.quotaLevel() >= 2 ? 120000 : deps.quotaLevel() >= 1 ? 60000 : 30000;
  if (state._pointsBoardCache && Date.now() - state._pointsBoardCache.ts < pointsTtl) {
    deps.metrics.cacheHit("points", "board_cache", true);
    rows = state._pointsBoardCache.rows;
  } else {
    deps.metrics.cacheHit("points", "board_cache", false);
    rows = db.queryAll("points", "board",
      "SELECT client_id, name, points, streak FROM points ORDER BY points DESC LIMIT 20")
      .map((r) => ({ name: r.name, uid: uidOf(r.client_id), points: r.points, streak: r.streak }));
    state._pointsBoardCache = { ts: Date.now(), rows };
  }
  const me = deps.pointsRow(att.clientId);
  const batchPts = att.clientId && state._fishBatch && state._fishBatch.get(att.clientId);
  return { type: "points_board", rows,
    me: me || batchPts ? { points: (me ? me.points : 0) + (batchPts ? batchPts.pointsDelta : 0),
      streak: me ? me.streak : 0, checkedToday: !!me && me.last_day === deps.beijingDay() } : null };
}

// Returns null for guests (room sends nothing, as before). Pending batch
// points shown but never flushed/spent here.
export function shopStatePayload(db, deps, state, att) {
  if (!att.clientId) return null;
  let row = db.queryOne("presence", "select_cosmetics", "SELECT color, frame, owned FROM cosmetics WHERE client_id = ?", att.clientId);
  if (!row) {
    db.execute("presence", "insert_cosmetics", "INSERT INTO cosmetics (client_id, name) VALUES (?, ?)", att.clientId, att.name);
    row = { color: null, frame: null, owned: "[]" };
  }
  const owned = JSON.parse(row.owned || "[]");
  const prow = deps.pointsRow(att.clientId);
  const points = (prow ? prow.points : 0) + (state._fishBatch?.get(att.clientId)?.pointsDelta || 0);
  return { type: "shop_state", points, owned, color: row.color, frame: row.frame };
}
