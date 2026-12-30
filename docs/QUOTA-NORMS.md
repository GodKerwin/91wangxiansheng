# Cloudflare Workers / Durable Objects SQLite 额度规范（官方口径 + 本项目红线）

> 整理日期：2026-12-30。来源均为 Cloudflare 官方文档（developers.cloudflare.com），链接见文末。
> 背景：2026-12-29 行读打满事故（5.83M/500万）复盘见 `RETRO-2026-12-29-quota.md`，发版检查见 `qa/CHECKLIST.md`「额度红线」。
> 本项目形态：单 DO 实例 `ChatRoom`（`idFromName("main")`）+ SQLite 存储 + Workers Static Assets（`run_worker_first = true`），免费计划。
> 文中「红线数值」分两类：**官方硬限**（超了停服/报错）与**本项目红线**（我们自定的预警/禁止线，标「项目」）。

## 0. 免费额度总表与本项目预警线

官方（Workers Free，DO 部分）：

| 维度 | 官方硬限（免费） | 重置 | 超限后果 |
|---|---|---|---|
| DO 请求 | 100,000 / 天（含 HTTP、RPC 会话、WebSocket 入站消息按 20:1 折算、alarm 调用） | 00:00 UTC（北京 08:00） | 后续操作报错 |
| DO 时长 duration | 13,000 GB-s / 天（按 128MB 分配计，空闲可休眠不计） | 同上 | 同上 |
| SQLite 行读 rows read | 5,000,000 / 天 | 同上 | **账户级**：该账户 SQLite DO 无法启动，连不访问存储的请求也失败，直到重置 |
| SQLite 行写 rows written | 100,000 / 天 | 同上 | 同上 |
| SQLite 存储 | 账户总计 5 GB；单个 DO 免费上限 1 GB（付费 10 GB） | — | 写报 `SQLITE_FULL`，读与 DELETE 仍可用 |
| SQL 语句 | 单语句 ≤100 KB、绑定参数 ≤100 个、单表 ≤100 列、单行/BLOB ≤8 MB | — | 报错 |

本项目红线（项目）：

- 任一维度单日 **>60% 预警优化，>80% 当天处理**；行读 >300 万/天（60%）即预警（沿用 CHECKLIST）。
- 2026-12-29 实测占比：请求 6.6%、时长 0.04%、行写 7.9%、行读 116%——**行读是唯一真瓶颈**，其余维度留 10 倍余量也够；优化优先级：行读 > 行写 > 请求 > 时长。
- 存储：单 DO >700 MB 预警（免费硬顶 1 GB），图片/视频随消息 prune 清理；当前约 1.9 MB，短期无忧，但 `images` 表 BLOB 是唯一可能涨的项。
- 每周看一次后台 DO 用量四项；大迭代日控制部署次数（每版全员重连重拉，见 §8）。

## 1. rows read / written 计费口径（扫描行数、索引维护、DDL）

### 官方规范

- **行读按扫过的行数计，不按返回行数计**：5000 行表全表扫返回 1 行也计 5000 行读；过滤列无索引时，返回少但扫描多，照样全额计。行大小/列数不影响计数（1 KB 行与 100 KB 行都算 1 行）。DO 的行读/行写限额与费率与 D1 相同，D1 文档的定义适用于 DO SQLite。
- **行写**：INSERT/UPDATE/DELETE 每影响 1 行计 1 行写；**删除也计行写**。`setAlarm()` 每次计 1 行写。KV 方法（get/put/delete/list）走隐藏 SQLite 表，同样按行读/行写计。
- **索引维护**：写入涉及索引列时，每个索引的每一行更新都额外计 1 行写（表 1 行 + 索引 1 行起步，多索引叠加）；虚拟表（如 FTS5）写入也计行写。官方判断：读多写少场景下，索引省下的行读几乎总是盖过额外行写。
- **DDL**（CREATE/ALTER/DROP）会产生行读+行写的混合消耗；**新建索引要为被索引的每一行写 1 行**，在已有大表上建索引是一次性大额行写。官方明确警告：不要在每次请求/热路径上重跑 `CREATE INDEX` 等 schema 变更，应一次性迁移。
- 可观测：`sql.exec()` 返回的 cursor 有 `rowsRead` / `rowsWritten` 属性（随迭代增长，最终值即计费值），可直接埋点核单条查询成本。

