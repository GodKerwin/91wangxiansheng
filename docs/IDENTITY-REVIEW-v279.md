# chat.91wangjian.com 身份系统全面复盘（以 v279 为准）

> **状态：只出复盘报告，未改代码、未推送、未跑任何会改状态的命令。等用户决定保留 / 回滚 / 继续。**

## 0. 背景时序（报告头，如实记录）

| 事项 | 状态 |
|---|---|
| v280 身份统一（commit `056d1a2`） | 已在用户叫停**前**推送上线 |
| v281 钓鱼播报补钓（commit `5ea95f0`） | 已在叫停前推送上线（与身份无关） |
| v282 神话鱼单独具名即时播报（commit `0a73746`） | 已在叫停前推送上线（与身份无关） |
| 改名即时同步全部展示快照（本地修改） | **未推**，冻结保留在 repo 工作区：`M src/index.js`、`M qa/identity-test.mjs` |
| 本报告复盘基准 | **v279（commit `3a2d0d9`）**，用 `git show 3a2d0d9:src/index.js` 与 `git show 3a2d0d9:public/chat/index.html` 只读分析，未 checkout、未覆盖工作区 |
| 第 4.3 节 | 单独对照已上线的 v280 实际做了哪几批、还剩什么，供决定保留 / 回滚 / 继续 |

核查范围：v279 的 `src/index.js`（2725 行）、`public/chat/index.html`（6267 行），及身份相关模块 `src/core/settle.js`、`src/core/backfill.js`、`src/modules/battle.js`、`src/modules/music.js`。行号引用均为 v279 版本对应文件行号（`index.js:` / `chat.html:`）。

### 0.1 先说清三个前提（v279 现状的根）

1. **身份是双轨的**：资产类（钓鱼、积分、会员、装扮、投票、封禁）按 `client_id`（localStorage 生成的随机 ID + v272 起的 identityKey 绑定校验，`identity_keys` 表）；资料与社交类（头像、签名、戳一戳文案、擂台战绩、reactions 去重、禁言、消息归属、@ 通知、戳/礼/邀战寻人）按**昵称字符串**。
2. **昵称只保证「同时在线不重名」**：join 时若昵称被其他在线连接占用，服务端自动加随机数字后缀（`index.js:1095-1102`，排除同一 clientId 的多标签）；离线后昵称即释放，任何人下次可用同一昵称进房。**没有昵称注册/占用表**，所以「同名两人」在历史上、离线时、先后进房时完全成立，只是不能同时在线同名。
3. **改名 = 用新昵称重新 join**（前端改资料保存时发 `join` + `rename_migrate`，`chat.html:4288-4293`；或直接改昵称输入框触发 join）。服务端在 join 时只同步更新 `members.name`、`points.name` 两处快照（`index.js:1110,1117`），其余靠各功能下次活动时顺带更新、或 `rename_migrate` 复制、或永远不更新。下表逐项标注触发时机。

### 0.2 表总数与分类计数

`grep -c "CREATE TABLE" src/index.js`（v279）= **33 张**生产表（任务预估「约 40」；差额是 `docs/FARM-AQUARIUM-DESIGN.md` 里 8 张种田/鱼缸设计表尚未建表、qa 测试夹具表，均非生产表，不计入。下表 33 行一表一行不漏）。

| 分类 | 数量 | 表 |
|---|---|---|
| **client_id 身份表**（主键/唯一键含 client_id，或行归属 client_id） | **13** | bans、members、points、poll_votes、fishers、treasures、fish_catches、cosmetics、member_orders、fish_settle_events、fish_board_agg、fish_collection、identity_keys |
| **name 身份表**（身份键是昵称，或只有昵称可归属） | **11** | messages、reactions、mutes、feedback、avatars、bot_strikes、poke_texts、signatures、song_log、polls、profile_stats |
| **无身份表**（系统单例 / 日志 / 无用户归属） | **9** | images、bot_usage、battles、battle_state、music_state、announcement、schema_meta、quota_daily、quota_config |

注：battles / battle_state / music_state 虽无身份**列**，但 JSON 正文里内嵌昵称作身份（擂台 from/to/winner、点歌 by），实际风险按 name 表看待，表中已标注。

ALTER 增列汇总（v279 schema 版本门 `20270107`，`index.js:173-279`）：
- messages：kind、image_id、reply_name、reply_text、recalled、recalled_image_id、deleted_by、member、poll_id
- fishers：rod、bait、spot、combo、quest_day、quest_count、quest_claimed、rod_trait、bait_owned、last_catchup
- members：level；member_orders：tier；fish_catches：event_id；identity_keys：authed
- fish_collection：max_weight、first_ts、trait_mask

---

## 1. 逐表复盘（33 表，一表一行）

读表说明：
- **name 字段性质**：「关联键」= 查询/判定按它找人；「展示快照」= 只存当时昵称供显示，归属靠 client_id；「快照但被当关联键用」= 本是快照，却有查询按 name 聚合/定位（最危险的中间态）。
- **改名 A→B**：更新 / 复制（旧行保留成两条）/ 丢失（B 名下查不到）/ 两条（新旧并存），并标注时机：**即时**（join 改名当下）/ **下次活动** / **永不**。
- **迁移难度**：低 = 已是 clientId 或加列即可；中 = name 主键表需建映射迁移；高 = 历史数据归属本身不可判定（重名/无 client 记录），只能兜底或放弃精确归属。

