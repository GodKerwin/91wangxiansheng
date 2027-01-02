// v278 图鉴卡牌详情页：产地全名覆盖/剪影不剧透/计数一致/记录回填与结算掩码。
// 静态 + 内容枚举 + settle 单元（sqlite-adapter），本地跑无需 wrangler。
import { readFileSync } from "node:fs";
import { makeSqlite } from "./sqlite-adapter.mjs";
import { Db } from "../src/core/database.js";
import { SqlMetrics } from "../src/core/metrics.js";
import { recordCatchAgg, traitMaskOf } from "../src/core/settle.js";

const cfg = JSON.parse(readFileSync(new URL("../content/fish-content.json", import.meta.url), "utf8"));
const html = readFileSync(new URL("../public/chat/index.html", import.meta.url), "utf8");
const src = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
const boardSrc = readFileSync(new URL("../src/modules/chat-fish-board-read.js", import.meta.url), "utf8"); // batch6 拆分
let pass = 0, fail = 0;
const ok = (n, c, extra = "") => { c ? pass++ : fail++; console.log((c ? "PASS " : "FAIL ") + n + (extra ? " " + extra : "")); };

// 产地全名：每鱼至少亮一格、胶囊用钓点全名、缩写小标已撤
const spotNames = cfg.spots.map((s) => s.name);
const noSpot = cfg.species.filter((sp) =>
  !cfg.spots.some((s) => (sp.habitats || []).includes(s.habitat)));
ok("50 鱼产地至少亮一格", noSpot.length === 0, noSpot.map((s) => s.name).join(","));
ok("详情产地全名胶囊", html.includes("fd-spot") && html.includes("产地 · 可钓钓点")
  && spotNames.every((n) => n.length >= 3));
ok("缩写小标已撤（无 d-hab/HABITAT_SHORT）",
  !html.includes("d-hab") && !html.includes("HABITAT_SHORT") && !html.includes("dex-desc"));

// 剪影不剧透 + 入口/导航/返回保留滚动
ok("剪影态？？？+只露产地品质", html.includes('locked ? "？？？"')
  && html.includes("尚未钓获。去它出没的水域试试运气吧。")
  && html.includes('locked ? "？"'));
ok("整卡可点进详情", (html.match(/cell\.onclick = \(\) => openFishDetail\(name\)/g) || []).length === 2);
ok("返回保留滚动与筛选", html.includes("dexScrollTop") && html.includes("body.scrollTop = dexScrollTop"));
// v280 详情居中弹窗 + 角标裁切修复（clip 层与角标分离）
ok("详情居中弹窗结构", html.includes('id="fish-detail-modal"') && html.includes('id="fd-close"')
  && html.includes('id="fd-mask"') && html.includes(".fd-modal-box")
  && html.includes("max-height:92dvh") && html.includes("overflow-y:auto"));
ok("弹窗关闭路径 Esc/遮罩/按钮", html.includes('$("fd-close").onclick = closeFishDetail')
  && html.includes('$("fd-mask").onclick = closeFishDetail')
  && html.includes('e.key === "Escape") closeFishDetail()'));
ok("角标不在椭圆 clip 内（蓝半圆根因修复）", html.includes("fd-stage-clip")
  && html.indexOf("fd-stage-clip") < html.indexOf("fd-badge no2")
  && /\.fd-stage \{[^}]*overflow:visible/.test(html)
  && /\.fd-stage-clip \{[^}]*overflow:hidden/.test(html));
ok("打开详情不隐藏图鉴列表", !html.includes('$("dex-grid").hidden = true'));
ok("上一条下一条+键盘", html.includes("fd-prev") && html.includes("fd-next")
  && html.includes("ArrowLeft") && html.includes("ArrowRight"));
ok("卡牌卡面要素", ["fd-card", "fd-stage", "fd-banner", "fd-gem", "fd-badge", "fd-shine"]
  .every((c) => html.includes(c)));
ok("介绍 50 条齐全", cfg.species.every((sp) => sp.desc && sp.desc.length >= 10));

