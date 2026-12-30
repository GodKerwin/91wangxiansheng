# 聊天室 DO SQLite 额度审计（QUOTA-AUDIT）

- 日期：2026-12-30。只读审计，未改代码。
- 范围：`src/index.js`（2564 行，337 处 `sql.exec`/跨行 `.exec`，40 张表，48 个二级索引）+ `public/chat/index.html`（5427 行，客户端请求频率）。
- 版本口径：本地文件头是 `2026-12-30.263-local-farm`（未发布，含 v264 钓鱼攒批层 + 种田/鱼缸/存档口令/增量聚合）。生产 v264 已止血项（榜单关→增量聚合重开、presence 在线查、reactions 限 40 条、prune 落库、schema 版本门、钓鱼状态攒批 10min flush）在本文件中均已确认存在，下文只报**剩余**问题。
- 额度口径（据 RETRO-2026-12-29-quota.md 后台实测）：行读 500 万/天、**行写 10 万/天**。行写比行读紧一个量级，是下一道墙。
- 估算口径：行读 = 扫描/返回行数（含索引条目，如 `COUNT(*)` 扫过的匹配索引行）；行写 = 表行 + 二级索引条目（按 D1/DO SQLite 计费口径估算；若后台口径不含索引，绝对值下调、相对排序不变）。`last_insert_rowid()` 按 1 次查询计。N = 在线人数（近期约 6–7），F = 挂机钓鱼人数，单人钓鱼上限 120 竿/小时（30 秒冷却）。
- 分级：P0 = 能单独打满日额度；P1 = 高频路径明显浪费/随数据增长恶化；P2 = 中低频可顺手优化。工作量 S ≤ 半天、M = 1–2 天、L = 需设计/数据迁移。

## 结论先行

v264 止血后，**行读的头号大户是客户端每竿 force 拉 `fish_board`**：它绕过 15 秒去重、触发服务端先 flush 攒批（攒批被自动绕过）、且面板里 `todayCount` 是对今日渔获的 `COUNT(*)` 全扫描，随挂机时长二次方增长。**行写的头号大户是每竿的索引写放大**：`fish_catches` 一次 INSERT 带 7 个二级索引（其中 5–6 个已无查询使用），加上 `fish_collection`、`fish_board_agg` 每竿 upsert（agg 带 7 个索引）。按现行代码，5 人开着钓鱼面板挂机 8 小时 ≈ 行读 300 万 + 行写 9.6 万，行写先打满。

---

## 一、大户 Top 清单（按危害排序）

