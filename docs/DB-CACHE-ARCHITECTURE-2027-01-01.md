# 聊天室数据库与缓存架构二次审计及重构设计
2027-01-01 · 接管阶段 P0/P1 · 本地开发记录（未推送、未部署）

## 0. 核心结论
基线 GitHub main 20a028d7fe09c3ad51849b7b9ea437525db55226 / 生产 v282（前一轮核对），本次继续使用隔离副本，冻结 v283 未合并。不审查或影响主页/攻略站。
当前是单房间单 Durable Object、SQLite 存储和 WebSocket；不建议为模仿 Java 服务架构而直接拆微服务、引入 Redis、把状态移到外部存储或新增常驻心跳。优先解决三个根因：身份归属多轨、写放大与休眠导致批次失效、缓存缺乏统一生命周期和失效责任。用户规模增加后再评估分房间/分业务 DO；免费额度是账户级，分 DO 并不会增加额度，还涉及跨 DO 原子性。
证据来自仓库源码及真实构造器生成的本地 SQLite schema、同一实际 SQL 的 EXPLAIN QUERY PLAN、合成 10k/100k 行压力与排行榜复现。合成测试不代表生产存量或 CF 计费行数；本轮没有生产数据导出、真实存量样本或新增线上计量。

## 1. 全库表与索引清单
本地执行实际构造器 DDL，37 张业务表，51 个显式/自动索引对象（24 显式、27 自动；整数 rowid 主键不在这 51 内）。加挂机字段没有新增索引/表。

| 表 | 当前主键 | 显式索引（按列） | 审计与目标 |
|---|---|---|---|
| announcement | id | — | 单例全局状态，事件缓存 |
| avatars | name | — | legacy 昵称资料，观测后只读下线 |
| bans | client_id | — | clientId 权限，严格基于到期时间 |
| battle_state | id | — | 单例 JSON，持久化状态+时间判定 |
| battles | id | — | 按业务 id；JSON 旧昵称参与者，新记录明确双方 client_id/uid 或参与者映射 |
| bot_strikes | name | — | legacy；不可按昵称误归处罚 |
| bot_strikes_by_client | client_id | — | 客户端主键，保留 |
| bot_usage | day | — | 日期全局计数，保留 |
| cosmetics | client_id | name | 单用户资产，owned JSON 小规模可保留；拆多对多前核对使用场景 |
| feedback | id | done+ts | 缺 client_id；加 nullable 归属，新写真实身份 |
| fish_board_agg | client_id | score；week_start+week_count；heavy；trait；legend；total | 7个索引（含 PK），写放大；比分增量/分批排行 |
| fish_catches | id | client_id+ts | id+用户归属，近期史诗冷查存在 SCAN；明细保留口径须定 |
| fish_collection | client_id+fish+rarity | — | 组合键，名称转稳定 species_id/trait_code 分期 |
| fish_settle_events | event_id | client_id+settled+created；settled+created | 事件主键及两索引，插/结/删高成本，待日记重构 |
| fishers | client_id | — | 主键正确；装备/状态/任务合并写，新增 auto_since |
| identity_keys | client_id | — | 凭证单独，严禁对外泄露 |
| images | id | — | BLOB 单独表，但孤儿清理停用；增加归属/引用生命周期之前先测空间 |
| member_orders | token | expires | token 为业务键、client_id 为归属，按到期查 |
| members | client_id | name | 权限按 clientId 及准确 until；昵称 idx 待移除 |
| messages | id | client_id；name | id 主键，client_id 归属；legacy 昵称索引待退；500条保留语义 |
| music_state | id | — | 全局单例，JSON 内 skipVotes 仍昵称 |
| mutes | name | — | legacy 昵称禁言 |
| mutes_by_client | client_id | — | clientId 防改名逃逸 |
| points | client_id | name；points | 主键正确，现有 points/name 两显式索引；积分写与资产校验事务化 |
| poke_texts | name | — | legacy 昵称资料 |
| poll_votes | poll_id+client_id | — | (poll_id,client_id) 正确，投票查询按 poll_id |
| polls | id | — | id 主键，creator_client_id 新旧兼容；历史无可靠归属 |
| profile_stats | name | — | legacy 昵称战绩，可能误归 |
| profile_stats_by_client | client_id | — | 主键正确，增量战绩 |
| quota_config | key | updated_at | 全局配置 PK；updated_at 索引无现有查询，后续删除前确认 |
| quota_daily | day | updated_at | 全局计量 PK；updated_at 索引无现有查询，热检查点先避开 |
| reactions | msg_id+name+emoji | msg_id+client_id+emoji | 旧 PK 含 name 新唯一索引含 client_id，物理键还未完成迁移 |
| schema_meta | key | — | 全局迁移标记；应独立有可恢复迁移记录 |
| signatures | name | — | legacy 昵称资料 |
| song_log | id | client_id+id；name+id | id 主键，client_id 索引排序；旧昵称兜底待拆 |
| treasures | client_id+item | — | 组合键正确，名字后续改稳定 item_id |
| users | client_id | uid；name | 唯一身份中心，但 name/uid 二级索引非唯一，语义需观测+分期约束 |