### 本项目对应做法

- 构造器已有版本门：唤醒时只读 `schema_meta` 1 行，版本达标即返回，避免每次休眠唤醒重跑 ~90 条 CREATE/ALTER/PRAGMA（`src/index.js` constructor，schema version 20261231）。新增表/列/索引必须同步抬版本号，否则新 DDL 永远不执行。
- 一次性回填（agg_v1：fish_catches/battles 全扫建聚合表）用标记防重跑，上线时一次性计行读约「渔获行数+战报行数」，已在代码注释标明。
- 尚未做：`rowsRead/rowsWritten` 未埋点，单查询成本靠推算。建议给高频入口（进屋 history、开钓鱼面板、presence）加采样日志或本地 QA 脚本断言。

### 红线数值

- 项目：**单条查询行读 >1,000 必须说明理由；>10,000 禁止进高频路径**（进屋、重连、presence、开面板、每条消息处理）。
- 项目：预算拆分参考——行读 500 万/天，若日活连接/重连 2,000 次，进屋路径单次行读须 ≤500 行才只占 20%；开面板类 ≤200 行/次。
- 项目：新索引上线前估算一次性行写 = 被索引表当前行数；>50,000 行的表建索引须挑低峰并计入当日行写预算（免费行写仅 10 万/天，建一个 10 万行表的索引即可打满当天行写）。
- 项目：热表索引数克制——`fish_catches` 现有 client/ts/name/rarity/fish/weight/client_ts 等多个索引，每插 1 条渔获的实际行写 = 1 + 命中的索引数；新增索引前先问能否用复合索引替代单列索引、能否删旧索引。

## 2. 索引设计

### 官方规范

- 索引价值 = 减少扫描行数；只给**最常查的过滤列**建，不要无差别全列建（维护成本与存储都涨，索引本身就是一张表、计存储）。
- 复合索引遵循**最左前缀**：`(a,b)` 能服务 `a=?` 与 `a=? AND b=?`，不能服务只有 `b=?` 的查询。等值列在前、范围/排序列在后。
- 部分索引（`WHERE` 子句）可只索引子集行，读写都更省，适合「只查未完成/未过期」类。
- 用 `EXPLAIN QUERY PLAN` 验证：`SEARCH ... USING INDEX` 为走索引，`SCAN` 为全表扫。建索引后可 `PRAGMA optimize`（跑 ANALYZE 收集统计）帮规划器选对计划。
- 索引不可修改：改定义须 DROP 后重建（重建 = 全量行写，见 §1）。

### 本项目对应做法

- 用户定规（2026-12-29）：每表有索引、查询走索引、零 JOIN、能缓存走缓存；新表建表同时建索引。现已全覆盖（27 个索引），含复合索引 `(client_id, ts)`、`(thief_id, ts)`、`(week_start, week_count DESC)` 等与查询形态对齐的写法，方向正确。
- 榜单类已从「全表 GROUP BY」改增量聚合表 `fish_board_agg` / `fish_collection` / `profile_stats`，读走索引 `ORDER BY ... LIMIT 10`，这是官方推荐的「以写换读」在行读瓶颈下的正确取舍。
- 注意冗余：主键已是 `client_id` 的表再建 `(client_id)` 单列索引（如 farm_plots/farm_inventory/aquarium_decor_owned 的主键首列即 client_id）通常多余——主键 B-tree 已能按最左前缀查，多建只增加行写与存储。后续清理时逐个用 EXPLAIN 验证后 DROP（DROP 本身便宜，但删错会让查询变全扫，须本地验证）。

### 红线数值

