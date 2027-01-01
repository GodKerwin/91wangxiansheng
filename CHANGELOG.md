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

## 文档交接更新 — 2027-01-01（无代码/无版本变更）
- commit: 本次文档推送（HANDOVER.md 重写为当前全貌、docs/ 新增三份调查报告、AGENTS.md 身份模型段更新、本条登记）
- 做了什么: 按所有者要求把目前进展、调查、计划生成 MD 并写进交接文档供其他 AI 处理：生产 v282 现状与 v280–v282 时序、身份目标模型（clientId 唯一主键含缓存/昵称纯展示/@ 记录 clientId 展示转用户名/映射常驻缓存改名只刷单条）、五层复盘结论、2027-01-01 行写爆额度事件与审计结论（每竿 12.2–13.7 写、settle 事件 11 写/竿、降级计量 pending 休眠丢失没触发）、v283 冻结草稿 A–F 内容与状态、分批计划 P0 计量→P1 settle→P2 v283+@→P3 legacy 下线→P4 清理（每批性能风险/验收/回滚）、待决策清单、已知问题与未验证项、用户规矩全集。调查报告入仓：docs/IDENTITY-REVIEW-v279.md、docs/IDENTITY-REVIEW-v282-full.md、docs/ROWWRITE-AUDIT-2027-01-01.md（脱敏检查：无密钥/token/clientId 样本）。
- 测试实测: 文档类变更，无代码改动；推送前核对生产首页 200、SW chat-cache-v118（v282）；报告文件逐份 grep 密钥/token/邮箱/clientId 样本无命中（仅「token」一词出现在字段说明）。
- 未验证: CF 生产用量、行写恢复、v283 草稿全回归（见 HANDOVER §14）。
- 回滚: 纯文档，回退本次 commit 即可，不影响生产代码与数据。

## v282 — 2026-12-31（神话鱼单独播报专项）
- commit: 未推送（VERSION `2026-12-31.282`，SW cache v118，无 schema 变更）
- 背景: 用户问神话鱼是否播报。规则：播（rarity5>=3，标签✦神话降临✦，ticker+全房系统播报），且神话应单独具名、不被合并计数掩盖。
- 审计结论（缺陷）: 三路径（手动 reel/补钓 catchup/分裂钩 gain）此前都进 ticker 与全房播报，但 60 秒窗口内神话会被延迟并合并进「钓鱼播报：」汇总行（虽具名、非单独播报）；ticker 只显示【神话】而非【✦神话降临✦】；mergeRecent 截 8 行时稍早神话会被 8 组更新史诗挤出。合并键 uid+基础鱼种下同人同神话鱼合并 ×N、异人不误合（保留）；降级阶梯只暂停新钓鱼操作（挂机/补钓 L3、手动抛竿 L4），已钓神话播报本身无 quota 门。
- 做了什么: ①fishBroadcast 神话（rarity>=MYTHIC_CFG.rarity）绕过 60 秒聚合即时单独 sysMessage 具名播报，不入队、不与史诗合并、不重置史诗窗口；分裂钩/补钓同鱼多条以 ×N 具名。②flushFishBroadcast 存量队列（v281 持久化）含神话时单独刷出，其余才聚合。③ticker 轮播与最近上鱼列表 rarity5 显示【✦神话降临✦】。④mergeRecent 神话组不被 8 行截断吞（顶掉末位非神话组）。⑤站内更新日志同步；VERSION/?v=/SW cache/面板缓存 key 同步 v282。
- 测试实测: qa/broadcast-test 新增神话断言（ticker 防截断/同人同神话 ×3/异人不误合/聚合具名排首/绕过聚合接线/存量队列单独刷/三路径标签与 n/ticker 标签/降级不吞）ALL PASS。本地 wrangler 真实结算集成（临时内容神话率 100%、测后还原，fresh persist）：补钓 240 竿神话逐组单独全房【✦神话降临✦】+fish_recent rarity5；紧随其后手动 reel 神话即时单独播（不被聚合吞）+ticker；分裂钩临时 luck split=100% 时手动神话 ×3 具名单独播。回归：broadcast/fish-detail(22)/fish-dynamic/fish-habitat/fish-panel-cache/fish-ui/profile-card-ui/fish-expansion-sim/theme/sync --check ALL PASS；正常内容集成 fish-test/fish-count-sync/recent-cache seed ALL PASS。
- 未验证: 生产真实神话渔获（约 0.03%–0.05%/竿）待自然发生观察；浏览器截图未做（ticker 仅标签文案变更，静态断言覆盖）。
- 回滚: 回 v281 后神话恢复 60 秒聚合汇总行为，数据无变更。