## 2. SQL 执行计划和数据量压力（已实测，本地 SQLite）
执行 `node qa/db-design-audit.mjs` 生成上述清单及以下证据。SQLite 本地适配器的 rowsRead 不是 CF scanned rows，不能冒充账单。10k/100k 数据均为十个模拟用户均匀分布、前64条为史诗、后面均普通的合成极端样本，测试目的为验证复杂度，不代表真实爆率。

| SQL/入口 | 实际执行计划 | 风险及措施 |
|---|---|---|
| recent_cold_load / 开榜 | SCAN fish_catches | LIMIT64 仍可能逆序扫大量普通鱼；真实样本需测。优先小规模史诗专表/仅史诗 partial index 两路比较 |
| collection_backfill / 开面板 | SEARCH idx_fish_client_ts + TEMP B-TREE GROUP BY | 扫该用户全部历史鱼获；批次未完成/找不到明细可能反复触发。离开在线热路径，明确进度/缺失状态 |
| profile msg_agg_client | SEARCH idx_messages_client | COUNT/SUM/MIN/MAX 扫用户消息；注意目前只保留约500条，不是终身发言总量，不能直接改口径 |
| profile msg_agg_legacy | SEARCH idx_messages_name | 还要过滤 NULL client_id，昵称易误归 |
| song_history | SEARCH idx_song_log_client | LIMIT5 索引查询，保留 |
| board_total | SCAN USING idx_agg_total | 有序索引前缀 LIMIT30，不能机械认为全表扫；验证每次真正行数 |
| board_week | SEARCH idx_agg_week (week_start) | 合理；周切换和缓存跨周口径待修 |
| settle_pending_all | SEARCH idx_settle_pending + TEMP B-TREE DISTINCT | LIMIT200 客户端不保证全恢复；必须分批游标及显式剩余量 |
| settle_pending_client | SEARCH idx_settle_client + TEMP B-TREE LAST TERM ORDER BY | 同毫秒 event_id 排序，稳定 seq 代替随机 uuid 作为结算顺序 |
| settle_prune | SEARCH idx_settle_pending (settled,created) | 范围正确但无 LIMIT，积压回收集中爆写 |
| users_uid / users_name | SEARCH 对应索引 | uid 非唯一，历史重名；禁止冲突被 LIMIT1/昵称回退掩盖 |
| fish_auto_state | SEARCH fishers 主键索引 | 本轮新增读，单用户点查 |

规模实验：10,000 行时冷查返回64条、密集 rowid 候选跨度10,000；100,000行时仍返回64、跨度100,000。相同个人回填仅2个分组，但相关明细从1,000增长到10,000。这个跨度和候选数是本地合成准确计数，不是平台实际行读；真实扫描量另需 workerd cursor / CF 同窗。
在临时内存库建立 `CREATE INDEX audit_experiment_epic_only ON fish_catches(id DESC) WHERE rarity >= 3`，实际执行计划改为 SCAN USING 该索引，索引符合条件的行仅64。未改生产代码或正式 schema；CF SQLite 支持性及建索引/维护成本、生产史诗占比需实测后决定；相比为所有鱼新增 rarity 索引，仅史诗写索引理论上更节省，仍需验证。