- 项目：新查询上线前三问——走索引吗（EXPLAIN 出 SEARCH）？扫多少行？调用频率？三问答不上不许上线。
- 项目：单表索引 ≤6 个；超过须说明每个索引服务的查询与频率，并考虑复合/部分索引合并。
- 项目：`ORDER BY x DESC LIMIT n` 必须有 `(x DESC)` 或等价索引，否则全表扫+排序，行读 = 全表行数。

## 3. 批量 / 事务（storage.transactionSync / sql exec batch）

### 官方规范

- `ctx.storage.transactionSync(callback)`：仅 SQLite DO 可用；回调**必须同步**（不能 async/返回 Promise），只能包含同步存储操作（即 `sql.exec`）；回调抛错整事务回滚。适合原子读-改-写。
- `sql.exec(query, ...bindings)`：一条 query 可含多条分号分隔语句，但**绑定参数只作用于最后一条、返回 cursor 也只有最后一条**——批量带参写入不能靠拼多语句，须逐条 exec 或用单语句多 VALUES。
- 输入/输出门（input/output gates）：同步 JS 执行期间新事件被挡；await 异步操作会开门允许交错。存储写有输出门保护（写确认落盘前不放行出站消息），且运行时有 write coalescing（写合并）。官方建议：常规操作靠门+合并，不要滥用 `blockConcurrencyWhile()`（它无条件阻塞全部并发，5 ms/次即把单 DO 限到约 200 请求/秒，只留给构造器初始化/迁移）；原子读改写优先 `transaction()`/`transactionSync()` 而非 blockConcurrencyWhile。
- 绑定参数上限 100 个/查询（§0），拼 `IN (?,?,...)` 时注意分批。

### 本项目对应做法

- 现状：**未使用 transactionSync，也未使用 blockConcurrencyWhile**。多数写是单语句 UPSERT（`ON CONFLICT DO UPDATE`），本身原子；但多语句业务（如会员开通 = 写 members + 改 member_orders + 系统消息；钓鱼 flush = 写 fishers + addPoints；recordCatchAgg = 多行 fish_collection + 1 行 agg）目前逐条 exec，中途抛错/被回收会留半成品。DO 单线程+同步 exec 使交错风险低，但原子性无保障。
- 建议：上述多写路径包 `transactionSync`；批量插入用单语句多 VALUES 并控制参数 ≤100（如 reactions 批量、catchup 渔获明细）。
- 构造器 DDL 目前同步直跑（无 blockConcurrencyWhile），因全同步、无 await，输入门天然挡住交错，可接受；若以后迁移里加 await，必须改 blockConcurrencyWhile。

### 红线数值

- 项目：一次业务操作涉及 ≥2 张表写入，必须 transactionSync 包裹；单事务内语句 ≤50 条、绑定参数单语句 ≤100。
- 项目：禁止在 transactionSync 回调里 await / fetch / 发 WebSocket 消息（官方硬约束，违者事务语义失效）。
- 项目：`IN (...)` 占位符 ≤90 个，超了分批查再合并。

## 4. alarm 定时落库

### 官方规范

- 每 DO **同时只有一个 alarm**；`setAlarm(t)` 覆盖已有 alarm。多个定时事件须自己存表/存状态，由 alarm handler 处理到期项再重设下一个。
- alarm 保证**至少执行一次**，handler 抛错自动重试：指数退避、首次延迟 2 秒、最多 6 次重试。handler 必须**幂等**（可能重复触发）。
- 成本：每次 `setAlarm()` 计 1 行写；每次 alarm 触发计 1 次 DO 请求 + 执行时长。官方建议：只在真有活时设 alarm，避免秒级短间隔空唤醒。
- alarm 不自动重复，handler 里须自己设下一次；设定时间 ≤now 则尽快异步执行；通常毫秒级准时，维护/故障转移时可延迟至约 1 分钟。

### 本项目对应做法

