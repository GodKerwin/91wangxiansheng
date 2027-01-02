# WS 服务接口清单（2027-01-02，服务接口层第一批）

> 范围收敛：本批只整理清单 + 拆 feedback/react 两个处理，其余类型只登记不改动。
> 全局前置（不变）：JSON 解析失败/无 type 静默丢弃；`ensureInit`+额度 tick+钓鱼广播/批次 flush；
> 未 join 只接受 `join`/`admin_login`，其余回 error「还没连上」；钓鱼恢复未就绪时
> `fish_*`/`shop_*`/`checkin`/`points_board` 回 `fish_recovery` error。
> 鉴权口径：普通=已 join；管理员=`att.admin`（admin_login 口令）；QA=本地 QA_METRICS 旁路（生产不设）。

| 类型 | 鉴权 | 限频/额度门 | 响应 | 副作用 |
|---|---|---|---|---|
| join | 未 join 可 | joinAt 20/分+房间120/分 | history/presence 等 | 身份绑定、users/投影写、presence 广播 |
| admin_login | 未 join 可 | 口令校验 | admin 状态 | att.admin |
| admin_quota / metrics | 管理员或 QA | — | quota_state / metrics | quota 配置写（admin_quota） |
| legacy_observation / legacy_reconcile | 管理员（无 QA 旁路） | — | 报表 | 观测开关（内存）；对账只读 |
| **history 首屏/history_after/history_more**（第五批拆只读） | 普通（join 后；同身份重连 lastId 补齐） | histAt 30/分（after/more） | history（full/after+resync/hasMore/lastId）/history_more（30+done） | 只读：首屏40、翻页30、补齐50；过期/未来游标 resync 最新40；撤回/删除占位元数据 only（正文/图片/引用/投票/提及/表情清空，批查仅可见行，残留 poll_id 不带出）；mentions/投票/表情批量查、无原始 clientId |
| fish_gear/cast/reel/auto_set/catchup/trait/quest_claim | 普通+clientId | 各 fish* 桶+quotaGate | fish_* | 钓鱼资产/结算写、广播 |
| **fish_board**（第六批拆只读） | 普通（访客无 clientId 只回公开榜+默认个人字段） | boardAt 30/分（SQL 前，force 忽略） | fish_board（treasures/top/recent/me/collection/species/speciesDetail/gear/weather/quest/points/boards/snapshotTs/cached/retryAfterMs，无原始 clientId） | 只读组装：共享榜 60s（L1 120s）快照六榜 LIMIT30 合并未刷盘 batch 增量、recent 冷加载 64/热内存、个人 30s（L2 60s）缓存+图鉴 60s（L1 120s）缓存、失效靠写路径 invalidatePersonal/清 _boardCache；开面板不 flush。既有 v278 图鉴 max/first 懒回填写原样保留（非每用户一次：无匹配明细行缓存过期后反复聚合，批次7 P2 更正+成本评估） |
| **shop_state**（第七批拆只读）/buy/equip | 普通+clientId（访客静默） | buy quotaGate；state 无限频（既有） | shop_state（points 含未刷盘 batch 增量/owned/color/frame） | state 只读组装（首开 cosmetics 插入 1 行既有写披露、其后零写）；buy/equip 积分/装备写不变 |
| checkin / **points_board**（第七批拆只读） | 普通 | checkinAt 6/分、boardAt 30/分（SQL 前） | checkin_result / points_board（rows name/uid/points/streak LIMIT20+me 个人合并待结算） | 签到积分写不变；榜共享缓存 30s（L1 60s/L2 120s）+me 直查、零写、无原始 clientId |
| **poll_create / poll_vote**（第四批拆快照读） | 普通（myChoice 只按请求者 clientId，共享历史/广播快照 myChoice=null） | pollAt 3/10分、pollVoteAt 20/分 | msg(kind=poll) 广播快照 / poll_update 仅 counts+total / poll_mine 只回投票者 | polls+messages 写（create）、poll_votes upsert（vote）不变；快照批量 IN+GROUP BY[+mine]、结束投票匿名缓存≤100 不变 |
| member_order（第七批拆状态读） | 普通+clientId | memberOrderAt 6/分+quotaGate | member_order（token/channel/expires/tier/member/memberUntil） | 订单写（模拟扫码）不变；member/memberUntil 状态读走 chat-points-shop-member-read（主键直查、过期归零、等级钳 1–3） |
| admin | 管理员 | — | 视 action | 公告/禁言/封禁等管理写 |
| recall | 普通（本人/管理员） | — | recall 广播 | 消息软删+mentions/reactions 清理同事务 |
| **music_add/skip/pause/resume/ended/remove**（第三批拆公开读路径） | 普通（点歌人/投票身份按 uid，旧昵称条目不阻断已验证者；管理员无额外音乐权限） | musicAddAt 10/分+quotaGate(4)；musicCtlAt 20/分 | music 广播公开快照（current/queue/playing/startedAt/skipVoteCount，无 skipVotes 投票身份/令牌/clientId）；重复点歌/队列满/重复投票回 error | music_state 单行写+song_log 插入（add）；saveMusic 落库+alarm 调度+广播不变；join/history 带同一公开快照；音乐代理 HTTP 鉴权（mt 签名）/120 次/分/IP 上限不变 |
| **battle_invite/respond/replay/talk/close/finish/cheer/list**（第四批拆 list/replay 读） | 普通（管理员仅 close 额外权限，list/replay 无特权字段） | battleCtlAt 20/分、battleListAt 20/分 | battle_list rows/offset/done（15/页、offset 封顶300、坏行丢弃；技术债：offset=300 满页 done=false 可能重复末页，前端以 done 隐藏加载更多）；battle 回放 startedAt+replay 标记，缺失回 error | list/replay 只读 battles；邀战/结算/talk 广播不变 |
| gift / poke | 普通 | gift/poke 桶+quotaGate | 广播/定向 | 积分/记录写 |
| **profile**（只读，第二批拆分） | 普通（目标 uid 权威、未知 UID 不回退昵称、同名歧义静默） | profileAt 30/分→同目标 10s（L2 30s）缓存/限频、song 60s（L1 120s） | profile（name/uid/统计/歌曲/sig/avatar/战绩/会员/积分，无 clientId） | 只读：消息/歌曲/战绩 canonical+历史 NULL legacy 兜底、sig/avatar presence/users/旧表、会员/积分行；legacy 观测计数 |
| set_poke_text / set_sig / set_avatar / rename_migrate | 普通+clientId | profile 桶 | presence | 资料 canonical+legacy 双写、缓存刷新 |
| **feedback** | 普通 | **quotaGate(4) → 清洗/拦截 → fbAt 3/分** | feedback_ok / error；空文本静默 | feedback 插入 1 行（client_id 仅已验证） |
| **feedback_list / feedback_done** | **管理员**（非管理员静默） | — | feedback_list（≤100 行） | done 翻转 1 行后回列表 |
| typing | 普通 | typingAt 1/2秒静默丢弃 | typing 广播（除本人） | 无落库 |
| **react** | 普通 | **reactAt 10/10秒**（拒绝也 serialize） | reactions 广播；无效/撤回/不存在/未验证冒名静默 | toggleReaction 事务：canonical/legacy 表增删+计数回读 |
| image/video/voice | 普通 | quotaGate(4)+媒体桶 | msg 广播 / error | 媒体+消息写 |
| （无显式类型）文本消息兜底 | 普通 | msg 桶+禁言/拦截 | msg 广播 / error | messages 写、mentions 验证、机器人触发 |

