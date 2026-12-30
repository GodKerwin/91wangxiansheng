# 优化排期表（2026-12-30）

依据：QUOTA-AUDIT.md（337 处 SQL 全量审计）、QUOTA-NORMS.md（CF 官方规范）、/tmp/QUOTA-ANALYSIS-2026-12-30.md。
核心判断：v264 止血后行读暂稳，**行写 10 万/天是下一道墙**（5 人开面板挂机 8h ≈ 行读 300 万 + 行写 9.6 万）。
原则（用户 2026-12-30）：高频写入合并 update 不逐字段、高频写入缓存定时落库、新功能单独分支、优化完再上。
新功能快照：~/workspace/91wangxiansheng-chat-feature-branch/（193 文件，FEATURE-BRANCH.md 含合并步骤）。

## P0 已上线 v264
关六榜/profile 战绩/prune 图片清理；每竿 force 拉 board 改仅面板打开；presence 只查在线；reactions 40；prune 落库每小时；schema 版本门；个人统计读冗余；状态攒批 10 分钟 alarm flush；update 合并。

## P1 第二段（另一任务在做，引用不重复）
fish_board_agg 增量聚合重开六榜、fish_collection 汇总、profile_stats 战绩重开、presence memberLevel 批量 IN、补钓 since 伪造漏洞修复。验收：榜单重建约 60 行、全站 <50k 行读/小时。

## P2 大读大写逐项（按收益/工作量排序）
| # | 项 | 问题 | 优化 | 收益 | 量 | 验收 |
|---|---|---|---|---|---|---|
| 1 | 每竿 force fish_board + 开面板 flush 绕过攒批 | 面板开着攒批失效，每竿落库+读150-240行 | 上鱼只推增量结果，board 15s 去重不 force；flush 不因开面板触发（读内存增量合并显示） | 行读-95%，行写恢复攒批 | S | 面板开挂机10min fishers写≤2次 |
| 2 | todayCount COUNT 全扫 | 二次方增长，单人8h约46万读 | 读 quest_count 冗余 | 该项归零 | S | 代码无 COUNT fish_catches 高频路径 |
| 3 | fish_catches 7 二级索引 6 个无用 | 写8/条，catchup一次3840写 | 删无用索引，保留复合(client_id,ts)+鱼缸复合 | 写→3/条 | S | EXPLAIN 覆盖现有查询 |
| 4 | recordCatchAgg 每竿 upsert 两表 | 6-10写/竿 | 并入钓鱼攒批 flush | 每竿只剩明细2-3写 | M | 10min窗口 agg 写≤2次/人 |
| 5 | aquaBoard 扫全部渔获 | 每个鱼缸动作数千行 | 复合索引+回包不带 catches | 降至≤30行 | S | 单动作行读<100 |
| 6 | farmBoard 全量重建+farm_state 一次写5次 | 每动作读50-90写多 | 回包增量、状态免写查、合并update | 读<20写1 | M | 种地单动作行读<50 |
| 7 | farmRecommend/aquaWall 全表扫+N+1 | 缓存频繁失效 | level/likes索引+聚合查询+缓存落库TTL300 | 重建<100行 | S | 缓存未命中行读<100 |
| 8 | presence members 不缓存 14处调用 | 每次广播查 | 内存缓存+变更失效；修新进屋缺头像 | 广播0读 | S | presence行读≈0 |
| 9 | 每消息2读 mute+memberLevel | 高频 | member存attachment、mute内存缓存 | 0读 | S | 发消息SQL读=0 |
| 10 | music/battle 大JSON整行+全员重复上报 | 每客户端都发、battle_talk整行写10-20KB无限流 | 服务端去重只处理首个、talk限流+增量、skipVotes内存 | 写降一个量级 | M | 一首歌结束服务端处理1次 |
| 11 | addPoints 14处预读+绝对值写 | 读+写+竞态 | 单语句增量 RETURNING | 每处省1读 | S | 无预读 |
| 12 | react无限流+回查、poll_vote双snapshot、profile 9查song_log全扫、join无条件写名 | 中频浪费 | 限流/单snapshot/索引/条件写 | 各项减半+ | S-M | 逐项行读记录 |
| 13 | transactionSync 包裹多表写 | 无原子性（会员/flush/agg） | 写≥2表必须事务 | 一致性 | S | 代码审查 |
| 14 | alarm 统一 scheduleNextAlarm | music alarm覆盖推迟flush | 取最小到期 | flush窗口≤10min保证 | S | 双alarm场景测试 |
| 15 | 无保留期表清理 fish_catches/battles/song_log/日志 | 无限增长拖慢一切 | 保留期策略+低频范围删 | 长期 | M | 表行数有上限 |
| 16 | 约20无用/冗余索引、boards_cache死表 | 写放大 | EXPLAIN后删（大表删索引注意一次性成本） | 写降 | S | 索引清单≤规范 |

合并 update 清单：fishers（已合并）、farm_state 一次多写、aquaState upsert+查、points 预读绝对写、join 写名。
攒批清单：钓鱼状态（已）、recordCatchAgg、battle_talk、music状态、react计数、bot_usage。
缓存清单：presence members、mute、memberLevel、farmRecommend/aquaWall落库、profile、history快照。

## P3 结构性
- art-data.js 1.6MB 拆分懒加载（按功能分包）
- 静态资源 _headers 长缓存（文件名不变内容变的禁 immutable，防旧版钉死）；缓存命中 9.7%→目标>80%
- 图片 BLOB 外移评估（R2 免费档 vs 现状，迁移成本/行读收益）
- rowsRead/rowsWritten cursor 埋点，单查询成本可观测（官方支持，项目未埋）
- setWebSocketAutoResponse 心跳不唤醒

## 红线（QUOTA-NORMS.md / qa/CHECKLIST.md）
单查询行读>1000说明、>10000禁高频；进屋≤500、开面板≤200；单表索引≤6；alarm≥60s；缓存TTL≤120s；批量窗口≤10min；行读>400万/天当天处理、>450万冻结非必要部署；大表建索引一次性行写=表行数，>5万行慎建。

## 合并新功能回来前置
P1+P2 第1-4项完成、行写估算 5人挂机8h <5万、schema版本号 bump（快照20261231，主线若已≥此值必须再升）、FEATURE-BRANCH.md 回归清单全过。
