# P1 身份目录与核心回归门禁（本地候选）

## 范围、依据和设计
基线为已核实远端主分支快照 20a028d7fe09c3ad51849b7b9ea437525db55226（本地人工快照 git commit e78cf16，非远端提交）；接续先前累计 P0 补丁，冻结 v283 不合并。只改聊天室，未改路由、主页、攻略站或 UI 布局；未推送、未部署。用户要求每次改版执行核心功能自动化测试，纳入 AGENTS/qa/CHECKLIST。

### 数据结构与缓存
* users 仍为身份主表，client_id PK、uid/name 已有索引，不新增表/列/索引。不开展无真实历史证据的回填。IdentityDirectory 只缓存 client_id/uid/name 三个低频变化字段，最多 1000 个正记录，LRU；UID 反查索引只在数据库确认唯一后加入，淘汰时清除反向键。冷启动按索引点查，不全表预加载，不使用 KV、不创建 alarm。缓存随 DO 实例丢失不影响权威资产。无 TTL 是仅限这三个不频繁变化的字段的例外；无负缓存，未知 UID 不污染缓存。
* 写入 users 成功后精确刷新该 clientId；普通改名、管理员释放名称均在同步事务更新 users + points/members/fishers/cosmetics/fish_board_agg 五张展示投影；提交后才更新目录和关联展示缓存。历史消息/鱼获名称快照不回写。生成昵称也检查占用。多标签同步已验证身份的 attachment 和完整 you 状态，避免另一标签因不完整回包关闭挂机/清空会员显示。结算时取当前主表名字（目录按 PK 回源），避免旧凭证把旧昵称写回。
* 当提供 targetUid 时必须准确匹配，未知/冲突拒绝、不能回退昵称。无 UID 的旧协议按 users.name 索引 LIMIT 2 校验唯一；历史同名拒绝模糊操作，仍可用明确 UID 区分。对未注册历史名仅供展示，不通过昵称授予真实用户会员/积分。管理员目标无可靠身份时拒绝资产/权限操作；仍保留在线访客兼容与旧数据（不删除）。
* 余额/会员授权不使用目录；认证继续查 identity_keys。目录不存 key/hash、积分、会员、活跃时间，不允许公开 clientId。缓存按写入口更新，若今后引入其他 DO 持久写、后台直接修改 users，必须新增失效/版本机制；当前单 DO 序列化同步写前提。名字不做反向长期缓存，因为历史重名与改名会造成错误占用判断。

### 实测和预算
SQLite adapter 样本：同一 clientId 冷读 + 100 次后续查询，共1条实际 SQL；同一 UID 初查+100次热查，共1条 SQL。EXPLAIN 三条分别走 PK、idx_users_uid、idx_users_name 的 SEARCH。无缓存自身持久写。理论稳定实例内重复查询节省接近全部重复 SQL；不宣称生产命中率，DO 休眠/重启会清空 LRU。在线目标 UID 路径原先有 attachment 快路径，现首次额外一次索引查询验证唯一性（<=2行）；后续不查 SQL。无新的行写/DDL 迁移成本；改名时展示投影更新非高频。

### 核心回归机制
入口 qa/run-core-regression.sh，默认 full，快速 --unit 不能作为发布证明。每个普通 WS 套件临时 SQLite、固定 loopback、QA local-only 环境、测试超时即失败；独立重启夹具验证耐久结算。新增 qa/smoke.mjs、qa/identity-directory-test.mjs、qa/protocol-check.py、qa/run-identity-local.sh、qa/README.md。安全有效签名测试改未知端点404，避免自动化访问真实音乐上游。完整核心套件失败即非零退出；相关专项/浏览器/完整性能验收仍单独执行。