| # | 表 | 主键 / 唯一键 | 身份键 | name 字段性质 | 改名 A→B 发生什么（时机） | 同名两人发生什么 | 迁移难度 / 数据风险 |
|---|---|---|---|---|---|---|---|
| 1 | messages | id 自增；索引 idx_messages_name(name) | **name**（无 client_id 列；reply_name、deleted_by 亦昵称） | **关联键**：撤回判定 `row.name === att.name`（index.js:1932）、资料卡消息数/图片数/首末发言 `WHERE name=?`（2220）、系统消息去重清理按 name='系统'（761） | 历史消息**永不更新**，保留 A 快照（本身合理）；但归属随之断裂：改名后自己的旧消息前端不算 mine、撤回按钮消失且服务端拒绝撤回、资料卡计数从 0 重计（**下次活动也不修复，永不**） | 两人消息完全混同：都算「我的」（右对齐）、**可撤回对方消息**、资料卡计数合并、@ 提醒互串 | **高**。历史行无 client 记录，重名时期的消息归属不可判定；只能新消息加 client_id、历史按昵称兜底展示。风险：误归属（把甲消息算乙的）不可逆 |
| 2 | images | id 自增 | 无 | 无 name 列 | 无影响；头像图靠 avatars.image_id 引用，改名复制头像行时引用同一图 | 无影响（图本身无归属，谁拿到 id 都能看，属公开资源） | 低。无需迁移；孤儿图清理已暂停（prune 注释），与身份无关 |
| 3 | reactions | PK (msg_id, name, emoji) | **name** | **关联键**（去重键）：查/删/插全按 name（2381-2386） | 旧回应**永不更新**留在 A 名下：改名后点同一 emoji 不是取消而是**新增一条**（计数 +1 变两票）、旧票无法撤销（丢失控制权） | 共用去重键：乙点甲已点的 emoji = **替甲取消**；两人只能合投一票 | **高**（历史行归属同 messages 问题）。新行加 client_id + 唯一索引可解未来；旧行只能 legacy 标记。风险：计数虚增/误取消 |
| 4 | mutes | PK name | **name** | **关联键**（禁言判定 `WHERE name=?`，1920；管理员 mute/unmute 按 target 昵称，1843-1846） | **改名即逃逸禁言**：B 名下无记录，立刻可发言（即时生效于逃逸）；A 的禁言行保留到过期，**谁再用 A 进房谁继承禁言** | 共用一条禁言：禁甲等于禁乙（先后进房时）；解禁一并解除 | 中。迁 client_id 需知道 A 当时是谁——在线时可由 attachment 定位，离线存量行只能唯一昵称映射。风险：处罚误伤/逃逸，属安全项应优先 |
| 5 | bans | PK client_id | **client_id** | 展示快照，**永不更新**（join 不同步此表） | 封禁跟随 clientId，改名**不能逃逸**（正确）；仅快照名停留在 A，管理员侧看到旧名 | 两人各封各的，互不影响（正确） | 低。已是目标形态，仅快照同步问题 |
| 6 | feedback | id 自增 | **name**（仅此归属） | 快照，但管理员列表只能按它认人（2339） | 旧反馈**永不更新**，管理员看到 A，不知是现在的 B | 反馈混同，无法分辨谁提的 | 低-中。加 client_id 列记新反馈即可；历史无法补归属但危害小（只读列表） |
| 7 | avatars | PK name | **name** | **关联键**：presence 批量 `WHERE name IN (...)`（879）、资料卡按 name 查（2236） | rename_migrate **复制**：`INSERT OR IGNORE ... SELECT` 把 A 头像复制到 B（2315），**A 行保留 → 两条**；若 B 已有头像行（别人的），复制被忽略，**直接继承 B 原主人的头像**；不走资料编辑器改名（如改昵称框）则不复制，B 无头像（丢失） | 共用一行：谁后设头像谁覆盖（INSERT OR REPLACE，2303），两人显示同一头像；presence 按 name 下发，两人同图 | 中。唯一昵称可映射迁移；重名行归属不明。风险：头像被冒用/串图（观感与冒充问题） |
| 8 | bot_usage | PK day | 无（全局日计数） | 无 | 无影响 | 无影响 | 低。无需迁移 |
| 9 | bot_strikes | PK name | **name** | **关联键**（机器人违规三级处罚计数按 name，2485-2494） | **改名清零 strikes**：B 从第 1 次重新计，逃逸二级禁言/三级移出阶梯；A 行保留，继承 A 者继承 strikes | 共用计数：甲违规 2 次后乙用同名进房再犯 1 次即被移出（**误伤**）；二阶禁言写 mutes(name) 同样串 | 中。同 mutes，安全项。注：三级移出写 bans(client_id) 是对的，阶梯前两级按 name 是漏洞 |
| 10 | poke_texts | PK name | **name** | **关联键**：戳人时按 target 昵称查文案（2187） | rename_migrate **不迁移此表**（只迁签名/头像）：改名后 B 无戳文案（**丢失**，下次活动也不恢复，须重设）；A 行保留，继承 A 者继承文案 | 共用一行，后设覆盖先设；戳谁都出同一句 | 中。同 avatars 映射问题，危害低 |
| 11 | signatures | PK name | **name** | **关联键**：presence 按 name 批量下发（877）、资料卡按 name（2234） | 同 avatars：rename_migrate **复制**成两条（2314），B 已有行则继承 B 原签名；非编辑器改名则丢失 | 共用一行，后写覆盖；两人同签名 | 中。同 avatars |
| 12 | song_log | id 自增；索引 (name, id DESC) | **name** | 快照但被当关联键用：资料卡「最近点过」`WHERE name=?`（2227） | **永不更新**：改名后资料卡点歌记录清零重计，旧记录留在 A | 两人点歌记录合并展示 | 低-中。加 client_id 记新行；历史按昵称兜底。风险低 |
| 13 | battles | id 自增，正文 data JSON | 无身份列，**JSON 内嵌 name**（from/to/a.name/b.name/winner/events 文本） | JSON 内昵称是唯一归属 | **永不更新**：回放/战报列表永远显示 A（历史快照，可接受）；但战绩归属靠 profile_stats(name) 另表，见 #29 | 战报混同，无法分辨是哪位同名者打的 | 高（历史 JSON 无 client）。未来写入加 uid 字段即可；存量只能展示兜底 |
| 14 | battle_state | PK id=1 单例，data JSON | 无身份列，**JSON 内嵌 name**（from/to） | **关联键**：应战判定 `cur.to !== att.name`（2055）、喊话/关闭/再战全按 name 比对 | 邀战/对战中改名 → **身份断裂**：被邀者改名后无法接受邀战、参战者改名后不能喊话/关闭（即时失效）；邀战目标按在线昵称寻人（2050） | 同时在线不能同名，故当下寻人不串；但离线同名者进房会被自动加后缀，邀战指向原名者——靠在线唯一性兜底 | 中。JSON 加 fromUid/toUid、判定改 uid，旧状态（分钟级生命周期）可直接过期丢弃。风险低 |
| 15 | music_state | PK id=1 单例，data JSON | 无身份列，**JSON 内嵌 name**（current/queue 的 by；skipVotes 已是 clientId\|\|name，1993） | **关联键**：点歌人判定 by===att.name（切歌 1992、暂停 2012、继续 2024、移除 2167）、每人队列上限 3 首按 by 计数（1970）、fairQueue 轮转按 by 分组（music.js） | 改名后自己点的歌**失去控制权**（不能暂停/移除/直切）、队列配额重置可再点 3 首、轮转分组变新人 | 共用 by：乙可暂停/移除甲的歌、配额合算 | 中。by 旁加 byUid，旧队列（小时级）兜底按 name。风险低 |
| 16 | announcement | PK id=1 单例 | 无 | 无 | 无影响 | 无影响 | 低。无需迁移 |
| 17 | members | PK client_id；索引 idx_members_name(name) | **client_id** | 快照但被当关联键用：资料卡会员等级 `WHERE name=?` 取 MAX（2238）；管理员 revoke `DELETE WHERE name=?`（1902）；grant 按在线昵称找连接再取 clientId（1888） | join 改名**即时更新** name（1110），会员跟随 clientId（正确）；例外：扫码开通 claim 时用订单快照名覆盖（832），若下单后改名、开通瞬间名字被**改回 A**，下次 join 才纠正 | 两行并存（各自 clientId）；但资料卡按 name 取 MAX → **低等级者显示高等级者的会员**；revoke 按 name 删 → **同名两人会员一起被删**（高风险误伤）；grant 找在线连接，同名在线已被后缀区分故不串 | 低（表本身已 client 化）。风险在**按 name 查询的读路径**，改读路径即可 |
| 18 | points | PK client_id；索引 (points DESC)、(name) | **client_id** | 快照但被当关联键用：积分榜只下发 name（1737）、资料卡 `WHERE name=?` 取 MAX(points)（2241） | join 改名**即时更新**（1117）；签到/任务/加分 upsert 也同步 name（1646/1719/settle.js:25）。积分跟随 clientId（正确），榜上一条 B | 两行并存；积分榜出现**两条同名**无法分辨；资料卡取 MAX → 显示两人中较高分（串数据）；前端榜单自有行按 name 找（chat.html:5523）可能标错行 | 低。榜单/资料卡改带 uid 判定即可 |
| 19 | polls | id 自增 | **creator 是 name**（无 client 列） | 快照，展示「X 发起」（chat.html:3284） | **永不更新**：旧投票永远显示 A 发起 | 发起人混同（仅展示） | 低。加 creator_client_id 记新投票 |
| 20 | poll_votes | PK (poll_id, client_id) | **client_id** | 无 name 列 | 无影响，票跟随 clientId（正确）；无 clientId 不能投票（1780） | 各投各的（正确） | 低。已是目标形态 |
| 21 | fishers | PK client_id | **client_id** | 展示快照，更新时机不一致：逃鱼 upsert 与结算 applyFisher 同步 name（1285、settle.js:92-96），但 fish_gear/fish_trait 的建行是 DO NOTHING 不更新（1201/1617），补钓结算 UPDATE 不写 name（settle.js:85-89） | 资产（竿/饵/钓点/任务）跟随 clientId（正确）；name 快照**下次上鱼结算/逃鱼时**才更新，不钓鱼则永不更新——但此表 name 几乎不直接展示，影响小 | 两行并存互不影响（正确） | 低。改名时统一同步快照即可 |
| 22 | treasures | PK (client_id, item) | **client_id** | 无 name 列 | 无影响（正确） | 互不影响（正确） | 低。已是目标形态 |
| 23 | fish_catches | id 自增；索引 (client_id, ts) | **client_id** | 每条渔获的展示快照，**永不更新**；最近上鱼 ticker 按 name 折叠合并（recentCatches 按 name+fish 5 分钟合并，563-570） | 渔获归属跟随 clientId（正确，图鉴/回填按 client 查）；旧渔获显示 A、ticker 里 A/B 可能同时出现（同一人两行） | ticker 折叠把两人同鱼合并成一条 ×n（串）；明细本身按 client 分开 | 低。快照保留合理（历史记录）；ticker 折叠键改 uid 即可 |
| 24 | cosmetics | PK client_id；索引 idx_cosmetics_name(name) | **client_id**，但读路径按 name | 快照但被当关联键用：presence `WHERE name IN (在线名)` 查颜色/头像框（881-882），结果按 name 组装下发 | 资产跟随 clientId；但 name 只在 shop_buy/shop_equip 时同步（1687/1694），join 改名**不同步** → 改名后 presence 按 B 查不到行，**昵称颜色/头像框消失**（下次买/装备才恢复）；shop_state 按 client 查仍显示已装备（自相矛盾） | presence 查询返回两行，组装时 `cosmetics[name]` 后写覆盖先写 → **两人显示同一人的装扮**（谁后返回谁赢，不确定） | 低。presence 改按 client_id 批量查 + uid 下发 |
| 25 | member_orders | PK token，行含 client_id | **client_id**（token 为开通凭证） | 下单时快照，claim 时写入 members.name 并广播（832/837） | 订单归属 clientId 正确；改名后 claim 广播旧名 A、前端按 name 判「是不是我开通」（chat.html:4524-4525）→ 本人可能收不到成功弹窗、members 名被改回 A（见 #17） | 同名者 claim 广播时**两人都以为是自己开通**（弹窗误触发）；资产实际只到下单 clientId | 低。广播带 uid 判定；claim 写 members 用当前名而非订单快照 |
| 26 | fish_settle_events | PK event_id，行含 client_id | **client_id** | 快照（payload 内亦含 name），结算时以 payload name 写 points/agg/fishers（settle.js:158） | 改名后、结算 flush 前（≤10 分钟批处理窗口）的旧事件结算时会把 points/agg/fishers 的 name **改回 A**，下次 join/活动再纠正（短暂回退） | 按 client 分开结算，互不影响（正确） | 低。结算写快照时以当前名为准或跳过 name 更新 |
| 27 | fish_board_agg | PK client_id；六榜索引 | **client_id** | 快照但被当关联键用：六榜只下发 name（585-609），publicBoards 合并未结算增量时**按 name 建 Map 合并**（batchDelta/byName，566-596） | 排行数据跟随 clientId（正确）；name **下次上鱼结算时**才更新（settle.js:63-70），改名后榜上长期显示 A；若改名后已抛竿未结算，agg 行 A + batch 增量 B 在榜单合并时成**同一人两条** | **同名两人六榜被合并成一条**（数值相加、heavy 取大），排行直接串数据（高风险）；前端自有行按 name 找（chat.html:5523/5537）标错 | 低（表已 client 化）。榜单合并/下发改 uid 键 |
| 28 | fish_collection | PK (client_id, fish, rarity) | **client_id** | 无 name 列 | 无影响（正确） | 互不影响（正确） | 低。已是目标形态 |
| 29 | profile_stats | PK name | **name** | **关联键**：擂台胜负按 winner/loser 昵称 upsert（2079-2080），资料卡按 name 查（2230）；backfill 从 battles JSON 按 name 重建（backfill.js:101-105） | 改名后战绩**从 0 重计**（新行 B），A 行保留成两条；继承 A 者继承战绩 | 战绩合并：两人胜负合算一条 | 中-高。唯一昵称可映射；重名历史战绩不可拆。风险：战绩串/丢，属荣誉数据 |
| 30 | schema_meta | PK key | 无（系统） | 无 | 无影响 | 无影响 | 低。迁移进度标记正好放这里 |
| 31 | quota_daily | PK day | 无（系统） | 无 | 无影响 | 无影响 | 低 |
| 32 | quota_config | PK key | 无（系统） | 无 | 无影响 | 无影响 | 低 |
| 33 | identity_keys | PK client_id | **client_id**（key 只存哈希，authed 标记） | 无 name 列 | 无影响；改名不换身份，找回码（clientId+key）可迁移资产（正确，这是全站身份锚点） | 同名两人各有 clientId+key，互不影响（正确） | 低。已是目标形态；注意 clientId 本身是资产定位符，**绝不能广播**（见 3.2） |