## v281 — 2026-12-31（钓鱼播报合并与遗漏修复）
- commit: `5ea95f0`（VERSION `2026-12-31.281`，SW cache v117，无 schema 变更；生产已上线）
- 背景: 用户 16:41 反馈播报有的合并、有的不合并、还有遗漏（v280 已上线，故本修复独立成版）。规则不变：只有史诗及以上播报，稀有含发光/棱彩不播、无例外；ticker 同人同鱼 5 分钟合并 ×N 取最大重量；全房首条立即+60 秒聚合汇总不落库。
- 根因（逐项本地复现）: ①真遗漏-汇总永不主动刷：fishBroadcast 注释写 flushed or by alarm，但 alarm() 根本不刷队列，安静时 60 秒汇总无限延迟、DO 回收即丢。②真遗漏-补钓不播：fish_catchup 完全不走 fishBroadcast，挂机补钓史诗只进 ticker 不进全房播报。③真遗漏-补钓入池截断：pushRecent 只取 catchRows.slice(-24) 最后 24 竿，靠前史诗进不了热缓存 ticker，重启冷加载才出现。④合并不一致：ticker 与汇总合并键都含词条全名，鲸鲨/棱彩鲸鲨不合并；汇总键 name|fish 同名两人误合并。⑤合并拆行/丢计数：ticker 窗口以最新条 ts 为锚（t/t-4分/t-8分拆 ×2+×1），且凑满 8 行即 break，后续可合并条被丢弃。⑥计数不一致：分裂钩 ×3 ticker 计 3、系统播报计 1。⑦看似遗漏：汇总只具名 5 项其余「等N项」；原始池 cap/LIMIT 24，同人同鱼刷屏时更早异人异鱼被截断。
- 做了什么: ①补钓弹窗没出现（用户 16:46 续报）：触发只有 visibilitychange 一条路径——关页面重开/断线重连永不结算；后台节流 timer 每跑一次刷 fish-auto-ts，回前台离开时长永远 <90 秒；ws 断线回来时无条件刷 ts 把离线时长清零；重开时 auto loop 首跑先刷 ts。修：maybeCatchup 统一入口（切后台回来/ws onopen 重开重连/loop 待结算检查），ts 只在前台且无待结算时刷新、结算结果回来才刷新，额度 L3 暂停保留 ts 可重试，服务端无渔夫/竿数不足回空结果前端不弹窗。②播报队列落 DO storage：本地实测 alarm 到点时 DO 已休眠、唤醒新实例 queue=0，纯内存队列必丢；入队/刷出持久化、alarm 与消息入口恢复。③抽 src/core/fish-broadcast.js 纯逻辑，ticker 与汇总共用口径：合并键 uid+基础鱼种（剥词条前缀，展示最重全名）、链式 5 分钟窗口、全量合并后截 8 行；汇总按稀有度具名最多 8 项。播报队列到期走统一 alarm 主动刷（_fishBcDue 并入 scheduleAlarm）。补钓史诗全量入池+同鱼聚合逐组进首条/60秒通道；分裂钩播报带 ×gain。原始池 cap 与冷加载 LIMIT 24→64，入池按 ts 排序防补钓旧 ts 插队。站内更新日志同步。
- 测试实测: 复现脚本先证 7 项根因（词条不合并/链式拆行/8行丢计数/slice(-24)漏史诗/同名误合/汇总截断/alarm 不刷/补钓不播）；qa/broadcast-test 新增 22 项回归（合并/链式/超窗拆行/同名不误合/8行计数/稀有棱彩不入/汇总聚合/补钓触发接线/队列持久化）ALL PASS。本地 wrangler 集成：种子史诗行 ticker 合并 ×3（词条+链式）异人分行稀有不入；补钓 480 竿首条神话即时全房播报、60 秒 alarm 汇总自动刷出（金龙鱼×9 词条合并）；Playwright 重开页面（挂机开+离开1小时）桌面1280/手机390 外出收获弹窗出现，120 竿/积分/最佳鱼/稀有行齐全，截图亲眼核。
- 未验证: 生产真实渔获流量下汇总节奏待所有者观察；DO 回收瞬间队列仍为内存态（到期 alarm 已把窗口压到 60 秒内，回收丢汇总概率大降但非零）。
- 回滚: 回 v280 后播报恢复旧合并/遗漏行为，数据无变更。

## v280 — 2026-12-31（身份统一 + 图鉴详情弹窗）
- commit: `056d1a2`（VERSION `2026-12-31.280`，SW cache v116，schema 20270107→20270108；生产 chat/SW/主页 200 已核）
- 做了什么: ①身份统一：clientId 唯一主键、昵称纯展示。新表 users(client_id PK, uid, name, avatar_image_id, sig, poke_txt, created, last_seen)+name/uid 索引；公开 uid=SHA-256(clientId) 截断 16hex（服务端同步算+缓存），广播/history/presence/榜单只带 uid，原始 clientId 不出服务端（identity_key/找回码仅发本人）。存量回填分批 LIMIT+schema_meta 进度标记幂等续跑（fishers/cosmetics/points/members/identity_keys 合并，昵称优先级 members>points>cosmetics>fishers）；avatars/signatures/poke_texts/profile_stats/mutes/bot_strikes 仅当昵称唯一对应一个 client_id 才迁入 users/profile_stats_by_client/mutes_by_client/bot_strikes_by_client，重名保留旧表不归属、存量重名 grandfather 保留。②messages 加 client_id+reply_uid（idx_messages_client，每消息多 1 行写换资料卡走索引），新消息/图片/视频/语音/投票/擂台卡落 client_id，历史 NULL 按昵称兜底；reactions 加 client_id+唯一索引 (msg_id,client_id,emoji)，旧行 legacy:+name 分批补；polls.creator_client_id、song_log.client_id+索引。③前端 isMine/撤回/@提醒/分组/歌单/榜单自有行改比 uid（历史无 uid 回退昵称），join 回包 myUid；presence 按 clientId 去重（多标签一人）、同名两人两行（key=uid）、批量 IN 查询+120s 缓存；戳/礼/邀战/资料卡/profile/管理员目标传 targetUid，服务端 attachment/users.uid 定位（离线可禁言/释放），battle 存 from/to uid+name 兼容旧战报。④昵称唯一：join 改名被他人 users 占用拒绝（name_taken，前端 toast+不改本地名+重开编辑器），保留字规则不变；管理员新增释放昵称（资料卡第六钮，改自动名并同步在线端）；set_avatar/set_sig/set_poke_text 写 users（清空哨兵区分未迁移 NULL），presence/profile 读 users 优先旧表兜底；改名资产/排行/资料跟随 client，找回码（v276）恢复验证通过，不另造存档机制。⑤图鉴详情改居中弹窗 modal（桌面 420px/手机 94vw、max-height 92dvh 内滚动、✕/Esc/遮罩关闭、关闭保留图鉴滚动与筛选、上一条/下一条保留）。⑥蓝色半圆根因双重：编号水晶/价值金币角标在椭圆立绘窗 overflow:hidden 内被弧线裁切（左上蓝半圆）+ 金币类名 coin 撞全局 .coin 17px 圆图标被压扁（右上小橙角）；修法立绘/气泡进独立 .fd-stage-clip 裁椭圆、角标留 stage 层完整展示，金币类改名 fd-coin。⑦站内导览/更新日志同步 v280。
- 测试实测: 本地 wrangler fresh persist（LOCAL_DEV=1 QA_METRICS=1，测试 secret 经 --var）。新增 qa/identity-test.mjs：单元 25/25（同步 SHA-256 对照、回填合并/优先级/重名保留/唯一才迁/分批进度/幂等、广播出口无 clientId 静态核）；集成 fresh 46/46（myUid、多标签 presence 一人、消息 uid、重名改名被拒且原名不变、改名资产/排行/资料跟随、戳/礼 targetUid、禁言后改名仍禁+解禁、释放昵称后原名可占、找回码恢复资产/资料、历史带 uid、全帧扫描无原始 clientId）；v279 存量库（同名两人先后签到+独行签名+历史 NULL 消息）同 persist 换 v280 代码迁移后 51/51（同名两人同时进房 uid 不同、在线两行、消息不串、戳打对人、历史 NULL 兜底）。全回归：broadcast/fish-detail(22)/fish-dynamic/fish-habitat/fish-panel-cache/fish-ui/profile-card-ui/theme/sync --check/expansion-sim/poll/member/v267/v268/security(28)/fish-count-sync/recent-cache ALL PASS；fish-test 首跑超时、重跑 ALL PASS(8)（偶发，非回归）。Playwright 桌面 1280+手机 390 截图亲眼核：自己消息右/他人左、在线同名两行、改名冲突 toast+编辑器选中、图鉴弹窗传说(鲸鲨)/神话(鲲)/普通(小鲫鱼)+手机、弹窗内滚动到底、手机无横向溢出；50 鱼逐个开详情 DOM 四角检查（编号/金币在 stage 内、banner 在卡内）bad=[]。
- 额度: 新查询全走 PK/索引（users PK、idx_users_name/uid、idx_messages_client、reactions 唯一索引、song_log client 索引）；presence 热缓存零 SQL、冷批量 IN（chunk 80）；join 同名重连 users 条件 upsert 零行写；每消息 +1 行写（client 索引）、每次回应 +1 行写（唯一索引，低频）；回填一次性分批（每批 200 行+进度标记），行数取决于存量；ensureInit 完成标记每唤醒读 1 行。v267 metrics 实测 totals sqlCount=437 rowsRead=568 rowsWritten=168 errors=0（本地混合回归，非生产量级）。
- 未验证: 生产存量回填实际行数/耗时（取决于生产表大小，本地小库验证逻辑）；真机观感待所有者实看；Cloudflare 生产监控本环境读不到（见性能检查说明，不猜数）；已钓获鱼详情金币数值态仅 DOM 尺寸核（截图为未钓获 ？ 态）。
- 回滚: 回 v279 后新表/新列被旧代码忽略，昵称唯一/uid 区分/图鉴弹窗消失；users 等新表数据旧版不读，旧表保留且写路径多数同步旧表，资产不丢；schema 版本门旧代码不降级 DDL；再升级回填标记幂等续跑。

