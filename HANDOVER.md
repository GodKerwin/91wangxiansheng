# HANDOVER.md — 聊天室交接文档（其他 AI 无缝接入）

> 生成：2026-12-30。所有者：徐力。接手顺序：本文件 → `AGENTS.md`（长期开发规范，强制）→ `REQUIREMENTS.md`（用户需求全同步）→ `ROADMAP.md`（排期）→ `CONTRIBUTING.md`（协作流程）→ `CHANGELOG.md`（版本记录）。冲突时：所有者当次指令 > AGENTS.md 红线 > REQUIREMENTS > 本文件。

## 1. 项目概况

- `chat.91wangjian.com` 聊天室，2026-12-28 上线，有真实访客在用。昵称免登录进屋。
- 同一 Cloudflare Worker 承载四域名：`91wangjian.com`/`www` 主页（哆啦A梦主题，**聊天室迭代不得影响主页**）、`wxq.91wangjian.com` 王者万象棋攻略站、`chat.91wangjian.com` 聊天室。
- 功能：文字/图片(≤5MB 视频)/语音(≤60s，会员更长)、表情回应、引用、@补全、在线列表、戳一戳、投票、签到积分、积分商城、一起听歌（OpenSubsonic 后端代理）、邀战擂台、9 套主题、机器人「哆啦A梦」（Workers AI）、礼物（Lottie）、会员（模拟扫码不真扣费）、钓鱼（重要玩法，见 §7）、管理员模式（`?admin=true`+口令）。
- **只用 Cloudflare 免费额度**，超限停服不自动扣费；不擅自升级付费版（所有者 2026-12-29 决定等重置不升付费）。

## 2. 仓库与部署

- 仓库：GitHub `GodKerwin/91wangxiansheng`，`main` 分支。**推 main → Cloudflare Git 直连自动部署**（`npx wrangler deploy`），约 1 分钟生效。推 main 等于上生产：**推送/部署/影响页面行为前必须经所有者确认**（当次点名的功能即该次确认）；其他 AI 走分支+PR，禁止直推 main。
- 不要重建已删除的 `.github/workflows/deploy.yml`（Actions 已废弃）。
- 本地开发：`npx -y wrangler@4 dev --local --port 8799 --persist-to /tmp/chat-qa-state`，打开 `http://127.0.0.1:8799/chat/`；生产根路径 `/` 也须验证资源路径（相对路径曾在根目录 404，资源用绝对 `/chat/...`）。
- 版本同步四处：服务端 `VERSION`、前端引用、`sw.js?v=`、SW cache 名。内容 JSON 改动跑同步脚本 `--check`（§10）。
- 部署验证：curl 线上 `sw.js` cache 名 + 页面版本标识 + 关键接口，再浏览器只读复核改动点。推送中断先核线上文件再决定重试，不盲目重推。

## 3. 架构