### 1.1 表层结论

- **已经对的（13 张 client 表）**：资产与处罚封禁的**归属**没问题，问题只在 name 快照同步时机不一致（members/points 即时，fishers/agg 下次活动，cosmetics 下次购物，bans 永不）+ 若干读路径按 name 查（members/points/cosmetics/agg 的资料卡与榜单）。
- **结构性错误的（11 张 name 表）**：其中 mutes、bot_strikes 是**安全漏洞**（改名逃逸 + 同名误伤）；avatars/signatures/poke_texts/profile_stats 是**资产串/丢**；messages/reactions 是**归属不可判定**（含可撤回他人消息）；feedback/song_log/polls 只是展示混同。
- **JSON 内嵌身份（3 张单例/日志）**：battle_state、music_state 是运行时状态，改名即断裂；battles 是历史快照，可接受。


---

## 2. 非表身份判定点清单

表之外，凡是「判断这是不是我 / 这是给谁的 / 这是谁的」的地方。判定键分三类：昵称（name）、clientId、clientId 退化昵称（已有正确雏形）。

| # | 判定点 | 位置 | 判定键 | 改名 A→B 影响 | 同名两人影响 |
|---|---|---|---|---|---|
| 2.1 | 前端 isMine（消息右对齐 mine 样式、工具栏位置、自动滚底） | chat.html:3385/3511/3533 | `m.name === myName()` 昵称 | 自己改名前的消息变「别人的」（左对齐）；改名瞬间前端 myName 已变，历史全翻面 | 对方消息也右对齐当自己的 |
| 2.2 | 撤回按钮显示 + 服务端撤回授权 | chat.html:3499；index.js:1932 | 昵称（双端） | 旧消息不能撤回（按钮没了、服务端拒） | **能撤回对方消息**（安全项） |
| 2.3 | @ 提醒（气泡高亮 + 标题「有人@你」） | chat.html:3536-3538 | 文本包含 `@`+myName | 改名后别人 @A 不提醒、@B 才提醒；历史 @A 高亮消失 | @ 其中一人，两人都被提醒 |
| 2.4 | 未读计数（后台标题） | chat.html:3540 | `m.name !== myName()` | 改名后自己旧名消息（多标签）算未读 | 对方消息不算未读（漏提醒） |
| 2.5 | 消息分组（同人连发合并头像/昵称行） | chat.html:3381 | 相邻消息 name 相同 | 改名前后消息不分组（小事） | 两人交替发言被并成一组（观感串） |
| 2.6 | 头像/昵称色/头像框渲染 | chat.html:3172 avatarMap[name]、3266/3272 cosmeticsMap[name]、avatarColor(name) 哈希色 | 昵称作 Map 键（presence 下发） | 历史消息按 A 查头像：A 行还在（复制保留）故显示旧头像；若 A 被他人占用并换头像，**历史消息头像跟着变**；默认色随名字变 | 两人共用头像/装扮（见表 #7/#24） |
| 2.7 | presence 在线名单去重与计数 | index.js:858-862 names Set 去重、count=names.length；前端 chat.html:5098-5170 | 昵称集合 | 改名即时反映（re-join 广播）；多标签同名只算 1 人（碰巧正确） | 同时在线被后缀区分故两行；但**同一人多标签与同名两人无法区分**，计数口径是「昵称数」不是「人数」；sigs/avatars/members/cosmetics/fishing 全按 name 组装下发（926-934），会员等级按 name 取 max 串（见 #17） |
| 2.8 | presence「我」标记、邀战按钮、双击戳 | chat.html:5154/5159/5166 | `n === myName()` | 正常（在线名即时） | 后缀名与原名是不同字符串，不串（靠在线唯一性） |
| 2.9 | 戳一戳寻人 + 被戳震动 | index.js:2171-2190 按 target 昵称广播、poke_texts 按 target 查；chat.html:4902 `m.to === myName()` | 昵称 | 戳 A 找不到已改名的 B（广播 to=A，无人响应震动，系统消息照发） | 同时在线不串；离线同名者上线后可能收到迟到的「戳」系统消息误认 |
| 2.10 | 送礼寻人 + 礼物动画/连击合并 | index.js:2155-2169；chat.html:4773 按 from/to/gift 合并连击 | 昵称 | 同戳：礼送给 A，B 收不到动画归属（系统消息照发） | 连击合并可能把两人礼物并成一组 |
| 2.11 | 邀战寻人 + 应战/喊话/关闭/再战判定 | index.js:2039-2153；chat.html:3865/3878/3909/3920/3942 | 昵称（from/to） | 见表 #14：中途改名全断裂 | 在线唯一性兜底，不串 |
| 2.12 | 管理员禁言/解禁目标 | index.js:1842-1847，target 昵称写 mutes(name) | 昵称 | 禁 A 后对方改 B 即逃逸；离线者无法按身份禁（只能禁昵称，谁用谁中） | 禁一人 = 禁同名所有人（先后） |
| 2.13 | 管理员踢人目标 | index.js:1848-1858，按在线 attachment name 匹配连接、bans 写其 clientId | 寻人昵称、落罚 clientId | 在线改名后管理员看到的是新名，踢得中；封禁跟随 clientId 改名逃不掉（正确） | 在线后缀区分，踢得准；多标签同 clientId 全踢（正确） |
| 2.14 | 管理员开通/撤销会员目标 | index.js:1887-1906 | grant 按在线昵称找连接；revoke `DELETE WHERE name=?` | revoke 找 A 删不到已改名的 B（members.name 已即时更新，故按当前名删得到）；grant 离线不可开 | **revoke 同名两人一起删**（见 #17） |
| 2.15 | 管理员删消息 | index.js:1859-1875 按 msgId | 消息 id（正确） | 无影响 | 无影响 |
| 2.16 | 刷屏 strike（内存 att.strikes）→ bans | index.js:937-960 | 连接 attachment 计数、落罚 clientId | 重连清零（内存态）；封禁跟随 clientId | 各连接各计，不串 |
| 2.17 | 机器人 strikes + 三级处罚 | index.js:2485-2498 | **bot_strikes 按昵称**、二阶 mutes 按昵称、三阶 bans 按 clientId | 改名清零阶梯（见 #9） | 共用阶梯误伤（见 #9） |
| 2.18 | 机器人单用户限频、全局日上限 | index.js:2510-2521 | clientId\|\|name（正确雏形）+ bot_usage 全局 | 改名不限频重置（有 clientId 时） | 各算各的（正确） |
| 2.19 | 点歌归属：队列上限 3、fairQueue 轮转、暂停/继续/直切/移除 | index.js:1970/1992/2012/2024/2167；music.js fairQueue；chat.html:3661 移除按钮 | `by === att.name` 昵称（skipVotes 例外，已 clientId） | 见表 #15：失控 + 配额重置 | 共用控制权与配额 |
| 2.20 | 擂台 from/to 全链路 | 见 2.11 + battles/profile_stats（#13/#29） | 昵称 | 中途断裂、战绩清零 | 战绩合并 |
| 2.21 | 投票：发起人展示、我的选择、投票去重 | polls.creator 昵称展示；poll_votes clientId 去重；前端 myPollChoices 按 pollId（chat.html:3282） | 展示昵称 / 去重 clientId（正确） | 旧投票发起人显示 A；票不丢 | 票各算各的；发起人混同 |
| 2.22 | 反馈提交/管理员列表 | index.js:2325-2350 | name 快照 | 见 #6 | 见 #6 |
| 2.23 | 会员广播本人判定 | index.js:837 广播 {name}；chat.html:4524-4525 `m.name === myName()`（注释明说 token 不再广播、只按昵称判） | 昵称 | 下单后改名再开通：广播 A，本人弹窗不触发 | 同名两人弹窗都触发 |
| 2.24 | 资料卡（打开目标、在线状态、各项统计、改签名按钮、管理员区） | chat.html:3779-3850 profileTarget=昵称；index.js:2193-2259 全部按 target 昵称查（messages/song_log/profile_stats/signatures/avatars/members/points），缓存 _profileCache 按 name | 昵称 | 点 A 的历史消息头像打开的是「A 的资料卡」：统计停留在改名前、在线状态显示离线（B 在线也显示离线）、签名/头像是复制保留的旧行 | 统计全合并/取 MAX（消息数合并、积分取高、会员取高、战绩合并），一张卡装两个人 |
| 2.25 | 榜单渲染自有行高亮/增量同步 | 六榜 chat.html:5523/5537 按 name 找行；积分榜 rows 只有 name（index.js:1737） | 昵称 | 改名后榜上还是 A（agg 未更新），自有行找不到 B → 前端另插一条 B 行（**同一人榜上两条**，chat.html:5525/5538 的兜底插入） | 标错行/合并行（见 #18/#27） |
| 2.26 | 最近上鱼 ticker 折叠与展示 | index.js:563-570 按 name+fish 合并 | 昵称 | A/B 两行并存 | 两人合并 ×n |
| 2.27 | typing 正在输入 | index.js:2373 广播 name；chat.html 按 name 显示 | 昵称展示 | 无实质影响 | 显示混同（小事） |
| 2.28 | @ 补全候选 | chat.html:5212 onlineNames 过滤 | 在线昵称列表 | 即时（在线名） | 后缀区分，不串；但 @ 出的是文本昵称，后续提醒仍按 2.3 |
| 2.29 | 回复引用 reply_name | index.js:2428/2463 客户端传 reply.name 落库；前端 quote 显示 | 昵称快照 | 引用显示 A（历史快照可接受）；机器人触发靠 replyName==='哆啦A梦'（2480） | 引用归属混同（展示层） |
| 2.30 | rename_migrate 旧逻辑 | index.js:2309-2322；chat.html:4293 | 客户端自报 from 旧名，服务端只验 from!==att.name，**不验 from 曾经属于这个 clientId** | 只复制 signatures/avatars 两表（INSERT OR IGNORE，不删旧行 → 两条）；poke_texts/profile_stats/mutes/bot_strikes/reactions/messages 全不迁 | **可盗用他人资料**：任何人改名时自报 from=受害者昵称，即可把对方头像/签名复制到自己名下（若自己名下为空）；旧行不删，受害者无感知。这是现行逻辑最值得单独点名的一处 |
| 2.31 | join 重名后缀与保留名 | index.js:1088-1102 | 在线昵称集合 + 保留名表 | 改名撞在线名被加随机后缀，前端 you 回包同步改本地名并重渲染历史（chat.html:5043-5049）——用户以为改成 B，实际是 B+数字 | 仅防同时在线；离线重名无防 |
| 2.32 | 限频桶（join/发言/钓鱼/点歌等） | index.js:963-984 rateOk | clientId\|\|name + IP 双桶（正确雏形） | 改名不重置（有 clientId 时） | 各算各的（正确） |
| 2.33 | 钓鱼 pending/batch/personal 缓存 | index.js fishPending/_fishBatch/_fishPersonalCache 全按 clientId | clientId（正确） | 无影响；仅 batch 内 name 快照结算时回写旧名（见 #26） | 不串（正确） |
| 2.34 | 前端本地存储 | chat.html:3145-3163 chat-name / chat-client-id / chat-identity-key / chat-sig / chat-poke-text | clientId+key 是身份锚，name/sig/poke 是本地副本 | 本地 sig/poke 副本与服务端 name 行可能不一致（换设备/改名后） | 同浏览器换人共用 clientId = 同一身份（找回码同理，属设计取舍） |