| # | 位置 | 触发×频率 | 单次行读/行写估算 | 问题类型 | 优化建议 | 量 |
|---|---|---|---|---|---|---|
| 1 | 客户端 `index.html:4667`（另 4190 catchup 后）+ 服务端 `index.js:1232-1275` fish_board | **每竿**（面板开着时 fish_result 后 force 刷新，绕过去重） | 读 150–240 + todayCount（见 #2）；写：flush 攒批 3–4 | 客户端高频请求 + 无缓存 + 攒批被绕过 | 每竿只本地更新 recent/me/quest（fish_result 已带 total/points/quest）；整面板改为开面板/切 tab/60 秒节流刷新；服务端 boards+top+recent 共享缓存 30–60 秒 | S |
| 2 | `index.js:1264` todayCount、`:1302` quest_claim count | 每竿（随 #1）/ 领任务时 | 读 = 今日渔获数，挂机 8h 达 960/次；全天累计 O(C²/2)，单人 8h ≈ 46 万读 | COUNT 全扫描（走 (client_id,ts) 索引但逐条扫） | 用攒批/fishers 已有的 quest_count（catchup 需补记 quest_count）；或 agg 表加 day_count/day_start 增量维护 | S |
| 3 | `index.js:1170` fish_catches INSERT + 索引定义 `:77-78,97-100,146` | 每竿（split 时 ×3）；catchup 一次至多 480 条 | 写 1+7 索引 = 8/条；catchup 480 条 ≈ 3840 写 | 索引写放大（name/rarity/fish/weight/ts/client 六个索引当前无查询使用，client 被 client_ts 覆盖） | 只留 `idx_fish_client_ts` + 新增 `(client_id,in_aquarium,rarity DESC,id DESC)`（供鱼缸候选，见 #6）；DROP 其余 6 个。写 8→3/条 | S |
| 4 | `index.js:199-216` recordCatchAgg | 每竿 / catchup 每鱼种 | 写：collection upsert 1+1 冗余索引 + agg upsert 1+至多 7 索引（total/week/score 每竿必变）≈ 6–10 | 高频写可攒批 + 冗余索引 | agg/collection 增量并入 `_fishBatch`，随 10min flush 一起落（明细行已落库，丢失窗口与状态一致）；删 `idx_collection_client`（PK 前缀冗余）、`idx_agg_name`（无查询） | M |
| 5 | `index.js:1233,1054,1188,1278,1297` flushFishBatch 前置 | 每次开 fish_board/gear/trait/quest/catchup | 写 fishers upsert + points 读+写 ≈ 3–4，且使 10min 攒批在面板开着时退化为每竿落库 | 攒批被读路径绕过 | fish_board 改为内存合并攒批增量展示，不 flush；仅消费积分（gear/trait/quest/catchup）才 flush | M |
| 6 | `index.js:379` aquaBoard catches 查询；`sendAqua` `:1318` | 每次开鱼缸 + **每个鱼缸动作后**（add/remove/rename/feed/water/decor/expand） | 读 = 本人全部渔获行数（挂机钓手可达数千–数万）后排序取 30；无复合索引 | 全表扫（按人）+ 重复查 | 加 `(client_id,in_aquarium,rarity DESC,id DESC)` 索引（与 #3 同一索引）；动作后回包不带 catches 列表，仅开面板拉 | S |
| 7 | `index.js:274-296` farmBoard + `sendFarm` `:1317` | 每次开农场 + **每个农场动作后**（逐块种地 = 每块一次） | 读 50–90（地块≤24+库存+双日志各 10+points+state+recommend）；写 2（farmState upsert + last_seen） | 全量重建 + 逐字段写 | 动作回包只带变化地块/库存增量；recommend 与被偷/帮工日志仅开面板时带；last_seen 仅有新通知或节流 10min 写 | M |
| 8 | `index.js:235` farmState / `:312` aquaState | 几乎每个农场/鱼缸动作多次（harvest 一次内 farm_state 写约 5 次、读 3 次） | 每次 = upsert 写 1（名字没变也写）+ SELECT 读 1；addExp 再重复一遍 | 逐字段 update / 重复查 | 先 SELECT、缺行才 INSERT、名字变化才 UPDATE；或 `INSERT ... DO NOTHING RETURNING`；addExp 接受已读到的 state 不重查 | S |
| 9 | `index.js:297-310` farmRecommend / `:391-402` aquaWall | 开面板（60 秒内存缓存，harvest/steal/like/add/remove/decor 会失效；休眠即丢） | 缓存未命中：farm_state 全表扫排序（无 level 索引）+ 30 次地块查询；aquarium_state 全表扫（无 likes 索引）+ 20×2 次查询。读数百行 | 全表扫 + N+1 + 缓存易失效 | 加 `farm_state(level DESC)`、`aquarium_state(likes DESC)` 索引；地块/鱼数改一条 GROUP BY 聚合查询；缓存失效改为只标脏、TTL 到期再重建 | S |
| 10 | `index.js:912-943` broadcastPresence | 每次连接（join 前一次）+ join + close + error + 商店/签名/头像/改名/管理员/会员 | members IN 查读 ≤N 行**每次都不缓存**；sig/avatar/cosmetics 三表 IN 查 120 秒缓存重建读 ≤3N | 重复查 + 无缓存（members） | members 并入同一 120 秒缓存，会员开通/撤销时失效；连接未 join 时不广播；error 后 close 双广播去重 | S |
| 11 | `index.js:859` 连接首包 + `:439-469` history | 每进屋/每次重连 | 读：announcement+music+battle 各 1 + messages 40 + reactions 分组（40 条消息的全部反应行）+ 每条投票消息 pollSnapshot 2 查（投票行全扫） | 单例无缓存 + N+1（poll） | music/battle/announcement 内存 write-through 缓存；poll 改两条批量查询（polls IN + votes GROUP BY poll_id,choice）；重连风暴时 history 快照缓存 5–10 秒 | S |
| 12 | `index.js:1001-1033` join | 每进屋 | 读约 7（ban、memberUntil、memberLevel 重查同一行、pointsRow、ensureSaveKey、presence members）；写 2（members/points 名字无条件 UPDATE，带名字索引） | 重复查 + 无条件写 | memberUntil+memberLevel 合一查；名字未变不写（pointsRow 已带 name 可比对）；ensureSaveKey 结果记 attachment | S |
| 13 | `index.js:1905` mute 查 + `:2368,2332,1721` memberLevel | **每条消息**（msg/image/video/voice/music_add/poke 先查 mute） | 读 2/条（mute 1 + member 1）+ 写 messages 1+2 索引 | 高频重复查 | memberLevel join 时算好存 attachment（会员开通/管理员变更时更新在线 attachment）；mute 内存缓存 + 禁言/解禁时失效。消息路径降为 0 读 | S |
| 14 | `index.js:1216` fish_catchup 循环 INSERT | 回前台时（客户端 visibilitychange，>90 秒） | 至多 480 条 × 写 8（索引）≈ 3840 写 + treasure 逐条 upsert；25 次满额 catchup ≈ 行写日额度 | 索引写放大（同 #3）+ 逐条写 | 随 #3 删索引后降至约 1440；treasure 按物品合并计数后 upsert；多行 VALUES 只省语句数不省行写，不必做 | S |
| 15 | `index.js:2284-2302` react | 每次点反应，**无频率限制** | 读：exists 1 + 分组计数扫该消息全部反应行；写 1（+2 冗余索引） | 重复查 + 无限流 + 冗余索引 | 计数走内存增量广播（不回查分组）；加 rateOk（如 10 次/10 秒）；删 `idx_reactions_msg`（PK 前缀冗余）、`idx_reactions_name`（无查询） | S |
| 16 | `index.js:1731-1742` poll_vote | 每次投票/改票 | pollSnapshot 两次：poll 1 + votes 分组全扫该投票全部票行 ×2 + mine 1；写 1（+1 冗余索引） | 同一数据重复 SELECT | 投票前只查 poll 行校验；计数内存维护增量广播；删 `idx_poll_votes_poll`（PK 前缀冗余） | S |
| 17 | `index.js:523-546` music/battle 单例 + `:2012` music_ended + `:2075` battle_talk + `:2098` battle_finish + `:2109` battle_cheer | 点歌/切歌/暂停/投票切歌；歌曲结束时**每个在线客户端都发** music_ended；擂台结束每个客户端发 battle_finish；助威 6 次/10 秒/人；擂台对话无限制 | 每次 music()/battle() 读 1 行大 JSON；saveMusic/saveBattle 整行写 1（music 队列≤30 首约数 KB，battle 含至多 60 回合 events 约 10–20KB）；music_ended/battle_finish 为 N 次重复读 | 大 JSON 整行写 + 无缓存 + 全员重复上报 | 单例内存缓存 write-through 后 N 次读归零；skipVotes、battle talk 只存内存广播、阶段切换才落库（talk 丢失可接受或 30 秒攒批）；music_ended 已有 alarm 兜底推进，客户端上报可删或仅点歌人发 | M |
| 18 | `index.js:221-232` addPoints/pointsRow（14 处调用） | 钓鱼 flush、种田、鱼缸、商店、任务等所有积分变动 | 每次读 1 + 写 1（绝对值 upsert）；多处 handler 先 pointsRow 再 addPoints 内重读（plant/expand/process/aqua_feed/expand/decor/feed_visit） | 重复查 + 可合并 | 改单语句增量 upsert `points = points + excluded.points ... RETURNING points`，免预读；handler 已读的余额直接传参 | S |
| 19 | `index.js:471-492` prune | 每小时（落库时间戳门控，已止血） | 三条 DELETE 的 NOT IN 子查询：reactions 全扫 + images 全扫（blob 表）+ messages 扫 500；读约 1–3 千/次 | 全表扫 | 先查阈值 id（第 500 条），改 `WHERE msg_id < ?` / `WHERE id < ?`；images 改 NOT EXISTS 或按 id 阈值 + 头像引用保留 | S |
| 20 | `index.js:2158-2185` profile | 点头像/昵称（中频） | 9 查：messages 按 name 聚合扫本人全部消息（表上限 500）、song_log 按 name 扫本人全部点歌（无 (name,id) 索引、表无上限）、members MAX 查两次、points MAX 查两次、sig/avatar/stats 各 1 | 重复查 + 缺索引 | members/points 各合一查；加 `song_log(name,id DESC)` 替 `idx_song_log_name`；结果缓存 60 秒 | S |

