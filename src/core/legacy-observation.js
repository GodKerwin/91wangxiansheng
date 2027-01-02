// Legacy dual-track observation (2027-01-01, ChatGPT-reviewed batch).
//
// Purpose: evidence for逐表停双写 decisions. Counts ONLY, per table/path:
//   calls = times the legacy path executed
//   hits  = times/rows it actually returned or affected legacy data
// Never records nickname, clientId, uid, or content. Whitelisted table and
// path names only, so counters cannot leak user data or grow unboundedly.
//
// Cost design (zero incremental row-write):
// - In-memory Map only. No table, no storage.put, no alarm, no flush.
// - Read out through the existing admin metrics report (no new endpoint
//   traffic pattern, no broadcast).
// - Trade-off: counters are instance-local and lost on DO hibernation /
//   recycle. That is accepted for this batch: ChatGPT constraint forbids a
//   new periodic persistence write, and sampling windows are read by an
//   admin while the instance is warm. A future batch may piggyback a
//   compact snapshot onto an existing checkpoint ONLY after separate
//   review (it would add row-writes and a schema decision).
// - Switch: env LEGACY_OBSERVATION="0" disables at deploy time; admin
//   message legacy_observation toggles at runtime (memory only, resets to
//   env default on recycle). Disabled = count() is a no-op branch.
// - Recording must never throw into business code (same invariant as
//   SqlMetrics). Observation never changes read/write/permission behavior.

export const LEGACY_TABLES = [
  "avatars", "signatures", "poke_texts",
  "profile_stats", "mutes", "bot_strikes", "reactions",
  // Historical NULL-client_id fallback (not dual-write tables):
  "messages", "song_log",
];

// Path taxonomy (fixed strings, no user input):
//   read_fallback   legacy read executed because canonical was absent/NULL
//   read_dual       legacy read always executed alongside canonical (双读)
//   write_dual      legacy write mirroring a canonical write (双写)
//   write_guest     legacy write because no verified clientId (访客路径)
//   delete_dual     legacy delete mirroring canonical delete/clear
//   delete_guest    guest toggling own legacy reaction off (not cleanup)
//   delete_cleanup  legacy delete from retention/admin cleanup
//   import_read     one-time import/migration read from legacy table
export const LEGACY_PATHS = [
  "read_fallback", "read_dual", "write_dual", "write_guest",
  "delete_dual", "delete_guest", "delete_cleanup", "import_read",
];

const TABLE_SET = new Set(LEGACY_TABLES);
const PATH_SET = new Set(LEGACY_PATHS);

export class LegacyObservation {
  constructor(enabled = true, now = Date.now()) {
    this.enabled = enabled !== false;
    this.since = now; // start of current evidence window
    this.enabledSince = this.enabled ? now : null;
    this.enabledMs = 0; // completed enabled spans within this window
    this.gapMs = 0; // disabled span before this window opened (last gap)
    this.disabledAt = this.enabled ? null : now;
    this.counters = new Map(); // "table/path" -> {table, path, calls, hits}
  }

  // Window semantics (ChatGPT CHANGES REQUESTED fix): off->on opens a NEW
  // evidence window (counters reset, since=now, prior disabled gap recorded
  // in gapMs) so counts never silently span a disabled period. Repeating
  // the same state is a no-op and never resets. on->off freezes enabledMs.
  setEnabled(on, now = Date.now()) {
    const next = !!on;
    if (next === this.enabled) return this.enabled;
    if (next) {
      this.gapMs = this.disabledAt == null ? 0 : Math.max(0, now - this.disabledAt);
      this.counters.clear();
      this.since = now;
      this.enabledMs = 0;
      this.enabledSince = now;
      this.disabledAt = null;
    } else {
      if (this.enabledSince != null)
        this.enabledMs += Math.max(0, now - this.enabledSince);
      this.enabledSince = null;
      this.disabledAt = now;
    }
    this.enabled = next;
    return this.enabled;
  }

  // hits defaults to 0 (executed, nothing found/affected). Callers pass the
  // number of legacy rows returned/affected when known; unknown-affected
  // deletes pass hits=null to record calls without claiming row counts.
  count(table, path, hits = 0, calls = 1) {
    if (!this.enabled) return;
    try {
      if (!TABLE_SET.has(table) || !PATH_SET.has(path)) return;
      const c = Math.max(0, Math.floor(Number(calls) || 0));
      if (!c) return;
      const key = table + "/" + path;
      let s = this.counters.get(key);
      if (!s) {
        s = { table, path, calls: 0, hits: 0, hitsUnknown: 0 };
        this.counters.set(key, s);
      }
      s.calls += c;
      if (hits === null) s.hitsUnknown += c;
      else s.hits += Math.max(0, Math.floor(Number(hits) || 0));
    } catch (e) { /* observation must not affect business */ }
  }

  report(now = Date.now()) {
    const rows = [...this.counters.values()]
      .sort((a, b) => a.table.localeCompare(b.table) || a.path.localeCompare(b.path))
      .map((s) => ({ ...s }));
    const byTable = {};
    for (const t of LEGACY_TABLES) byTable[t] = { calls: 0, hits: 0, hitsUnknown: 0 };
    for (const r of rows) {
      byTable[r.table].calls += r.calls;
      byTable[r.table].hits += r.hits;
      byTable[r.table].hitsUnknown += r.hitsUnknown;
    }
    const liveMs = this.enabled && this.enabledSince != null
      ? Math.max(0, now - this.enabledSince) : 0;
    return {
      enabled: this.enabled,
      since: this.since,
      windowMs: Math.max(0, now - this.since),
      enabledMs: this.enabledMs + liveMs,
      gapMs: this.gapMs,
      byTable,
      rows,
      note: "instance-local counts only (no nickname/clientId/content); " +
        "lost on DO recycle; zero incremental row-write; " +
        "off->on resets window (gapMs = preceding disabled span); " +
        "counts are statement-execution caliber inside transactions, " +
        "not committed-row proof; unknown/no-traffic/interrupted sampling " +
        "must not be read as zero hits; " +
        "hitsUnknown = executions whose affected legacy rows are not counted",
    };
  }
}
