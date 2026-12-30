# CHANGELOG — chat.91wangjian.com 版本记录

> 规范：**每个版本必须在此登记一条**（见 AGENTS.md §9）。字段：版本号 / 日期 / commit / 做了什么 / 测试实测 / 未验证 / 回滚。
> 只写能核实的；核实不了的明确标注「未核实」，禁止估算冒充实测。最新版本在最上面。

## 条目模板

```md
## vNNN — YYYY-MM-DD
- commit: <hash 或「未推送」>
- 做了什么: …
- 测试实测: …（注明本地/生产、方法）
- 未验证: …
- 回滚: …（旧版能否读新数据、回滚前置条件）
```

---

## v271 — 2026-12-30（管理员口令改走 Worker secret）
- commit: 未推送（本地分支 `fix/admin-secret`，等所有者在 Cloudflare 控制台设置 secret 后再推；VERSION `2026-12-30.271`，SW cache v107）
- 做了什么: 删除源码中硬编码的管理员口令哈希（公开仓已暴露，旧口令随本版失效、必须轮换）；四处校验（/announce、/cleanup、/metrics、WS admin_login）统一改读 Worker secret `ADMIN_TOKEN`（新管理员口令明文存 secret，代码/仓库不留口令或哈希），输入与 secret 分别 SHA-256 后恒定时间比较；secret 未设置一律拒绝（fail closed，/metrics 的 QA_METRICS 本地豁免保留）；admin_login 同一连接失败 5 次断开（计数存 attachment），三个 HTTP 端点同 IP 失败 5 次锁 10 分钟（DO 内存态、重启清零、不落库不耗额度）。版本四处同步 bump v271 / SW v107。
- 测试实测: 本地 wrangler dev --local 新鲜 persist，--var 注入测试 secret（未写入任何被跟踪文件）：/announce 正确 200、错误 403；/cleanup 错误 403；/metrics 正确 200、错误 403；WS admin_login 正确 admin_ok、错误 5 次后连接以 1008 断开；HTTP 错误累计 5 次后正确口令也返回 429（锁定生效）；不注入 secret 重启后 /announce、/metrics、WS admin_login 全部拒绝（fail closed）。现有 qa：broadcast/fish/poll/member 全过，theme-check OK，fish-content sync --check in sync，node --check src/index.js 过。
- 未验证: 生产 secret 尚未设置（所有者操作），未推送未部署；生产 admin_login/公告端点待 secret 设置并推送后验证；桌面 1280/手机 390 截图未做（本版无 UI 改动，仅版本号引用）。
- 回滚: 回滚 v270 代码会恢复旧口令校验（已暴露口令重新生效，不建议）；如需回滚应先轮换 secret 并评估。无 schema 变更、无数据兼容问题。推送前置：所有者先在 Cloudflare 控制台给 Worker 设置 secret `ADMIN_TOKEN` 为新口令，否则本版上线后管理员功能全部拒绝（fail closed）。

## v270 — 2026-12-30（鱼图修复真正入生产 + 美术版本化）
- commit: `5f4f8950`（7 文件，VERSION `2026-12-30.270`，SW cache v106）
- 做了什么: 根因修复——v268/v269 声称的半月斗鱼残片修复只在本地 art-data.js，推送文件清单未包含该文件，生产仍是旧图（半月斗鱼 alpha bbox x8–232、左侧残片段 x8–55 与鱼体 x78–231 分离）；且 index.html 引用 art-data.js 无版本号、_headers max-age=3600、CF-Cache HIT，用户/CDN 可钉旧图 1 小时。本版推送修复版 art-data.js（半月斗鱼 bbox x43–197、全 30 鱼居中无残片），art-data/art-expansion/sw 引用统一 ?v=270，SW cache bump v106，art-data 改 immutable 长缓存（URL 带版本才可长缓存）；night/cyber 音乐搜索框占位字对比度补齐（深底修复已在生产 index，本版截图复核）。
- 测试实测: 生产 vs 本地 art-data md5 对比 + 解码 alpha bbox/列段审计（见上）；全 50 鱼联系表逐张亲眼核居中无残片（v270-fish-contact-50.png，50/50 单段、中心 x≈120）；本地 wrangler 桌面 1280+手机 390：图鉴 50 鱼美术加载、半月斗鱼卡居中无残片截图亲核、零 JS 错误、无横向溢出；night 主题 #form 背景 rgb(22,35,58)=#16233a、#music-q rgb(16,27,44)=#101b2c 实测；protocol/theme OK。
- 生产验证: art-data.js?v=270 md5 与本地修复版一致（9476c905…）、半月斗鱼 bbox x43–197 单段、Cache-Control immutable、index 引用 art-data/art-expansion/sw 均为 ?v=270、SW chat-cache-v106。未验证: 用户真机刷新后图鉴卡（旧 SW/缓存用户需刷新一次拿 ?v=270 新 URL）；无头浏览器直连生产失败（代理隧道），生产图卡以生产文件解码渲染核对。
- 回滚: 纯静态美术+版本号，回滚 v269 无数据兼容问题（旧图残片回归）。