// schema + 服务端详情下发/懒回填
ok("schema 20270108 + 三列", src.includes("20270108")
  && ["max_weight", "first_ts", "trait_mask"].every((c) => src.includes("ADD COLUMN " + c)));
ok("speciesDetail 下发+懒回填", boardSrc.includes("speciesDetail")
  && boardSrc.includes("collection_backfill") && boardSrc.includes("GROUP BY fish"));

// settle 单元：同行合并写 max/first/trait_mask，存量 NULL first 不被新渔获冒充
ok("traitMaskOf 位掩码", traitMaskOf("异色小鲫鱼") === 1 && traitMaskOf("发光小鲫鱼") === 2
  && traitMaskOf("棱彩小鲫鱼") === 4 && traitMaskOf("小鲫鱼") === 0);
const { sql, transactionSync } = makeSqlite();
const db = new Db(sql, new SqlMetrics(), transactionSync);
db.execute("schema", "create",
  "CREATE TABLE fish_collection (client_id TEXT NOT NULL, fish TEXT NOT NULL, rarity INTEGER NOT NULL, n INTEGER NOT NULL DEFAULT 0, max_weight REAL, first_ts INTEGER, trait_mask INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (client_id, fish, rarity))");
db.execute("schema", "create",
  "CREATE TABLE fish_board_agg (client_id TEXT PRIMARY KEY, name TEXT NOT NULL, total INTEGER NOT NULL DEFAULT 0, legend INTEGER NOT NULL DEFAULT 0, trait INTEGER NOT NULL DEFAULT 0, heavy REAL NOT NULL DEFAULT 0, heavy_fish TEXT, week_count INTEGER NOT NULL DEFAULT 0, week_start INTEGER NOT NULL DEFAULT 0, score INTEGER NOT NULL DEFAULT 0, best INTEGER NOT NULL DEFAULT 0)");
const tiers = cfg.rarities.map((r) => ({ rarity: r.id, pts: r.pts }));
// 存量行：n=5、详情列空（模拟 v277 旧数据）
db.execute("fish", "seed",
  "INSERT INTO fish_collection (client_id, fish, rarity, n) VALUES ('u1', '小鲫鱼', 0, 5)");
// 新渔获结算：异色 2.5 斤
recordCatchAgg(db, tiers, "u1", "甲", [
  { fish: "小鲫鱼", rarity: 0, weight: 1.2, n: 1, ts: 2000, firstTs: 2000 },
  { fish: "异色小鲫鱼", rarity: 0, weight: 2.5, n: 1, ts: 3000, firstTs: 3000 },
]);
const rows = db.queryAll("fish", "check",
  "SELECT fish, n, max_weight, first_ts, trait_mask FROM fish_collection WHERE client_id = 'u1' ORDER BY fish");
const plain = rows.find((r) => r.fish === "小鲫鱼");
const alt = rows.find((r) => r.fish === "异色小鲫鱼");
ok("结算计数一致 n=6+1", plain.n === 6 && alt.n === 1, JSON.stringify(rows));
ok("max_weight 合并写", plain.max_weight === 1.2 && alt.max_weight === 2.5);
ok("存量 first_ts 保持 NULL 待懒回填", plain.first_ts === null);
ok("新行 first_ts 写入", alt.first_ts === 3000);
ok("trait_mask 异色=1", alt.trait_mask === 1 && plain.trait_mask === 0);
// 再钓发光：掩码累积、max 更新、first 不变
recordCatchAgg(db, tiers, "u1", "甲", [
  { fish: "异色小鲫鱼", rarity: 0, weight: 3.1, n: 1, ts: 4000, firstTs: 4000 },
]);
const alt2 = db.queryOne("fish", "check2",
  "SELECT n, max_weight, first_ts, trait_mask FROM fish_collection WHERE client_id = 'u1' AND fish = '异色小鲫鱼'");
ok("二次结算 max/first/mask", alt2.n === 2 && alt2.max_weight === 3.1 && alt2.first_ts === 3000 && alt2.trait_mask === 1);

console.log(`\nfish-detail: ${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