- Cloudflare Workers + **单 Durable Object 实例 `ChatRoom`**（`idFromName("main")`）+ 内置 SQLite + WebSocket Hibernation API。聊天/积分/钓鱼/音乐/会员/擂台共享同一 DO 与同一份免费额度——任一功能打满行读，全站聊天断连（2026-12-29 事故，复盘 `docs/RETRO-2026-12-29-quota.md`）。
- 服务端 `src/index.js`（入口/路由/业务）+ `src/core/`：`database.js` 计量数据访问层（queryOne/queryAll/execute/transaction，游标 rowsRead/rowsWritten 计量）、`metrics.js` 分模块额度统计（管理员「额度报表」/`POST /chat/metrics`）、`settle.js` 结算事件（防攒批丢失、重启恢复只发一次）、`backfill.js` 增量回填、`quota.js` 降级阶梯。业务模块渐进拆分中，禁止一次性重写。
- 前端 `public/chat/index.html` 单文件；美术 `public/chat/art-data.js`（约 1.58MB，拆分懒加载待做，见 §9）；钓鱼内容单一数据源 `content/fish-content.json` → `scripts/sync-fish-content.mjs` 同步 `public/chat/fish-content.json`。
- 身份双轨：localStorage 按域名+浏览器隔离（同浏览器一身份）；服务端资料按昵称、资产按 `clientId`。清数据/换浏览器看似新用户，改回原昵称恢复资料但资产不跟随；封禁按 clientId 可被清数据绕过。存档口令恢复在功能分支未上线。
- 数据：SQLite 约 25+ 表（messages/images/reactions/mutes/bans/feedback/avatars/bot_*/poke_texts/signatures/song_log/battles/battle_state/music_state/announcement/members/points/polls/poll_votes/fishers/treasures/fish_catches/cosmetics/member_orders/schema_meta/fish_board_agg/fish_collection/profile_stats/结算事件表等）。零 JOIN；增量聚合表替代全表扫描；`fishers.total`/`quest_count` 是承重冗余字段（攒批 flush 与补钓必须维护）。
- Schema 版本门：构造器命中只读 `schema_meta` 1 行跳过 DDL；**新增表/列/索引必须 bump schema 版本号**，否则新 DDL 永不执行（合并功能分支时尤其注意，版本号以生产代码为准核对，勿凭记忆）。
- 缓存：公共榜全房共享 60s 快照、presence 逐用户缓存写时失效、最近渔获内存有界 24、资料同目标 10s 限频+短缓存、公共/个人数据分离防串用。服务端限频在 SQL 之前（个人 30s/公共重建 60s 两级），客户端 force 不得绕过。
- Alarm 全 DO 只有一个，统一调度取最小到期（音乐切歌与钓鱼 flush 共用），禁止各功能直接 setAlarm 覆盖；DO 内禁止 setTimeout/setInterval 保活。
- Workers Logs 已开（免费档 0.5GB/天、7 天保留、到顶停摄入不扣费不停站）；Traces/Issues 关。

## 4. 当前版本（2026-12-30）

- **生产 v269**（VERSION `2026-12-30.269`，SW `chat-cache-v105`，commit `9907b5a8`）：钓鱼扩展包 P1 上线。
- v268（SW v104）：优化剩余项——降级阶梯（50/70/80/90% 分档）、验收剩余实测、业务模块渐进拆分、生产消耗同窗核对；钓鱼播报改史诗+；鱼图切图残片修复全员居中。
- v267：Codex 审查执行——SQL 计量层全迁移、公共榜共享缓存、服务端限频、结算事件、重连 lastId 补齐、presence 缓存、poll 批量、AGENTS.md 入仓。
- v264–v266：额度止血（关榜单→增量重开、攒批写入、索引瘦身、静态缓存头）。v255–v263：额度初修、配置化 P0、导览审计。
- 每版细节以 `CHANGELOG.md` 为准（强制登记，无记录不发版）。

## 5. 已完成 / 进行中 / 排期顺序

**顺序定规（所有者 2026-12-30）：优化 → 钓鱼扩展包（已上线）→ 种田+鱼缸 → 咸鱼之王式养成。** 优化未完成前新功能存单独分支；大功能打磨完整再发，不做一点发一点。

- 已上线：聊天全套、钓鱼 v1+扩展包 P1、额度治理 v255–v269、每小时审计（10:00–19:00，含额度监控）。
- 功能分支（本地完成待合并）：种田+鱼缸（12 作物/地块/偷菜、鱼缸养成/繁殖/装饰/墙，美术 73 文件懒加载，30 天模拟已调参）；数据库备份/恢复+存档口令。合并前置：移植最新架构（计量层/限频/结算事件/降级）、板面查询优化（farm/aquarium board 全表扫描须先优化）、schema bump、额度评估、全回归、所有者确认。已知分支 bug：`aquaSettle` 会把对方鱼缸名覆盖为空串，合并时修。
- 后续：鱼市交易（紧跟扩展包，神话鱼出口）→ 钓鱼 P2（渔业等级/周常周榜/月赛季/成就二期/称号）→ 种田鱼缸合并、烹饪/小馆 → P3 社交（全房事件/赠送/钓鱼擂台）、P4 节日限定鱼 → 咸鱼之王式鱼将养成（美术量最大）→ 结构优化（art-data 拆分、图片外置评估、保留策略）。
- 待所有者决策：钓鱼数值包 B（补钓上限/加成封顶/稀有积分下调，影响存量玩家，未拍板不实施）；会员面板打开即生成二维码是否改确认后生成；doupo 参考方式（无 license，只学设计不照搬）。