## v279 — 2026-12-30（资料卡头像椭圆修复）
- commit: 未推送（本地分支 `fix/avatar-v279`，VERSION `2026-12-30.279`，SW cache v115）
- 根因: v278 昵称防截断 `#profile-card .p-head > div { flex:1 }` 误伤同为 div 的头像，52px 正圆被拉成椭圆（用户截图实报）。
- 做了什么: flex:1 只给文字区 `> div:not(.p-avatar)`；资料卡头像固定 52×52 flex:none aspect-ratio:1 border-radius:50% background-size:cover；全站头像（消息 .avatar/在线 .o-avatar/资料 .p-avatar/me）统一 flex:none+aspect-ratio:1 防拉伸，排行榜无头像元素已核。
- 测试实测: qa/profile-card-ui 新增头像断言；相关 qa 全跑见 PR。
- 未验证: 真机观感待所有者实看；生产未部署。
- 回滚: 纯 CSS，回 v278 即恢复（头像椭圆问题随之回来）。

## v278 — 2026-12-30（图鉴卡牌详情页）
- commit: `a725d7b`（PR #8 合并，VERSION `2026-12-30.278`，SW cache v114，schema 20270106→20270107，content version 3→4）
- 做了什么: ①图鉴卡整卡可点进卡牌详情页（用户批准卡牌版预览）：品质卡框（普通银灰→神话金框、未解锁紫灰）、椭圆立绘窗（气泡/浮游）、名称条压窗下沿+中央稀有度宝石、编号水晶/价值金币角标、神话悬停全息扫光，动效克制、prefers-reduced-motion 全关。②产地七钓点全名胶囊（亮=可钓、灰=不可钓，habitats 派生单一数据源）；图鉴卡角落首字缩写小标撤下（用户定规：有详情页别用缩写、有些看不懂，产地只在详情全名展示）。③我的记录：重量范围/我的捕获/最大一条/基础价值/首次捕获；词条收集三格（异色/发光/棱彩集齐亮色打勾）。④未解锁剪影只露产地与品质，名称？？？、数值打？不剧透。⑤返回保留图鉴滚动与筛选，上一条/下一条+键盘左右/Esc。⑥数据：fish_collection 加 max_weight/first_ts/trait_mask 三列（schema bump），结算同行合并写不新增行写；存量 max/first 首次开面板按 fish_catches 明细懒回填（走 idx_fish_client_ts 前缀、每用户一次）；词条掩码不回填历史、从 v278 上线起累计。fish_board 下发 speciesDetail（基础鱼种聚合、剥词条前缀别名归一，含未 flush batch 增量），钓获前端增量同步详情零新增请求。⑦介绍 desc 50 条润色去幼稚化（真实专业口径），content 单一数据源同步 --check。
- 测试实测: 新增 qa/fish-detail-test.mjs 18/18 PASS（产地全覆盖每鱼至少亮一格/缩写已撤/剪影/入口导航/介绍齐全/schema/懒回填结构/settle 单元计数一致·max 合并·存量 first 保持 NULL·掩码累积）。其余 qa 全回归见 PR 说明。
- 用户实报并入: ①在线列表昵称被钓鱼中+钻石徽章挤截断（短名也截）——根因昵称 flex-basis 被 v273 改 0、徽章不换行先挤昵称；改 basis 72px 徽章换行第二行、邀战不挤压，长名仍省略；顺带资料卡昵称换行不溢出、钓鱼排行行名省略值不挤。②咬钩小徽章一直显示不消失——watchdog 只复位 fishPhase 不同步 pond 相位等路径卡 biting；改徽章仅 biting 可见（opacity+visibility 双关），提竿/脱钩超时/新一轮抛竿/关面板/断线/watchdog 全路径必隐藏。
- 生产验证: chat 200、sw.js?v=278、SW chat-cache-v114、主页 200、错误 token 403（2026-12-30 合并后核）。
- 未验证: 真机详情卡观感（1280/390）待所有者实看；生产存量懒回填行读量取决于各用户渔获明细行数（每用户一次性）。
- 回滚: 回 v277 后三列旧代码忽略、详情页消失，记录数据保留不丢；schema 版本门旧代码不降级执行 DDL，无破坏。