## 3. 高优先级数据库问题（不只性能）
- P0 结算恢复：ensureInit 在恢复之前先置 _initDone=true，失败 catch 后继续；flushFishBatch 用“内存没有 batch 就没有 pending”的假设短路；settlePending(null) 只取最多200用户却在全量 flush 后 clear。可能隐藏未结算事件，并让后续绝对 fisher snapshot 基于旧值。先建立明确 pending 状态与 fail-closed 资产操作、重试断点；聊天可以继续，不允许新鱼奖励/消费覆盖未恢复资产。未执行故障注入前是源码风险，不能宣称生产已丢数据。
- P0 写放大：上一轮历史 workerd 短测/审计每竿约12.2–13.7写，事件生命周期插4/标记3/7日后删除4（静态估算）；fishers 与 points、collection、board 反复更新。DO 休眠意味着30s玩法可能每次醒来都强制结算，十分钟内存攒批窗口名存实亡。重新设计 durable pending batch，先恢复未确认聚合而不是每次醒来立即结算。保留已确认收益、禁止客户端生成成果和仅内存持有资产。
- P0 排行准确性（已复现）：publicBoards 先取持久榜 top30 再合并全部 _fishBatch。某用户原排名31、总数70，pending35，正确总105应第一；实测原榜第一仍是100，用户没进可见榜。修复时将未在 top30 的 pending 用户的持久基数按 clientId IN 分批查询一次，六榜共享；总榜/周榜/词条/最重/分值分别合并，周切换不能把上周 pending 全算进本周。索引不变，预计每次重建增加≤活跃 pending 用户数的点查，换排名准确性。
- P0/P1 强一致：积分/装备/任务/宝物必须按操作审查事务边界、并发重放和余额不足；如多表更新分开执行会有中断窗口。addPoints 当前 SELECT + UPSERT absolute 两语句；结合事务、以增量 SQL 和 RETURNING 合并前后核查，避免任意读改写覆盖。不能靠 TTL 余额授权。
- P1 迁移：原 constructor 版本 bump 触发大量旧 DDL；runIdentityBackfill maxBatches 默认 Infinity；旧 reactions 批次 while 不限总量。大数据迁移不能一开库就耗尽日配额。独立每 migration id/状态/checkpoint、可观测、每轮业务预算控制、完成验数后标记，禁止将 schema 版本当万能完成标记。
- P1 数据生命周期：fish_catches、song_log、battles、polls、images 等缺完整保留期限；images orphan cleanup 已暂停，BLOB 与鱼获历史共同吃单 DO 存储。messages 留最后约500条，不能因此假称终身发言统计；原始记录到归档/聚合如何校对，需用户确认历史保留策略后再删除。先拿生产存储总量、各表大小/行数的安全取样方式（禁止线上大 COUNT）与增长速度。prune 已按小时持久化节流，但删除数值无预算上限；分批、有高水位及重试，低优先级回收不抢新资产写预算。
- P1 业务约束：表级 FK 未见定义，不能立即给历史存量加 FK 或 cascade；新资产表明确 NOT NULL、非负 CHECK、唯一业务请求键、必要的引用约束；先核实历史孤儿。全局单例无需 clientId。新表优先稳定 species_id/item_id，名称走配置和历史展示；现有鱼名/词条组合迁移必须携带版本化映射，无法可靠映射保留原值。