### 2.1 非表层结论

判定点共 34 处：**按昵称判定 24 处**（其中安全相关 5 处：撤回授权、禁言、机器人阶梯、rename_migrate 盗用、会员广播误判）、**已按 clientId 判定 7 处**（投票去重、限频、机器人限频、钓鱼内存态、踢人落罚、删消息、skipVotes）、混合/展示 3 处。前端几乎所有「是不是我」都是昵称比对，因为服务端下发的消息/presence/榜单**根本不带任何稳定身份标识**——前端无从改起，必须先有公开 uid（见 3.2）。


---

## 3. 目标模型

### 3.1 原则

1. **clientId 是唯一身份主键**：所有用户相关表的唯一键/归属键 = client_id；昵称纯展示，可改、可重（是否唯一见 3.3，是策略选择不是结构必需）。
2. **原始 clientId 绝不广播**：它是资产定位符（配合 identityKey 才是凭证，但泄露 clientId 仍可被用于冒领尝试、限频投毒、管理员重置社工）。对外一律用公开 uid（3.2）。
3. **历史保留快照 + 归属并存**：消息/渔获/战报等历史记录保留发送时昵称快照（改名不回写历史），同时带 client_id/uid 归属，渲染时「显示快照名、判定用 uid」。
4. **寻人一律 uid**：戳/礼/邀战/资料卡/管理员目标传 targetUid，服务端由 attachment 或 users 表定位 clientId；昵称只作展示与兜底（旧客户端/历史数据）。
5. **处罚跟随 clientId**：禁言、机器人阶梯、封禁同键，改名不逃逸、同名不误伤。