## v277 — 2026-12-30（鱼种-钓点栖息地合理性）
- commit: `a632619`（PR #7 合并，VERSION `2026-12-30.277`，SW cache v113，无 schema/SQL 变更，content version 2→3）
- 生产验证: chat 200、sw.js?v=277、SW chat-cache-v113、主页 200、错误 token 403（2026-12-30 合并后核）。
- 根因: 鱼种池此前全局按稀有度抽、钓点只做 UP×3 加权，任何鱼可出现在任何钓点（淡水鱼进深渊海沟、帝王蟹/鲸鲨进村口池塘、热带斗鱼进冰川湖）；UP 名单本身亦错配（深渊 UP 孔雀鲈/达氏鲟/半月斗鱼淡水鱼、海湾 UP 银龙鱼淡水鱼、冰川 UP 云南金线鲃高原湖、温泉 UP 胭脂鱼/松江鲈/长江刀鱼江河洄游）。
- 做了什么: ①content 单一数据源每鱼加 `habitats`（按真实栖息地：淡水/海水/深海/冷水/温泉，神话按主题归属鲲深海·玄武冰川·麒麟温泉）、每钓点加 `habitat`；服务端 `habitatPool()` 硬过滤鱼种池，稀有度 roll 在过滤之前概率口径不变，神话在本钓点栖息地神话内均匀（概率不变、不吃 UP/季节定规不变），UP/季节只在原生池内加权。②UP 名单重排全原生种（海湾海月水母/大海马/鲸鲨/帝王蟹、深渊帝王蟹/海月水母/鲸鲨/河豚、冰川虹鳟/哲罗鲑/秦岭细鳞鲑/柳根鱼、温泉唐鱼/半月斗鱼/金龙鱼/银龙鱼）。③图鉴卡角落产地小标（塘江海滩渊冰泉首字，悬停看钓点全名，未钓到也显示提示去哪钓），点卡描述带「出没：…」。④集齐 50 种成就需跑遍钓点（枚举全可达，无绝版鱼）。
- 测试实测: 新增 `qa/fish-habitat-test.mjs` ALL PASS：枚举 50 鱼全覆盖、7 钓点×6 稀有度池全非空、UP 全原生；7 钓点各 10 万竿模拟零栖息地错配、稀有度分布全在 3σ 内、神话率≤0.05%（理论 0.032%–0.050%）、模拟实际钓到 50/50 种。qa 全回归本地 wrangler：fish/poll/member/v267/v268/security 32/32/recent-cache 两阶段 3+6、静态 broadcast/fish-ui/fish-dynamic/fish-panel-cache/profile-card-ui/fish-expansion-sim/theme/sync --check/node --check 全绿。计数/播报/任务/补钓/解锁未改逻辑，回归覆盖。
- 未验证: 深海/冰川低档池较薄（深渊普通只有青虾、优良只有河豚，冰川稀有只有大鲵；现有 50 鱼淡水偏重，后续扩展包补海水/冷水普通种）；真机图鉴小标观感待所有者实看；生产未部署。
- 计数同步补修（用户实报「钓鱼数缓存不同步、钓中鱼了 -1」，并入本版）：根因前端钓中只更新顶部总数/任务/图鉴、不更新榜单行与排行标题（恰少 1 条，重开走缓存仍 -1），且三计数源混用（fish_result 用 fishers/batch 绝对值、fish_board me/gear 用 collection 合计、榜单用 agg+batch）历史差 1 条时刷新跳变；补钓回包无 total/quest、fish_gear 不同步 total。修法：①服务端榜单行加数值字段 n/heavy_fish、fish_result 加 gain/scoreGain，前端按 gain 同步六榜自有行重排+renderFishBoard 全区重渲染（总条数用服务端绝对值校准，零新增请求/SQL）；②fish_board me/gear total 改 fishers/batch 绝对值与 fish_result 同源，collection 只供图鉴；③补钓回包加 total/quest（同行多取四列零新增行读）前端同步写缓存；④fish_gear 前端同步 total 到顶部/排行/缓存。
- 计数测试实测: 新增 `qa/fish-count-sync-test.mjs` 本地 wrangler（8801 新鲜 persist）10/10 PASS：补钓 20 竿回包 total/quest=20、四方（me/gear/图鉴合计/collection/榜单 total·week 数值行）一致=20；手动 1 竿 gain/scoreGain/total 正确、未 flush 四方一致；装备回包 total 一致；flush 后刷新无跳变。qa 全回归：fish-habitat/fish-panel-cache/fish-ui/fish-dynamic/profile-card-ui/broadcast/fish/poll/member/security(28)/v267/v268/fish-expansion-sim/theme/sync --check/node --check 全绿。未验证：生产存量三源历史偏差本地无法核（上线后以 fishers 口径为准显示，图鉴合计可能与总数差历史量）；真机排行行即时更新观感待所有者实看。
- 回滚: 纯内容+抽鱼逻辑，回 v276 即恢复全局池，无数据影响（存量渔获/图鉴计数按鱼名存，不受影响）。