### 仍需推进的数据结构
| 范围 | 目标与迁移策略 |
|---|---|
| users, identity_keys, points, fishers, members, cosmetics, profile_stats_by_client, mutes_by_client, bot_strikes_by_client, bans, fish_board_agg, fish_offline_pending | client_id PK 已符合结构目标；改名事务已完成；下一轮统一读写接口、资产交易原子性、身份权限缓存分离 |
| fish_collection, treasures, poll_votes | 按业务复合键（client_id+鱼种/物品，poll_id+client_id）；不将一对多压成单 clientId 行；按查询补索引前先做执行计划与写预算 |
| messages, fish_catches, fish_settle_events, member_orders, song_log, polls | 保留自增 ID/业务事件 ID/令牌 PK；用户归属使用 client_id/creator_client_id；逐表审查名称快照与用户归属，历史 NULL 不凭名称认领 |
| feedback | 下一轮单独增量 schema，加 nullable client_id，新写入 verified clientId；未知历史归属保留 NULL；按查询需求才新增归属索引，先计建索引成本 |
| reactions | 旧 PK (msg_id,name,emoji) 与新唯一索引冲突，同名可阻断第二人的同反应。下一轮新结构 (msg_id,client_id,emoji)；保留历史 legacy 身份，先验数量/唯一性/空间/迁移成本，再分批迁移验证，不删除旧表直到回滚窗口结束 |
| avatars, signatures, poke_texts, profile_stats, mutes, bot_strikes | legacy 名称双写/兜底尚未退场；禁止凭名字继承权益，逐步观测并清理归属明确的路径；旧数据保留，不能直接删除 |
| battles/battle_state, music_state, images, announcement, quota 与全局单例 | 事件 ID 或业务单例 PK，不应强行 clientId PK；对战/音乐 JSON 内归属字段与公开 UID 逐项核对，媒体归属/生命周期另审 |

旧 profile 的历史发言/战绩/头像/签名仍可能按昵称合并，legacy 禁言及改名迁移路径仍需要处理。新版仅切断资料积分/会员跨名回退和寻址误定位，不代表彻底完成身份迁移。新增社交测试发现擂台回放未返回：原 last_insert_rowid() 在写入战绩之后读取，导致非对战记录 ID；已改在 battles INSERT 后立即取。另源码观察到 music_state.skipVotes 之前随完整 music 广播原始 clientId，本轮把内部投票身份与公开快照分离，只暴露计数，新增切歌重复投票与身份泄漏断言。对战同名胜负也仍需专项。当前不发布，需后续真实存量迁移验证及安全补全。回滚本地可直接放弃补丁；没有本轮 DDL。

## 核心回归发现及复测记录
1. 第一轮已有核心套件（未含新增社交专项）31/31通过。
2. 改名事务与新增社交用例加入后，完整入口 31 通过、1 失败（identity-seeded-restart 中的擂台回放），如实保留失败；复现表现为对战开始广播正常、回放响应未到。源码审查定位 last_insert_rowid 在战绩 INSERT 之后被覆盖。最终修复为 battles 插入后立即取 ID，并在真实 WS 测试中检查回放 flag 与 winnerUid、战绩单次增长。音乐对外状态去除内部 skipVotes，仅返回 skipVoteCount；重复投票仍按原 clientId 拒绝。
3. 修复后独立 seeded 实测：身份54/54（含重名、不同积分、会员隔离），安全25/25（生产域隔离专项未执行），smoke17/17，社交20/20；随后加上历史增量 history_after 的投票身份泄漏断言，完整入口重跑。改名模型41/41（事务注入失败 rollback，缓存更新在提交后）。独立配置静态校验通过。
4. 最早安全脚本曾访问本地音乐代理的真实 ping 路径（收到502，非成功上游响应）；已改为认证正确但未知路径404，从而不访问真实音乐服务。早期 local dev 使用原 wrangler.toml 的 AI 绑定，实际远端 AI 是否尝试/计费未核实；最终 QA 配置不含 AI/远程绑定，依赖本地 catch 路径验证机器人的限频逻辑，不需要真实 CF 账号/AI 配额。未向生产聊天室发测试消息、未发布 Worker。

