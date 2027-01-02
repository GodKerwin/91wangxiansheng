// Server-owned eligibility. Browser timestamps may shorten, never extend,
// the interval. No timer, no per-cast schema write.
export const AUTO_CAST_MS = 30000;
export const MAX_CATCHUP_CASTS = 480;
// 12h candidate is selectable server-side; default remains previous 4h until QA/release.
export function offlineCastLimit(hours) {
  const n = Number(hours);
  return Number.isFinite(n) && n >= 4 && n <= 12 ? Math.floor(n * 3600000 / AUTO_CAST_MS) : MAX_CATCHUP_CASTS;
}
export function catchupWindow(gear, requestedSince, now, limit = MAX_CATCHUP_CASTS) {
  limit = Math.max(0, Math.min(1440, Math.floor(limit)));
  // Existing credited fish are retained; new users cannot manufacture the
  // first catch by claiming an interval.
  if (!gear || !(gear.total > 0) || !(gear.auto_since > 0) || !(gear.last_cast > 0))
    return { eligible: false, since: now, casts: 0 };
  const requested = Number(requestedSince);
  const since = Math.max(
    Number.isFinite(requested) && requested > 0 ? Math.min(now, requested) : now,
    gear.auto_since, gear.last_cast, gear.last_catchup || 0,
    now - limit * AUTO_CAST_MS);
  const casts = Math.max(0, Math.min(limit, Math.floor((now - since) / AUTO_CAST_MS)));
  return { eligible: true, since, casts: casts < 2 ? 0 : casts };
}

export function autoState(db, clientId) {
  if (!clientId) return { enabled: false, enabledAt: 0, lastActivity: 0 };
  const row = db.queryOne("fish", "auto_state",
    "SELECT auto_since, last_cast, last_catchup FROM fishers WHERE client_id = ?", clientId);
  const pending = db.queryOne("fish", "pending_status",
    "SELECT casts FROM fish_offline_pending WHERE client_id = ?", clientId);
  return { pending: pending?.casts || 0, enabled: !!(row && row.auto_since > 0), enabledAt: row?.auto_since || 0,
    lastActivity: Math.max(row?.auto_since || 0, row?.last_cast || 0, row?.last_catchup || 0) };
}

export function setAutoState(db, clientId, name, enabled, now) {
  // Idempotent repeated enabling must not reset an existing legitimate window.
  if (enabled) db.execute("fish", "auto_enable",
    "INSERT INTO fishers (client_id, name, auto_since) VALUES (?, ?, ?) ON CONFLICT(client_id) DO UPDATE SET auto_since = excluded.auto_since WHERE COALESCE(fishers.auto_since, 0) = 0",
    clientId, name, now);
  else db.execute("fish", "auto_disable",
    "UPDATE fishers SET auto_since = 0 WHERE client_id = ? AND auto_since > 0", clientId);
  return autoState(db, clientId);
}

// Separate additive migration: do not rerun legacy DDL/backfills for a
// v282 database. SQLite metadata and column update share one transaction.
export function migrateFishAuto(db) {
  db.transaction("schema", "fish_auto_migration", () => {
    const cols = db.queryAll("schema", "fish_auto_columns", "PRAGMA table_info(fishers)");
    if (!cols.some(c => c.name === "auto_since"))
      db.execute("schema", "fish_auto_column", "ALTER TABLE fishers ADD COLUMN auto_since INTEGER NOT NULL DEFAULT 0");
    db.execute("schema", "fish_offline_pending",
      "CREATE TABLE IF NOT EXISTS fish_offline_pending (client_id TEXT PRIMARY KEY, event_id TEXT NOT NULL, created INTEGER NOT NULL, casts INTEGER NOT NULL, payload TEXT NOT NULL)");
    db.execute("schema", "fish_auto_version", "INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('version', '20270111')");
  });
}

// Schema 20270117: pending frozen by a pre-fix build did not advance the
// legacy cursor, so a v282 rollback would re-grant its interval. Advance
// last_catchup to each existing pending claim time (monotonic, only rows
// behind their claim; one statement, PK-correlated, no new index).
// A pending already re-granted by old code before this migration ran
// (last_catchup already past claim) is indistinguishable from legitimate
// post-claim catchup and is NOT clawed back automatically.
export function migrateOfflineCursor(db) {
  db.transaction("schema", "offline_cursor_migration", () => {
    const cols = db.queryAll("schema", "offline_cursor_columns", "PRAGMA table_info(fishers)");
    if (!cols.some(c => c.name === "last_catchup"))
      db.execute("schema", "offline_cursor_column", "ALTER TABLE fishers ADD COLUMN last_catchup INTEGER DEFAULT 0");
    db.execute("schema", "fish_offline_pending",
      "CREATE TABLE IF NOT EXISTS fish_offline_pending (client_id TEXT PRIMARY KEY, event_id TEXT NOT NULL, created INTEGER NOT NULL, casts INTEGER NOT NULL, payload TEXT NOT NULL)");
    db.execute("schema", "offline_cursor_backfill",
      "UPDATE fishers SET last_catchup = (SELECT created FROM fish_offline_pending p WHERE p.client_id = fishers.client_id) " +
      "WHERE EXISTS (SELECT 1 FROM fish_offline_pending p WHERE p.client_id = fishers.client_id " +
      "AND COALESCE(fishers.last_catchup,0) < p.created)");
    db.execute("schema", "offline_cursor_version",
      "INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('version', '20270117')");
  });
}
