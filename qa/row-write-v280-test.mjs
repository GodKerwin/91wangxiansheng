// v280 降行写 1-6 + 图鉴详情弹窗：删除式结算故障注入 exactly-once、
// 索引瘦身/攒批30分/补钓120/quota止血/只读不flush/弹窗静态断言。
import { readFileSync } from "node:fs";
import { makeSqlite } from "./sqlite-adapter.mjs";
import { Db } from "../src/core/database.js";
import { SqlMetrics } from "../src/core/metrics.js";
import { insertSettleEvent, settlePending, pendingSettleCount } from "../src/core/settle.js";
import { QuotaGovernor, FLUSH_INTERVAL_MS } from "../src/core/quota.js";

const html = readFileSync(new URL("../public/chat/index.html", import.meta.url), "utf8");
const src = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
const settleSrc = readFileSync(new URL("../src/core/settle.js", import.meta.url), "utf8");
const agents = readFileSync(new URL("../AGENTS.md", import.meta.url), "utf8");
let pass = 0, fail = 0;
const ok = (n, c, extra = "") => { c ? pass++ : fail++; console.log((c ? "PASS " : "FAIL ") + n + (extra ? " " + extra : "")); };

// 静态：1 删除式结算 2/3/6 索引瘦身 4 只读不flush 5 攒批30 6 chunk120
ok("删除式结算 settle_delete 无 settle_mark",
  settleSrc.includes("settle_delete") && !settleSrc.includes("settle_mark")
  && !src.includes("settle_prune\""));
ok("schema 20270108 + 瘦身索引清单", src.includes("20270108")
  && ["idx_settle_pending","idx_fish_client_ts","idx_agg_total","idx_agg_score","idx_quota_daily_updated"]
    .every((ix) => src.includes('"' + ix + '"'))
  && src.includes("idx_settle_client ON fish_settle_events(client_id, created)"));
ok("agg 扫表共享快照", src.includes("board_public_scan") && src.includes("LIMIT 200"));
ok("只读面板不 flush", src.includes("只读不 flush") && src.includes("batchPointsDelta"));
ok("攒批 30 分钟 + AGENTS 登记", src.includes("Date.now() + 1800000")
  && agents.includes("≤30 分钟") && agents.includes("v280"));
ok("补钓 chunk 120 多VALUES", src.includes("off += 120") && src.includes("catch_insert_multi"));
ok("quota flush 5min", FLUSH_INTERVAL_MS === 300000);

// 详情弹窗
ok("详情弹窗居中遮罩", html.includes("#fish-detail { position:fixed; inset:0; z-index:200")
  && html.includes("#fish-detail[hidden] { display:none; }")
  && html.includes("width:min(392px,94vw); max-height:94dvh"));
ok("关闭钮+点遮罩+Esc", html.includes('class="fd-close"')
  && html.includes('e.target === $("fish-detail")') && html.includes('e.key === "Escape"'));
ok("弹窗内上一条下一条", html.includes("fd-prev") && html.includes("fd-next"));
ok("不再隐藏图鉴网格", !html.includes('$("dex-grid").hidden = true'));
ok("详情入口提示", html.includes("点任意鱼卡查看详情") && html.includes("详情 ›"));