- 现有两处 setAlarm 共用单 alarm：音乐播完切歌（`saveMusic` 设歌曲结束时刻）与钓鱼批量落库（`scheduleFishFlush` 设 ≤10 分钟后，并已取与音乐结束的较早者）。**风险点**：`saveMusic` 设 alarm 时未考虑钓鱼 flush 到期时刻，可能把更早的 flush alarm 覆盖推迟；alarm handler 触发后若 `_fishBatch` 非空会重设，属自愈但落库窗口可能超 10 分钟。建议统一一个 `scheduleNextAlarm()` 取所有待办（音乐结束、fish flush、prune 等）的最小值，任何一处改动都走它。
- alarm handler 已做幂等形态（按当前状态判断是否到期再动作），符合官方要求。
- `_fishFlushDue` 是内存态，DO 回收后丢失；但 alarm 本身持久，回收后 alarm 触发时 `_fishBatch` 已随内存丢失（见 §7），handler 空转一次无害。

### 红线数值

- 项目：alarm 最小间隔 ≥60 秒（音乐切歌为业务时刻，不受此限，但禁止用 alarm 做秒级轮询/心跳保活）。
- 项目：setAlarm 调用须去重——同一目标时刻重复设只计行写不产生价值；高频路径（每条消息）禁止 setAlarm。
- 项目：新增定时需求一律并入统一调度（取最小到期时刻），禁止各功能直接 setAlarm 互相覆盖。

## 5. WebSocket hibernation

### 官方规范

- 用 Hibernation API：`ctx.acceptWebSocket(server)` + 类上 `webSocketMessage/webSocketClose/webSocketError` handler；不要用标准 API 的 `ws.accept()`/`addEventListener`（标准 API 会把 DO 钉在内存、整个连接期间计 duration）。
- 休眠条件（全满足才可休眠）：无 `setTimeout/setInterval` 待触发、无未完成 I/O 或 `waitUntil`、未用标准 WebSocket API、无正在处理的请求。满足后约 10 秒无事件进入休眠；休眠中连接不断、内存状态清零，消息到达时重跑 constructor 唤醒。
- 每连接状态用 `serializeAttachment/deserializeAttachment` 持久化，休眠后恢复；连接关闭则 attachment 丢失。单 DO 上限 32,768 个 WebSocket 连接（实际受 CPU/内存限制更低）；attachment 标签 ≤10 个、每个 ≤256 字符。
- 计费：建连计 1 请求；入站消息 20:1 折算请求；出站消息免费；协议 ping 免费。`setWebSocketAutoResponse` 可设应用层自动回复（如心跳 ping/pong），不唤醒 DO、不计 duration。
- 空闲但可休眠的 DO 不计 duration（哪怕还没真正休眠的那一小段时间也不计）。

### 本项目对应做法

- 已正确使用：`acceptWebSocket` + `serializeAttachment`（name/clientId/限速时间戳等），无 `setTimeout/setInterval`（已核查 src 无定时器），时长占比 0.04% 证明休眠生效。
- 未用 `setWebSocketAutoResponse`：若客户端有应用层心跳消息，每条都会唤醒 DO 并计 20:1 请求。建议把心跳做成 auto-response 或干脆只靠协议 ping。
- 广播类消息出站免费，但广播前若查库组装 payload，行读照计——presence 广播已加缓存（§6），保持。

### 红线数值

- 项目：禁止在 DO 内新增 setTimeout/setInterval（会直接破坏休眠、时长计费失控）；延时任务一律走 alarm（§4）。
- 项目：attachment 只存小状态（昵称/id/限速戳），单连接序列化后建议 ≤1 KB；大状态落 SQLite。
- 项目：入站消息预算——请求额度 10 万/天，20:1 后相当于 200 万条入站消息/天，typing 等高频消息须节流合并（现已有节流，保持客户端 ≥2 秒合并一次 typing）。

## 6. 缓存策略

### 官方规范

- 三层缓存分工：DO 内存（最快、回收即失，适合榜单/presence 等可重建数据，写时失效）；SQLite（持久、按行计费）；Workers Cache API `caches.default`（边缘缓存，**只在命中的数据中心、不跨 DC 复制**，尊重响应 `Cache-Control`，`put` 时指令不缓存或响应过大报 413）。新项目官方更推荐 Workers Caching（按响应 Cache-Control 自动缓存+请求合并），Cache API 是底层原语（不 read-through、不合并并发）。
- 官方 Rules 示例即内存缓存 + 写后失效（`messageCache = null`），并强调缓存只在 DO 存活期间有效。