## v276 — 2026-12-30（身份验证系统性失败修复 + 纯 CSS 皮革按钮）
- commit: `f033b0e`（PR #6 合并，VERSION `2026-12-30.276`，SW cache v112，schema 20270105→20270106）
- 生产验证: chat 200、sw.js?v=276、SW chat-cache-v112、主页 200、错误 token 403（2026-12-30 合并后核）。
- 身份根因: v272 部署时在线旧页面自动重连，服务端 TOFU 绑定 clientId 并下发 identity_key，旧 JS 不认识该消息直接丢弃，key 永久丢失；刷新后新前端有 clientId 无 key，被永久拒绝「身份已绑定其他浏览器」——所有部署时在线/开着旧标签页的用户中招，非个人换浏览器。服务端带 key 重连本地实测正常，链路字段名/存储键一致。
- 做了什么: ①identity_keys 加 authed 列（曾成功带 key 验证）；从未 authed 的绑定允许无 key 限频重绑轮换新 key（3 次/天/身份），带 key 成功即 authed 锁定，之后无/错 key 一律拒绝（冒领仍拒绝，带错 key 不走重绑）。②自助找回：我的资料新增身份找回码（clientId.key）查看/复制，换浏览器粘贴导入后刷新迁移资产；身份失败时自动打开资料页引导导入。③前端 join 前重读 localStorage key + storage 事件同步（多标签页一页绑定另一页内存为空）。④纯 CSS 皮革按钮体系（用户选 A 版小徽章，按 buttons-redo 预览）：弃按钮贴图拼接/拉伸，渐变+内高光/内阴影+虚线缝线+铜铆钉背景层；页签木托盘分段、chips 三态、宽按钮四态（抛竿深青/等待·冷却棕/提竿红，新增 waiting 类）、领取橙皮革、外出收获确认深青皮革；咬钩红圆标改橙色小胶囊徽章「! 咬钩了」浮漂上方弹跳。⑤删按钮贴图素材 btnTeal/btnOrange/btnCream/btnOrangeGold（确认无其它引用），fish-ui-assets.js 63,939B→47,944B（-15,995B）；index.html 400,233B→406,513B（CSS+找回码 UI）。
- 测试实测: 本地 wrangler 旧库（v275 绑定未 authed）升级 v276：无 key 重绑成功下发新 key、新 key 重连 authed 锁定、authed 后无 key 拒绝、错 key 冒领拒绝、新用户首绑/带 key 重连/无 key 拒绝、找回码解析+换浏览器导入 join 成功，9/9 PASS。qa 静态相关项与渲染核见 PR 说明。
- 未验证: 生产存量绑定中已 authed 与未 authed 比例（本地无法核生产库）；真机按钮观感待所有者实看；生产未部署。
- 回滚: 回滚 v275 后 authed 列旧代码忽略，但未 authed 用户重绑通道关闭、身份失败回归，不建议；无数据破坏。

## v275 — 2026-12-30（钓鱼条数口径一致修复）
- commit: `6b12c3b`（PR #5 合并，VERSION `2026-12-30.275`，SW cache v111，无 schema/SQL 变更）
- 生产验证: chat 200、sw.js?v=275、SW chat-cache-v111、主页 200、错误 token 403（2026-12-30 合并后核）。
- 做了什么: 用户实报「钓鱼条数还是有点问题」排查：①排行榜总条数等六榜只读 fish_board_agg，未结算 batch（攒批 ≤10 分钟）不计入，挂机中榜单比「我共钓」少未 flush 的量，公共快照再缓存 60s；改 publicBoards 合并内存 batch 增量（总/传说+/词条/本周/价值/最重，零新增 SQL，查询 LIMIT 10→30 后合并排序取 10），钓获/补钓后失效公共快照下次开面板重建。②前端分裂鱼钩（一竿三条）图鉴增量只 +1，改按实际条数 +3。③前端 fishGear.total 钓获后不同步（钓点解锁显示/本地缓存旧值），改同步 m.total。④前端 me.best 误用重量与稀有度比大小，改用 rarity。⑤UI：选中态 chips/页签/领取按钮方角修复（用户截图实报深渊海沟/路亚假饵方正违和：border-image 不受 border-radius 裁剪；改圆角胶囊+贴图按高度等比居中铆钉不变形+渐变兜底，抛竿/收获确认保留九宫格）。
- 测试实测: 本地 wrangler 新鲜 persist 造数据对账（修前）：手动 1 竿 total/me/species/collection/quest 全 =1 但 boards.total=[]（batch 未 flush+快照缓存）；补钓 10 竿 casts/summary 合计/me/species/collection/quest 全 =10，boards 仍 []；重复补钓被 last_catchup 挡住 0 响应；直查本地库 fishers/agg/collection/catches 对账一致。修后复测见 PR 说明。
- 未验证: 生产存量 agg/collection/fishers 历史偏差（本地无法核生产库）；真机观感待所有者实看。
- 回滚: 纯代码+版本号，无数据变更，回滚 v274 无兼容问题。