## v269 — 2026-12-30（钓鱼扩展包）
- commit: `9907b5a8`（15 文件，VERSION `2026-12-30.269`，rebase 自 v268 `daa90332`；扩展美术因推送工具不支持二进制改 base64 data URI 懒加载 JS 约 502KB，源 webp 留本地）
- 做了什么: 钓鱼 P1 内容包：鱼 30→50（含神话档 5：鲲/龙鲤/九尾锦鲤/玄武龟/麒麟鱼，神话约 0.03%–0.05%/竿、装备衰减、UP/季节不放大、无保底）、钓点+2（冰川湖 600 条/火山温泉 1000 条）、竿+2（石墨烯/陨铁）、饵+2（玉米粒/路亚假饵）、宝物 10→20；真实命名、图鉴按品质排序、配置走 fish-content.json。2026-12-30 对齐收尾：配置名单按美术 20 图改真实中国物种（普通+白条鱼/麦穗鱼/柳根鱼，优良+青鱼/鲢鱼/鳙鱼/虹鳟，稀有+长江刀鱼/松江鲈/胭脂鱼/唐鱼，史诗+鲥鱼/哲罗鲑/秦岭细鳞鲑/云南金线鲃，神话 5 不变；移除棒花鱼/翘嘴鲌/细鳞鲑/孔雀鱼/七彩神仙鱼/腔棘鱼/巨骨舌鱼/匙吻鲟/达氏鳇），钓点 UP 冰川湖=虹鳟/哲罗鲑/秦岭细鳞鲑/云南金线鲃、火山温泉=唐鱼/胭脂鱼/松江鲈/长江刀鱼，季节引用同步（冬汛秦岭细鳞鲑/夏汛鲢鱼/秋汛唐鱼+胭脂鱼），成就 12 项不变；美术 22 图嵌入 `public/chat/art-expansion/`，`art-expansion.js?v=269` 在 art-data.js onload 后懒加载合并（art-data 整表赋值 fish，并行加载会被覆盖），图鉴 img loading=lazy、背景选中钓点才请求，`_headers` 该目录+清单 immutable 长缓存；竿 9/10 滤镜按美术定案补最后样式块；站内更新日志鱼名同步。
- 测试实测: 本地（wrangler fresh persist 8799）：protocol/theme/sync --check/内联 JS 语法/node --check 全过；fish-expansion-sim 10 万竿×4 场景神话率 3σ 内；unit/smoke/fish/agg/member/poll/settle-recovery 全过；v267-test 15/16 过，唯一 FAIL 为断言硬编码版本 .267 与本树 .269 预留版不一致。桌面 1280+手机 390 截图亲眼核图鉴真图（50/50 加载、扩展图 20、lazy 50、零页面错误、无横向溢出）与冰川湖/火山温泉背景（v269-aligned-*.png，本地测试身份 total 1200/竿 10/图鉴全开）；开钓鱼面板前 art-expansion 请求 0，背景只在选中钓点时请求，_headers 长缓存本地 curl 实测生效。
- rebase 实测（2026-12-30，本地 wrangler fresh persist 8897，QA_METRICS:1）：三方合并 v267 基线→v268 生产 + v269 扩展，冲突 5 处手工解（播报保留史诗+门槛+全房聚合、神话标签「✦神话降临✦」；导览扩展包+额度阶梯并存；SW v=269/cache v105）。protocol/theme/sync --check/node --check 全过；unit/smoke/fish/agg/member/poll/settle-recovery/v267-test/v268-test/fish-expansion-sim 全过（fish/v267 两处 recent 断言按史诗+口径更新、版本硬编码更新 .269）。桌面 1280+手机 390 截图亲眼核：图鉴 0/50、神话 0/5、宝物 0/20、ticker「史诗上鱼」、扩展图 20 张入 DOM、无横向溢出、零 JS 错误（v269r-*.png）。
- 生产验证: SW `chat-cache-v105`、主页 200、fish-content 50 鱼/7 钓点/10 竿/7 饵/20 宝物、art-expansion.js 200、页面含史诗上鱼/扩展包导览。
- 未验证: 神话概率长周期实测、真机未核实。
- 回滚: 未推送无需回滚；推送后回滚 v268 需确认旧配置对新鱼种/新钓点渔获记录的兼容（未核实）。

