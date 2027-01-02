// v268 quota degrade ladder (AGENTS.md section 4).
//
// Daily usage = persisted base (quota_daily, UTC day) + in-memory pending
// observed from every Db statement cursor (rowsRead/rowsWritten). The
// platform limits are 5,000,000 rows read / 100,000 rows written per UTC
// day (reset 00:00 UTC = 08:00 Beijing). Level is driven by the higher of
// the read/write ratios: 0 <50%, 1 >=50%, 2 >=70%, 3 >=80%, 4 >=90%.
//
// At event exit, persist every observed write-bearing event, plus large/aged
// read-only batches. No per-statement SQL or keepalive. Small read-only tails
// can still be lost on recycle; Cloudflare's account analytics remains the
// source of truth for platform totals. Checkpoint overhead is conservatively
// reserved (row + indexes) IN the persisted value, not left as a new tail.
// This is an unreleased P0 candidate; pressure test on workerd before release.
//
// Recovery is stepwise: when the target level drops, the applied level
// steps down one rung per stepDownMs cooldown (default 60s), so caches
// and paused features do not all reopen in the same instant. Rising is
// immediate (protection first).
//
// Admin control (persisted in quota_config, survives restart):
//   simulate: null | 0..100  drill ratio; effective ratio is
//             max(real, simulate) so a drill can never mask real usage.
//   enabled:  master switch for the ladder.
//   flags:    { degradeEnabled, boardSharedCache } grey-release switches,
//             both default on. boardSharedCache off = old per-request
//             public-board rebuild path (rollback switch).
//   stepDownMs: recovery cooldown per rung (1000..600000, default 60000).

export const READ_LIMIT = 5000000;
export const WRITE_LIMIT = 100000;
export const FLUSH_READ_ROWS = 5000;
export const FLUSH_WRITE_ROWS = 200;
export const FLUSH_INTERVAL_MS = 60000;
// Current quota_daily has a TEXT primary key + updated_at index. Charge
// up to 3 row writes and 4 reads per checkpoint conservatively before SQL;
// if a measured cursor exceeds that allowance, retain the positive residual.
export const CHECKPOINT_WRITE_RESERVE = 3;
export const CHECKPOINT_HOT_WRITE_RESERVE = 1;
// updated_at is an audit timestamp, not a cursor or scheduling field.
// Refresh it coarsely so hot checkpoints do not touch its unused index.
export const CHECKPOINT_STAMP_INTERVAL_MS = 600000;
export const CHECKPOINT_READ_RESERVE = 4;
export const DEFAULT_FLAGS = { degradeEnabled: true, boardSharedCache: true };
const KNOWN_FLAGS = Object.keys(DEFAULT_FLAGS);

export function utcDay(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}
export function levelForRatio(ratio) {
  if (ratio >= 0.9) return 4;
  if (ratio >= 0.8) return 3;
  if (ratio >= 0.7) return 2;
  if (ratio >= 0.5) return 1;
  return 0;
}

export class QuotaGovernor {
  constructor(db, now = Date.now()) {
    this.db = db;
    this.day = utcDay(now);
    this.loaded = false;
    this.baseRead = 0;      // persisted rows read for this.day
    this.baseWrite = 0;     // persisted rows written for this.day
    this.pendingRead = 0;   // observed since last flush (not persisted)
    this.pendingWrite = 0;
    this.lastFlushAt = now;
    this.level = 0;         // applied level (stepwise on the way down)
    this.levelChangedAt = now;
    this.enabled = true;
    this.simulate = null;   // null | 0..100
    this.flags = { ...DEFAULT_FLAGS };
    this.stepDownMs = 60000;
    this._flushing = false;
    this._oldDayFlush = new Map();  // final totals awaiting persistence, by UTC day
    this.checkpointFailed = false;
    this.checkpoints = 0;
    this.hasDailyRow = false;
    this.dailyStamp = 0;
  }

  // Load persisted base + config once per DO instance. Pending observed
  // before load (schema DDL in the constructor) is kept and added on top.
  load(now = Date.now()) {
    if (this.loaded) return;
    try {
      const row = this.db.queryOne("quota", "daily_load",
        "SELECT rows_read, rows_written, updated_at FROM quota_daily WHERE day = ?", this.day);
      this.hasDailyRow = !!row;
      this.dailyStamp = row?.updated_at || 0;
      if (row) { this.baseRead = row.rows_read || 0; this.baseWrite = row.rows_written || 0; }
      for (const r of this.db.queryAll("quota", "config_load",
        "SELECT key, value FROM quota_config")) {
        if (r.key === "simulate") this.simulate = r.value === "" ? null : Number(r.value);
        else if (r.key === "enabled") this.enabled = r.value !== "0";
        else if (r.key === "stepDownMs") this.stepDownMs = clampStepDown(Number(r.value));
        else if (r.key === "flags") {
          try { this.flags = sanitizeFlags(JSON.parse(r.value)); } catch (e) {}
        }
      }
      this.loaded = true;
      this.checkpointFailed = false;
    } catch (e) {
      // Never overwrite an unreadable daily base with zero.
      this.checkpointFailed = true;
      return;
    }
    this.level = this.targetLevel();
    this.levelChangedAt = now;
  }

