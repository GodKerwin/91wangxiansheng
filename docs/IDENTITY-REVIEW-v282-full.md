# chat.91wangjian.com 身份主键全面复盘（以生产 v282 为准）

> 状态：**只出复盘报告，未改代码、未推送、未优化。** 基准 `0a73746`（v282，origin/main 已同步核对）。
> 本地工作区有冻结未推的 v283 草稿修改（改名即时同步等），不在本报告范围、未上线。
> 目标模型（用户定）：**clientId 是唯一主键，所有用户信息与它关联，包括缓存；uid 是公开标识（sha256(clientId)[:16]，不可逆）；name 纯展示。**
> 性能口径：实测=已有本地/生产测量记录；估算=按触发频率×行数推算，明确标注，不冒充实测。

## 0. 总览

| 层 | 总数 | 已 clientId/uid 键 | 仍 name 键/双轨 | 无身份 |
|---|---:|---:|---:|---:|
| 数据库表 | 37 | 17 | 11（其中 6 张 legacy 旧表双写兜底） | 9 |
| DO 内存结构 | 22 | 13 | 5（双轨/回退） | 4 |
| 前端状态 | localStorage 14 键 + 内存/DOM/SW | 身份三键齐 | 4 处 name 回退 | 其余偏好类 |
| WS 协议寻人字段 | 9 类 | 7 类 uid 优先 | 全部保留 name 回退 | — |
| JSON 内嵌身份 | 4 处 | 3 处已加 uid | 历史行只有 name | — |

一句话结论：**v280 已把「判定与寻人」切到 clientId/uid，剩余 name 关联集中在四类：①legacy 旧表双写+读兜底（6 张）；②历史数据归属（messages/reactions/song_log/polls/battles 的 NULL/无 uid 行）；③展示快照更新时机（改名后榜单名等下次活动，本地冻结修改未推）；④feedback 无 client_id。** 缓存层基本已是 clientId 键，例外是 profile/song 缓存的 name 回退键与 presence 旧字段兼容包。

---

## 1. 数据库表（37 张逐表）

读表说明：身份键=查询/判定按什么找人；name 性质=关联键（危险）/快照（展示）/快照但被当关联键用（中间态）。

### 1.1 已 clientId 主键/归属（17 张）✅目标形态

| 表 | 主键/唯一键 | name 性质 | 改名 A→B | 备注 |
|---|---|---|---|---|
| users | client_id PK，idx name/uid | 当前展示名（唯一判定查此表） | join 即时更新 | v280 新增，身份中枢 |
| identity_keys | client_id PK | 无 | 无影响 | 只存 key 哈希 |
| bans | client_id PK | 快照，永不更新 | 封禁跟随，管理员见旧名 | |
| members | client_id PK，idx name | 快照，join 即时更新 | 一条 B | revoke 已按 clientId（uid 定位） |
| points | client_id PK，idx points/name | 快照，join/加分即时更新 | 一条 B | 资料卡旧客户端路径仍 `WHERE name` 取 MAX（中间态） |
| poll_votes | (poll_id, client_id) PK | 无 | 跟随 | |
| fishers | client_id PK | 快照，下次上鱼更新 | 改名后暂显 A | 本地冻结修改改即时同步，未推 |
| treasures | (client_id,item) PK | 无 | 跟随 | |
| fish_catches | id PK，idx (client_id,ts) | 渔获时快照 | 历史行保留 A（合理） | 计数/榜单按 client_id 聚合 |
| cosmetics | client_id PK，idx name | 快照，下次活动更新 | 装扮跟随 clientId（v280 已修串/丢） | presence 按 clientId 组装 |
| member_orders | token PK，client_id 列 | 下单快照 | 无影响 | |
| fish_settle_events | event_id PK，idx client | 结算快照 | 无影响 | payload JSON 内含 name 快照 |
| fish_board_agg | client_id PK，6 榜索引 | 快照，下次结算更新 | 六榜一条、暂显 A；batch 合并已按 client_id（v280 修同名合并） | 本地冻结修改改即时同步 |
| fish_collection | (client_id,fish,rarity) PK | 无 | 跟随 | |
| profile_stats_by_client | client_id PK | 无 | 战绩跟随 | v280 新增 |
| mutes_by_client | client_id PK | 快照 | 禁言跟随，改名不逃逸 | v280 新增 |
| bot_strikes_by_client | client_id PK | 无 | 阶梯跟随 | v280 新增 |