## v274 — 2026-12-30（钓鱼动态竿线漂 + 渔具卡 + 钓获卡/按钮/图鉴修复）
- commit: `7de63ff`（PR #4 合并，VERSION `2026-12-30.274`，SW cache v110，无 schema/SQL 变更，额度不动）
- 生产验证: chat 200、sw.js?v=274、SW chat-cache-v110、主页 200、错误 token 403（2026-12-30 合并后核）。
- 做了什么: ①动态竿线漂（用户定规：钓点图换无竿无漂无线版、图 key 不变 pond/spot1-6，竿/线/漂动态生成）：竿用现有 rod 图 10 档克制变色（去辉光 drop-shadow 发光、统一接触阴影、保留材质色差），竿尖锚点随竿图定位（图右上 98.5%/3.5%）；鱼线 SVG 竿尖→浮漂细线微垂弧线；浮漂 CSS 小浮漂（高光/内阴影/水面影）档位皮肤换色红白→…→紫玉。状态动画真实克制：抛竿落水短促落定（无抛物线飞漂）、等待极轻微起伏 ±1.5px/3.8s 慢周期、咬钩下沉轻倾+「!」、提竿弯竿漂起、idle 无漂无线；无放射光圈/粒子/发光信号。②落点安全区：每钓点水面多边形（塘容器百分比坐标，按现图构图估算并注释，避岸/荷叶/礁石/码头；pond 原浮漂 62.6/65、深渊海沟饵漂 45.6/60.7 在区内），抛竿区内拒绝采样随机落点、浮漂必在水里，配置前端常量 `SPOT_SAFE_ZONES`。③渔具卡（现网无、新增）：品质色带（1-3 蓝/4-6 紫/7-8 金/9-10 橙红）/星级/属性（稀有加成=(档-1)×rodPerLevel 真实口径）/竿图缩略/品质标，面板与塘框边框随档。④钓获卡底部切字修：卡高自适应（height:auto+max-height calc(100%-12px)+可滚不截断、鱼图限高桌面 98/手机 72）+木框羊皮纸底/鱼图投影/品质边框稀有度分档（普通不寒酸），去放射光/粒子。⑤皮革按钮九宫格：border-image 切角（抛竿/chips/页签/领取/外出收获确认，铆钉不变形、中段拉伸），素材未加载走渐变兜底。⑥图鉴神话卡顶部紫色装饰条去掉（金边浅紫底保留）；⑦图鉴品质底色恢复（用户实报稀有/史诗全米白：根因 v273 `#fish-modal .dex-cell` 米白底以 ID 特异性盖掉 `.dex-cell.rX` 品质底/边框/d-count 色；v274 同级特异性恢复各稀有度浅底与边框呼应、未解锁剪影卡保持灰、词条页底色同步）。⑧版本四处同步 v274（VERSION/引用 ?v=274×5 含 fish-content/sw.js?v=274/SW cache v110），面板缓存 key 同步 v274。素材台账登记钓点图重绘（AI 编辑去竿漂线）。
- 测试实测: 本地 wrangler dev --local（8799 LOCAL_DEV:1+QA_METRICS:1+测试 secret 经 --var 未入库，8800 隔离实例）。新增 qa/fish-dynamic-test.mjs 全过：安全区每钓点采样 2000 点全在多边形内（distinct ≥1972）+两参考点在区内、五状态机结构、竿 10 档无辉光、浮漂皮肤 10 档、渔具卡/钓获卡不切字/九宫格/图鉴去紫条结构、图鉴各稀有度底色级联模拟胜出色断言（r0 #eef3f6/r1 #d2f5e0/r2 #bfe6ff/r3 #ddc8ff/r4 #ffe1a0/r5 #f3e8ff/locked #e9e6dc）。现有 qa 全绿：fish-ui、fish-panel-cache、profile-card-ui、fish、broadcast、poll、member、v267（CHAT_WS 指定）、v268（单元+集成）、fish-expansion-sim、security 26/26（需 MUSIC_TOKEN 占位 var，否则音乐签名项 503 环境问题与本版无关）、theme OK、fish-content sync --check in sync、node --check 服务端+内联 JS。钓鱼流程多钓点多档位实测 7/7：本地种子 7 用户（total/agg 2000、积分 99999，本地 DB 直写、未入库），spot0-6 × rod1/3/5/7/8/9/10 逐个升级竿→切钓点→抛竿→咬钩提竿全上鱼。静态核：index ?v=274 共 5 处、fish-content.json?v=274 200、SW chat-cache-v110。
- 未验证: 桌面 1280/手机 390 真机截图与动画观感（落点/线弧/漂皮肤/九宫格铆钉/钓获卡）待所有者浏览器实看；钓点图重绘未整合（本分支仍旧图，动态漂与旧图场景漂短暂并存，整合后消失）；安全区按现构图估算，重绘图构图若漂移需复核多边形；生产未部署。
- 回滚: 纯前端+版本号，无 schema/数据变更，回滚 v273 无兼容问题（动态竿线漂/渔具卡/底色修复一并回退）。