  // Called from Db for every metered statement. Must never throw and
  // must never run SQL itself (it can fire inside transactionSync).
  observe(rowsRead, rowsWritten, now = Date.now()) {
    try {
      // Keep a synchronous checkpoint attributed to its selected UTC day,
      // even if the wall clock crosses midnight during the SQL cursor.
      if (!this._flushing) this.advanceDay(now);
      this.pendingRead += Math.max(0, Number(rowsRead) || 0);
      this.pendingWrite += Math.max(0, Number(rowsWritten) || 0);
    } catch (e) { /* quota must not affect business */ }
  }

  advanceDay(now = Date.now()) {
    const day = utcDay(now);
    // Asymmetric: an old event/test timestamp cannot roll a live day backwards.
    if (day <= this.day) return false;
    if (this.pendingRead || this.pendingWrite) {
      this._oldDayFlush.set(this.day, { rowsRead: this.baseRead + this.pendingRead,
        rowsWritten: this.baseWrite + this.pendingWrite });
    }
    this.day = day;
    this.baseRead = this.baseWrite = this.pendingRead = this.pendingWrite = 0;
    this.hasDailyRow = false;
    this.dailyStamp = 0;
    this.lastFlushAt = now;
    return true;
  }
  // Hard reserve for a single expensive operation. Advisory estimates, not a
  // platform-exact quota guarantee. Existing level gates are still enforced.
  canAdmit({ rowsRead = 0, rowsWritten = 0 } = {}) {
    if (!this.loaded || this.checkpointFailed) return false;
    if (!this.degradeOn) return true;
    const t = this.totals();
    return t.rowsRead + rowsRead <= READ_LIMIT * 0.8 &&
      t.rowsWritten + rowsWritten <= WRITE_LIMIT * 0.8;
  }

  // L3 can reserve one small durable claim without executing reward writes.
  // Never accept a new reservation at L4 or when accounting is unreliable.
  canReserveOffline() {
    if (!this.loaded || this.checkpointFailed || this.level >= 4) return false;
    const t = this.totals();
    return t.rowsRead + 20 < READ_LIMIT * .9 && t.rowsWritten + 10 < WRITE_LIMIT * .9;
  }

  totals() {
    return { rowsRead: this.baseRead + this.pendingRead,
             rowsWritten: this.baseWrite + this.pendingWrite };
  }
  realRatio() {
    const t = this.totals();
    return Math.max(t.rowsRead / READ_LIMIT, t.rowsWritten / WRITE_LIMIT);
  }
  effectiveRatio() {
    const sim = this.simulate == null ? 0 : this.simulate / 100;
    return Math.max(this.realRatio(), sim);
  }
  get degradeOn() { return this.enabled && this.flags.degradeEnabled; }
  targetLevel() {
    if (!this.degradeOn) return 0;
    return Math.max(levelForRatio(this.effectiveRatio()), this.checkpointFailed ? 3 : 0);
  }
  // Applied level after stepwise recovery. tick() advances recovery;
  // callers use this.level for gating.
  tick(now = Date.now()) {
    this.advanceDay(now);
    const target = this.targetLevel();
    if (target > this.level) {
      this.level = target;
      this.levelChangedAt = now;
      return true;
    }
    if (target < this.level && now - this.levelChangedAt >= this.stepDownMs) {
      this.level -= 1;
      this.levelChangedAt = now;
      return true;
    }
    return false;
  }

  flushDue(now = Date.now()) {
    return this._oldDayFlush.size > 0 ||
      this.pendingRead >= FLUSH_READ_ROWS ||
      this.pendingWrite >= FLUSH_WRITE_ROWS ||
      ((this.pendingRead > 0 || this.pendingWrite > 0) &&
        now - this.lastFlushAt >= FLUSH_INTERVAL_MS);
  }
  // Event-end checkpoint. Do not force writes for zero-cost events, or small
  // read-only events. No new alarm, no extra transaction around business code.
  finishEvent(now = Date.now()) {
    if (!this.loaded) this.load(now);
    return this.maybeFlush(now, this.pendingWrite > 0 || this.checkpointFailed);
  }

  // Record a conservative non-SQL storage charge (e.g. setAlarm/storage.put).
  observeStorageWrite(now = Date.now()) { this.observe(0, 1, now); }