### 场景测算（现行代码）

| 场景 | 行读 | 行写 | 说明 |
|---|---|---|---|
| 1 人开面板挂机钓鱼 8h（960 竿） | ≈ 60 万（面板 150/竿 + todayCount 均值约 480/竿） | ≈ 1.9 万（约 20/竿） | todayCount 二次方项占大头 |
| 5 人同上 | ≈ 300 万 | ≈ 9.6 万 ≈ 日额度 | **行写先打满** |
| 1 人关面板挂机 8h | ≈ 1 万 | ≈ 1.5 万 | 面板 force 刷新是行读主因，索引是行写主因 |
| 1 次满额 catchup（480 竿） | 小 | ≈ 3950 | 约等于 200 竿实时钓鱼的写量 |
| 做完 P0（#1–#5）后 1 人挂机 8h | ≈ 1 万 | ≈ 2400（每竿仅 catches 明细 2–3 写） | 5 人 8h 写约 1.2 万，额度余量充足 |

---

## 二、按触发路径逐条分级

### 高频：每竿（30 秒/人，挂机自动）

| 路径 | 位置 | 读 | 写 | 问题与建议 |
|---|---|---|---|---|
| fish_cast | `index.js:1088-1103` | fishers 1（攒批里已有 last_cast 仍查库） | 0 | 攒批命中时跳过查库（S） |
| fish_reel 成功 | `index.js:1105-1185` | fishers 同一行查 2–3 次（total/best、gear、quest）+ aquaBuff 扫本人鱼缸鱼（≤32 行，`:384-390`）+ scheduleFishFlush 内 music() 1（`:519`）+ pointsRow 1 ≈ 6–18 | catches 8（索引）+ collection 2 + agg 至多 8 + 稀有播报 sysMessage 3 ≈ 18–22 | fishers 合一查并缓存 gear 于攒批；aquaBuff 按 client 缓存、鱼缸变更时失效；points 余额攒批内维护免查；music 单例缓存后 schedule 免读。agg/collection 攒批见 #4 |
| fish_reel 脱钩 | `index.js:1114-1121` | fishers 1 | fishers 写 2 次（upsert last_cast + update combo=0） | 合并为一条 upsert；且应同步攒批避免 flush 回滚（S） |
| fish_result 后面板刷新 | 客户端 `:4667` | 见 #1/#2 | flush 3–4 | 见 #1/#5（P0） |
| fish_catchup | `index.js:1187-1230` | gear 1 + aquaBuff 扫鱼 + addPoints 读 1 | 480×8 + treasure 逐条 + agg/collection 按鱼种 + points/fishers 各 1 | 见 #14；另 catchup 不记 quest_count/best，与 #2 修复一并处理 |