### 1.2 仍 name 键 / 双轨（11 张）⚠️

| 表 | 主键/唯一键 | 现状（v282） | 改名/同名后果 | 迁移难度 |
|---|---|---|---|---|
| messages | id PK，idx name + idx client_id | 新行写 client_id，历史行 NULL；撤回/isMine 按 uid，资料统计 client+NULL 昵称兜底合并 | 历史消息保留 A 快照（合理）；NULL 行归属不可判定 | 高（历史不可判定，只能兜底） |
| reactions | PK (msg_id,name,emoji) + 唯一 idx (msg_id,client_id,emoji) | 新行 client_id，旧行标 `legacy:昵称` | 旧票控制权丢失；新票正确 | 高（历史） |
| mutes（legacy） | name PK | 双写/读兜底：判定先 by_client、miss 再查旧表 | 存量禁言行同名误伤面仍在（仅未迁移行） | 中（观测命中后下线） |
| bot_strikes（legacy） | name PK | 同上兜底 | 同上 | 中 |
| avatars（legacy） | name PK | 双写 users+旧表，读 users 优先 NULL 才兜底 | 重名未迁移资料靠兜底显示 | 中 |
| signatures（legacy） | name PK | 同上 | 同上 | 中 |
| poke_texts（legacy） | name PK | 同上 | 同上 | 中 |
| profile_stats（legacy） | name PK | 读兜底（by_client miss 时） | 同上 | 中 |
| feedback | id PK，idx (done,ts) | **只有 name，无 client_id**（v280 漏项） | 管理员认人靠快照名，改名后对不上 | 低（加列） |
| song_log | id PK，idx (name,id) + (client_id,id) | 新行 client_id，历史 NULL 兜底合并 | 历史点歌展示混同 | 低（历史兜底保留） |
| polls | id PK，creator + creator_client_id | 新行双写，历史 creator_client_id NULL | 历史发起人展示名快照 | 低 |

### 1.3 无身份表（9 张）

images（id PK，图无归属、谁有 id 谁能看）、bot_usage（day PK 全局计数）、battles（id PK，JSON 内嵌身份见 §5）、battle_state/music_state（单例 JSON，见 §5）、announcement（单例）、schema_meta、quota_daily、quota_config。

### 1.4 表层风险排序

1. **legacy 六表双写+兜底长期保留**：每次 set_avatar/sig/poke 多 1 行写（估算：低频操作，日增行写 <100，可忽略）；真正的风险是下线时机——兜底命中未观测就停双写，重名存量资料丢失。需先加命中计数观测（本地冻结草稿已做，未推）。
2. **feedback 无 client_id**：纯展示认人问题，危害低，改造最小。
3. **昵称唯一只查 users**：legacy 旧表独占昵称（users 无行）可被新人认领并继承旧头像/签名兜底显示——冒用面。判定补全需定义 legacy 占用口径（本地冻结草稿方案：旧资料存在且认领者无资产证据则拒，管理员可释放；未推，待用户定口径）。
4. **展示快照更新时机**：fishers/cosmetics/fish_board_agg/bans/mutes_by_client 的 name 改名后不即时更新，榜单暂显旧名（一条不两条，v280 已保证不合并/不重复）。本地冻结修改做即时同步，未推。
5. 历史 NULL 行永久兜底：messages/song_log/polls/reactions legacy 行归属不可判定，人工归属收益低、误归属不可逆，建议永久保留兜底不强迁。

---

## 2. DO 内存缓存/运行时结构（22 个逐个）