### 3.2 公开 uid

- 定义：`uid = SHA-256(clientId) 截断 16 hex`（64 bit，聊天室量级碰撞可忽略；不可逆推 clientId）。服务端同步计算 + 内存缓存（history/presence 组装是同步路径，WebCrypto 只有异步，需同步 SHA-256 实现或预存 users.uid 列——预存更省 CPU，join 时写一次）。
- 下发面：消息（history + 实时广播）、presence 名单、榜单行、资料卡、会员广播、戳/礼/邀战、擂台 from/to、点歌 by、投票 creator、typing——凡前端要判「是不是我/是不是他」处带 uid，前端只比 uid，自己 uid 由 join 回包 `you.myUid` 下发（只发本人）。
- 不下发面：原始 clientId 只出现在本人找回码（clientId.identityKey）与管理员 identity_reset 入参；identityKey 只发本人。任何广播帧、history、presence、榜单出现原始 clientId 即缺陷，验收要全帧扫描断言（见 4.2）。
- legacy 标识：历史无归属数据 uid=null，前端回退昵称判定并明确是兜底；reactions 旧行可用 `legacy:<name>` 占位去重键，避免与新 client 行冲突。

### 3.3 昵称唯一与否：利弊与存量重名处理选项

| 方案 | 利 | 弊 |
|---|---|---|
| **A. 昵称全局唯一**（users.name 占用校验，改名/进房撞名拒绝） | @ 提醒、系统消息文案、口头指认无歧义；资料卡/寻人兜底路径简单；防冒充观感最好 | 抢注/占名纠纷（离线久占）；新用户撞名被拒体验差；存量重名必须处置（见下）；需要管理员释放昵称工具；随机生成名也可能撞 |
| **B. 昵称可重，uid 区分**（同名两行并存） | 无占名问题、进房零摩擦；结构最干净（昵称纯展示名副其实） | @ 文本仍歧义（@昵称 两人都提醒，除非 @ 插入带 uid 的结构化提及）；系统消息「X 钓到了」分不清谁；冒充观感靠头像/uid 后缀区分，用户需适应 |
| **C. 折中：在线唯一（现状）+ uid 判定** | 不改用户习惯；同时在线不重名保证寻人/文案当下无歧义 | 离线重名历史混同问题靠 uid 判定解决，但 @/文案历史仍歧义；改名撞离线名允许，冒充离线者观感仍在 |

存量重名处理选项（选 A 时必须选一；选 B/C 可全部保留）：
1. **Grandfather 保留**：存量重名全部保留，仅新占用拒绝；重名者靠 uid 区分，管理员可手动释放。风险最低，不惊动用户。
2. **先到先得 + 后到改名**：按 users.created/最早资产时间判定归属，后到者下次进房被要求改名。公平感强但会惊动真实用户，且「谁先」证据链（资产表时间）未必可靠。
3. **全部加后缀**：重名者统一变「昵称#uid前4」。无争议但观感差、等于强制改名。
4. **管理员逐个释放/裁定**：工具先行，人工处理。量小（聊天室量级）时可行。

注：无论选哪种，**昵称唯一性校验的范围**要定清：只查 users 表，还是连 legacy 旧表（avatars/signatures 等只有昵称的行）一起查——只查 users 时，一个只有旧头像行、从未进 users 的昵称可被新人占用并继承旧资料（见 2.30 同类问题）。

### 3.4 目标表清单（33 表逐表目标形态）