## v273 — 2026-12-30（钓鱼 UI 套二化 + 播报缓存链路修复）
- commit: `feec110`（PR #3 合并，VERSION `2026-12-30.273`，SW cache v109，无 schema 变更）
- 生产验证: sw.js?v=273/SW chat-cache-v109（2026-12-30 v274 开工时核，main feec110 为生产 v273）。
- 做了什么: ①钓鱼面板套二木框田园（C 重游戏档，仅面板内）：塘景头图（pond-strip 固定头图，钓点图只作塘景）、木框羊皮纸、皮革按钮（抛竿橙/选中深青/未选米白）、chips 三态（选中深青皮革白字/已购浅绿深绿字/未选米白金边，竿型已装改已购态）、挂机开关两态切图+文字同步、标签网格对齐（64px 标签列+chips 包裹，天气行补标签）。②外出收获弹窗套二化：青丝带标题、汇总卡、本段最佳金边+宝箱图高光、收下收获皮革按钮。③钓获卡溢出修复（min(240px,74%)/百分比）+稀有度分档：普通~稀有简洁无放射光、史诗放射光+粒子+品质色边、传说金边带、神话紫丝带带+粒子加强；图鉴神话条目紫丝带高光。套一金边/紫丝带仅传说神话钓获+本段最佳+图鉴神话三处；木框/皮革/丝带不出钓鱼面板（qa 静态断言作用域）；会员美术不动；深色主题面板降亮。④素材：AI 切图 10 张压缩后 base64 data URI 懒加载 `public/chat/fish-ui-assets.js`（实测 63,939B，打开玩法/钓鱼或补钓结算才载，聊天首屏新增 0；推送工具不支持二进制，沿 v269 先例；btn-green-gold 为半幅切图、lantern/coin-pouch 因体积未入仓）。⑤快修：史诗播报变空——pushRecent 冷缓存不再初始化空数组毒化（两调用点均在落库后，冷加载 SELECT 读得到，不新增行读）；播报条「列表 ›」固定居右（文字 flex:1 单行截断、列表/✕ flex:none、间距固定，不随文字长短漂移）；麒麟鱼残片修复（50 鱼连通域核验仅麒麟鱼有 ≥5px 碎片 3 处，删非主连通域+光晕，全鱼 240×180 居中 bbox x24-214/y40-139 中心 119/89.5，art-expansion.js 同版 bump ?v=273）。⑥最近上鱼缓存链路全查修复：补钓批量入池顺序修正（原 reverse+unshift 顺序反）；史诗+（手动/补钓）服务端内存组装广播 `fish_recent` 实时更新播报条/列表（不查库，播报规则不变仍只有史诗+）；打开列表先拉 fish_board 最新（1.2s 超时用本地缓存兜底）；断线重连面板开着自动补拉。⑦在线 🎣 标识改「🎣 钓鱼中」文字小胶囊（主题色、A 干净档零位图；长名字先截断、标签/会员标 flex:none 不换行、签名整行；服务端 presence 逻辑不变）。⑧鱼竿融入 CSS 层：边缘羽化 mask、暖色校正、左下接触阴影、锚点沿用；未用新大图。⑨用户实报资料卡管理员操作五钮竖长胶囊修复：根因 300px 卡内宽 260px、五钮 flex:1 单行每钮 ~46px、文字区 ~26px 装不下 2 个汉字逐字竖排并被 stretch 拉齐；改 6 列网格（前三钮各占 2 列、后两钮各占 3 列）+nowrap+min-height40，踢出红色 danger 类保留、hover/active 反馈；顺带同类：主操作行加「改签名」4 钮同病改 flex-wrap+basis56，礼物选择/me-actions/admin-bar/在线管理员钮加 nowrap 防收缩竖排（其余弹窗 flex:1 行 ≤3 钮宽容器核无此病）。⑩用户实报鱼饵「已购」加载慢：根因 fish_board 的 gearRow 漏 bait_owned 字段，开面板已购永不显示、点装备触发 fish_gear 才出现（本地实测 DB bait_owned=6 而 fish_board gear 无此字段）；服务端同 PK 行补列下发零新增行读，前端 localStorage 缓存（按版本+身份，任务/天气按日失效）首绘已购立即正确、无缓存时 chips 骨架只显名称不显价格、缺字段保留本地掩码防闪烁。⑪面板数据只加载一次（用户定规）：钓鱼装备/已购/图鉴/排行首次打开拉 fish_board 一次并缓存（内存+localStorage），重复打开缓存渲染零请求；删钓获后 60s 定时重拉改增量更新图鉴/宝物/缓存，补钓/重连标脏（开着单次刷新、关着下次打开加载一次），ticker 已加载走缓存列表（最近上鱼靠 fish_recent 推送），新增手动「↻ 刷新」（含刷新中状态）；积分榜/战报同样只加载一次（签到/新对战标脏）。每会话首次打开仍拉一次校准，旧缓存不钉死已购态。
- 测试实测: 本地 wrangler dev --local 双实例（8799 LOCAL_DEV:1+QA_METRICS:1+测试 secret 经 --var 未入库，8800 隔离模拟主页域）。qa 全绿：broadcast（含冷加载毒化回归 3 项）、fish-ui（新增静态核 20 项：版本四处同步/素材≤70KB/懒加载/chips 三态/播报条固定布局/钓鱼中标签/木框不出面板）、fish、poll、member、v267、v268、security 26/26、theme OK、fish-content sync --check in sync、node --check 服务端+内联 JS。最近上鱼冷启动复现（qa/recent-cache-test.mjs 两阶段，中间重启 DO 同 persist）：seed 补钓 240 竿史诗 10 条入池+fish_recent 推送+列表 8 条；冷启动后先抛一竿钓到普通鱼（原毒化场景）未触发查库，开列表见历史史诗 8 条全 rarity>=3，计量证明 recent_cold_load 只查库 1 次（241 行读）后 3 次打开全内存命中。静态核：fish-ui-assets.js 200/63,939B/immutable 长缓存、index ?v=273 共 5 处、主页 200；1280/390 以 CSS 结构核（面板 min(560px,94vw)/97vw、播报条 flex 截断、在线行截断规则），截图未做（沙盒无浏览器）。追加实测（同双实例，测试 secret 经 --var 未入库）：资料卡静态/DOM 数学核 qa/profile-card-ui-test.mjs 20/20（桌面 1280 管理员行钮宽 81.3/126.0px、手机 390 为 103.5/159.3px，文字区均 ≥ 标签字宽，主操作 4 钮 59.0/75.7px 不溢出；沙盒 Chromium 被 Hatch 策略拦、截图未做，待所有者浏览器实看）。已购/只加载一次 qa/fish-panel-cache-test.mjs 16/16；WS 实测造已购用户（bait_owned=6）：修前开面板 fish_board gear 无 bait_owned（已购永不显示）、5 次打开 5 请求每次 ~2.17KB 行读 +86，间隔 >30s 重开单次 +384 行读（个人缓存过期+公共榜重建）；修后首开 gear 含 bait_owned=6（RTT 3–4ms 本地）、5 次打开仅 1 请求行读 +77（图鉴 75 行首载），第 2–5 次零请求零行读缓存渲染。qa 回归全绿：broadcast/fish-ui/fish/poll/member/security 30/30/theme、node --check 服务端+内联 JS。
- 未验证: 桌面 1280/手机 390 真机截图与点击（开关两态、chips 三态、钓获卡分档、丝带无黑边）待所有者浏览器实看；生产未部署。冷加载 SELECT 无 rarity 索引（PK 倒扫至 24 条史诗+，本地实测 241 行读/次、每冷启动一次；加索引会给每次渔获插入加行写，沿 P1 索引瘦身取舍未加）。
- 回滚: 纯前端美术+内存缓存逻辑，无 schema/数据变更，回滚 v272 无兼容问题（播报变空与列表不实时问题回归）。

