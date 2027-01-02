// v267 unified SQL access layer. All business SQL goes through here so
// rowsRead/rowsWritten from the DO SQLite cursor are metered exactly once,
// including statements inside transactionSync (counted at statement level,
// the transaction wrapper itself adds no SQL).
export class Db {
  constructor(sql, metrics, transactionSync) {
    this.sql = sql;
    this.metrics = metrics;
    this._transactionSync = transactionSync;
    this.txDepth = 0;      // >0 inside transactionSync (quota flush defers)
    this.onRecord = null;  // optional (module, rowsRead, rowsWritten) hook
  }
  _run(module, action, query, params) {
    let cursor;
    try {
      cursor = this.sql.exec(query, ...params);
      const rows = cursor.toArray();
      try { this.metrics.record(module, action, cursor.rowsRead, cursor.rowsWritten); } catch (e) {}
      try { if (this.onRecord) this.onRecord(module, cursor.rowsRead, cursor.rowsWritten); } catch (e) {}
      return rows;
    } catch (e) {
      try {
        this.metrics.record(module, action,
          cursor ? cursor.rowsRead : 0, cursor ? cursor.rowsWritten : 0, true);
      } catch (_) {}
      // Failed cursor consumption can still expose observed work. Its
      // platform billing/rollback semantics are not assumed exact.
      try { if (cursor && this.onRecord) this.onRecord(module, cursor.rowsRead, cursor.rowsWritten); } catch (_) {}
      throw e;
    }
  }
  queryAll(module, action, query, ...params) {
    return this._run(module, action, query, params);
  }
  queryOne(module, action, query, ...params) {
    const rows = this._run(module, action, query, params);
    return rows.length ? rows[0] : null;
  }
  // For INSERT/UPDATE/DELETE/DDL. Returns consumed rows (usually []).
  execute(module, action, query, ...params) {
    return this._run(module, action, query, params);
  }
  transaction(module, action, fn) {
    this.txDepth += 1;
    try {
      const out = this._transactionSync(fn);
      try { this.metrics.record(module, action + ":tx", 0, 0); } catch (e) {}
      return out;
    } catch (e) {
      try { this.metrics.record(module, action + ":tx", 0, 0, true); } catch (_) {}
      throw e;
    } finally {
      this.txDepth -= 1;
    }
  }
}