## v268 — 2026-12-30（优化剩余项 + 播报）
- commit: `daa90332`（已上线）
- 做了什么: 降级阶梯（按当日行读/行写占比 50/70/80/90% 分档：延长非核心缓存→降榜单刷新/限昂贵查询→暂停高成本自动任务→保聊天与资产）、验收剩余实测、业务模块渐进拆分、生产分模块消耗与 CF 同窗核对；钓鱼播报只剩史诗及以上（ticker+系统播报，稀有不播、同人同鱼 5 分钟合并、全房每分钟最多 1 条+1 条聚合、ticker 可关闭、走内存不查库）；半月斗鱼切图残片修复、全 30 鱼去边缘碎片并居中归一。
- 测试实测: 播报仿真 100 竿：系统播报 21 条→每分钟封顶，ticker 池 24→≤8 条；手机 390 截图 ticker 显示「史诗上鱼」，零 JS 错误；鱼图联系表亲眼核无残片（art-src/fish-contact-fixed.png）。
- 未验证: 生产未上线（生产仍 v267）；降级/模块拆分/同窗核对最终结果未核实。
- 回滚: 未推送无需回滚；推送后回滚 v267 前确认 settlePending=0（见 v267）。

## v267 — 2026-12-30（Codex 审查执行）
- commit: `4781804a`（8 文件，含仓库根 AGENTS.md、`src/core/{metrics,database,settle,backfill}.js`）
- 做了什么: SQL 计量层 queryOne/queryAll/execute/transaction 全量迁移（212 处无裸 exec）、分模块行读/行写报表（管理员「额度报表」/`POST /chat/metrics`）；六榜公共快照全房共享 60s、最近渔获内存有界 24、个人/图鉴缓存+增量合并；服务端两级限频（个人 30s/公共重建 60s，force 忽略）；结算事件表同事务落库、重启恢复只发一次；重连 lastId 增量补齐+退避、同名 join 零写；在线资料 per-user 缓存、热缓存广播零 SQL；fish_cast 先查攒批；投票批量 IN+GROUP BY；资料卡同目标 10s 限频；回填分批+进度同事务。AGENTS.md 152 行规范入仓。
- 测试实测: 本地同负载对比（fresh 空库）：10 人 join 下行 134 条/27,396B→75/16,774B；10 人开榜 p50 25.1ms→11.4ms；50 次开关面板公共 SQL 增量 0；20 次重连下行 60 条/8,980B→20/2,180B；全 bench 行读/写 v266 无计量不可测→v267 207/150（计量器实测）。单测 19、v267-test 15、settle-recovery 7（含 SIGKILL 后恢复两次只发一次）、smoke/fish/poll/member/agg、protocol/theme 全过；桌面+手机截图无溢出零错误。生产 SW `chat-cache-v103`、主页 200。
- 未验证: 生产分模块消耗与 CF 同窗对账（11:11 基线行读 1.17M/行写 14.1k）；10 人静置 30 分钟、5 人挂机 1 小时、10 倍数据量、降级模拟（→v268）。
- 回滚: 旧代码可读新数据，但回滚前必须确认 settlePending=0，否则未结算事件旧代码不处理。每竿 +1 行写（结算事件）换消除攒批丢失窗；公共榜延迟 ≤60s。

