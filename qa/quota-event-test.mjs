// Local model only: sqlite-adapter measures changed rows, not billing indexes.
import assert from "node:assert/strict";
import { makeSqlite } from "./sqlite-adapter.mjs";
import { Db } from "../src/core/database.js";
import { SqlMetrics } from "../src/core/metrics.js";
import { QuotaGovernor, CHECKPOINT_WRITE_RESERVE, CHECKPOINT_HOT_WRITE_RESERVE, CHECKPOINT_READ_RESERVE } from "../src/core/quota.js";

let now = Date.parse("2027-01-01T12:00:00Z");
const realNow = Date.now;
Date.now = () => now;
let checks = 0;
const ok = (name, pred) => { assert.ok(pred, name); checks++; console.log("PASS", name); };
function fixture() {
  const { sql, transactionSync } = makeSqlite();
  const db = new Db(sql, new SqlMetrics(), transactionSync);
  db.execute("schema", "create", "CREATE TABLE quota_daily(day TEXT PRIMARY KEY, rows_read INTEGER, rows_written INTEGER, updated_at INTEGER)");
  db.execute("schema", "create", "CREATE INDEX idx_quota_daily_updated ON quota_daily(updated_at)");
  db.execute("schema", "create", "CREATE TABLE quota_config(key TEXT PRIMARY KEY, value TEXT, updated_at INTEGER)");
  const wake = () => {
    const g = new QuotaGovernor(db, now);
    db.onRecord = (m, r, w) => g.observe(r, w, now);
    g.load(now);
    return g;
  };
  const read = (day = "2027-01-01") => sql.exec("SELECT * FROM quota_daily WHERE day = ?", day).toArray()[0];
  return { db, wake, read };
}
try {
  {
    const { wake, read } = fixture();
    let g;
    // Exactly the workload that previously lost all 300 writes across 10 wakes.
    for (let i = 0; i < 10; i++) {
      g = wake();
      g.observe(100, 30, now);
      ok("dirty wake " + i + " checkpoint", g.finishEvent(now));
      ok("no self-induced checkpoint loop " + i, g.pendingWrite === 0 && !g.finishEvent(now));
      now += 30000;
    }
    const row = read();
    ok("10-wake ledger preserves 300 writes + reserve", row.rows_written === 300 + CHECKPOINT_WRITE_RESERVE + 9 * CHECKPOINT_HOT_WRITE_RESERVE);
    ok("read observations kept", row.rows_read >= 1000 + 10 * CHECKPOINT_READ_RESERVE);
    ok("new instance restores durable counter", wake().totals().rowsWritten === row.rows_written);
  }
  {
    const { wake, read } = fixture();
    const g = wake();
    for (let i = 0; i < 10; i++) {
      g.observe(10, 0, now);
      ok("cheap read event no forcing " + i, !g.finishEvent(now));
    }
    ok("read-only short burst creates no row", !read());
    g.observe(5000, 0, now);
    ok("large read event checkpoints", g.finishEvent(now));
    ok("read threshold persisted", read().rows_read >= 5100);
    g.observeStorageWrite(now);
    ok("alarm or KV write checkpoints", g.finishEvent(now));
    ok("storage and checkpoint reserves charged", read().rows_written === CHECKPOINT_WRITE_RESERVE + CHECKPOINT_HOT_WRITE_RESERVE + 1);
  }
  {
    const { db, wake, read } = fixture();
    const g = wake();
    g.observe(100, 50, now);
    db.transaction("qa", "inside", () => ok("no flush inside transaction", !g.finishEvent(now)));
    const realExecute = db.execute.bind(db);
    db.execute = (...args) => { if (args[1] === "daily_flush") throw Error("injected failure"); return realExecute(...args); };
    ok("failed checkpoint retained", !g.finishEvent(now) && g.pendingWrite === 50 && !read());
    ok("failure blocks expensive catchup", !g.canAdmit({ rowsWritten: 1 }) && g.targetLevel() >= 3);
    db.execute = realExecute;
    ok("retry succeeds", g.finishEvent(now) && !g.checkpointFailed);
    ok("retry applies exactly one durable reserve", read().rows_written === 50+CHECKPOINT_WRITE_RESERVE);
    g.observe(0, 75000, now);
    ok("budget rejects 480 rod spike at L2", !g.canAdmit({rowsWritten: 7350}));
    ok("budget accepts small request", g.canAdmit({rowsWritten: 300}));
    g.tick(now);
    ok("post-event degradation advances immediately", g.level === 2);
  }
  {
    now = Date.parse("2027-01-01T23:59:59Z");
    const { wake, read } = fixture();
    const g = wake();
    g.observe(200, 8, now);
    now += 2000;
    g.tick(now);
    g.observe(100, 9, now);
    ok("UTC rotates before gating", g.day === "2027-01-02" && g.totals().rowsWritten === 9);
    ok("two days durable", g.finishEvent(now) && read("2027-01-01").rows_written === 8 && read("2027-01-02").rows_written >= 9);
    ok("old timestamp cannot rotate backwards", !g.advanceDay(now-5000));
  }
  {
    now = Date.parse("2027-01-01T12:30:00Z");
    const { db, wake, read } = fixture();
    const g = wake(); g.observe(0, 100, now); g.finishEvent(now);
    const real = db.queryOne.bind(db);
    db.queryOne = (...args) => { if(args[1] === "daily_load") throw Error("simulated read failure"); return real(...args); };
    const g2 = wake(); g2.observe(0, 10, now);
    ok("failed load never overwrites base", !g2.finishEvent(now) && read().rows_written === 103);
    db.queryOne = real;
    ok("load recovery merges pending", g2.finishEvent(now) && read().rows_written === 114);
  }
  console.log("ALL PASS", checks, "(adapter/model, not Cloudflare billed rows)");
} finally { Date.now = realNow; }