## 4. 目标持久化架构
1. identity：users(client_id PK, uid indexed UNIQUE after validation, name display, name lookup mapping), identity_keys 独立授权。严格禁止通过 name 继承财富/权限；同名历史查找展示快照，UID 查不到不自动转昵称定位。改名一次事务更新当前映射，缓存更新；保留历史显示快照。反馈补 client_id；react 表迁移新 PK (msg_id,client_id,emoji) 先去重验证，再切换读写；无法判定的 legacy: 昵称历史只显示，不可用作授权或新资产归属。
2. asset：points、fishers、fish_collection、treasures 为当前权威余额/持有态；清晰区分累计捕获与实际可消费库存（种田鱼缸上线前设计，不能把图鉴累计 n 当库存可直接扣）。装备购买、鱼获领取、消费和产出使用唯一请求 ID/游标与原子提交。新农田/鱼缸按 (client_id,plot_id/tank_id) 组合键或业务 ID PK+owner 索引。所有产出用时间推导，非逐秒更新、无每用户 interval/alarm。
3. fishing：先实验滚动 pending journal（每用户小批次，稳定序号与版本，服务器决定鱼获；已确认的奖励必须在响应前可恢复），而非马上砍掉旧 settle。备选：只保留未结算 journal + 已提交高水位，旧事件保留观察期；事件压缩、按用户载入，批次结束时一次更新 aggregate/points/collection，事务内幂等确认游标，不逐事件标记后逐事件删。必须证明任意断点、重启、重复提交不丢不多发；输出明细若调整保留形式需确认用户可见历史、图鉴和榜单口径。设计目标是以数据库事务和持久化日志保存资产，不用客户端 RNG 替代。旧 pending 尚存在时兼容读取，不能直接 DROP。阶段按每竿真实行写决定是否推进，不许用理论节省冒充实际。
4. statistics：每个聚合显式登记 source、口径(日/周/终身/保留窗口)、写入口、修复游标和完整性核查。榜单共享投影可以过期但不能参与权限或交易。用户资料需决定发言统计口径后做增量聚合（若维持500条保留窗口则删消息需同步扣减；若终身计数则给历史开始日期，不能伪造旧数据）。鱼周榜按实际捕获 ts 的北京周分桶，日任务明确结算日/捕获日口径，不修改旧玩法口径前私自重算。
5. content/media：基础鱼种、装备、作物、装饰用版本化静态 JSON；数据库用稳定代码，不为每次查内容访问 DB。静态资源与用户上传分开，后者保留生命周期与所属引用，但暂不新增第三方存储/付费资源。

## 5. 缓存层审计（真实代码状态）
| 缓存/运行结构 | 现有键/策略 | 主要问题与目标 |
|---|---|---|
| _presenceByClient | clientId, cap500, TTL120s | 与 userRow/profile 重复读；legacy 头像签名按昵称，null 既未迁又无资料；逐条 people.find O(n²)，改为 Map |
| _memberByClient | clientId, cap500, TTL120s | 仅展示缓存允许 TTL；权限判断按实时 until，写/撤销同步失效 |
| _profileCache / _profileRate | uid/name 回退，cap200/500 | 先 resolveTarget 再查缓存，离线 uid 每次先查 DB；去掉 name 授权兜底；改名、资料、积分、战绩变化发布统一失效事件 |
| _songCache | uid/name, TTL60/120s，无 cap | 失效不清理；新歌曲写路径需同步；有界+身份隔离 |
| _fishPersonalCache | clientId 30/60s cap200 | 含 pointsBase、gear、collection，重复存放；不作为扣款凭证，版本化快照/按字段领域失效 |
| _collectionCache | clientId 60/120s cap200 | 与个人缓存共享数组引用，全量失效导致重复加载；已变更鱼种增量更新，保留权威 DB |
| _boardCache / _pointsBoardCache | 全房单例，60/120s 等 | 每条鱼使 boardCache=null，破坏共享窗口；冷热复用+dirty flag，UI 可推本人增量，实测刷新一致性 |
| _recentCatches | 全房64项 | 冷读 SCAN，内存排序与冷加载 id 不一定等同时间，需明确定义/一致口径 |
| _fishBatch | clientId Map | 不是普通缓存而是有持久日志支撑的待结算状态，不可按 LRU 淘汰；恢复、批次边界和失败状态独立 |
| fishPending | clientId Map | 无 cap/TTL 清理、同身份多标签相互覆盖；到期消费清除、有界（拒绝而不是丢尚有效的 pending），不定时唤醒 DO |
| _fishBcQueue | 持久化 KV + Map/数组 | 每个待播报事件 storage.put 及 alarm 成本；聚合与持久化语义需测，史诗+规则保持 |
| _pollCache | poll_id cap100 | 已结束缓存合理，活跃投票增量/终态需正确失效 |
| _rateBuckets | 动作+clientId/IP/房间 | >4000仅过期清理仍非硬上限，实例回收限频全失；将缓存限频与资产正确性分离 |
| _uidCache | clientId→uid，超2000整清 | CPU hash 适合有界 LRU，但不存可信身份主数据 |
| _adminFails/_botUser/_musicRate | IP/clientId，部分按阈值清理 | 统一容量、过期、限频不在 DB 心跳 |
| attachment | 每 WS 连接身份和少量时间戳 | 休眠可恢复，改名之后多连接同步，以 server verified identity 为准、≤1KB；不能持有大数据或原始密钥 |
| localStorage | clientId/key、昵称、个人面板 | 本轮 fish-auto-ts 按 clientId，旧全局开关不再授予权限；其它个人字段隔离，SW 只缓存静态资源 |