## v266 — 2026-12-30（索引瘦身 + 静态缓存头）
- commit: `5cdfc821`（4 文件，含 `public/_headers`；VERSION `2026-12-30.266`，SW v102，schema 20270102）
- 做了什么: schema 20261231→20270102 保证删索引 DDL 执行；删 14 个无查询/PK 前缀冗余索引并移除其 CREATE；buy_bait 两条 UPDATE 合并一条；`_headers` 静态缓存（index/sw/fish-content no-cache 防钉死，sweetalert 长缓存，webp 7 天）。
- 测试实测: fresh persist smoke/agg 10/10/fish/poll/member 全过，protocol/theme/config-sync 过；桌面 1280+手机 390 榜单截图无溢出零错误；生产 WS 版本 266、六榜有数据（10/7/10/10/10/10）、sw.js v102 + Cache-Control 生效。
- 未验证: art-data/icons 规则被 CF 改写为 max-age=0（更保守、无钉死风险，缓存收益未达预期）。
- 回滚: 回 v265 代码可读新数据；已删索引不会自动重建（新库不建、旧库已删），性能回退需单独评估。

## v265 — 2026-12-30（增量聚合重开榜单）
- commit: `9685e220`（3 文件，零种田/鱼缸/备份/口令代码泄漏，grep 0 命中；VERSION `2026-12-30.265`，SW v101，schema 20261231）
- 做了什么: `fish_board_agg` 增量六榜索引 ORDER BY LIMIT 10 重开（周榜改自然周：北京周一 00:00，口径变化）、`fish_collection` 图鉴汇总、`profile_stats` 战绩增量、在线 memberLevel 批量 IN、挂机补钓防伪（服务端 last_catchup 记账）、todayCount 读冗余字段、fish_catches 索引 7→1（明细写 8→3/行）、recordCatchAgg 入攒批、transactionSync、统一 alarm、擂台对话只广播+限频、资料卡点歌缓存+复合索引、react 限频；深色对比度等小修。
- 测试实测: fresh persist agg 10/10、fish/smoke/poll/member 全过；桌面+手机六榜截图无溢出零错误；生产版本 265、六榜回填成功（榜首 342 条）。每竿写约 2–3（原 6–10），开面板行读约百行内（原全表聚合数千–数万）。
- 未验证: 一次性成本（回填全扫 + 删 6 索引约 6×渔获总数行写）当日跳升幅度以 CF 后台为准。
- 回滚: 回 v264 六榜重新关闭；新增 agg/collection/stats 表旧代码忽略，数据不丢。

## v264 — 2026-12-30（额度止血）
- commit: `e336d62c`（3 文件；VERSION `2026-12-30.264`，SW v100，schema 20261230）
- 做了什么: 关闭钓鱼六榜（6 条 GROUP BY 全扫）、资料卡战绩（battles 全扫）、图片孤儿清理（三重 NOT IN）；积分榜保留（索引约 20 行）。每竿强制拉 fish_board 关闭（面板打开才刷）、补钓 `.hidden` 守卫 bug 修；在线查询改 `WHERE name IN (...)` TTL 10 分钟；历史 reactions 200→40；prune 持久化每小时+PK 阈值删；constructor DDL schema_meta 版本门；个人统计读冗余字段；fish_reel 总数重复计数修。行写攒批：状态内存累积、10 分钟 alarm/断开/消费前 flush，合并 UPDATE。
- 测试实测: fresh persist smoke/fish 全过，protocol/theme 过；手机 390 排行页「暂无数据」零 JS 错误；同 persist 重启 schema 门过；生产版本 264 验证。
- 未验证: 攒批丢失窗（DO 回收/部署重启最多丢 10 分钟状态进度，渔获明细不丢）——v267 结算事件已消除。
- 回滚: 回 v263 将恢复全扫聚合，行读有再次爆额度风险，不建议。

## v263 — 2026-12-30（导览审计 + 去重 force）
- commit: `f487a191f058a112136fde0f21b870daa1746763`（VERSION `2026-12-30.263`，SW cache v99）
- 做了什么: 钓鱼导览补鱼王时段/四季/宝物/ticker/天气/连击、礼物条目、临时消息说明；`send()` force 记录时间戳，上鱼/签到/擂台翻页后 force 刷新。
- 测试实测: fresh persist 全过；浏览器导览/日志零错误。
- 未验证: 每竿 force 拉榜单后被证为行读主凶（v264 已关）。
- 回滚: 回 v262 仅导览/去重差异。