| 表 | 目标形态 | name 去留 |
|---|---|---|
| messages | 加 client_id 列 + idx_messages_client；新消息落 client_id，广播/history 带 uid+快照名；reply 加 reply_uid | 保留快照名；reply_name 快照保留 |
| images | 不变 | — |
| reactions | 加 client_id 列 + 唯一索引 (msg_id, client_id, emoji)；旧行 legacy:<name> 回填；去重判定改 client_id | 保留快照（展示/兜底），不再作去重键 |
| mutes | 新表 mutes_by_client(client_id PK, name 快照, until)；判定/管理员操作改 client；旧表只读兜底后下线 | 快照 |
| bans | 不变（改名同步快照） | 快照同步 |
| feedback | 加 client_id 列 | 快照 |
| avatars / signatures / poke_texts | 并入 users(client_id PK, uid, name, avatar_image_id, sig, poke_txt, created, last_seen)；旧表唯一昵称映射迁入、重名保留兜底、双写过渡后下线 | users.name 为当前展示名 |
| bot_usage | 不变 | — |
| bot_strikes | 新表 bot_strikes_by_client(client_id PK, cnt, ts)；旧表同 mutes 处理 | 无 name |
| song_log | 加 client_id 列 + 索引 (client_id, id DESC)；资料卡按 client 查、历史兜底 | 快照 |
| battles | JSON 加 fromUid/toUid/winnerUid（新战报）；旧 JSON 展示兜底 | JSON 快照保留 |
| battle_state | JSON 加 fromUid/toUid；判定改 uid，旧状态过期丢弃 | 快照保留 |
| music_state | song 加 byUid；归属/配额/fairQueue 改 byUid，旧队列 by 兜底 | by 快照保留 |
| announcement | 不变 | — |
| members / points / fishers / cosmetics / fish_board_agg | 不变（已 client 主键）；改名即时同步 name 快照；读路径（资料卡/榜单/presence）改 client/uid 键，删按 name 查询 | 快照即时同步 |
| polls | 加 creator_client_id；展示 creator 快照 + uid | 快照 |
| poll_votes / treasures / fish_collection / identity_keys | 不变（已是目标形态） | — |
| fish_catches | 不变；ticker 折叠键改 uid，recent 下发带 uid | 快照（历史） |
| member_orders | 不变；claim 用当前名、广播带 uid | 快照仅订单记录 |
| fish_settle_events | 不变；结算回写快照以当前名为准（或不回写 name） | 快照 |
| profile_stats | 新表 profile_stats_by_client(client_id PK, wins, losses)；旧表唯一映射迁入、重名保留兜底 | 无 name |
| schema_meta / quota_daily / quota_config | 不变；schema_meta 承载迁移进度标记 | — |

新增表共 4 张（users、mutes_by_client、bot_strikes_by_client、profile_stats_by_client），新增列 6 处（messages.client_id/reply_uid、reactions.client_id、polls.creator_client_id、song_log.client_id、feedback.client_id）。旧 name 表不立即删：双写 + 读兜底过渡，确认无兜底命中后再下线（下线本身是独立决策，见第 5 节）。

---

## 4. 分批迁移顺序

原则：每批可独立上线、独立回滚；先加结构（新表/新列，旧代码忽略），再切读路径，最后切写路径与判定；存量回填分批 LIMIT + schema_meta 进度标记、幂等可重跑；每批验收含「A→B 全站一条即时同步」与「历史消息归属」两类断言的对应子集。

### 4.1 批次表

| 批 | 范围 | 风险 | 回滚 | 验收断言 |
|---|---|---|---|---|
| **批 0：users + uid 基础设施** | 建 users 表（client_id PK, uid, name, avatar_image_id, sig, poke_txt, created, last_seen）+ name/uid 索引；uidOf() 同步哈希+缓存；存量回填：从 fishers/cosmetics/points/members/identity_keys 合并 client 集合（昵称优先级 members>points>cosmetics>fishers，因 join 只同步前两者），分批 200 行+进度标记；join 时 upsert users。**不改任何判定** | 回填行读/行写额度（一次性，分批限速）；昵称优先级取错导致 users.name 不是最新名 | 删/忽略 users 表即回滚，旧路径未动；回填标记幂等 | users 行数 = 各资产表 client 并集；同名两人两行 uid 不同；回填中断重跑不重复；join 后 users.name = 当前名 |
| **批 1：资料三件套 + 战绩/处罚 by_client 表** | 建 profile_stats_by_client、mutes_by_client、bot_strikes_by_client；legacy 六表（avatars/signatures/poke_texts/profile_stats/mutes/bot_strikes）**仅当昵称在 users 中唯一对应一个 client** 才迁入，重名/无对应保留旧表不归属；set_avatar/set_sig/set_poke_text 双写 users+旧表（清空用哨兵区分「未迁移 NULL」与「已清空」）；presence/profile 读 users 优先、旧表兜底 | 重名资料误迁（唯一性判定是防线）；双写不一致；清空哨兵逻辑错导致已删签名复活 | 读路径切回旧表；双写保证旧表数据完整（注意：只写 users 不双写的字段回滚会丢，见 4.3） | 独行昵称头像/签名/戳文案/战绩迁入且显示不变；重名昵称资料不迁、显示走兜底不变；改名后头像/签名/戳文案跟随（不再靠 rename_migrate 复制）；rename_migrate 自报 from 盗用失效（服务端验归属或直接下线该消息） |
| **批 2：消息与回应归属** | messages 加 client_id/reply_uid + 索引，新消息/图片/视频/语音/投票/擂台卡落 client_id，history/广播带 uid；reactions 加 client_id + 唯一索引，旧行分批回填 legacy:<name>，去重改 client；前端 isMine/撤回/@/分组改比 uid，历史无 uid 回退昵称 | 每消息 +1 行写（索引）、每回应 +1 行写（额度）；历史 NULL 归属兜底判定与新判定并存期行为不一致 | 新列旧代码忽略；前端回退昵称判定；reactions PK 仍含 name，旧去重逻辑可恢复 | **历史消息归属**：改名前发的消息（带 client_id）改名后仍 mine/可撤回/资料卡计数连续；v279 历史 NULL 消息按昵称兜底显示不串位；同名两人消息左右不串、不能撤回对方；改名后旧回应可取消、不重复计数；全帧扫描无原始 clientId |
| **批 3：寻人与处罚判定切 uid** | presence 按 clientId 去重（多标签一人、同名两人两行，key=uid）、sigs/avatars/members/cosmetics/fishing 按 uid 组装；戳/礼/邀战/资料卡/管理员目标传 targetUid，服务端 attachment/users.uid 定位（离线可禁言/释放）；禁言判定改 mutes_by_client、机器人阶梯改 bot_strikes_by_client；battle JSON 加 from/to uid、music byUid、polls.creator_client_id、song_log.client_id、feedback.client_id | 旧客户端（缓存旧 JS）不带 targetUid 的兼容兜底；presence 批量查询改键后的额度（须批量 IN + 缓存，热路径零 SQL）；离线定位 users 表查询 | 判定回退昵称路径（保留兜底代码一个版本周期）；by_client 表数据保留 | 改名逃逸禁言失效（禁言中改名仍禁、解禁准）；机器人阶梯改名不清零、同名不误伤；戳/礼/邀战打对同名者中的目标；多标签 presence 一人、同名两人两行；管理员 revoke 只删目标一人会员 |
| **批 4：昵称策略 + 改名即时同步** | 按 3.3 决策落地昵称唯一/可重（唯一则 join 占用校验 name_taken + 管理员释放昵称工具）；改名事务同步全部展示快照（users/fishers/cosmetics/fish_board_agg/points/members/bans/mutes_by_client 按 client_id 更新）+ 缓存全失效（六榜/积分榜/profile/presence/member/个人面板）+ 内存 ticker/batch 名同步 + 同 clientId 多标签 attachment 改名 | 昵称唯一误拒（存量重名、随机名撞名、释放工具误操作）；改名事务行写（每改名 ≤8 行，低频可接受）；缓存失效漏项导致「已改名榜上还是旧名」 | 昵称校验可关（配置/回退版本）；快照同步是幂等 UPDATE，回滚无数据损失 | **A→B 全站一条即时同步**：改名后不做任何其他活动，六榜/积分榜/会员/资料卡/presence/ticker 各只有一条且名为 B（不等下次上鱼/加分/购物）；历史聊天消息保留 A 快照但归属 B（mine/可撤回）；同名（若允许）两人榜上两条不合并；被占用昵称改名被拒且原名不变 |
| **批 5：旧表下线（可选，独立决策）** | avatars/signatures/poke_texts/mutes/bot_strikes/profile_stats 停双写、删读兜底、最终 DROP；rename_migrate 消息下线；按 name 查询索引清理 | 兜底命中未清零就下线 → 重名/legacy 用户资料丢失；DROP 不可逆 | DROP 前必须备份/导出；停双写可逆，DROP 不可逆 | 兜底命中计数连续 N 天为 0（需先加计数观测）；重名存量处置完毕；全回归 + 真机验收 |