// 故障注入 exactly-once
const cfg = JSON.parse(readFileSync(new URL("../content/fish-content.json", import.meta.url), "utf8"));
const tiers = cfg.rarities.map((r) => ({ rarity: r.id, pts: r.pts }));
const { sql, transactionSync } = makeSqlite();
const db = new Db(sql, new SqlMetrics(), transactionSync);
for (const ddl of [
  "CREATE TABLE points (client_id TEXT PRIMARY KEY, name TEXT NOT NULL, points INTEGER NOT NULL DEFAULT 0, streak INTEGER NOT NULL DEFAULT 0, last_day TEXT)",
  "CREATE TABLE fishers (client_id TEXT PRIMARY KEY, name TEXT NOT NULL, last_cast INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0, best INTEGER NOT NULL DEFAULT 0, combo INTEGER DEFAULT 0, quest_day TEXT, quest_count INTEGER DEFAULT 0, quest_claimed INTEGER DEFAULT 0, last_catchup INTEGER DEFAULT 0)",
  "CREATE TABLE fish_board_agg (client_id TEXT PRIMARY KEY, name TEXT NOT NULL, total INTEGER NOT NULL DEFAULT 0, legend INTEGER NOT NULL DEFAULT 0, trait INTEGER NOT NULL DEFAULT 0, heavy REAL NOT NULL DEFAULT 0, heavy_fish TEXT, week_count INTEGER NOT NULL DEFAULT 0, week_start INTEGER NOT NULL DEFAULT 0, score INTEGER NOT NULL DEFAULT 0, best INTEGER NOT NULL DEFAULT 0)",
  "CREATE TABLE fish_collection (client_id TEXT NOT NULL, fish TEXT NOT NULL, rarity INTEGER NOT NULL, n INTEGER NOT NULL DEFAULT 0, max_weight REAL, first_ts INTEGER, trait_mask INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (client_id, fish, rarity))",
  "CREATE TABLE fish_settle_events (event_id TEXT PRIMARY KEY, client_id TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL, settled INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, settled_at INTEGER)",
  "CREATE INDEX idx_settle_client ON fish_settle_events(client_id, created)",
]) db.execute("schema", "create", ddl);
const payload = { v: 1, kind: "reel", clientId: "u1", name: "甲", pointsDelta: 30,
  aggEntries: [{ fish: "小鲫鱼", rarity: 0, weight: 1.2, n: 3, ts: Date.now(), firstTs: Date.now() }],
  fisher: { mode: "absolute", last_cast: 1, total: 3, best: 0, combo: 0, quest_day: "2026-12-30", quest_count: 3, quest_claimed: 0 } };
insertSettleEvent(db, "ev1", payload, 0);
ok("事件入账 pending=1", pendingSettleCount(db) === 1);
// 注入故障：删除事件时抛错 -> 事务回滚，积分/agg 不应变化，事件仍在
const origExec = db.execute.bind(db);
let armed = true;
db.execute = (mod, act, q, ...params) => {
  if (armed && act === "settle_delete") { armed = false; throw new Error("injected crash"); }
  return origExec(mod, act, q, ...params);
};
let threw = false;
try { settlePending(db, tiers, "u1"); } catch (e) { threw = true; }
db.execute = origExec;
const ptsAfterCrash = (db.queryOne("points", "row", "SELECT points FROM points WHERE client_id='u1'") || {}).points || 0;
ok("故障注入回滚不发奖事件保留", threw && ptsAfterCrash === 0 && pendingSettleCount(db) === 1,
  "pts=" + ptsAfterCrash);
const r1 = settlePending(db, tiers, "u1");
const pts1 = db.queryOne("points", "row", "SELECT points FROM points WHERE client_id='u1'").points;
const agg1 = db.queryOne("fish", "agg", "SELECT total FROM fish_board_agg WHERE client_id='u1'").total;
const coll1 = db.queryOne("fish", "coll", "SELECT n FROM fish_collection WHERE client_id='u1'").n;
ok("恢复结算一次到账", r1.events === 1 && pts1 === 30 && agg1 === 3 && coll1 === 3 && pendingSettleCount(db) === 0,
  `pts=${pts1} agg=${agg1} coll=${coll1}`);
const r2 = settlePending(db, tiers, "u1");
const pts2 = db.queryOne("points", "row", "SELECT points FROM points WHERE client_id='u1'").points;
ok("重复恢复不重付", r2.events === 0 && pts2 === 30);

// quota 自身写不自我续命
const qdb = new Db(makeSqlite().sql, new SqlMetrics(), makeSqlite().transactionSync);
const { sql: qsql, transactionSync: qtx } = makeSqlite();
const qdb2 = new Db(qsql, new SqlMetrics(), qtx);
qdb2.execute("schema", "create", "CREATE TABLE quota_daily (day TEXT PRIMARY KEY, rows_read INTEGER NOT NULL DEFAULT 0, rows_written INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0)");
qdb2.execute("schema", "create", "CREATE TABLE quota_config (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL DEFAULT 0)");
const quota = new QuotaGovernor(qdb2);
qdb2.onRecord = (mod, rr, rw) => quota.observe(rr, rw);
quota.load();
quota.observe(0, 250); // 超 FLUSH_WRITE_ROWS
const flushed = quota.maybeFlush();
ok("quota flush 后 pending 清零不续命", flushed && quota.pendingWrite === 0 && quota.pendingRead === 0,
  "pendingW=" + quota.pendingWrite + " baseW=" + quota.baseWrite);
ok("quota 总量含自身写", quota.totals().rowsWritten >= 250);

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