## v262 — 2026-12-30（P0 钓鱼配置化）
- commit: `9e84371905937a794a116917a2ee17d1b9fb64f3`
- 做了什么: 单一内容源 `content/fish-content.json`（5 稀有度/30 鱼/概率线/词条/幸运/5 钓点+UP/季节/8 竿/5 饵/改装价/10 宝物/任务/11 成就），前端副本经 `scripts/sync-fish-content.mjs` 同步（`--check` 校验），服务端读配置、档位按 cuts 通用（神话档就绪）；修未定义 `sendFishBoard()`、fish-test 分裂钩断言。
- 测试实测: 13 项一致性全过、测试全过、浏览器截图核；生产配置先 404（部署延迟）后 200。
- 未验证: 配置拉取失败时装备/图鉴不渲染、无兜底。
- 回滚: 回 v261 恢复双写数据；推送必须含 `content/fish-content.json` 否则 Worker 构建失败。

## v261 — 2026-12-30（钓竿档位区分）
- commit: `b585ad344ba87b21ed828fdd7fc365373aa3fb62`
- 做了什么: 8 档竿宽度 56%→67%（桌面 ×0.78）+ 渐进滤镜/光晕（竹木 sepia→钛合金金光）。
- 测试实测: 截图核；smoke 全过。
- 未验证: 用户未确认新竿观感。
- 回滚: 纯前端样式，回 v260 无数据影响。

## v260 — 2026-12-30（钓竿场景重构）
- commit: `cffab9a5878ba7d0116df13c9a77f4356355a4fd`
- 做了什么: 竿放大（手机 60%/桌面 47%）、竿柄左下出画第一人称；浮漂缩小奶油红；鱼线 JS 按竿尖/浮漂真实坐标拟合（`fitRodLine()`，下垂曲线，resize+1.2s 重拟合）；摆动 0.8°。
- 测试实测: 5 钓点+手机/桌面截图核；smoke 全过。
- 未验证: 背景图自带竿（钓点 4 船）、桌面生产用户未核。
- 回滚: 纯前端，回 v259 无数据影响。

## v259 — 2026-12-30（装备空白修复 + 临时消息）
- commit: `15cbb3cd62d84f510d701f24502c7b2758017ad8`
- 做了什么: 新身份无 fishers 行时装备区空白根因修复（gearRow 兜底默认值）；临时系统消息 `persist=false` 只广播不落库（钻石进场/签到/点歌/擂台邀请与拒绝/切歌投票进度），重要事件仍落库（会员开通/稀有鱼/管理员操作/擂台开打与结果/礼物/戳一戳）；ticker 换行 CSS。
- 测试实测: 本地验证后推送（细节未核实）。
- 未验证: 用户未明确确认装备区恢复。
- 回滚: 回 v258 装备空白复现，不建议。

## v258 — 2026-12-29（索引补齐）
- commit: 未核实
- 做了什么: 新增 23 个索引（共 27 个、25 表），零 JOIN。
- 测试实测: 未核实（额度修复批次 v255–v258 整体仍不足，12-30 行读再次冲高，见 RETRO-2026-12-29-quota.md）。
- 未验证: 索引维护行写成本当时未评估（v265/v266 已瘦身）。
- 回滚: 未核实。

## v257 — 2026-12-29（客户端去重）
- commit: 未核实
- 做了什么: 客户端请求 15s 去重、typing 4s 节流。
- 测试实测: 未核实。
- 未验证: force 绕过去重问题当时未发现（v267 服务端限频解决）。
- 回滚: 未核实。

## v256 — 2026-12-29（缓存批次）
- commit: 未核实
- 做了什么: 在线资料 30s 缓存+失效、资料卡战绩 60s 缓存、prune 600s 门。
- 测试实测: 未核实。
- 未验证: 内存缓存在 DO 休眠后丢失、可能每请求重建（v265/v267 增量+共享快照解决）。
- 回滚: 未核实。

## v255 — 2026-12-29（额度修复第一批）
- commit: 未核实
- 做了什么: 重连退避上限 60s+抖动、删除 `globalSpecies` 全房统计、榜单/最近渔获 60s 缓存、reactions 最近 200、钓鱼索引。
- 测试实测: 未核实。背景：2026-12-29 晚 DO SQLite 行读 5.83M 超免费额度 5M/天，整站断连，用户决定等 UTC 午夜重置（12-30 08:00 恢复确认，在线 6→7）。
- 未验证: 当时未定位每竿强制拉榜单为主凶。
- 回滚: 未核实；回退将加重额度消耗，不建议。
