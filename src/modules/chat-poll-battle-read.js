// Service-interface batch 4: poll + battle read-only queries extracted
// verbatim from src/index.js. Behavior frozen: same SQL labels/order/
// limits, same payload fields, same ended-poll cache semantics. Writes
// stay in the room: poll_create/poll_vote (insert + broadcast + poll_mine),
// battle invite/respond/finish/talk/close/cheer and settlement. No schema
// or SQL change; personal myChoice is only ever read for the requesting
// clientId and never cached into the shared ended-poll snapshot.
import { uidOf } from "../core/identity.js";

// Batch poll snapshots: query count is constant (polls IN + votes GROUP BY
// [+ my votes IN]) regardless of how many polls a history page contains.
// Ended polls are cached (final counts) with bounded size; the cache only
// serves anonymous (clientId=null) reads so myChoice never leaks across
// identities.
export function pollSnapshots(db, metrics, cache, capMap, pollIds, clientId) {
  const out = new Map();
  const ids = [...new Set(pollIds.filter(Boolean).map(Number))];
  if (!ids.length) return out;
  const need = [];
  for (const id of ids) {
    const cached = cache.get(id);
    if (cached && !clientId) { out.set(id, cached); metrics.cacheHit("poll", "ended_snapshot", true); }
    else need.push(id);
  }
  if (need.length) {
    metrics.cacheHit("poll", "ended_snapshot", false);
    const ph = need.map(() => "?").join(",");
    const rows = db.queryAll("poll", "snapshot_batch_polls",
      "SELECT id, creator, creator_client_id, question, options, created, ends FROM polls WHERE id IN (" + ph + ")", ...need);
    const countsBy = new Map();
    for (const v of db.queryAll("poll", "snapshot_batch_votes",
      "SELECT poll_id, choice, COUNT(*) AS n FROM poll_votes WHERE poll_id IN (" + ph + ") GROUP BY poll_id, choice", ...need)) {
      if (!countsBy.has(v.poll_id)) countsBy.set(v.poll_id, {});
      countsBy.get(v.poll_id)[v.choice] = v.n;
    }
    const mineBy = new Map();
    if (clientId) {
      for (const v of db.queryAll("poll", "snapshot_batch_mine",
        "SELECT poll_id, choice FROM poll_votes WHERE client_id = ? AND poll_id IN (" + ph + ")",
        clientId, ...need)) mineBy.set(v.poll_id, v.choice);
    }
    for (const r of rows) {
      const options = JSON.parse(r.options);
      const raw = countsBy.get(r.id) || {};
      const counts = options.map((_, i) => raw[i] || 0);
      const snap = { id: r.id, creator: r.creator, creatorUid: uidOf(r.creator_client_id), question: r.question, options, counts,
        total: counts.reduce((a, b) => a + b, 0), created: r.created, ends: r.ends,
        myChoice: mineBy.has(r.id) ? mineBy.get(r.id) : null };
      out.set(r.id, snap);
      if (r.ends < Date.now() && !clientId) {
        cache.set(r.id, snap);
        capMap(cache, 100);
      }
    }
  }
  return out;
}

export function pollSnapshot(db, metrics, cache, capMap, pollId, clientId) {
  return pollSnapshots(db, metrics, cache, capMap, [pollId], clientId).get(Number(pollId)) || null;
}

// Battle history list: OFFSET capped at 300 (deep paging row-read ~offset;
// capped single request is bounded, frontend stops at done). Page size 15,
// newest first; malformed rows are dropped, never surfaced.
export function battleList(db, offsetRaw) {
  const offset = Math.min(300, Math.max(0, Math.floor(Number(offsetRaw) || 0)));
  const rows = db.queryAll("battle", "select_battles", "SELECT id, data, ts FROM battles ORDER BY id DESC LIMIT 15 OFFSET ?", offset)
    .map((r) => { try { const b = JSON.parse(r.data);
      return { id: r.id, a: b.a?.name || "?", aUid: b.fromUid || null, b: b.b?.name || "?", bUid: b.toUid || null, winner: b.winner || "?", winnerUid: b.winnerUid || null, ts: r.ts };
    } catch { return null; } }).filter(Boolean);
  return { rows, offset, done: rows.length < 15 };
}

// Battle replay by id: returns the stored battle with replay markers, or
// null when missing (room sends the frozen error text). startedAt is
// caller-supplied so tests can pin it; protocol value is Date.now()+600.
export function battleReplay(db, battleId, startedAt) {
  const row = db.queryOne("battle", "select_battles", "SELECT data FROM battles WHERE id = ?", Number(battleId) || 0);
  if (!row) return null;
  const b = JSON.parse(row.data);
  b.startedAt = startedAt;
  b.replay = true;
  return b;
}