### 本项目对应做法

- 内存缓存：presence 三表（signatures/avatars/cosmetics）120 秒 + 写时失效；farm 推荐/鱼缸墙 60 秒 + 写时失效；榜单走增量聚合表 + `boards_cache` 落库缓存。方向与官方一致。
- 静态内容（鱼种/钓点/价格等）已单一内容源 JSON、前端 fetch、服务端 import，不查库——这是最省行读的一层，保持；基础数据静态写前端、共享聚合走内存/聚合表（用户定规）。
- 未用 Cache API / Workers Caching：`/img/:id` 靠浏览器缓存头（§9）；音乐代理透传上游 Cache-Control。后续若图片流量涨，可给 /img 加 Cache API 边缘缓存，减少 DO 唤醒与行读（每图 1 行读）。

### 红线数值

- 项目：聚合/榜单/全量列表类读必须有缓存层：内存 TTL 30–120 秒 + 写时失效，或增量聚合表；禁止每次开面板现算全表聚合。
- 项目：缓存 TTL 上限 120 秒（超过用户可感知不一致）；强一致数据（余额、会员、库存）不走 TTL 缓存，只走写时失效或直查主键。
- 项目：缓存失效必须覆盖所有写路径（含管理员操作、alarm 落库），漏一处即出现「已修没变」类问题。

## 7. 避免全表扫（反模式清单）

### 官方规范（D1 索引页，口径同 DO）

| 反模式 | 为什么贵 | 修法 |
|---|---|---|
| 无索引列 `WHERE col=?` | 每次全表扫 | 给过滤列建索引 |
| 双条件都无索引 / 只索引一列 | 全扫或扫完一列匹配集再过滤 | 复合索引 `(a,b)` |
| JOIN 的 ON 列无索引 | 反复扫或建临时索引 | 索引 ON 列 + EXPLAIN 验证（本项目零 JOIN，保持） |
| 相关子查询内层无索引 | 内层扫描被外层行数放大 | 索引内层过滤/连接列 |
| `ORDER BY RANDOM() LIMIT 1` | 全表读+排序，索引帮不上 | 按主键分布采样 |
| `WHERE col LIKE '%term%'`（前导通配） | B-tree 索引失效，通常全扫 | 去前导 % 用前缀匹配，或 FTS5 trigram（≥3 字符） |
| 每请求重跑 CREATE INDEX/DDL | 建索引按行计写、反复付费 | 一次性迁移 + 版本门 |
| 无 WHERE 聚合 `COUNT(*)/GROUP BY` 全表 | 行读 = 全表行数，表越大越贵 | 增量聚合表 / 缓存 / 限范围（时间窗+索引） |

补充：`LIMIT` 只在走索引时才省行读；全表扫加 LIMIT 仍可能扫很多行才凑够（尤其带 WHERE 过滤时）。`SELECT *` 不增加行读计数（按行不按列），但大 BLOB 列会占内存/带宽，列表查询应只选需要的列。

### 本项目对应做法

- 事故根源即此节前三行：开钓鱼面板 7 条 fish_catches 全表 GROUP BY、进屋 reactions 全表聚合、presence 全量拉三表。已修：聚合表、reactions 限最近 200 条消息范围、presence 缓存。
- 残留观察点：`prune()` 的 `DELETE ... WHERE id NOT IN (SELECT ...)` 与 cleanup 的 `COUNT(*)` 全表——已用落库时间戳限每小时一次、cleanup 为管理员手动，频率低可接受；`messages` 已 prune 到 500 条上限，全扫成本有界。`fish_catches` 只增不减，是未来全扫成本的主变量，任何对它的无索引/无时间窗查询都须拦截。
- 诊断遗留查询（如当年的 globalSpecies）用完即删，不许留生产（CHECKLIST 已有）。

### 红线数值

