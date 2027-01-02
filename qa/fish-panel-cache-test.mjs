// v273 鱼饵已购慢 + 面板只加载一次静态核（本地静态跑，无需 wrangler）。
// 根因：fish_board 的 gearRow 漏 bait_owned，开面板已购永不显示，直到点装备
// 触发 fish_gear 才出现；且每次开面板重拉 fish_board（15s 去重外）。
import { readFileSync } from "node:fs";
const html = readFileSync(new URL("../public/chat/index.html", import.meta.url), "utf8");
const src = readFileSync(new URL("../src/modules/chat-fish-board-read.js", import.meta.url), "utf8"); // batch6: fish_board 读路径已拆模块
let fail = 0;
const ok = (name, cond) => { console.log((cond ? "PASS " : "FAIL ") + name); if (!cond) fail++; };

// 服务端：bait_owned 随 fish_board 下发（同 PK 行，零新增查询）
ok("board_fisher SELECT 含 bait_owned",
  /board_fisher",\s*\n\s*"SELECT[^"]*bait_owned[^"]*FROM fishers WHERE client_id = \?"/.test(src));
ok("gearRow 含 bait_owned（含无行默认 0）",
  src.includes("bait_owned: fisherRow.bait_owned || 0") && src.includes('rod_trait: "", bait_owned: 0'));

// 前端缓存：按版本+身份、任务/天气按日失效、已购首绘
ok("缓存 key 按版本+身份", html.includes('"chat-fish-panel-v283-" + CLIENT_ID'));
ok("缓存版本与前端引用一致 v279", html.includes("?v=283"));
ok("loadFishCache 任务/天气按日失效",
  html.includes("if (c.day === beijingDayStr()) { fishQuest = c.quest || fishQuest;"));
ok("开面板先缓存渲染、未加载才请求一次",
  html.includes("if (!fishGear) loadFishCache();") &&
  html.includes("if (!fishBoardLoaded) requestFishBoard();"));
ok("手动刷新按钮+加载态",
  html.includes('id="fish-refresh"') && html.includes('$("fish-refresh").onclick = () => requestFishBoard();') &&
  html.includes('btn.textContent = "刷新中…"'));
ok("骨架不显价格（skel disabled）",
  html.includes('class="gear-chip skel" disabled') && !/skel[^>]*BAIT_PRICES/.test(html));
ok("缺 bait_owned 时保留本地掩码防闪烁",
  html.includes("if (m.gear.bait_owned == null && fishGear && fishGear.bait_owned != null)"));

// 重复加载点已改：无 60s 定时重拉、无开面板直发 fish_board、ticker 已加载走缓存
ok("无钓获后 60s 重拉 fish_board", !html.includes("__fishBoardAt"));
ok("fish_board 发送点只剩 requestFishBoard 一处",
  (html.match(/send\(\{ ?type: ?"fish_board"/g) || []).length === 1 &&
  html.includes('send({ type: "fish_board" }, true);'));
ok("ticker 已加载走缓存列表", html.includes("if (fishBoardLoaded) { showFishRecentList(); return; }"));
ok("补钓/重连标脏而非直拉", (html.match(/markFishDirty\(\);/g) || []).length === 2);
ok("钓获增量更新图鉴/宝物", html.includes("fishSpecies[m.fish] = (fishSpecies[m.fish] || 0) + (m.luck === \"split\" ? 3 : 1);"));
ok("购买/加装/领任务后写缓存", (html.match(/saveFishCache\(\);/g) || []).length >= 4);

// 积分榜/战报同样只加载一次
ok("积分榜只加载一次+签到标脏",
  html.includes("if (pointsBoardLoaded && pointsBoardCache) renderBoard(pointsBoardCache);") &&
  html.includes("pointsBoardLoaded = false; // 签到是真变化"));
ok("战报只加载一次+新对战标脏",
  html.includes("if (!bhLoaded) { bhLoaded = true;") &&
  html.includes('m.battle.phase === "fighting" && !m.battle.replay) bhLoaded = false;'));

console.log(fail ? `\n${fail} FAIL` : "\nALL PASS");
process.exit(fail ? 1 : 0);