### 高频：每消息 / 每反应 / presence

| 路径 | 位置 | 读 | 写 | 问题与建议 |
|---|---|---|---|---|
| 文本消息 | `index.js:2349-2382` + mute 门 `:1903-1910` | mute 1 + memberLevel 1 + prune 内存门（休眠唤醒后首条多 1 读 prune_ts） | messages 1+2 索引（name/ts；ts 索引无查询可删） | 见 #13；`RETURNING id` 替 last_insert_rowid（全仓 10 处） |
| 图片/视频/语音 | `index.js:2304-2347` | mute 1 + memberLevel 1 | images 1（blob 至多约 450KB/5MB）+ messages 3 | 同上；images 的 idx_images_ts 无查询可删 |
| 系统消息 sysMessage | `index.js:624-634`（23 处调用：稀有鱼、签到、戳、礼物、擂台、会员…） | prune 门同上 | messages 3/条 | 礼物（3 次/10 秒/人）、戳（5 次/10 秒/人）每条都落库；可改 persist=false 仅广播，历史里不留（产品取舍，S） |
| 机器人 @ 回复 | `index.js:2384-2431` | bot_usage 1（违规时 bot_strikes 1） | bot_usage upsert 1 + botSay messages 3 | 日上限 200 次，总量小；用量计数可内存攒批每小时 flush，但要防休眠丢失导致超发 AI 额度，优先级低（P2） |
| react | `index.js:2284-2302` | 见 #15 | 见 #15 | 无限流是主要风险 |
| typing | `index.js:2280-2283`，客户端 `:4427` 4 秒节流 | 0 | 0 | 已最优，不动 |
| presence 广播 | `index.js:912-943`，14 处调用 | 见 #10 | 0 | 另注意缓存正确性：120 秒缓存只含重建时在线者的 sig/avatar/cosmetics，新进屋者在缓存期内可能缺头像/签名；修复时改为只查缺失名字并合并 |
| 进屋 join | `index.js:987-1041` | 见 #12 | 写 2 | 见 #12 |
| 连接首包 | `index.js:859-861` | 见 #11 | 0 | 未 join 先广播 presence 一次，join 后再广播，合并 |
| 离开/出错 | `index.js:2432-2447` | presence members 查；最后一人离开时 music() 1 | flush 攒批（必要）+ 可能 saveMusic 1 | error+close 双广播去重 |
| history_more | `index.js:2264-2269`，客户端 `:3885-3894` | messages 30 + reactions 分组 + poll N+1 | 0 | 客户端仅用户上滑后触发（无静默预加载），阈值 1.5 屏链式拉取；poll 批量化见 #11 |