- 项目：高频路径禁止无 WHERE 聚合、无时间窗的 `GROUP BY`、前导 `%` LIKE、`ORDER BY RANDOM()`。
- 项目：列表查询必须 `LIMIT` 且 ≤200；历史消息首屏 40、预加载分页 30/页（现状），单次进屋总行读目标 ≤500（§1）。
- 项目：只增表（fish_catches、各类 log）的新查询必须带索引列等值或时间窗；log 表须有保留期 prune（如保留 90 天），防表无限涨抬高一切扫描与建索引成本。

## 8. DO 内存回收与数据丢失

### 官方规范

- 生命周期：活跃 → 空闲可休眠（约 10 秒后休眠）/ 空闲不可休眠（70–140 秒无事件被完全回收 evict）→ 下一事件重跑 constructor 冷启。部署更新、平台重启、崩溃也会回收，**时机不可预测**。
- **内存状态（类属性、Map 缓存、定时器、闭包、未完成 fetch）回收即丢**；只有 SQLite 存储、alarm、WebSocket attachment（连接存活期间）持久。重要状态必须落 SQLite。
- 单 DO 软上限约 1,000 请求/秒（实际取决于每请求工作量）；本项目单房间单 DO 是官方认可的 chat room 原子模型，当前规模远未触顶，不需分片；若未来多房间，须一房一 DO，禁止单 DO 管所有房间。

### 本项目对应做法

- 内存态清单：各类缓存（可重建，丢了重查，代价是多一轮行读）、`_lastPrune`（已用落库时间戳兜底）、`_fishBatch` 钓鱼增量（**真丢失窗口**：flush 前回收/部署丢 ≤10 分钟 combo/quest/total/points 增量，渔获明细已逐条落库不受影响，代码注释已明示）。
- 部署放大：每版部署全员断线重连+重拉 history/presence；2026-12-29 当天 250+ 版是事故放大器。客户端重连已改指数退避 60 秒+抖动（v255）。
- 建议：`_fishBatch` 若要缩短丢失窗口，优先靠 alarm 统一调度保证 10 分钟内 flush（§4），或在关键动作（消费积分/开面板读数）前 flush 本人批次（现已多处 flush-before-read，保持新读路径同样处理）。

### 红线数值

- 项目：任何「丢了用户会感知」的状态不许只存内存；内存批量落库窗口 ≤10 分钟且必须在代码注释标明丢失范围。
- 项目：constructor 唤醒成本预算——版本门命中时只读 1 行；禁止在 constructor 里做全表扫描/回填（回填须标记防重跑且只在版本升级时）。
- 项目：大迭代日部署 ≤20 版为宜，批量验证后再推；推前确认客户端退避在位，避免整齐重连烧行读。

## 9. 静态资源缓存头

### 官方规范

- Workers Static Assets 默认响应头：`Cache-Control: public, max-age=0, must-revalidate` + `ETag`（无 Authorization/Range 时），浏览器可存但每次复用前须校验。
- 可用资产目录下 `_headers` 文件覆盖/追加响应头（最多 100 条规则、单行 ≤2000 字符；多规则命中时合并，同名头逗号拼接，须用 `! Header` 先摘除再设新值）。带内容哈希的文件名适合 `Cache-Control: public, max-age=31536000, immutable` 一年长缓存；HTML 入口应保持 must-revalidate/no-cache 以便发版生效。
- 资产默认由 Cloudflare 网络缓存、命中时不唤醒 Worker；但 `run_worker_first = true` 时 Worker 先跑（本项目为路由 chat/wxq 域名需要），静态请求仍走 `env.ASSETS.fetch`，不进 DO、不计 DO 额度，只计 Workers 请求。

### 本项目对应做法