## 6. 用户全部需求与规矩（摘要，全文 REQUIREMENTS.md）

- 推送确认、公告放顶部公告栏不发聊天消息；主页不动；有疑问及时汇报不闷头猜；未确认不上站直接列明。
- 验收：每次改动浏览器验证对应处、发布前实测最新修改点、桌面 1280+手机 390 截图亲眼看、浮层不溢出、图标文字同高居中、实测估算分开禁止估算冒充实测、质疑 bug 站审核角度查证据链、大功能同步导览+更新日志（日志只记重大、导览不含管理员）。
- 产品：专业成熟感，幼稚图标/emoji 占位/简单特效/玻璃拟态会被否；先联网学竞品/GitHub 再动手；不特意靠哆啦A梦主题；实色面、少冗余小字；弹窗 SweetAlert2 不用原生；toast 在弹窗之上；余额实时。
- 会员：模拟扫码不真扣费、无模拟支付提示、只能扫码；黄金 ¥128/30天、铂金 ¥328/90天（默认）、钻石 ¥648/365天。
- 身份/备份：存档唯一口令自动生成用户可改；备份存维护方机器；Logs 可开。
- 协作：聊天室事只在「聊天室」会话；浏览器复用标签查完关、视频静音；登录平台停登录页等所有者；不知网址先搜索不猜。

## 7. 钓鱼定规

- 重要玩法持续迭代；挂机为主，张力小游戏不做；无保底。冷却 30s 服务端强制；离线补钓服务端 `last_catchup` 记账（客户端 since 不可信）。
- 命名真实专业（真实物种/饵/竿材）；图鉴/列表按品质排序、新增按品质插入不追加末尾；计数口径全站一致（渔获行数）只区别时间范围，可见数字下降提前说明；周榜为自然周（北京周一 00:00）。
- **播报：只有史诗及以上（rarity>=3）才播报，史诗以下一律不报，发光/棱彩/异色词条无例外**；ticker+系统播报冷加载/入池/展示全部 rarity>=3；同人同鱼 5 分钟合并、全房每分钟最多 1 条+1 条聚合、ticker 可关闭、走内存不查库。不重要当次提醒不落库（进房/签到/点歌/邀战广播即可）；重要事件落库（会员开通/管理员操作/礼物/戳一戳/擂台结果）。
- 扩展包 P1（v269 已上线）：鱼 50 种（含神话 5：鲲/龙鲤/九尾锦鲤/玄武龟/麒麟鱼）、钓点 7（+冰川湖 600 条/火山温泉 1000 条）、竿 10 档（+石墨烯/陨铁）、饵 7 种（+玉米粒/路亚假饵）、宝物 20。**神话基本钓不到**：基础约 0.03%/竿、上限 0.05%、装备加成大幅衰减、UP/季节不放大、无保底——极稀缺保交易意义。
- 鱼王窗口每小时 10 分钟（9:00–19:00）显示具体时段；钓点背景高质量；钓竿不简陋、大小自然、微弯动效、各钓点各竿截图看。
- 内容只改 `content/fish-content.json` + 同步脚本，禁止前后端硬编码两份。

## 8. 开发规范与额度（全文 AGENTS.md）