### 4.2 通用验收断言（每批至少覆盖相关子集）

1. A→B 改名后全站一条、即时同步（批 4 全量，批 1-3 覆盖各自范围）。
2. 历史消息归属：带 client_id 的历史改名后仍归属本人；NULL 历史兜底不串。
3. 同名两人：同时在线（后缀区分）与先后进房（真同名）两种场景，消息/榜单/资料/处罚/寻人互不串。
4. 安全：改名不逃逸禁言/阶梯/封禁；不能撤回他人消息；rename_migrate 不能盗用；广播全帧无原始 clientId 与 identityKey。
5. 额度：新查询走 PK/索引、presence 热缓存零 SQL、回填分批有界；实测与估算分开标注。
6. 找回码迁移后资产/资料/战绩完整（clientId 不变则天然成立，须实测）。

### 4.3 对照已上线 v280：实际做了哪几批、还剩什么

v280（056d1a2，叫停前已推送）**把批 0-4 基本一版做完**（据其 CHANGELOG 与 diff 只读核对）：

| 批次 | v280 实际 | 备注 |
|---|---|---|
| 批 0 users+uid+回填 | ✅ 已做：users 表 + name/uid 索引、uid=SHA-256(clientId) 截 16hex 同步算+缓存、分批回填（200 行+进度标记，昵称优先级 members>points>cosmetics>fishers）、存量重名 grandfather 保留 | schema 20270107→20270108 |
| 批 1 资料/战绩/处罚 by_client | ✅ 已做：profile_stats_by_client/mutes_by_client/bot_strikes_by_client 三表；legacy 六表唯一对应才迁、重名保留旧表兜底；set_* 双写 users+旧表、清空哨兵 | 旧表未下线（批 5 未做） |
| 批 2 消息/回应归属 | ✅ 已做：messages.client_id+reply_uid+索引、reactions.client_id+唯一索引、旧行 legacy:<name> 分批补、前端 isMine/撤回/@/分组改 uid、历史 NULL 昵称兜底 | feedback.client_id **未做**（反馈仍只有昵称，见下） |
| 批 3 寻人/处罚切 uid | ✅ 已做：presence 按 clientId 去重、同名两行、戳/礼/邀战/资料卡/管理员 targetUid、离线可禁言/释放、battle from/to uid、music byUid、polls.creator_client_id、song_log.client_id | — |
| 批 4 昵称唯一 + 改名同步 | ✅ 大部已做：昵称唯一（join 撞名 name_taken 拒绝、管理员释放昵称）；join 改名同步 users/fishers/cosmetics/fish_board_agg/points/members + 六榜/积分榜/profile 缓存失效 + batch 名同步 | **未覆盖**：bans/mutes_by_client 快照、ticker 内存行、多标签 attachment、存量无 users 行时资产表旧名——正是本地未推修改补的范围 |
| 批 5 旧表下线 | ❌ 未做（双写+兜底保留中） | 属预期，独立决策 |
| 附带 | 图鉴详情弹窗与角标裁切修复（与身份无关，同版上线） | 回滚身份时是否连带回退需单独决定 |

**v280 后仍剩的身份缺口**（只读核对 v280 代码）：
1. **feedback 仍只有昵称**，无 client_id 列（管理员列表认人问题未解，危害低）。
2. **改名即时同步不完整**：bans/mutes_by_client 快照名、最近上鱼 ticker 内存行、同 clientId 其他标签 attachment 名、以及「users 无行/无名但资产表有旧名」的存量用户改名时资产表不同步——**本地未推修改（冻结中）正是补这一项**：renameSnapshots 事务同步 8 表 + 缓存全失效 + ticker/batch/多标签同步，管理员释放昵称也走同一函数。
3. **旧 name 表双写+兜底长期保留**：avatars/signatures/poke_texts/mutes/bot_strikes/profile_stats 仍在写、读兜底仍在；重名 legacy 资料永远不归属（靠兜底显示），批 5 下线条件（兜底命中观测）未建。
4. **历史 NULL 归属永久兜底**：v280 前 messages.client_id=NULL、reactions legacy 行、battles 旧 JSON、song_log/polls 旧行，归属不可判定，只能昵称兜底（结构性，任何方案都如此）。
5. **昵称唯一只查 users.name**：仅存在于 legacy 旧表、未进 users 的昵称可被新占用（继承旧资料的观感问题）；存量重名 grandfather 两人仍同名，@ 文本/系统消息文案仍歧义。
6. **member_orders/fish_catches/fish_settle_events 快照名**不随改名同步（订单 claim 广播已带 uid 判定则无实质问题；渔获快照属历史记录可接受；结算回写旧名窗口仍在）。
7. v281（播报补钓）、v282（神话播报）与身份无关，已上线；本地改名同步修改与 v282 同名注释（代码注释写 v282）但未推，版本号待定。

**回滚 v280 的代价**（供决策）：回 v279 代码后新表/新列被旧代码忽略（schema 版本门旧代码见 20270108≥20270107 直接跳过 DDL，不降级）；双写保证旧表数据大体完整，资产不丢；但 v280 期间**只写 users/by_client 的增量**（如重名用户的新签名/头像清空哨兵、mutes_by_client 的离线禁言、profile_stats_by_client 战绩）在旧代码下不可见，昵称唯一/uid 区分/图鉴弹窗一并消失，改名逃逸禁言等 v279 问题全部回来；再升级时回填标记幂等续跑。回滚不是无损开关，是「回到双轨现状」。

---

## 5. 结论与待用户决策项

### 5.1 结论