- 现状：无 `_headers` 文件，静态资源全走默认 must-revalidate。`art-data.js`（约 1.6 MB）、`icons.js`、聊天页 HTML 每次打开都要回源校验（ETag 命中 304 仍是一次请求）。Service Worker 已做图片缓存优先、页面网络优先+缓存兜底，部分弥补。
- DO 直出响应头已分档：`/img/:id` 内容不变 → `public, max-age=31536000, immutable`（正确）；会员 claim 页 → `no-store`（正确，防二维码页被缓存）。
- 建议：加 `public/_headers`——`/chat/farm-art/*`、pond/shop-banner 等不变图片与带版本号引用的 JS 给长缓存 immutable；`index.html` 与内容 JSON（fish/farm/aquarium-content.json，会随版本变）保持 must-revalidate 或短 max-age。注意文件名不变但内容会变的资源（如 art-data.js）给 immutable 前必须先改成带版本查询串引用并确保发版换串，否则用户拿到旧版且无法刷新（历史上已有 SW 旧版钉死教训）。

### 红线数值

- 项目：HTML 入口与内容 JSON 禁止 immutable/长 max-age；长缓存只给「URL 变内容才变」的资源。
- 项目：改 `_headers`/SW 缓存策略必须同版 bump SW cache 名，并真机验证旧用户能拿到新版。
- 项目：单静态文件 >500 KB 须评估拆分/懒加载（art-data.js 1.6 MB 已是最大项，首屏不用的美术走 farm-art 独立文件懒加载的现有做法保持）。

## 10. 监控与应急

### 官方规范

- 后台 DO 用量四项（请求/时长/行读/行写）与存储量可查；付费版可设 spending limit 与邮件告警（免费版靠自查）。行读/行写超限时 DO 无法启动（§0），静态站不受影响——这正是事故时「主页正常、聊天室断」的形态。
- PITR：SQLite DO 可恢复到过去 30 天任意时点（bookmark），本地开发不支持。数据库可导出为 .sqlite 文件离线排查（不唤醒 DO）。

### 本项目对应做法

- 每周查后台四项（CHECKLIST 已有）；Workers Observability 日志开启与否待用户决定（复盘建议项）。
- 应急顺序：行读逼近 80% → 先关/降高频面板与榜单刷新、拉长缓存 TTL、暂停部署（防重连放大）；已超限 → 等北京 08:00 重置或升付费（用户 2026-12-29 决定等重置、不升付费）。

### 红线数值

- 项目：行读 >400 万/天（80%）当天处理并通知用户；>450 万（90%）冻结非必要部署与新功能上线。
- 项目：任何新功能上线前估算日增行读 = 单次行读 × 预估日调用次数，占额度 >5%（25 万行读/天）须单独说明并经确认。

## 官方来源

- DO 定价（免费额度、20:1、setAlarm 计行写、超限停服）：https://developers.cloudflare.com/durable-objects/platform/pricing
- DO 限制（存储上限、SQL 语句/参数上限）：https://developers.cloudflare.com/durable-objects/platform/limits
- D1 定价（行读=扫描行数、DDL、索引维护行写；DO 与 D1 同口径）：https://developers.cloudflare.com/d1/platform/pricing
- D1 索引最佳实践（反模式表、复合/部分索引、EXPLAIN）：https://developers.cloudflare.com/d1/best-practices/use-indexes/
- SQLite 存储 API（sql.exec、rowsRead/rowsWritten、transactionSync、alarm）：https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/?cf_page=sqlite-in-durable-objects%2F
- Rules of Durable Objects（输入/输出门、blockConcurrencyWhile、内存 vs 持久、alarm 幂等、迁移）：https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/
- WebSockets / Hibernation：https://developers.cloudflare.com/durable-objects/best-practices/websockets/
- Alarms API（单 alarm、至少一次、重试）：https://developers.cloudflare.com/durable-objects/api/alarms
- DO 生命周期（休眠/回收时限）：https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle
- DurableObjectState（acceptWebSocket、auto-response）：https://developers.cloudflare.com/durable-objects/api/state/
- Static Assets 响应头（默认 must-revalidate、_headers）：https://developers.cloudflare.com/workers/static-assets/headers/?cf_page=zh-tw%2Ffull-stack-development-on-cloudflare-workers%2F
- Workers Cache API（caches.default、单 DC）：https://developers.cloudflare.com/workers/runtime-apis/cache/?cf_page=snippets%2F
