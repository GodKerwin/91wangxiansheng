// v267 batched aggregate backfill (fish_board_agg / fish_collection /
// profile_stats) with persisted progress.
//
// - Production already has agg_v1: we only write agg_v2=done, never rescan.
// - Fresh/legacy DB without agg_v1: scan fish_catches then battles by
//   primary-key batches. Each batch's increments and the progress marker
//   commit in the same transaction, so a crash mid-backfill resumes from
//   the last committed id without double counting.
// - Callers run this to completion before serving traffic (constructor /
//   first request), so live catches cannot interleave with the scan.
import { weekStartBeijing } from "./settle.js";

function metaGet(db, key) {
  const r = db.queryOne("schema", "meta_get",
    "SELECT value FROM schema_meta WHERE key = ?", key);
  return r ? r.value : null;
}
function metaSet(db, key, value) {
  db.execute("schema", "meta_set",
    "INSERT OR REPLACE INTO schema_meta (key, value) VALUES (?, ?)", key, String(value));
}

export function runAggBackfill(db, tiers, opts = {}) {
  const batchSize = opts.batchSize || 500;
  const maxBatches = opts.maxBatches == null ? Infinity : opts.maxBatches;
  if (metaGet(db, "agg_v2") === "done") return { done: true, batches: 0, source: "agg_v2" };
  const progressRaw = metaGet(db, "agg_progress");
  if (!progressRaw && metaGet(db, "agg_v1")) {
    // Already backfilled by the legacy one-shot path: mark and move on.
    metaSet(db, "agg_v2", "done");
    return { done: true, batches: 0, source: "agg_v1-compat" };
  }
  let progress = progressRaw ? JSON.parse(progressRaw) : { phase: "catches", lastId: 0 };
  const wk = weekStartBeijing(Date.now());
  const legendR = tiers.length - 1;
  const scoreCase = "CASE rarity " +
    tiers.map((t) => "WHEN " + t.rarity + " THEN " + t.pts).join(" ") + " ELSE 0 END";
  let batches = 0;

  while (batches < maxBatches) {
    if (progress.phase === "catches") {
      const ids = db.queryAll("schema", "backfill_catch_ids",
        "SELECT id FROM fish_catches WHERE id > ? ORDER BY id LIMIT ?",
        progress.lastId, batchSize);
      if (!ids.length) {
        progress = { phase: "battles", lastId: 0 };
        metaSet(db, "agg_progress", JSON.stringify(progress));
        continue;
      }
      const hi = ids[ids.length - 1].id;
      const lo = progress.lastId;
      db.transaction("schema", "backfill_catch_batch", () => {
        db.execute("schema", "backfill_agg",
          "INSERT INTO fish_board_agg (client_id, name, total, legend, trait, heavy, heavy_fish, week_count, week_start, score, best) " +
          "SELECT client_id, MAX(name), COUNT(*), SUM(rarity = " + legendR + "), " +
          "SUM(fish LIKE '异色%' OR fish LIKE '发光%' OR fish LIKE '棱彩%' OR fish LIKE '闪光%'), " +
          "MAX(weight), fish, SUM(ts >= ?), ?, SUM(" + scoreCase + "), MAX(rarity) " +
          "FROM fish_catches WHERE id > ? AND id <= ? GROUP BY client_id " +
          "ON CONFLICT(client_id) DO UPDATE SET name = excluded.name, total = total + excluded.total, " +
          "legend = legend + excluded.legend, trait = trait + excluded.trait, " +
          "heavy_fish = CASE WHEN excluded.heavy > heavy THEN excluded.heavy_fish ELSE heavy_fish END, " +
          "heavy = MAX(heavy, excluded.heavy), " +
          "week_count = CASE WHEN week_start < excluded.week_start THEN excluded.week_count ELSE week_count + excluded.week_count END, " +
          "week_start = excluded.week_start, score = score + excluded.score, best = MAX(best, excluded.best)",
          wk, wk, lo, hi);
        db.execute("schema", "backfill_collection",
          "INSERT INTO fish_collection (client_id, fish, rarity, n) " +
          "SELECT client_id, fish, rarity, COUNT(*) FROM fish_catches WHERE id > ? AND id <= ? " +
          "GROUP BY client_id, fish, rarity " +
          "ON CONFLICT(client_id, fish, rarity) DO UPDATE SET n = n + excluded.n",
          lo, hi);
        metaSet(db, "agg_progress", JSON.stringify({ phase: "catches", lastId: hi }));
      });
      progress = { phase: "catches", lastId: hi };
      batches += 1;
    } else if (progress.phase === "battles") {
      const rows = db.queryAll("schema", "backfill_battle_rows",
        "SELECT id, data FROM battles WHERE id > ? ORDER BY id LIMIT ?",
        progress.lastId, Math.min(batchSize, 200));
      if (!rows.length) {
        db.transaction("schema", "backfill_done", () => {
          metaSet(db, "agg_v1", "1");
          metaSet(db, "agg_v2", "done");
          db.execute("schema", "backfill_progress_clear",
            "DELETE FROM schema_meta WHERE key = 'agg_progress'");
        });
        return { done: true, batches, source: "batched" };
      }
      const hi = rows[rows.length - 1].id;
      const stats = {};
      for (const r of rows) {
        try {
          const b = JSON.parse(r.data);
          if (!b.winner) continue;
          (stats[b.winner] = stats[b.winner] || { w: 0, l: 0 }).w++;
          const loser = b.from === b.winner ? b.to : b.from;
          if (loser && loser !== b.winner) (stats[loser] = stats[loser] || { w: 0, l: 0 }).l++;
        } catch (e) {}
      }
      db.transaction("schema", "backfill_battle_batch", () => {
        for (const [name, v] of Object.entries(stats)) {
          db.execute("schema", "backfill_profile_stats",
            "INSERT INTO profile_stats (name, wins, losses) VALUES (?, ?, ?) " +
            "ON CONFLICT(name) DO UPDATE SET wins = wins + excluded.wins, losses = losses + excluded.losses",
            name, v.w, v.l);
        }
        metaSet(db, "agg_progress", JSON.stringify({ phase: "battles", lastId: hi }));
      });
      progress = { phase: "battles", lastId: hi };
      batches += 1;
    } else {
      break;
    }
  }
  return { done: false, batches, progress };
}