1. v279 身份双轨的根源不是某个 bug，而是**服务端从不下发稳定身份标识**：资产按 clientId、社交按昵称，前端只能按昵称判定。24 处昵称判定中 5 处是安全问题（撤回他人消息、改名逃逸禁言、机器人阶梯清零/误伤、rename_migrate 盗用头像签名、会员广播误判），其余是改名丢资料/榜单合并/资料卡串数据等体验与数据正确性问题。
2. 目标模型（clientId 唯一主键 + 公开 uid + 昵称纯展示 + 历史快照带归属）结构上成立，33 表中 13 张已是 client 主键、迁移主要是加 4 表 6 列 + 切判定路径；真正不可逆的只有历史无归属数据（messages/reactions/battles 旧行），只能兜底。
3. 已上线的 v280 实际已完成批 0-4 的主体（users/uid/回填/唯一才迁/消息回应归属/寻人处罚切 uid/昵称唯一），本地未推的改名即时同步是批 4 的完整性补丁；剩余缺口以 feedback 无 client_id、旧表双写未下线、历史兜底为主，无结构性遗漏。
4. 因此当前决策不是「要不要做身份统一」（已上线），而是**保留 v280 并补完 / 回滚到 v279 双轨 / 保留但调整策略项（昵称唯一、旧表下线节奏）**三选一。

### 5.2 待用户决策项（编号）

1. **总体方向**：保留 v280 身份统一（继续补完）/ 回滚到 v279（接受双轨与安全问题回来）/ 保留但冻结现状（不补本地改名同步、不做批 5）。
2. **本地未推的改名即时同步**（repo 工作区冻结中）：推送上线 / 继续冻结 / 放弃丢弃。其范围：8 表快照事务同步 + 缓存/ticker/多标签同步 + 管理员释放走同一函数。
3. **昵称唯一策略**：维持 v280 的全局唯一（新占用拒绝、存量重名 grandfather）/ 改为可重名 uid 区分 / 唯一但加占名过期（如 N 天未上线释放）。含：唯一校验是否扩展到 legacy 旧表昵称。
4. **存量重名处置**：grandfather 长期保留 / 管理员逐个释放裁定 / 后到者强制改名。
5. **旧 name 表下线（批 5）**：何时停双写、是否先加兜底命中计数观测、DROP 前备份方式；或长期保留双写兜底。
6. **feedback 加 client_id**：补（小改）/ 不补（管理员列表继续按昵称认人）。
7. **历史 NULL 归属**：接受永久昵称兜底 / 做一次人工/规则归属（如唯一昵称时期的消息补 client_id）——后者有误归属风险，需明确授权。
8. **头像查看大图**：见第 6 节决策项 8a-8c。
9. **v280 附带的图鉴弹窗修复**：若回滚身份，是否保留该修复单独成版（避免连带回退）。

---

## 6. 追加需求核查：头像可以查看大图（只核查，不开发）

### 6.1 头像原图存多大

- 上传链路（v279）：选图 → 220px 裁剪框拖动/缩放（chat.html:4222-4267）→ canvas 输出 **256×256 JPEG、质量 0.85**（chat.html:4268-4282，`size=256`）→ base64 经 WS 发 `set_avatar` → 服务端验 mime/魔数、base64 长度 ≤90000（约 ≤67KB 二进制，index.js:2290）→ 原样存入 `images` 表 BLOB（index.js:2301），`avatars.image_id` 指向该行（2303）。编辑器文案写「自动压缩到 128px，几十 KB」（chat.html:2789），与代码实际 256px 不一致（文案过期）。
- **用户原始照片不在服务端**：裁剪压缩全在浏览器完成，服务端只收到 256px 版本；`images` 表里存的就是这张 256px 图，`avatars.image_id` 指向它，没有更高清版本。换头像时新图新行、旧行不删（孤儿图清理暂停），旧头像图仍在 images 表里但无引用（除 rename_migrate 复制行共享同一 image_id）。
- 显示尺寸：消息头像约 34-40px、资料卡 52px（chat.html:2710）、在线列表小图，均为 CSS background-image cover 引用 `/img/<image_id>`。256px 源图对现有显示是 5-7 倍超采样，很清晰；放大到手机全宽（390px）或桌面弹窗 400-500px 时是 1.5-2 倍放大，轻微发糊但可看；放大到全屏大图则明显糊。

### 6.2 点击现状

| 位置 | 现状点击行为 |
|---|---|
| 消息头像 | 单击（240ms 延迟防双击）开资料卡，双击戳一戳（chat.html:3400-3407）；无看大图 |
| 资料卡头像（52px） | 无点击事件（paintAvatar 只画图，chat.html:3781） |
| 在线列表头像 | 整行点击开资料卡、双击戳（chat.html:5165-5166）；无看大图 |
| 自己头像（左导航 me-chip / 编辑器预览） | 点击开资料编辑器（chat.html:4190）；无看大图 |
| 聊天图片 | 已有 lightbox 全屏看图（chat.html:3448 点击打开、3576 点击关闭、3127 容器），可复用 |

### 6.3 看大图需不需要存原图/更高清

- **方案甲（零存储改动）**：直接用现有 256px 图开 lightbox（复用聊天图片 lightbox，资料卡头像点击/消息头像长按或资料卡内按钮触发）。立刻可做，不动上传链路、不动表；大图清晰度上限 256px，弹窗显示 ≤256px 时清晰、全屏时发糊。存量头像全部可看。
- **方案乙（上传升清）**：裁剪输出升到 512px（或 512+256 双档），服务端上限 90000 base64 需同步放宽（512 JPEG q0.85 约 40-120KB，base64 约 55-160K，需评估 WS 消息与行写额度）；存量头像仍是 256px，只有重新上传的才高清——会出现「别人的大图糊、自己的清」过渡期，且无法回溯补清（原图不在服务端）。
- **方案丙（存原图）**：上传原始文件另存（MB 级/张），大图最清；但存储与额度代价最大（images 表 BLOB 行写、/img 出流量），且原图可能含 EXIF 定位等隐私、未裁剪内容与头像展示不一致（大图看到裁剪外内容），不推荐。
- 建议口径：先甲（复用 lightbox、零风险），若用户觉得糊再乙（512px 新上传生效）；丙不做。触发方式需定：资料卡头像点击看大图最自然（不冲突消息头像的资料卡/戳一戳手势）；消息头像加长按/右键菜单是备选。

### 6.4 额度/存储影响

- 图片走 `/img/<id>` HTTP GET，响应头 `Cache-Control: public, max-age=31536000, immutable`（index.js:789）：浏览器/CDN 长缓存，同一头像重复看大图基本不回源；首次回源是一次 DO SQLite 点查（PK id）+ BLOB 返回，计行读 1 行量级，与现在加载头像同路径，只是显示尺寸变大、**不新增请求数**（同一 URL 已缓存时零请求）。
- 方案甲：零新增存储、零新增行写；流量增量仅首次点开大图时可能的一次回源（若头像已在页面显示过则已缓存，实际近零）。
- 方案乙：每张新头像存储约 2-4 倍（256→512），换头像频率低（限频 5 次/5 分钟，index.js:2280），总量可控；需同步放宽服务端 90000 上限并评估 WS 大消息（现上限 8M 字符，index.js:1002，足够）。
- 注意：头像 URL 是公开的（知道 image_id 即可访问，无鉴权），看大图不改变这一现状；image_id 自增可枚举，与聊天图片同口径，属既有取舍。

### 6.5 待决策项（并入第 5 节编号 8）

- 8a. 清晰度方案：甲（现有 256px 直接看）/ 乙（新上传升 512px，存量仍 256px）/ 甲+乙分步。
- 8b. 触发位置：资料卡头像点击 / 消息头像长按或菜单 / 在线列表头像 / 多处都可。
- 8c. 无头像（默认色块+首字）时点击是否无反应（建议无反应，不弹空图）；系统/机器人头像是否可看（机器人无上传头像，建议不可）。