## 本批拆分（行为冻结）

- `src/modules/chat-feedback.js`：handleFeedback/List/Done，ctx 注入 quotaGate/rateOk/clean/textBlocked/serialize/send。
- `src/modules/chat-reactions.js` 新增 handleReact，复用既有 toggleReaction 事务与计数。
- 顺序不变：feedback 额度门→kind 归一→clean(500)→空静默→拦截 error→限频（拒绝 serialize+error）→serialize→INSERT→feedback_ok；
  react 限频（拒绝 serialize）→serialize→emoji/msgId 校验静默→toggle（null 静默）→广播。
- SQL/事务/广播/回包与拆分前一致，`qa/service-layer-test.mjs` 29 断言对照
  （普通/管理员、无效参数、同名、撤回、重复请求、错误响应、SQL 计数）。
- 红线不变：未推送/未部署/未采样/不停双写/不删表；legacy 顺序资料→战绩→处罚。

- 第二批：`src/modules/chat-profile.js` handleProfile 只读链路，ctx.state 复用房间缓存；`qa/profile-service-test.mjs` 11 断言对照。
- 第三批：`src/modules/chat-music.js` loadMusicState/publicMusicSnapshot/songHistory 公开读路径；写入/alarm/广播/代理鉴权不变；`qa/music-service-test.mjs` 15 断言 + `qa/music-ws-test.mjs` 真实 WS 对照。
- 第四批：`src/modules/chat-poll-battle-read.js` pollSnapshots/pollSnapshot/battleList/battleReplay 只读查询；投票写入结算、音乐调度不变；`qa/poll-battle-service-test.mjs` + `qa/poll-battle-ws-test.mjs` 对照，music-ws 同身份重连管理员字段约束补齐。
- 第五批：`src/modules/chat-history-read.js` historyPage/historyAfter/historyRows 只读查询，复用 mentions/poll/reactions 批查；鉴权/限频/游标/回包不变，写入结算调度未动；`qa/history-service-test.mjs` + `qa/history-ws-test.mjs` 对照。
- 第五批整改（P1）：撤回/软删行统一占位输出、批查仅可见行，写路径同 UPDATE 清 poll_id；music-ws 管理员登录后新广播双端对照；battleList offset=300 满页重复末页登记技术债暂不改协议。

## 剩余 WS 清单状态（第七批梳理，2027-01-02）

已拆（行为冻结）：feedback/react（1，含写）、profile（2）、music 公开读（3）、
poll 快照/battle 列表回放（4）、history（5）、fish_board（6）、
points_board/shop_state/member 状态读（7）。
保留内联及风险（逐批拆、高风险写先审事务/恢复）：
- join/身份绑定、文本消息+机器人、image/video/voice、recall：高频写+广播，
  身份/处罚/mentions 事务边界，拆前单独方案。
- set_avatar/set_sig/set_poke_text/rename_migrate：资料双写+缓存失效，
  与 legacy 退出顺序（资料先）相关。
- poll_create/vote、music 写入/调度/alarm、battle 邀战/结算/talk、
  fish cast/reel/gear/trait/quest/auto/catchup、shop_buy/equip、checkin、
  gift/poke、member_order/claim、admin*：资产/结算/alarm 写路径，
  原事务边界保持，逐批方案审核后拆。
- typing：无落库低风险，可随消息批。
- legacy_observation/reconcile：管理员只读/观测，采样未授权。
可延期项在第二阶段验收时逐项明确（拆完或划技术债），不夹带无关改动。