## 6. 目标缓存设计（不一刀切套 TTL）
统一 `src/core/cache.js` 的基础设施（后续实现）：BoundedCache(maxEntries, ttl, clock)；读命中、过期删除、受控负缓存、LRU/近似 LRU、按领域统计 hit/miss/eviction/invalidation。async 查询如有 await 时同键 singleflight；同步 SQLite 不增加 Promise 复杂度。不能对资产 pending 队列使用 LRU，也不应为缓存保活新建 alarm 或把缓存镜像全量写入 SQLite。
- 身份缓存：identityByClientId → {uid,name,revision,profile}; uid→clientId，name→clientId 仅唯一查找（历史重名标 ambiguous）。按在线/近期访问者保有，有界淘汰、cold 按主键回源，批量 load ≤80，修改成功后更新主条目和 reverse indexes；任意淘汰双向清理。不存在值短 TTL；写后删除旧负缓存。未验证的请求参数不能污染身份缓存。对外 uid 不能用于替代认证。
- 展示缓存：共享榜 TTL60s，额度紧张120s；写路径只标记 dirty，窗口内本人变化用轻量 delta；到期重建一次并合入全体 pending 的真实持久基数。个人资料/图鉴 30–120s 依领域，禁止历史 SQL N+1；冷热成本和过期语义明示。历史消息最近窗口、头像/media URL 版本变更失效。内容配置只静态载入。
- 资产缓存：持久状态是权威；写时事务内先校验并应用，commit 之后更新 cache 或 invalidation；每个事件明确受影响领域（assetChanged、identityChanged、collectionChanged、membershipChanged、messageChanged、pollChanged）。同一个用户的新事件读自己已确认增量，不读任意旧 TTL 状态；授权使用 deadline、数据库值或可靠写入后版本；已确认结果的恢复与展示缓存完全分离。
- 休眠：实例 cache 全部可丢；attachment 仅恢复连接身份，业务持久日志恢复尚未结算数据。cold 用索引批量读取必要对象，非全库预热。失效事件在 DO 同一进程可同步分发；未来拆 DO 时需要明确序列化/跨 DO 消息与最终一致性，不现在上 Redis。
- 验收：相同 clientId 多标签、改名、换身份、同名 legacy、管理员操作、到期、重启、强制 cache miss、交易中断、缓存淘汰下资产与 UI 一致。10人开榜窗口内仅一次共享重建；每个缓存命中/缺失分别计量，TTL 和容量给实际样本调整而非凭感觉。缓存测试必须检查数据正确性，不能只测 hit 率。

