// v268 quota degrade ladder (AGENTS.md section 4).
//
// Daily usage = persisted base (quota_daily, UTC day) + in-memory pending
// observed from every Db statement cursor (rowsRead/rowsWritten). The
// platform limits are 5,000,000 rows read / 100,000 rows written per UTC
// day (reset 00:00 UTC = 08:00 Beijing). Level is driven by the higher of
// the read/write ratios: 0 <50%, 1 >=50%, 2 >=70%, 3 >=80%, 4 >=90%.
//
// Persistence is batched: pending is flushed when it reaches
// FLUSH_READ_ROWS / FLUSH_WRITE_ROWS or FLUSH_INTERVAL_MS has elapsed
// (checked at safe points via maybeFlush(), never inside a transaction
// and never per SQL statement). A DO recycle therefore loses at most the
// unflushed tail: < FLUSH_READ_ROWS reads and < FLUSH_WRITE_ROWS writes
// plus whatever was in flight. That under-count is the documented bound;
// it is never presented as a platform-exact total (other services on the
// account and uncovered raw SQL are not visible here).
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
export const FLUSH_INTERVAL_MS = 300000; // v280 60s->5min quota flush 止血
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
    this._oldDayFlush = null; // {day, rowsRead, rowsWritten} after rollover
  }

  // Load persisted base + config once per DO instance. Pending observed
  // before load (schema DDL in the constructor) is kept and added on top.
  load(now = Date.now()) {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const row = this.db.queryOne("quota", "daily_load",
        "SELECT rows_read, rows_written FROM quota_daily WHERE day = ?", this.day);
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
    } catch (e) { /* tables appear with schema 20270104; degrade stays off-safe */ }
    this.level = this.targetLevel();
    this.levelChangedAt = now;
  }

  // Called from Db for every metered statement. Must never throw and
  // must never run SQL itself (it can fire inside transactionSync).
  observe(rowsRead, rowsWritten, now = Date.now()) {
    try {
      const day = utcDay(now);
      if (day !== this.day) {
        // UTC rollover: stash the old day's final total for the next
        // safe flush, start the new day from zero immediately.
        this._oldDayFlush = { day: this.day,
          rowsRead: this.baseRead + this.pendingRead,
          rowsWritten: this.baseWrite + this.pendingWrite };
        this.day = day;
        this.baseRead = 0; this.baseWrite = 0;
        this.pendingRead = 0; this.pendingWrite = 0;
      }
      this.pendingRead += Math.max(0, Number(rowsRead) || 0);
      this.pendingWrite += Math.max(0, Number(rowsWritten) || 0);
    } catch (e) { /* quota must not affect business */ }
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
    return levelForRatio(this.effectiveRatio());
  }
  // Applied level after stepwise recovery. tick() advances recovery;
  // callers use this.level for gating.
  tick(now = Date.now()) {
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
    return !!this._oldDayFlush ||
      this.pendingRead >= FLUSH_READ_ROWS ||
      this.pendingWrite >= FLUSH_WRITE_ROWS ||
      ((this.pendingRead > 0 || this.pendingWrite > 0) &&
        now - this.lastFlushAt >= FLUSH_INTERVAL_MS);
  }
  // Safe-point flush: no-op inside a transaction or while flushing.
  // Returns true when a write happened.
  maybeFlush(now = Date.now(), force = false) {
    if (!this.loaded || this._flushing) return false;
    if (this.db && this.db.txDepth > 0) return false;
    if (!force && !this.flushDue(now)) return false;
    if (!this._oldDayFlush && this.pendingRead === 0 && this.pendingWrite === 0) {
      this.lastFlushAt = now;
      return false;
    }
    this._flushing = true;
    try {
      if (this._oldDayFlush) {
        const old = this._oldDayFlush;
        this._oldDayFlush = null;
        this._upsertDaily(old.day, old.rowsRead, old.rowsWritten, now);
      }
      const pR = this.pendingRead, pW = this.pendingWrite;
      const newBaseRead = this.baseRead + pR;
      const newBaseWrite = this.baseWrite + pW;
      this._upsertDaily(this.day, newBaseRead, newBaseWrite, now);
      // v280 自身写不计 pending：flush 期间观察到的行（自身 upsert）直接
      // 并入 base，pending 清零，不再自我续命每分钟必写。单线程下 flush
      // 期间的 observe 只来自自身 SQL，总量口径不变。
      this.baseRead = newBaseRead + Math.max(0, this.pendingRead - pR);
      this.baseWrite = newBaseWrite + Math.max(0, this.pendingWrite - pW);
      this.pendingRead = 0;
      this.pendingWrite = 0;
      this.lastFlushAt = now;
      return true;
    } catch (e) {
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
      note: "instance-observed SQL only; unflushed tail < " + FLUSH_READ_ROWS +
        "r/" + FLUSH_WRITE_ROWS + "w may be lost on recycle; platform total may differ",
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