## v272 — 2026-12-30（安全止血批）
- commit: `bca564a`（PR #2 合并，VERSION `2026-12-30.272`，SW cache v108，schema 20270104→20270105）
- 生产验证: chat 200、sw.js?v=272/SW v108、主页 200、错误 token 403（2026-12-30 合并后核）。
- 做了什么: ①身份绑定：服务端签发随机 identityKey（只存 SHA-256 哈希，新表 identity_keys），存量 clientId 首次 join TOFU 绑定并下发、前端存 localStorage，之后无/错 key 冒领被拒；新 clientId 改 crypto 随机；管理员 identity_reset 可重置绑定。无需新增 secret。②未 join 门禁（只接受 join/admin_login）+保留名补哆啦A梦与 NFKC/零宽归一化。③限频改身份+IP 双桶（DO 内存态）并补 join/history/typing(2s)/poll_vote/music/battle/榜单/profile/checkin/钓鱼/资料设置等零限频 handler，SQL 之前拦截。④上传魔数校验（图/视频/语音/头像）、/img 加 nosniff+CSP sandbox。⑤音乐代理需 join 下发 2 小时签名（ADMIN_TOKEN 派生，轮换口令旧签名失效、重连刷新），同 IP 120/分钟。⑥会员 token 不再全房广播。⑦battle_list OFFSET 封顶 300。⑧WS Origin 校验、消息 8M 硬顶、聊天 API/音乐只在 chat 域（主页域 /chat/ 重定向、API 404，本地 LOCAL_DEV=1 保留 /chat/* 兼容）、静态响应加安全头。⑨机器人单用户 30 秒冷却+20 次/天。⑩去掉钻石会员入场播报（所有入场类系统播报已查，仅此一处；公告栏/史诗播报不受影响）。⑪在线列表挂机垂钓 🎣 标识（att.fishingUntil 内存态 90 秒过期，搭 presence 广播、状态变化才广播、前端到期自摘）。⑬外出收获弹窗（方案A汇总卡+本段最佳紫色高光区）：回前台补钓结算弹窗（橙色标题头、三格大数字、史诗以上/稀有逐鱼明细、普通优良合并、宝物明细、青色渐变「收下收获」），服务端 fish_catchup_result 补下发 summary（离开时长/稀有度分布/宝物）与 best 重量词条，结算顺手统计不新增 SQL；离开≤90 秒无补钓不弹。⑫会员面板展示：已开通只展示更高档位+当前权益卡（等级/到期/剩余天数/权益），钻石只展示权益不展示购买（只改展示，叠加规则与二维码生成时机未动）。新增 qa/security-test.mjs 固化安全回归，qa 客户端适配 identityKey 且改唯一 clientId 可复跑；补回缺失的 qa/sqlite-adapter.mjs（node:sqlite，v268 降级阶梯断言恢复可跑），v267/v268 版本断言改格式校验不再恒红；新增 .gitignore（.wrangler/.dev.vars）与 .dev.vars.example——本地 wrangler dev 需 LOCAL_DEV=1（--var 或 .dev.vars）才有 /chat/* 兼容路径，生产绝不能设置（wrangler 会把 Host 改写成路由域名，无此标记本地会误触主页域隔离）。
- 测试实测: 本地 wrangler dev --local 双实例（8799 带 LOCAL_DEV:1 新鲜 persist + 8800 不带 LOCAL_DEV 模拟生产主页域），测试 secret 经 --var 注入未入库。qa/security-test.mjs 30/30 PASS（未 join 冒名拒、保留名/零宽改名、首绑下发 key、无/错 key 冒领拒、带对 key 重连、typing 5 发收 1、HTML 伪装 PNG 拒/真 PNG 过、/img nosniff+CSP、音乐无/假签名 403 真签名放行至上游 502（本地假 MUSIC_TOKEN 上游不可达、已改捕获为 502 不再抛 500）、会员广播无 token、battle_list offset 封顶 300、WS 伪造 Origin 拒、无入场播报、挂机 presence 🎣、机器人 30 秒冷却、主页 200、主页域 /chat/music 与 /chat/ws 404、/chat/ 302、模拟离开 2 小时补钓 240 竿汇总分布合计=竿数/best 带重量词条/短离开不补钓）。现有 qa 全绿：broadcast 7/7、fish 7/7、poll 7/7、member 11/11（连跑两遍均过）、v267 16/16、v268 单元 18/18 + 集成全过、fish-expansion-sim 10 万竿×4 场景 3σ 内、theme-check OK、fish-content sync --check in sync、node --check src/index.js 与前端内联 JS 过。实测中发现并修复 join 限频身份桶共用 anon 误伤（改用自报 clientId、20/分钟）。
- 未验证: TOFU 首绑竞态——存量用户在 v272 上线后首次 join 前，若攻击者已知其 clientId 可抢先绑定（clientId 不在广播中公开，风险窗口为上线到本人首次进入之间）；丢 key（清浏览器数据）需管理员 identity_reset 或换新身份，资产不自动迁移。图片保留策略只给方案未实施（随消息 prune/撤回同步删图需计行写，下一批）。桌面/手机截图待预览确认（🎣/会员面板为视觉改动，合并前所有者浏览器实看）。
- 回滚: 旧代码可读新数据（identity_keys 表旧代码忽略）；回滚后身份绑定失效、冒领面恢复，不建议。回滚前确认 settlePending=0。

## v271 — 2026-12-30（管理员口令改走 Worker secret）
- commit: `756b65c1`（PR #1 合并，VERSION `2026-12-30.271`，SW cache v107；所有者已在 CF 设置 secret ADMIN_TOKEN 并验证新口令可登，旧口令已失效）
- 做了什么: 删除源码中硬编码的管理员口令哈希（公开仓已暴露，旧口令随本版失效、必须轮换）；四处校验（/announce、/cleanup、/metrics、WS admin_login）统一改读 Worker secret `ADMIN_TOKEN`（新管理员口令明文存 secret，代码/仓库不留口令或哈希），输入与 secret 分别 SHA-256 后恒定时间比较；secret 未设置一律拒绝（fail closed，/metrics 的 QA_METRICS 本地豁免保留）；admin_login 同一连接失败 5 次断开（计数存 attachment），三个 HTTP 端点同 IP 失败 5 次锁 10 分钟（DO 内存态、重启清零、不落库不耗额度）。版本四处同步 bump v271 / SW v107。
- 测试实测: 本地 wrangler dev --local 新鲜 persist，--var 注入测试 secret（未写入任何被跟踪文件）：/announce 正确 200、错误 403；/cleanup 错误 403；/metrics 正确 200、错误 403；WS admin_login 正确 admin_ok、错误 5 次后连接以 1008 断开；HTTP 错误累计 5 次后正确口令也返回 429（锁定生效）；不注入 secret 重启后 /announce、/metrics、WS admin_login 全部拒绝（fail closed）。现有 qa：broadcast/fish/poll/member 全过，theme-check OK，fish-content sync --check in sync，node --check src/index.js 过。
- 生产验证: 线上 sw.js?v=271/SW v107、主页 200、错误 token 被拒；所有者新口令登录成功（2026-12-30）。未验证: 桌面 1280/手机 390 截图未做（本版无 UI 改动，仅版本号引用）；发版后 CF 用量复读待补。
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