### 中频：开面板 / 点按钮

| 路径 | 位置 | 读 | 写 | 问题与建议 |
|---|---|---|---|---|
| fish_board 开面板 | `index.js:1232-1275` | 六榜各 10 + top 重复查 total 榜再 10（`:1247` 与 boards.total 同查询）+ recent 24 + fisher 1 + collection 至多约 120（30 鱼种×词条前缀）+ todayCount 全扫 + points 1 + treasures | flush 3–4 | 删 top 重复查询（复用 boards.total）；boards+recent 共享缓存；collection 仅开图鉴 tab 时拉或缓存；客户端 15 秒去重已有（`:4106-4114`）但 force 绕过 |
| fish_gear | `index.js:1053-1086` | fishers 查 2 次（g、g2 同一行）+ points 1 + set_spot 时 agg 1 | INSERT DO NOTHING 尝试 1 + buy_bait 时 fishers 写 2 次（bait_owned、bait 可合并）+ points 1 | g2 用内存拼装免重查；buy_bait 两写合一（S） |
| fish_trait / quest_claim | `index.js:1277-1313` | trait：fishers 1 + pointsRow 至多 3 次；quest：fishers 1 + today count 全扫 + points 1 | points/fishers 各 1 | pointsRow 去重（addPoints 返回值复用）；count 见 #2 |
| points_board | `index.js:1695-1702` | points 前 20（走 points 索引）+ 本人 1 | 0 | 可共享缓存 30 秒；客户端签到后 force 刷新一次可接受 |
| shop_state/buy/equip | `index.js:1631-1675`，客户端 `:5047,5052-5053` | cosmetics 1 + points 1 | buy：points 1 + cosmetics 1 + presence 广播；equip 同；客户端卸下装备连发 2 条 equip = 全套 ×2 | equip 合并为一条消息带 color+frame；presence 缓存失效后重建三表 IN 查（见 #10） |
| checkin | `index.js:1677-1694` | pointsRow 1 + memberLevel 1 | points upsert 1 + sysMessage 不落库 | 每日一次，无碍；memberLevel 缓存后省 1 读 |
| poll_create / vote | `index.js:1704-1743` | create 后 pollSnapshot 回查 2（刚插入值已知）；vote 见 #16 | polls 1（+ends 索引无查询）+ messages 3；vote 1 | create 直接用已知值拼 snapshot |
| member_order | `index.js:1745-1766`，客户端 `:3709,3766` | memberLevel + memberUntil 同一行查 2 次 | DELETE 过期订单（走 expires 索引）+ INSERT 订单（+2 索引，orders_client 无查询） | 二维码 10 分钟过期客户端自动续订，每次都删+插；过期清理移入 prune 每小时做；member 两查合一 |
| profile | `index.js:2158-2185` | 见 #20 | 0 | 见 #20 |
| battle_list / replay | `index.js:2270-2279,2065-2073` | list 读 15 行大 JSON 只为取名字/胜者；replay 读 1 行 | 0 | battles 插入时冗余存 a/b/winner 列，list 免读 data；或 list 结果缓存 30 秒。idx_battles_ts 无查询可删 |
| feedback_list/done | `index.js:2250-2263` | 100 行（索引 (done,ts) 与排序 (done,id) 不完全匹配） | done 时 update 1 后全表重拉 100 | 管理员低频；done 后本地翻转免重拉 |
| farm_board / 全部农场动作 | `index.js:1315-1491` | 见 #7/#8/#9；plant 另加 pointsRow+addPoints 重读；harvest 逐地块 update、逐物品 upsert；care 施肥 idx=-1 时**每块地**重查两种肥料库存 2 读 + 扣库存写 1 + 地块写 1；sell 逐物品 update n=0；steal 查 owner+me+双 count+plot 约 6 读 | plant 约 6、harvest 地块数+物品数+约 5、care 地块数×2、sell 物品数+2、steal 约 7（含 addExp 三写）+ 每次 sendFarm 写 2 | care 施肥库存读一次、总量扣一次、地块一条 `UPDATE ... WHERE plot_idx IN (...)`；sell 一条 UPDATE 清仓；harvest 地块一条 UPDATE 清空；steal 的 perFarm/already 两 count 可合一（S–M） |
| aqua_board / 全部鱼缸动作 | `index.js:1492-1627` | 见 #6；aquaBoard 内 fish 扫一遍后 aquaBuff 再扫一遍（`:374,382`）；feed_visit 约 8 读（双 count 同表、points 双读、settle 两次、visit 重建）；like 类似 | feed_visit 约 10 写（addPoints 2、settle upsert、satiety、log、addExp 3…）；其余动作 2–5 写 + sendAqua 内 settle upsert 写 | aquaBuff 复用已查 fish；feed_visit 的 fedToday 与 fed 两 count 合一；visit 回包只带变化字段。附带发现：`aquaSettle(target,"")`（`:1607`）会把对方 aquarium_state.name 覆盖为空串 |
| farm_visit / aqua_visit | `index.js:404-422,1450-1454,1592-1596` | state 1 + plots/fish 全量；aqua_visit 触发对方 settle（可能逐鱼 update growth） | aqua settle 写 1–鱼数 | 串门频繁时可缓存 visit 视图 30 秒；settle 逐鱼 update 改一条 `UPDATE ... SET growth = MIN(1000, growth + ?)`（增益按天数合并计算后单条） |