| # | 结构 | 键 | 改名/同名/多标签/重连 | 增长/泄漏 |
|---|---|---|---|---|
| 1 | attachment（每连接） | 连接对象，内含 clientId/uid/name/joinedName/ip/admin/strikes/fishingUntil | 改名 re-join 更新本连接；**其他标签 attachment 仍旧名**，presence 去重按 clientId 只出一行（取先到者名，可能短暂旧名） | 随连接回收；≤1KB 纪律内 |
| 2 | _presenceByClient | **clientId** | 同名两人各一行；改名靠失效本人条目重载 | cap 500，TTL 120s |
| 3 | _memberByClient | **clientId** | 跟随 | cap 500，TTL 120s |
| 4 | _fishBatch（挂机攒批） | **clientId**，值内 name 快照 | 改名后 batch.name 仍旧名，flush 写回快照名可能盖掉新名（本地冻结修改已处理，未推） | 随 flush 清；DO 回收丢≤10min 状态（结算事件兜底资产） |
| 5 | fishPending（咬钩） | **clientId** | 多标签同人共用一个 pending，后抛覆盖先抛 | 不清过期条目：抛竿不提竿的 clientId 条目常驻，量级=历史抛竿人数，**无 cap**（小泄漏） |
| 6 | _fishPersonalCache | **clientId** | 跟随，改名失效本人 | cap 200，TTL 30–60s |
| 7 | _collectionCache | **clientId** | 跟随 | cap 200，TTL 60–120s |
| 8 | _boardCache（公共六榜） | 全房单例，行内 uid+name 快照 | 改名后 TTL 内显旧名；结算/改名失效（改名失效在本地冻结修改） | 单例 |
| 9 | _pointsBoardCache | 全房单例，行内 uid+name | 同上 TTL 30–120s | 单例 |
| 10 | _recentCatches（ticker 池） | 数组，条目 client_id+name 快照，合并键 uid+鱼种 | 改名后池内旧名行保留至滚出 64 条；同名不合并（uid 键） | 上限 64 |
| 11 | _fishBcQueue/_fishBcAt/_fishBcDue（播报聚合） | 数组，条目 name+uid；持久化 DO storage `fishBc` | 改名后队列内旧名播出（60s 窗口内） | 窗口刷出清空 |
| 12 | _pollCache | poll_id，值内 creator+creatorUid | 历史 poll creator 快照 | cap 100 |
| 13 | _profileCache | **uid 优先，旧客户端回退 `name:昵称`** | 同名两人 uid 键不串；name 回退键同名串（仅无 uid 旧客户端） | cap 200，TTL 10–30s |
| 14 | _profileRate | `(clientId\|name)\|cacheKey` | 同上回退面 | cap 500 |
| 15 | _songCache | 同 profile cacheKey（uid/name 回退） | 同上 | **无 cap**（随 cacheKey 增长，TTL 60–120s 只判过期不删，小泄漏） |
| 16 | _rateBuckets（限频） | `动作\|id\|clientId`（无 clientId 回退 name）+ `动作\|ip\|IP` + room 桶 | 改名不重置（clientId 键）；无身份连接按 name 可换名重置（join 前桶用自报 clientId） | >4000 清理 1h 前条目 |
| 17 | _adminFails | IP | 与身份无关 | >500 清理 |
| 18 | _botUser（机器人限频） | **clientId 回退 name** | 改名不重置 | cap 500 |
| 19 | _battleTalk | 数组，条目 name+uid | 展示快照 | 上限 50 |
| 20 | metrics（core/metrics.js） | module/action、分钟、请求类型 | 无身份 | 各有 cap |
| 21 | quota（core/quota.js） | 全局计数/config | 无身份 | — |
| 22 | _musicRate（Worker 层，非 DO） | IP | 无身份 | >2000 清理 |

另：`_presenceByName` 仅剩失效函数残留引用（invalidatePresenceName），实际缓存已切 _presenceByClient，属死代码面（复盘记录，不在本轮清理）。

**缓存层结论**：键已基本 clientId 化。剩余三类：①profile/song/rate/bot 的 name 回退键（只在无 uid/clientId 时触发，即旧客户端/未 join 连接）；②值内 name 快照的更新时机（batch/board/recent/broadcast queue，改名后短暂旧名，无串人）；③两个无 cap 小泄漏（fishPending、_songCache），与身份无关但同属内存治理。

---

## 3. 前端状态

### 3.1 localStorage（14 键）/ sessionStorage（1 键）