- 硬限：DO 请求 10 万/天（WS 入站 20:1）、时长 13000 GB-s/天、**行读 500 万/天、行写 10 万/天**、00:00 UTC（北京 08:00）重置；超限账户级停服。正常目标行读 150 万/行写 3 万，业务预算表见 AGENTS §1。**行写是第一约束**（agg 六索引+结算事件，每竿约 7 写量级）。
- 数据库：每表有索引、查询走索引（EXPLAIN 出 SEARCH）、零 JOIN、禁止无界扫描/N+1/大偏移/无条件定时查库；单表索引 ≤6；高频写合并 update 不逐字段、缓存+攒批（≤10 分钟）；增量聚合替代实时聚合；多表写 transactionSync；SQL 走计量层无裸 exec；新查询三问（走索引吗/扫多少行/频率）。
- 缓存/限频/重连/alarm/资产一致性见 AGENTS §3：事件推送优先、限频在 SQL 前、重连 lastId 补齐、资产扣发原子幂等+结算事件、读积分前 flush。
- 降级阶梯：<50% 正常；50–70% 告警延长非核心缓存；70–80% 降榜单刷新限昂贵查询；80–90% 暂停高消耗自动任务；≥90% 保聊天与必要资产、拒绝不可靠新操作。配置可撤销、页面提示、恢复分批。
- 开发前评估（AGENTS §6）：触发/频率、表索引迁移、单次与 10/30/100 人日耗、缓存失效、重复/断网/重启/额度不足行为、测试与未验证项，答不上不上线。
- **发版后异步性能检查（强制，2026-12-30 定规）**：每版提交后异步核对规范清单（计量层/索引/攒批/缓存失效/限频/alarm/配置单一来源/SW 同步/播报定规等）+ 查看 CF 监控（行读/行写/请求/Errors/Duration/存储、增速万/小时、推算当日爆量）+ 服务端 metrics 同窗对照；实测估算标注；**阈值：行读增速 >20 万/小时或行写 >8000/小时或推算当日爆额度 → 立即红旗汇报+关闭/降级建议**；正常一句话简报；结果记入 CHANGELOG 该版条目。拿不到监控明说卡点禁止猜数。
- CF 监控实测基线（2026-12-30 11:56 CST）：行读 1.18M/5M（23.6%）、行写 16.97k/100k（17%）、请求 3.37k、Errors 233、存储 659.46kB、Duration 3.51 GB-s；11:11 基线 1.17M/14.1k，45 分钟增速行读约 13k/h、行写约 3.8k/h（含 v268/v269 部署）。按此速推算（估算非实测）到 UTC 重置行读约 1.44M 安全、**行写约 93k 接近上限需盯**。Worker 今日 8.09k 请求错误率 86.1%（含凌晨额度耗尽时段，不代表当前代码错误率）。
- 每小时审计 10:00–19:00：可用性/版本、桌面+手机面板、额度增速投影；干净一行、问题列明本地先修推送等确认。

## 9. 已知问题 / 未验证（发版后性能检查发现，排期待修）

1. 买竿/饵等非钓鱼多表写未包 transactionSync——崩溃窗口扣分不发货风险，需全站扫多表写。
2. quota `updated_at` 两无用索引，每次 flush 多 2 写，删。
3. recent 冷加载 `rarity>=3` 无索引 SCAN 靠 LIMIT，补索引或改查法（注意加索引行写成本）。
4. typing 服务端未节流；rateOk 按连接计，多连接可绕限频，改按身份+房间。
5. music/battle/announcement join 三连查无缓存，加缓存/合并。
6. `art-data.js` 1.58MB 超 500KB 拆分线，拆分懒加载。
7. 行写仍第一约束（agg 六索引+结算），新功能评估必算行写；agg 索引瘦身评估。
8. 其他未验证：神话概率长周期实测；真机手感（会员扫码、主题、历史滑动、钓竿 v260/v261、播报新门槛）；暗色输入框 placeholder、主题弹窗关闭钮、钓鱼弹窗 Esc/页签记忆（小时审计遗留）；配置 JSON 拉取失败时装备/图鉴不渲染无兜底；图片 BLOB 在 SQLite 无保留策略；备份 token 未放置、每周备份 cron 未设（待分支合并）。
9. 回滚注意：旧代码能读新数据，但回滚前确认结算事件 settlePending=0，否则未结算事件旧代码不处理。

## 10. 测试验收与常用命令

```bash
npx -y wrangler@4 dev --local --port 8799 --persist-to /tmp/chat-qa-state   # 本地，/chat/
python3 qa/protocol-check.py && python3 qa/theme-check.py
node scripts/sync-fish-content.mjs --check        # 内容配置同步检查
node qa/smoke.mjs                                 # + member/poll/fish/agg 等，新鲜 persist 每跑
node --check src/index.js
curl -s https://chat.91wangjian.com/sw.js | head -1   # 生产版本核对
curl -s https://chat.91wangjian.com/chat/fish-content.json  # 生产配置核对
```