## 7. 本轮离线修复本地候选
改动：src/modules/fish-auto.js、src/index.js、src/core/settle.js、public/chat/index.html、相关 QA。
新列 fishers.auto_since INTEGER NOT NULL DEFAULT 0；在 v282 schema_meta 20270108 的专用增量事务中添加列和修改标记，避免全旧 DDL；无新索引，无历史回填，预期低一次性 DDL/元数据成本（生产未测）。冻结 v283 自身使用 20270109，本候选保留 20270110。旧草稿必须重新合并为独立迁移，不能直接发冻结 v283，否则 schema gate 跳过其增量 DDL。迁移加入的列保留，旧代码可以读旧字段，但旧版本回退会重开原领取漏洞，不能把直接回退视为安全修复。
新登录点查一次挂机状态；启用/关闭时单条有条件 INSERT/UPDATE 加一次主键回读；同一用户多标签推送 server ack，不额外 per-rod SQL 与定时任务。假设每用户每日2次 join、2次 toggle（不计重连风暴），10/30/100人新增业务读取点查约40/120/400次，写约20/60/200变更行；含 PK/计量自耗需 workerd 游标实测，不能等同账单。重复开启不重置起点，重复关闭零业务行变更。限频按身份/IP/房间，服务端校验先于抽鱼。
规则：已启用且 total>0、last_cast>0 才允许补钓。没有真实旧凭证时历史已到账鱼获保留，不追溯认定其中哪些属于旧 bug。新用户首次可开启普通自动钓鱼，但离线权益须第一竿真正成功之后。客户端时间仅缩短区间，不能早于 server auto_since、last_cast、last_catchup；绝不读取旧全局 fish-auto 标志授予权益。原挂机用户上线后需主动开启一次，新策略不偷偷延续不可信旧状态。限额临时暂停保留 opt-in，恢复时按4小时上限/预算加限频，不能保证无限积压全部补发。超过4小时按最近4小时截取；这是明确的新选择，旧实现可能取更早片段；不改概率和单竿奖励。
每15竿一事务（上界约50语句，之前30竿可能超门槛），每块 last_catchup 及 last_cast 游标同行写入，最终块才置当前时间。中断可重试未提交部分但仍受正常上限和最少两竿限制；这不是完整的离线任务持久会话，后续长区间、并行手动钓、跨日/跨周和中断实测仍要补。较小块可能增加总写入，需与 P0 写放大优化同口径测后才发布。现有检查点候选开销及 gate 估算未解决。
旧测试脚本过去使用新用户伪造两小时领取的方式种数据，改为负向回归和真实第一竿/实际等待路径。神话/近期缓存测试需要本地确定性内容配置，不得改正式鱼率，未跑该特殊集成。
实测：SQLite 模型28项（schema/资格/时间上界/交易回滚/游标），实际本地 workerd 17项（真实 first catch、断线62秒、2竿领取、积分对账、同一身份另一标签、重复拒绝、关闭），v268 降级/恢复集成通过；quota 51项模型及静态播报/图鉴/面板缓存/动态/UI/profile/theme/内联 JS 通过。schema 编号与冻结草稿冲突修正后重跑模型/审计及最新真实 workerd 测试：17项再次通过；fish-count-sync 10项通过（真实首次一竿+62秒补钓、图鉴/任务/鱼获/榜排名与装备/flush 对账）。未做生产、桌面手机真机截图、完整 1 小时负载、10倍工作流真实 workerd 计费行数、崩溃故障注入、所有老脚本全覆盖。

## 8. 实施顺序和验收
| 阶段 | 独立任务 | 进入下一阶段门槛 |
|---|---|---|
| P0a | 当前计量+离线候选、额度检查点写差复核、恢复 fail-closed | 完整本地回归、partial 崩溃恢复/重连、5人1h/10人静置、与基线同负载 |
| P0b | 持久 pending batch / 有界清理、合理索引实验 / 排行纠错 | 每竿写显著下降且用户全部资产对账；不超预算，历史兼容 |
| P1a | users/cache 基础设施、uid/昵称冲突观察、改名跨标签、feedback 归属、v283 草稿拆分重基 | 新旧身份不串；不暴露 clientId；所有写入口覆盖；迁移成本按表大小预估 |
| P1b | legacy 兜底退出和 reactions 约束、统计热路径/空间生命周期 | 观测命中量、备份、按 clientId 对账；需明确功能/保留期限决策才删任何数据 |
| P1c | 鱼竿前端视觉单补丁/钓鱼扩展包适配 | 桌面1280/手机390和九主题抽查，性能与内容同步 |
| P2 | 种田鱼缸独立设计与实现 | 共享身份模型、库存与奖励事务、计算式成长、独立预算开关、全回归 |

原规范：30k写正常目标、50k黄、70k红、100k账户硬上限；5M读硬上限、北京08:00重置。10人×8h×120竿=9600竿；钓鱼预算6万（只是工作上限估算，超原正常预算需确认），目标≤6.25写/竿；要给聊天、其他功能和突发/维护留余量，不能承诺任意规模无限挂机。要求所有发布前 CF 账户窗口与服务端统计复核；不擅自升级、不主动清空。当前尚未具备发版条件。

## 2027-01-01 P1 实施补充（本地候选）
- feedback：工单 id 保持主键，已验证身份作为可空 client_id 归属，旧记录不猜测、不批量回填。无需新增索引直至实际有按用户查询需求。
- reactions：新真实身份写入 reactions_by_client (msg_id,client_id,emoji)；旧表保留双读，用户取消旧有效反应时移除旧行，旧记录随500条消息保留策略自然淘汰。游客仍走旧兼容路径；未引入按昵称推断身份。详见 IDENTITY-REACTIONS-FEEDBACK-P1-2027-01-01.md。