| 键 | 身份相关 | 说明 |
|---|---|---|
| chat-client-id | ✅主键本体 | 清数据/换浏览器即新身份（存档口令/找回码迁移） |
| chat-identity-key | ✅凭证 | 服务端绑定校验；storage 事件多标签同步 |
| chat-name | 展示名缓存 | 服务端 name_taken 拒绝时不落本地（pendingRename 确认后才写） |
| chat-sig / chat-poke-text | 资料本地副本 | 服务端 users 为准，本地仅编辑器预填；换身份后可能预填旧身份签名（小串扰面） |
| chat-fish-panel-v282-<CLIENT_ID> | ✅按 clientId 分键 | 面板缓存隔离正确；换身份旧键残留不清理（小泄漏） |
| fish-auto / fish-auto-ts | 挂机开关 | **不按 clientId 分键**：同浏览器换身份继承挂机开关与离开时刻 |
| chat-theme/density/visited/announce-dismissed/player-mini/side-collapsed/fish-ticker-off | 偏好 | 与身份无关 |
| sessionStorage chat-admin-token | 管理员凭证 | 关标签失效 |

### 3.2 内存变量 / DOM

- `CLIENT_ID`（常量）、`identityKey`、`myUid`、`onlineUsers[]`（uid+name）、`profileTarget+profileTargetUid`（双字段，寻人带 uid）、`avatarMap`（**name 键，旧兼容**）与 `avatarMapByUid`（uid 键）双轨，paintAvatar uid 优先回退 name——同名两人无 uid 场景串头像面仅剩历史消息头像。
- `rowsById`（msg_id 键）、`historyCache`（消息数组，含 name/uid 快照）。
- DOM dataset：头像元素 `data-name+data-uid` 双写；在线行 `data-uid`；钓鱼状态 `window.__fishingUntil[uid||name]` 回退键。
- isMine：uid 优先，历史无 uid 消息回退比昵称（同名历史消息会误判 mine，仅展示层）。

### 3.3 Service Worker

缓存 `chat-cache-v118`：图片/封面按 URL 缓存优先（头像图 `/img/<id>` 无身份键，换头像新 id 不串）；页面 network-first 回退缓存。**SW 不存身份数据**，风险仅旧版页面钉死（版本横幅+?v= bump 兜底）。

---

## 4. WS 协议层寻人字段

| 类别 | 字段 | 判定/寻人方式 | name 回退面 |
|---|---|---|---|
| join | name + clientId + identityKey | clientId+key 校验，name 唯一查 users | legacy 占用未查（§1.4-3） |
| 消息广播/历史 | name + uid（+reply name/uid） | isMine/撤回按 uid | 历史 NULL 行 uid 缺失回退 name |
| presence | users[]（uid/name/…）+ 旧字段 names/sigs/avatars/members/cosmetics/fishing（**name 键对象**） | 新前端用 users[] | 旧字段同名合并，仅旧客户端 |
| 戳/礼/邀战/资料卡/管理员 | target + targetUid | resolveTarget uid 优先（在线 attachment→users 反查） | 无 targetUid 回退昵称找在线连接 |
| typing | name + uid | 展示 | — |
| 擂台 | from/to + fromUid/toUid，winner+winnerUid | 判定按 uid | 历史战报无 uid |
| 点歌 | by + byUid（music_state JSON） | 移除/切歌判定 | 历史队列无 byUid |
| 投票 | creator + creatorUid | 展示 | 历史 poll 无 creatorUid |
| 榜单/ticker | rows name+uid | 自有行高亮按 uid | — |
| @提醒 | 文本内 @昵称 | **纯文本匹配昵称**（前端比 myName） | 改名后旧 @ 不提醒；同名误提醒——协议层唯一纯昵称判定 |

原始 clientId 不广播（uid 公开标识替代），identity-test 有静态断言守卫。

---

## 5. JSON 内嵌身份

| 位置 | 字段 | 现状 |
|---|---|---|
| battles.data | a/b 选手对象、from/to/winner + fromUid/toUid/winnerUid（v280 后新行） | 历史行只有 name，战绩聚合已切 profile_stats_by_client，历史展示快照 |
| battle_state.data | 当前对局 from/to/uid、talk[]（name+uid） | 单例，结束即清 |
| music_state.data | queue[].by/byUid、skipVotes（**昵称数组**） | skipVotes 仍按昵称去重：改名可重复投票、同名合票（低危） |
| fish_settle_events.payload | clientId+name 快照 | 结算恢复按 clientId，name 仅展示 |
| cosmetics.owned | 装扮 id 数组 | 无身份 |
| polls.options | 选项文本 | 无身份（creator 见 §1.2） |

---

## 6. 目标模型与分批改造清单（只列方案与风险，不执行）