### 低频：管理员 / 每日 / 一次性

| 路径 | 位置 | 读/写 | 问题与建议 |
|---|---|---|---|
| admin 动作 | `index.js:1817-1901` | mute/kick/delete/grant/revoke/announce 各 1–3 写 + sysMessage + presence | hard_delete 逐条双删+逐条广播，改批量 IN 删除 + 一次广播（S，低频） |
| 公告/清理 HTTP | `index.js:808-838` | cleanup：COUNT messages 全扫 ×2 + DELETE 分组去重 | 管理员手动，messages 上限 500，无碍 |
| 会员扫码 claim | `index.js:865-898` | order 1 + members 1 | 写 members 1 + order 1 + presence + sysMessage；低频无碍 |
| 存档口令 | `index.js:688-727,1768-1815` | ensure 每 join 查 1；restore 按 lookup_hash 查 1（UNIQUE 索引已有，另有冗余 idx_save_keys_lookup + 无查询的 idx_save_keys_name） | 删两冗余索引；ensure 结果记 attachment 免每 join 查 |
| 备份/恢复 | `index.js:728-798` | backup 全表分页 SELECT *（含 images blob 全量行读）；restore 逐行 INSERT | 管理员手动但单次可读全库（fish_catches 数万行 + 图片）；备份排除 images.data 或限频；恢复分批多行 VALUES |
| 图片直链 /img/:id | `index.js:840-849` | 每图 1 行读（blob），immutable 缓存头已有 | 首屏 40 条含图时每访客逐图回源；浏览器缓存后免。头像同理。可接受 |
| constructor schema 门 | `index.js:41-42,178` | 版本就绪时每唤醒读 1 行（已止血） | **部署风险**：本地 schema 版本写死 20261231 且农场/鱼缸建表在版本门之后；若生产 schema_meta 已是 20261231，部署本文件将跳过建表、农场查询直接报错。发布前必须提高版本号（如 20270101）或核对生产 schema_meta。版本不符时约 150 条 DDL + agg 回填全扫 fish_catches 两遍 + battles 一遍，一次性 |
| alarm | `index.js:659-669` | 每次 music() 读 1 + 可能 flush/advance | music 单例缓存后免读 |
| prune | `index.js:471-492` | 见 #19 | 顺带把 member_orders 过期、song_log/battles/日志类保留期清理并入每小时 prune（见下） |

---

## 三、索引审计（48 个二级索引）

**热路径写放大（优先删）**

