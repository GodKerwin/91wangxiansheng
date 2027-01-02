// v272 补回缺失的 qa/sqlite-adapter.mjs（v268-test 引用但一直不在仓，降级阶梯
// 断言跑不了）。用 Node 内置 node:sqlite（Node >= 22.5）模拟 DO SQLite 的
// sql.exec 游标接口：toArray()/rowsRead/rowsWritten。本地计量为近似值
// （rowsRead=返回行数），只供单元断言，不冒充生产行读口径。
import { DatabaseSync } from "node:sqlite";

export function makeSqlite() {
  const db = new DatabaseSync(":memory:");
  const sql = {
    exec(query, ...params) {
      const stmt = db.prepare(query);
      if (/^\s*(SELECT|PRAGMA|WITH|EXPLAIN)\b/i.test(query)) {
        const rows = stmt.all(...params);
        return { toArray: () => rows, rowsRead: rows.length, rowsWritten: 0 };
      }
      if (/\bRETURNING\b/i.test(query)) {
        const rows = stmt.all(...params);
        const changed = db.prepare("SELECT changes() AS n").get().n;
        return { toArray: () => rows, rowsRead: 0, rowsWritten: Number(changed) || 0 };
      }
      const info = stmt.run(...params);
      return { toArray: () => [], rowsRead: 0, rowsWritten: Number(info.changes) || 0 };
    },
  };
  const transactionSync = (fn) => {
    db.exec("BEGIN");
    try {
      const out = fn();
      db.exec("COMMIT");
      return out;
    } catch (e) {
      try { db.exec("ROLLBACK"); } catch {}
      throw e;
    }
  };
  return { sql, transactionSync };
}