目标：所有用户数据行/缓存条目/协议寻人以 clientId（服务端）/uid（公开）为键；name 只出现在展示快照与 users.name 当前名；legacy 旧表与历史 NULL 行在观测确认后下线/永久兜底二选一。

| 批 | 内容 | 性能风险 | 数据风险 | 回滚 |
|---|---|---|---|---|
| A | feedback 加 client_id+索引，管理员列表批量查 users 当前名（无 JOIN） | 行写：每反馈 +1 索引写（估算日增 <10）；行读：列表 +1 次 IN 查询（≤90 id） | 无（新列可空） | 旧代码忽略新列 |
| B | 改名即时同步全部快照（8 表事务 UPDATE + 缓存失效 + 多标签 attachment）【本地冻结草稿已实现】 | 行写：改名时 ≤8 行（估算改名低频，日增 <100）；广播：presence 一次 | 快照名覆盖，无资产风险 | 停同步回下次活动更新 |
| C | legacy 兜底命中计数观测（内存攒批 10min flush）【本地冻结草稿已实现】 | 行写：每 10min ≤kind 数行 upsert（估算日增 ≤1000 上限、实际远低）；内存：Map 小 | 无 | 停计数 |
| D | 昵称唯一补 legacy 占用判定 + 管理员释放 legacy 占用【本地冻结草稿已实现，口径待用户定】 | 行读：join 时 +2 次 EXISTS 索引探查（估算每 join +≤10 行读，join 低频）；自动名重试上限内 | 误拒存量用户认领自有旧名（资产证据 grandfather 缓解）；释放删旧资料不可逆（管理员动作） | 关判定回只查 users |
| E | 存档口令 save_keys（功能分支抽取适配 users/identity_keys，恢复轮换 identityKey）【本地冻结草稿已实现】 | 行写：每用户首次生成 1 行+唯一索引；行读：恢复 1 次 lookup 索引查；存储：每用户一行哈希 | 凭证面新增：lookup/verify 须 HMAC 防离线字典（草稿已做）；恢复即旧浏览器失效需前端明示 | 停入口，表保留无害 |
| F | 头像看大图方案甲（256px lightbox）【本地冻结草稿已实现】 | 近零：复用已缓存 /img/<id>，零新增 SQL/广播；渲染一层 lightbox。方案乙 512px：存储 2–4 倍/张（估算）、服务端上限放宽、存量仍 256 过渡不一致——暂不做 | 无 | 前端回退 |
| G | 旧表下线（停双写→删兜底读→DROP 六表） | 行写：停双写后 set_* 每操作 -1 行写（实测口径：双写为每操作 2 写→1 写）；行读：兜底查询消失 | **最高**：兜底命中未清零就下线丢重名存量资料；DROP 不可逆须先备份 | 停双写可逆；DROP 前备份 |
| H | 前端 name 回退清理（avatarMap/presence 旧字段/__fishingUntil 回退、fish-auto 按 clientId 分键、sig/poke 本地副本按身份隔离） | 广播：presence 旧字段去掉后 payload 变小（估算每 presence 省 20–40% 字节，实测需本地量）；渲染无变化 | 旧客户端兼容断裂（SW 旧版用户）——须等旧版自然消退或版本门 | 恢复旧字段 |
| I | @提醒 uid 化（发送时解析 @昵称→uid 随消息带 mentions[]） | 行读：发送时解析在线表内存零 SQL；广播每消息 +mentions 数组（估算 <100B/条） | 历史消息无 mentions 回退文本匹配 | 回退文本匹配 |
| J | music skipVotes 改 uid 数组 | 无 SQL 变化（JSON 内） | 进行中队列兼容（旧昵称票作废或双认） | 双认过渡 |
| K | fishPending/_songCache 加 cap/TTL 清理 | 内存有界化，零额度 | 无 | — |

分批顺序建议：A+B+C（低风险补完）→ D（口径用户定）→ E+F（功能）→ 观测 C 命中 N 天 → G → H/I/J/K 随版本顺带。历史 NULL 行（messages/reactions/song_log/polls/battles）不迁，永久兜底。

未验证项：生产存量 legacy 兜底实际命中量（需 C 上线观测）；生产 users 回填行数；CF 生产用量本环境无读取通道，未猜数。本地冻结草稿的 identity 集成测试曾有一处时序失败（hist2 未到先断言）未复核，因改令停开发未继续。