- `fish_catches` 7 个：`idx_fish_client`（被 client_ts 覆盖）、`idx_fish_ts`、`idx_fish_name`、`idx_fish_rarity`、`idx_fish_fish`、`idx_fish_weight` 当前均无查询使用（聚合已迁 fish_board_agg/collection）；保留 `idx_fish_client_ts`，新增 `(client_id,in_aquarium,rarity DESC,id DESC)` 供鱼缸候选。净写 8→3/条。
- `fish_board_agg` 7 个：total/legend/trait/heavy/week/score 六榜在用，`idx_agg_name` 无查询删；agg 改攒批后写放大自动摊薄。
- PK 前缀冗余：`idx_reactions_msg`、`idx_poll_votes_poll`、`idx_farm_plots_client`、`idx_farm_inv_client`、`idx_aqua_decor_client`、`idx_collection_client` 全部可删（复合 PK 首列已覆盖按首列查询）。
- `save_keys`：lookup_hash 已 UNIQUE，`idx_save_keys_lookup` 冗余；`idx_save_keys_name` 无查询。

**无查询使用（顺手删，省写与存储）**

`idx_messages_ts`、`idx_images_ts`、`idx_reactions_name`、`idx_mutes_until`、`idx_bans_until`、`idx_song_log_ts`、`idx_battles_ts`、`idx_members_until`、`idx_polls_ends`、`idx_fishers_name`、`idx_orders_client`、`idx_profile_wins`（无胜场榜时）。

**保留**：messages(name)（profile 聚合）、points(points DESC/name)、members(name)、cosmetics(name)、feedback(done,ts)、song_log(name)→改 (name,id DESC)、steal/help/feed 三日志的 (owner/thief/feeder, ts)、orders(expires)、aqua_fish(client)。

**缺失（该加）**：`farm_state(level DESC)`、`aquarium_state(likes DESC)`、`fish_catches(client_id,in_aquarium,rarity DESC,id DESC)`、`song_log(name,id DESC)`。删约 20 个、加 4 个，净减 16 个索引；需 bump schema 版本并在迁移段执行 DROP INDEX IF EXISTS（工作量 S，收益覆盖全部写路径）。

## 四、无上限增长的表（行读随时间恶化的根源）

| 表 | 增长 | 现有清理 | 建议 |
|---|---|---|---|
| fish_catches | 每竿 1–3 行，挂机主力 | 无 | 明细保留期（如 90 天）后删，in_aquarium=1 的保留；agg/collection 已保留累计口径。需产品确认（L） |
| battles | 每场 1 行大 JSON | 无 | 保留最近 500 场并入 prune |
| song_log | 每点歌 1 行 | 无 | 保留 90 天；profile 只看最近 5 首 |
| farm_steal_log / farm_help_log / aquarium_feed_log | 每次偷/帮/喂/赞 1 行 | 无 | 保留 30 天（计数只看今日、通知只看 last_seen 后） |
| polls / poll_votes | 每投票 | 无 | 结束 30 天后删（注意 history 里 poll 卡片引用） |
| member_orders | 每次生成二维码 | 仅生成时删过期 | 并入 prune |
| feedback | 每条反馈 | 无 | done 的保留 90 天 |
| bot_usage | 1 行/天 | 无 | 无碍 |
| messages/reactions/images | — | prune 保 500 条 | 已受控 |
| boards_cache | 死表（仅建表 `:148`，全仓无读写） | — | 删表或启用做榜单落库缓存（二选一） |

## 五、客户端请求审计（index.html）

已做对的：typing 4 秒节流且服务端零 SQL；重连指数退避封顶 60 秒+抖动（`:4396`）；history_more 仅用户上滑触发；音乐进度/擂台动画/会员倒计时均为本地定时器不发请求；fish_board/points_board/battle_list 15 秒去重（`:4106-4114`）。

剩余问题：

1. **fish_result 后 force fish_board**（`:4667`，catchup 后 `:4190`）——头号大户，见 #1。去掉 force 后 15 秒去重自动生效，但仍应改本地增量更新。
2. 去重名单只有 3 类；farm_board/aqua_board/shop_state/profile/history_more/react 无去重、无节流，反复开关面板/点头像逐次打服务端。扩到全部只读面板请求，force 仅保留给用户主动操作后的必要刷新（S）。
3. music_ended 全员上报（`:2997-2999`）、battle_finish 全员上报（`:3211` 附近 tick 内）——服务端单例缓存后可忽略，或只让点歌人/对战双方上报（S）。
4. shop_unequip 连发两条 equip（`:5052-5053`）合并一条（S）。
5. 会员二维码过期自动续订（`:3766` 倒计时）每 10 分钟一次 member_order（删+插+双查），面板开着忘关会持续产生；续订次数封顶（如 3 次）后停（S）。
6. 挂机钓鱼自动循环 1.2 秒轮询本地状态（`:4958`）不发请求，无碍；但面板开着挂机正是 #1 的触发条件。