## 下一批迁移前置（未执行）
- feedback 新归属：计划独立增量迁移（版本待确认，需避开此前 20270111 与冻结 v283），仅增加 nullable client_id；新反馈使用已验证身份，历史无证明的 NULL 原样保留。若新增按用户反馈查询，再根据频率选择 (client_id,ts) 索引并核算一次性/长期行写。全局反馈列表继续走原业务索引。
- reactions 主键迁移：先核实生产表大小与旧键冲突样本，设计影子表及目标 (msg_id,client_id,emoji) 主键，name 作为历史显示快照，旧 legacy 值不可升级为真实身份。小表可一次有预算原子切换；较大表须分页 checkpoint 与删除/更新并发保护（不可让旧行重放复活）。迁移成功核对总数、匿名/存量/真实身份分布、同名用户各自反应和撤回清理，才切读写；保留旧表及回滚协议。不能只 DROP 旧索引解决旧 PRIMARY KEY 冲突。
- legacy 按名继承的权限/头像/签名/统计路径继续审查；旧数据可显示，不可用于新身份授权。按 UID/clientId 记录 @、进一步切换 name-based 缓存、修复历史对战同名及交易事务；不得因为新缓存命中就扩大基础身份的授权含义。

## 最终验收（同一最终源码，本地真实 workerd + 模型）
命令：`WRANGLER_OFFLINE=1 bash qa/run-core-regression.sh`，最终退出码 0，CORE GATE: 33 passed, 0 failed（19 个模型/静态套件 + 10 个普通 WS 套件 + 4 个独立重启/夹具套件）。最终完整测试使用 qa/wrangler.local.toml，没有生产 routes/AI 绑定；通过对比两目录（排除 .git/.wrangler）确认最终测试源码与 dev-quota 一致，无测试后业务代码修改。
- 身份目录与事务41项；SQLite adapter 读取计数、三个索引 SEARCH、故障事务回滚，大于100次重复读取断言。真实存量重名/找回/管理员身份54项；本地双人 smoke17；安全25（完整主站域隔离专项未纳入本地核心入口）；社交22项（两条 history_after 身份隐私断言、切歌重复投票、真实对战回放）。
- 钓鱼模型39在线+54聚合/待领取+28挂机+51额度+22图鉴；真实 WS 鱼获/计数/限频/降级、62秒挂机17项复测；五个用户离线聚合25项（7200竿合成时间夹具，不是生产或并发压力测试）；单人待领取冻结8+领取8；在线 seed5/resume11/alarm4，关服后直接 SQLite 校验同一凭证 settled=1、鱼获2、积分8、图鉴2。本轮实际 alarm 夹具缩短至30秒，非自然等待完整10分钟。
- 测试日志保留最终完整 stdout、前次失败摘录，模型/本地实测不冒充 CF 生产行读/行写。初次完整31/31；事务和新增社交测试后的第二轮31/32（回放失败）；修复后完整33/33，未通过的记录不删除。
- 仍未完成完整生产域隔离（本地 snapshot 缺主页资源；安全测试明确 SKIP）、确定性神话/近期缓存专项、桌面/手机浏览器截图、完整存量迁移、真实生产额度/监控复核以及延期的10/50人并发/1h性能测试。没有 GitHub Actions 强制门禁（当前本地未推送）；AGENTS 与 CHECKLIST 已明确每版必跑完整入口。未获得发布审批、不推送不部署。
- 回滚边界：本轮不新增 schema；目录与展示状态可丢弃并回源；旧程序可读现有 music_state（内部 skipVotes 未更改格式）。现有历史旧回放 ID 错误不自动修补，保留原历史。若未来上线前回滚，仍须按上轮 P0 结清/兼容 v3 与离线 pending，不回退至已知资产漏洞版本。
