// v267 SQL/business metrics. In-memory only (no stats-table writes).
// Invariant: recording must never throw into business code.
export class SqlMetrics {
  constructor(now = Date.now()) {
    this.since = now;
    this.byKey = new Map(); // "module/action" -> counters
    this.cache = new Map(); // "module/action" -> {hit, miss}
    this.minutes = new Map(); // epochMinute -> {rowsRead, rowsWritten, sql}
    this.maxKeys = 240;
    this.requests = new Map();
  }
  _slot(map, key, make) {
    let v = map.get(key);
    if (!v) {
      if (map.size >= this.maxKeys) key = "other/overflow";
      v = map.get(key) || make();
      map.set(key, v);
    }
    return v;
  }
  record(module, action, rowsRead = 0, rowsWritten = 0, error = false) {
    try {
      const key = String(module || "other") + "/" + String(action || "sql");
      const s = this._slot(this.byKey, key, () => ({
        module: String(module || "other"), action: String(action || "sql"),
        sqlCount: 0, rowsRead: 0, rowsWritten: 0, errors: 0,
        maxRowsRead: 0, maxRowsWritten: 0,
      }));
      const rr = Math.max(0, Number(rowsRead) || 0);
      const rw = Math.max(0, Number(rowsWritten) || 0);
      s.sqlCount += 1;
      s.rowsRead += rr;
      s.rowsWritten += rw;
      if (error) s.errors += 1;
      if (rr > s.maxRowsRead) s.maxRowsRead = rr;
      if (rw > s.maxRowsWritten) s.maxRowsWritten = rw;
      const minute = Math.floor(Date.now() / 60000);
      const m = this.minutes.get(minute) || { rowsRead: 0, rowsWritten: 0, sql: 0 };
      m.rowsRead += rr; m.rowsWritten += rw; m.sql += 1;
      this.minutes.set(minute, m);
      if (this.minutes.size > 180) {
        for (const k of this.minutes.keys()) {
          if (k < minute - 179) this.minutes.delete(k); else break;
        }
      }
    } catch (e) { /* metrics must not affect business */ }
  }
  request(action) {
    try {
      const key = String(action || "unknown").slice(0, 40);
      this.requests.set(key, (this.requests.get(key) || 0) + 1);
      if (this.requests.size > 120) this.requests.delete(this.requests.keys().next().value);
    } catch (e) { /* ignore */ }
  }
  cacheHit(module, action, hit) {
    try {
      const key = String(module || "other") + "/" + String(action || "cache");
      const s = this._slot(this.cache, key, () => ({ hit: 0, miss: 0 }));
      if (hit) s.hit += 1; else s.miss += 1;
    } catch (e) { /* ignore */ }
  }
  report() {
    const rows = [...this.byKey.values()].sort((a, b) =>
      b.rowsRead - a.rowsRead || b.rowsWritten - a.rowsWritten);
    const totals = rows.reduce((t, r) => ({
      sqlCount: t.sqlCount + r.sqlCount,
      rowsRead: t.rowsRead + r.rowsRead,
      rowsWritten: t.rowsWritten + r.rowsWritten,
      errors: t.errors + r.errors,
    }), { sqlCount: 0, rowsRead: 0, rowsWritten: 0, errors: 0 });
    const nowMinute = Math.floor(Date.now() / 60000);
    const windowSum = (mins) => {
      const out = { rowsRead: 0, rowsWritten: 0, sql: 0 };
      for (const [k, v] of this.minutes) {
        if (k > nowMinute - mins) {
          out.rowsRead += v.rowsRead; out.rowsWritten += v.rowsWritten; out.sql += v.sql;
        }
      }
      return out;
    };
    const cache = {};
    for (const [k, v] of this.cache) {
      const n = v.hit + v.miss;
      cache[k] = { ...v, hitRate: n ? Math.round(v.hit * 1000 / n) / 10 : null };
    }
    return {
      since: this.since,
      uptimeMs: Date.now() - this.since,
      totals,
      last15m: windowSum(15),
      last60m: windowSum(60),
      byModuleAction: rows,
      cache,
      byRequest: Object.fromEntries([...this.requests.entries()].sort((a, b) => b[1] - a[1])),
      note: "instance-local since DO wake; uncovered raw SQL and platform totals may differ",
    };
  }
  summaryLine() {
    try {
      const r = this.report();
      const top = r.byModuleAction.slice(0, 5)
        .map((x) => x.module + "/" + x.action + ":" + x.rowsRead + "r/" + x.rowsWritten + "w")
        .join(" ");
      return "[metrics] sql=" + r.totals.sqlCount + " rowsRead=" + r.totals.rowsRead +
        " rowsWritten=" + r.totals.rowsWritten + " last15m=" + r.last15m.rowsRead + "r/" +
        r.last15m.rowsWritten + "w top=" + top;
    } catch (e) { return "[metrics] unavailable"; }
  }
}