## 六、可合并 / 可攒批 / 可缓存汇总

**同一路径多次 UPDATE 同表可合并**：fish_reel 脱钩两写→一写；fish_gear buy_bait 两写→一写；farm_care 施肥逐地块扣库存→总量一写 + 地块 IN 一写；farm_harvest 逐地块清空→IN 一写、compost 与 addExp 的 farm_state 写合并；farm_sell 逐物品清零→一写；aquaSettle 逐鱼 growth→一条批量 UPDATE；admin hard_delete 逐条→IN 一写；memberClaim 的 members+order 两表无法合并（不同表，可接受）。

**同一数据重复 SELECT**：join 的 memberUntil/memberLevel；fish_reel 的 fishers 三查；fish_gear 的 g/g2；fish_board 的 top 与 boards.total；poll_vote 前后两次 snapshot；profile 的 members/points 双 MAX；addPoints 预读+内读；aquaBoard 的 fish 与 aquaBuff；farmBoard 内 farmState 后 addExp/sendFarm 再查；music_ended 后 advanceMusic 再读 music。

**高频写可攒批**（已有钓鱼状态攒批为先例）：fish_board_agg + fish_collection 增量（#4，收益最大）；reactions 计数内存增量（写仍逐条、省回查；如需进一步可 30 秒攒批落库但 toggle 语义需处理）；poll 计数内存增量；music skipVotes 仅内存；battle talk 仅内存/30 秒 flush；bot_usage 计数每小时 flush；presence members 缓存（读侧）；sysMessage 中礼物/戳改不落库。

**单例/小表内存缓存**（write-through，休眠后首读回填）：music_state、battle_state、announcement、bot_usage 当日计数、poke_texts（戳时查）、mute 名单、memberLevel（attachment）、aquaBuff（按 client）、boards/recent/points_board 共享快照 30–60 秒、profile 60 秒、farm recommend/aqua wall 已有 60 秒缓存但需防失效风暴（#9）。

## 七、修复优先级路线

| 批次 | 内容 | 量 | 预期收益 |
|---|---|---|---|
| P0-1 | 客户端去掉每竿 force fish_board，改本地增量 + 节流刷新（#1）；todayCount 改用 quest_count（#2） | S | 行读降约 95%（挂机场景），攒批恢复生效 |
| P0-2 | fish_board 不再 flush 攒批、内存合并展示（#5）；删 top 重复查询 | M | 每竿写再降 3–4 |
| P0-3 | 索引瘦身：删约 20 个无用/冗余索引 + 加 4 个缺失索引，bump schema 版本（第三节） | S | 每竿写 18–22 → 约 12；catchup 写减半以上；鱼缸面板全扫消除 |
| P1-1 | agg/collection 增量并入钓鱼攒批（#4） | M | 每竿写 → 2–3（仅明细行），行写额度可支撑约 5 倍挂机量 |
| P1-2 | 单例缓存 music/battle/announcement + member/mute attachment 缓存（#11/#13/#17） | M | 每消息读 2→0；全员上报读归零；进屋读减半 |
| P1-3 | farm/aqua 回包增量化 + farmState/aquaState 免写查 + recommend/wall 聚合查询（#7/#8/#9） | M | 农场/鱼缸每动作读写降 60–80% |
| P1-4 | addPoints 单语句增量（#18）；presence members 缓存+连接广播合并（#10）；join 免无条件写（#12） | S | 全路径小额持续收益 |
| P2 | react/poll 内存计数+限流（#15/#16）；profile 合并+缓存（#20）；prune 阈值化+日志保留期（#19/第四节）；客户端去重扩围；RETURNING 替 last_insert_rowid；死表 boards_cache 清理 | S–M | 防刷与长期增长治理 |
| 发布前必查 | schema 版本号 bump，避免农场/鱼缸建表被版本门跳过（第二节低频表） | S | 防部署事故 |

## 附：已确认有效的止血项（勿回退）

schema 版本门（每唤醒 1 读）、prune 落库时间戳每小时一次、钓鱼状态 10 分钟攒批（但被 #1/#5 绕过）、fish_board_agg/fish_collection/profile_stats 增量聚合替代全表 GROUP BY、presence 三表 120 秒缓存+在线 IN 查、reactions 限最近 40 条消息、客户端重连退避与榜单 15 秒去重、typing 零 SQL、history 仅上滑分页。