  // Safe-point flush: no-op inside a transaction or while flushing.
  maybeFlush(now = Date.now(), force = false) {
    if (!this.loaded || this._flushing || this.db?.txDepth > 0) return false;
    this.advanceDay(now);
    if (!force && !this.flushDue(now)) return false;
    if (!this._oldDayFlush.size && this.pendingRead === 0 && this.pendingWrite === 0) return false;
    this._flushing = true;
    try {
      // Old-day writes run today and their cursor is observed in today's
      // pending totals. Delete the recovery record only after success.
      for (const [day, old] of this._oldDayFlush) {
        this._upsertDaily(day, old.rowsRead, old.rowsWritten, now);
        this._oldDayFlush.delete(day);
      }
      const pR = this.pendingRead, pW = this.pendingWrite;
      const newBaseRead = this.baseRead + pR + CHECKPOINT_READ_RESERVE;
      const stampDue = !this.hasDailyRow || now - this.dailyStamp >= CHECKPOINT_STAMP_INTERVAL_MS;
      const reserve = stampDue ? CHECKPOINT_WRITE_RESERVE : CHECKPOINT_HOT_WRITE_RESERVE;
      const newBaseWrite = this.baseWrite + pW + reserve;
      if (stampDue) {
        this._upsertDaily(this.day, newBaseRead, newBaseWrite, now);
        this.hasDailyRow = true;
        this.dailyStamp = now;
      } else {
        // Touch only non-indexed totals; verifies that the row still exists.
        const rows = this.db.execute("quota", "daily_flush",
          "UPDATE quota_daily SET rows_read = ?, rows_written = ? WHERE day = ? RETURNING day",
          newBaseRead, newBaseWrite, this.day);
        if (!rows.length) { this.hasDailyRow = false; throw Error("quota daily row missing"); }
      }
      this.baseRead = newBaseRead;
      this.baseWrite = newBaseWrite;
      // onRecord saw the actual checkpoint. Only excess over the reserve
      // remains pending. Otherwise this accounting write never causes its
      // own recursive follow-up checkpoint.
      this.pendingRead = Math.max(0, this.pendingRead - pR - CHECKPOINT_READ_RESERVE);
      this.pendingWrite = Math.max(0, this.pendingWrite - pW - reserve);
      this.lastFlushAt = now;
      this.checkpointFailed = false;
      this.checkpoints++;
      return true;
    } catch (e) {
      this.checkpointFailed = true;
      return false; // keep pending; retry at the next safe point
    } finally {
      this._flushing = false;
    }
  }
  _upsertDaily(day, rowsRead, rowsWritten, now) {
    this.db.execute("quota", "daily_flush",
      "INSERT INTO quota_daily (day, rows_read, rows_written, updated_at) VALUES (?, ?, ?, ?) " +
      "ON CONFLICT(day) DO UPDATE SET rows_read = excluded.rows_read, " +
      "rows_written = excluded.rows_written, updated_at = excluded.updated_at",
      day, rowsRead, rowsWritten, now);
  }
  _setConfig(key, value, now) {
    this.db.execute("quota", "config_set",
      "INSERT INTO quota_config (key, value, updated_at) VALUES (?, ?, ?) " +
      "ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
      key, value, now);
  }

  // Admin update; every field optional. Returns the new public state.
  configure(patch, now = Date.now()) {
    if (patch && "simulate" in patch) {
      this.simulate = patch.simulate == null ? null
        : Math.min(100, Math.max(0, Number(patch.simulate) || 0));
      this._setConfig("simulate", this.simulate == null ? "" : String(this.simulate), now);
    }
    if (patch && "enabled" in patch) {
      this.enabled = !!patch.enabled;
      this._setConfig("enabled", this.enabled ? "1" : "0", now);
    }
    if (patch && patch.flags && typeof patch.flags === "object") {
      this.flags = sanitizeFlags({ ...this.flags, ...patch.flags });
      this._setConfig("flags", JSON.stringify(this.flags), now);
    }
    if (patch && "stepDownMs" in patch) {
      this.stepDownMs = clampStepDown(Number(patch.stepDownMs));
      this._setConfig("stepDownMs", String(this.stepDownMs), now);
    }
    this.tick(now);
    return this.state(now);
  }

  state(now = Date.now()) {
    const t = this.totals();
    const target = this.targetLevel();
    return {
      day: this.day,
      level: this.level,
      targetLevel: target,
      enabled: this.enabled,
      flags: { ...this.flags },
      simulate: this.simulate,
      rowsRead: t.rowsRead,
      rowsWritten: t.rowsWritten,
      readLimit: READ_LIMIT,
      writeLimit: WRITE_LIMIT,
      readRatio: round4(t.rowsRead / READ_LIMIT),
      writeRatio: round4(t.rowsWritten / WRITE_LIMIT),
      ratio: round4(this.effectiveRatio()),
      pendingRead: this.pendingRead,
      pendingWrite: this.pendingWrite,
      stepDownMs: this.stepDownMs,
      recovering: target < this.level,
      checkpointFailed: this.checkpointFailed,
      checkpoints: this.checkpoints,
      note: "event-end write checkpoint with conservative self-cost; small read-only tails, abrupt termination and other account usage may differ from platform totals",
    };
  }
}

function clampStepDown(v) {
  if (!Number.isFinite(v)) return 60000;
  return Math.min(600000, Math.max(1000, Math.floor(v)));
}
function sanitizeFlags(input) {
  const out = { ...DEFAULT_FLAGS };
  if (input && typeof input === "object")
    for (const k of KNOWN_FLAGS) if (k in input) out[k] = !!input[k];
  return out;
}
function round4(v) { return Math.round(v * 10000) / 10000; }