- 发版清单全文 `qa/CHECKLIST.md`：影响面+同类扫、静态检查、功能脚本、桌面 1280+手机 390 截图亲眼看、浮层/长昵称/深色/溢出、九主题抽查；推送后生产复核；测试不往生产发消息、数据删净。
- 额度验收 10 项见 AGENTS §7.1（10 人静置/连续聊天/同开榜/50 次开关面板/20 次重连/5 人挂机 1h/故障恢复/10 倍数据/降级模拟/灰度开关）；回报格式表见 §7.3。
- 本地僵尸 wrangler 会 respawn workerd，杀父进程并确认端口清；smoke/fish 需新鲜 persist。

## 11. 美术标准

- 预算 ¥0，免费可商用现成素材打底保套装一致，AI 只补缺口且达样张精细度下限（草莓四阶段/农场场景，`docs/research/SAMPLES.md`），模糊/低细节/风格不一致否；每张过联系表逐张查。
- 像素风禁用（与写实绘画风冲突）；特效/浮漂找网上成熟资源不自研低质版；专业成熟感，幼稚/emoji/玻璃拟态否。
- 鱼图全员居中、无切图残片、规格风格一致（240×180 归一）；新鱼联系表核对后才上线。
- 素材逐项核 LICENSE 记台账 `docs/research/ASSET-LEDGER.md`；无 license 不照搬（doupo 教训）；绝不用咸鱼之王原版素材；付费/禁再分发素材只记链接不入仓不进 `public/`。调研成果强制入仓 `docs/research/`。

## 12. 密钥与禁止事项（不写密钥值）

- 密钥只走 Worker secret/环境变量，**禁止入库、禁止写进文档/聊天**：音乐 `MUSIC_TOKEN`、管理员/公告 token（哈希校验）、备份 token（合并后放 `~/.config/chat-backup/token` 或环境变量）、Cloudflare/GitHub 账号凭据。备份文件含全部用户数据与口令哈希，600 权限，永不进公开仓库。
- 禁止：未经所有者确认推送/部署/发公告；直推 main（其他 AI）；清空用户数据/擅自升级套餐/永久关功能解额度；往生产发测试消息；猜网址/自行填登录凭据；估算冒充实测；无 license 素材照搬；改主页/攻略站（聊天室任务内）；重建 Actions workflow。
- 管理员口令、token 值任何情况下不向用户/第三方复述；需要时让所有者本人操作。

## 13. 文件地图

| 路径 | 内容 |
|---|---|
| `AGENTS.md` | 长期开发规范（必读，含预算/降级/发版后性能检查） |
| `REQUIREMENTS.md` / `ROADMAP.md` / `CONTRIBUTING.md` / `CHANGELOG.md` | 需求 / 排期 / 协作 / 版本记录 |
| `HANDOVER.md` | 本文件 |
| `src/index.js`、`src/core/` | 服务端入口与核心模块 |
| `public/chat/index.html`、`public/chat/art-data.js`、`public/chat/sw.js`、`public/_headers` | 前端、美术、SW、缓存头 |
| `content/fish-content.json`、`scripts/sync-fish-content.mjs` | 钓鱼配置单一来源与同步 |
| `qa/` | CHECKLIST 与测试脚本（smoke/member/poll/fish/agg/farm/aquarium/savekey/sim-30d） |
| `docs/QUOTA-*.md`、`docs/OPTIMIZATION-PLAN.md`、`docs/RETRO-2026-12-29-quota.md` | 额度规范/审计/排期/复盘 |
| `docs/FISHING-EXPANSION.md`、`docs/FARM-AQUARIUM-DESIGN.md`、`docs/BACKUP.md` | 扩展/种田鱼缸/备份设计 |
| `docs/research/` | 素材台账/调研项目/样图/待调研（接着调研入口） |
| `wrangler.toml` | Worker 路由（四域名，改前确认影响面） |

本地工作区（维护方机器，不在仓库）：staging 与各版本包、功能分支快照、美术源图与截图——以仓库代码为准，本地包可能与生产分叉，热修从生产干净版拉取最小改动，勿整文件覆盖。
