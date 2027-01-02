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

## 离线 pending 回滚双领 P1 整改本地候选 — 2027-01-02
- commit: 未推送。
- 做了什么: 复现同库往返双领（候选 L3 冻结 240 竿→回滚 v282 额度正常实际 fish_catchup 又发 240 竿→pending 仍待领取）。修复：freezeOffline 同事务单调推进旧游标 last_catchup 至 claimAt（+1 语句/+1 行写，低频冻结路径），claimAt 后合法时间不吞；schema 20270117 迁移推进修复前既有 pending 游标（单调、幂等），已被旧版重复发放存量不自动扣回、人工对账（候选未部署，生产无此存量）。
- 测试实测: qa/run-fish-offline-rollback-local.sh 同库三代往返（候选冻结→git 0a73746 v282 实际补钓 0 竿余额不变→候选领取 240 竿一次、重放 0、pending 清空、游标单调）登记核心回归；fish-aggregate 单元含冻结游标/故障原子回滚/迁移推进/合法时间断言；完整核心回归见审核包。
- 未验证: 生产/CF 计费/真机/真实1h/上线采样。
- 回滚: 未推送；旧版忽略 pending 表且游标已覆盖冻结区间。

## v283 本地发布候选（未推送）— 2027-01-02
- commit: 未推送（VERSION `2027-01-02.283`，SW cache v119，schema 20270117；线上核 v282/SW v118 无冲突）。
- 做了什么: 发布批冻结。数据层+服务接口层批次1–7 累计候选版本同步（服务端 VERSION、前端 ?v=283×5、sw.js?v=283、SW chat-cache-v119、钓鱼面板缓存 key v283）；新增双/三实例隔离门 qa/release-isolation.sh（chat/home/wxq 三 host 实例：主页/攻略静态 200、home/wxq /chat/ 302、/chat/ws 404 不进 DO、chat WS 101、异源 Origin 403）。
- 测试实测: 见审核包（完整核心回归原始日志、隔离 11 检查、迁移/回滚/再升级演练、桌面1280/手机390 截图亲眼看无溢出）。
- 未验证: 生产/CF 额度余量（无只读权限不猜数）/真机/真实1h/上线采样；主页攻略隔离本地已跑（非 SKIP），生产域未验。
- 回滚: 未推送；旧版忽略新表/新列，待领取 pending 回滚期冻结、表情双写保留、处罚 legacy 双写保留，详见 docs/RELEASE-READINESS-2027-01-02.md。

## 服务接口层第七批本地候选（进行中）— 2027-01-02
- commit: 未推送。
- 做了什么: 收敛批次7。拆积分榜/商城/会员只读接口到 `src/modules/chat-points-shop-member-read.js`（pointsBoardPayload/shopStatePayload/memberStatusRead），行为冻结（SQL 标签/顺序/LIMIT20、共享榜缓存 30s/L1 60s/L2 120s、me/shop 积分合并未刷盘 batch 增量不 flush、boardAt 30/分限频在 SQL 前、共享行 uid 无原始 clientId、会员过期归零等级钳 1–3）；shop_state 首开 cosmetics 插入既有写原样保留披露、其后零写。buy/equip/checkin/member_order/claim 资产写与事务边界未动，无 schema 变更。P2：图鉴懒回填更正「每用户一次」表述（无匹配明细行缓存过期后反复聚合），补无匹配/部分匹配/过期重读断言与成本评估（每次过期 1 条本人 catches 聚合、零更新，不编造历史）。WS 清单补剩余状态逐项保留理由/风险；发布准备补回滚语义边界（旧版不消费新凭证/待领取/表情新表）。
- 测试实测: 新增 qa/points-shop-member-service-test.mjs 25 断言登记核心回归；完整核心回归见审核包原始日志。
- 未验证: 生产/CF 计费/真机/真实1h/上线采样；主页隔离 SKIP（发布门）；CF 额度未取得。
- 回滚: 未推送；纯代码搬移无 schema 变更。

## 服务接口层第六批本地候选（进行中）— 2027-01-02
- commit: 未推送。
- 做了什么: 收敛批次6（一个主题）+ 发布准备。拆钓鱼面板/榜单只读路径到 `src/modules/chat-fish-board-read.js`（recentCatches/pushRecent/publicBoards/fishBoardPayload），行为冻结（SQL 标签/顺序/上限、共享榜 60s/L1 120s 快照、个人 30s/L2 60s 与图鉴 60s/L1 120s 缓存、未刷盘 batch 内存合并、boardAt 30/分限频在 SQL 前、回包字段无原始 clientId；开面板不 flush）；既有 v278 图鉴 max/first 懒回填写原样保留。结算/收益/alarm/离线上限未动，无 schema 变更。静态断言三处改指新模块（断言内容不变）。新增 `docs/RELEASE-READINESS-2027-01-02.md`：第二阶段剩余范围与收尾条件、可发布候选指纹/版本、主页攻略隔离（本轮 SKIP）、额度余量（未取得不猜数）、兼容迁移/回滚演练边界、未验专项；发布口径按所有者 2027-01-02 确认（第二阶段整体验收+发布检查通过后已授权推送部署含数据层版本，单批 PASS 不代表阶段完成；当前仍只本地不推送）。
- 测试实测: 新增 qa/fish-board-service-test.mjs 31 断言（同名共享/个人隔离、未刷盘合并总/传说/词条/周/价值/最重、冷热 SQL 标签、缓存失效、重启一致性、recent 冷加载防毒化、访客默认、图鉴懒回填（批次7更正：无匹配明细行会反复聚合））登记核心回归；完整核心回归 49 passed, 0 failed，退出码 0，原始日志见审核包。
- 未验证: 生产/CF 计费/真机/真实1h/上线采样；主页隔离双实例本轮 SKIP（发布门）。
- 回滚: 未推送；纯代码搬移无 schema 变更。

## 服务接口层第五批整改本地候选（进行中）— 2027-01-02
- commit: 未推送。
- 做了什么: 收敛整改（只修审核项）。P1：historyRows 批查（reactions/poll/mentions）只收集可见行，撤回/软删行统一占位输出（正文/图片/引用/投票/提及/表情清空，保留 id/name/uid/ts/kind/member），残留 poll_id 不再带出投票；本人撤回与管理员软删写路径同 UPDATE 补清 poll_id（零新增语句/行写）。P2：music-ws 管理员登录成功后触发新广播、双端按事件位置取新包对照（旧断言更名同身份入房快照）；AGENTS §12 补 P0–P3 严重性/阻塞与阶段验收、第五阶段统一持续运营与优化、feedback/react 含写更正；battleList offset=300 满页重复末页登记技术债（前端以 done 隐藏加载更多，暂不改协议）。
- 测试实测: history-service 26 断言（残留字段真实投票/表情夹具、首屏/翻页/补齐占位、隐藏-only 页零批查 SQL、正常投票对照）；history-ws 真实 WS 17 检查（本人撤回投票消息、管理员软删投票消息、首屏/翻页/补齐原始回包）；music-ws 19 检查（含 post-admin 新包对照）；完整核心回归 48 passed, 0 failed，退出码 0，原始日志见审核包。
- 未验证: 生产/CF/真机/真实1h/上线采样（未授权）；生产存量残留 poll_id 规模未查（读路径已防御）。
- 回滚: 未推送；无 schema 变更，旧代码读新数据兼容（poll_id 清空后旧读路径 poll=null）。

## 服务接口层第五批本地候选（进行中）— 2027-01-02
- commit: 未推送。
- 做了什么: 收敛批次5（一个主题）。补3 P2文档：AGENTS §12 批次1–5、ROADMAP 进度、WS 清单 history 行细化；拆聊天历史首屏/翻页/断线补齐只读查询到 `src/modules/chat-history-read.js`，复用 mentions/poll/reactions 批查，行为冻结（鉴权/限频 histAt 30/分、游标/resync、撤回删除隐私、回包字段）；写入结算调度未动。
- 测试实测: 新增 qa/history-service-test.mjs 19 断言 + qa/history-ws-test.mjs 真实 WS 登记核心回归；完整回归见审核包日志。
- 未验证: 生产/CF/真机/真实1h/上线采样（未授权）。
- 回滚: 未推送；纯代码搬移无 schema 变更。

## 服务接口层第四批本地候选（进行中）— 2027-01-02
- commit: 未推送。
- 做了什么: 收敛批次4（一个主题）。P2 文档实际修改：AGENTS §12 补服务接口层只读拆分定规、ROADMAP 补批次1–4 进度（差异随审核包）；music-ws 补同身份重连+管理员快照字段集约束对照；拆投票/对战只读查询到 `src/modules/chat-poll-battle-read.js`（pollSnapshots/pollSnapshot/battleList/battleReplay），行为冻结（SQL 标签/顺序/上限、结束投票匿名缓存、myChoice 个人隔离、offset 封顶300、回放缺失 error）；投票写入结算、音乐调度不变。
- 测试实测: 新增 qa/poll-battle-service-test.mjs 24 断言 + qa/poll-battle-ws-test.mjs 真实 WS 登记核心回归；完整回归见审核包日志。
- 未验证: 生产/CF/真机/真实1h/上线采样（未授权）。
- 回滚: 未推送；纯代码搬移无 schema 变更。

## 服务接口层第三批本地候选（进行中）— 2027-01-02
- commit: 未推送。
- 做了什么: 收敛批次3（一个主题）。补 P2 文档四项：AGENTS §12 分级推进/批次收敛核对保留、ROADMAP 第五阶段持续运营口径核对保留、第二批 CHANGELOG 回归数补 42/0、WS 清单 music 行细化；拆音乐公开读路径到 `src/modules/chat-music.js`（loadMusicState/publicMusicSnapshot/songHistory），行为冻结（SQL 标签/顺序/上限、快照字段、profile song 缓存不变），公开快照不带 skipVotes 投票身份/音乐令牌/原始 clientId，只暴露 skipVoteCount；调度切歌、投票写入、saveMusic 落库+alarm+广播、音乐代理鉴权/限频均不变。
- 测试实测: 新增 qa/music-service-test.mjs 15 断言 + qa/music-ws-test.mjs 真实 WS（空队列/点歌/投票计数/重连/管理员同快照/profile 冷热计量）登记核心回归；完整回归见审核包日志。
- 未验证: 生产/CF/真机/真实1h/上线采样（未授权）。
- 回滚: 未推送；纯代码搬移无 schema 变更。

## 服务接口层第二批本地候选（进行中）— 2027-01-02
- commit: 未推送。
- 做了什么: 收敛批次2（一个主题）。补 P2 文档：AGENTS §12 分级推进（已在第一批）、ROADMAP 第五阶段补持续运营口径、第一批 CHANGELOG 回归数补 41/0；拆 profile 只读链路到 `src/modules/chat-profile.js` handleProfile，行为冻结（限频→resolveTarget 身份→profile/song 缓存→quota TTL→legacy 兜底读→回包字段），ctx.state 复用房间缓存 Map，改名/set_* 失效路径不变；不调归属/资产。WS 清单 profile 行细化。
- 测试实测: 新增 qa/profile-service-test.mjs 11 断言（本人/他人同名/未知 UID/改名/多标签热缓存/冷热 SQL/限频/回包字段隐私/legacy 观测）登记核心回归；完整核心回归 42 passed, 0 failed（上一批 41，新增套件 +1），原始日志见审核包。
- 未验证: 生产/CF/真机/真实1h/上线采样（未授权）。
- 回滚: 未推送；纯代码搬移无 schema 变更。

## 服务接口层第一批本地候选（进行中）— 2027-01-02
- commit: 未推送。
- 做了什么: 收敛批次（一个主题，不夹带新业务）。同步 ROADMAP 五阶段与 AGENTS §12 分级推进/批次收敛规则（红线保留）；整理 WS 消息类型鉴权/限频/响应/副作用清单 `docs/WS-SERVICE-INVENTORY-2027-01-02.md`；渐进拆分 feedback 三处理到 `src/modules/chat-feedback.js`、react 处理到既有 `src/modules/chat-reactions.js` handleReact，协议/权限/限频顺序/事务/广播/SQL 成本不变。
- 测试实测: 新增 qa/service-layer-test.mjs 29 断言（普通/管理员、无效参数、同名、撤回、重复请求、错误响应、SQL 计数与顺序对照）并登记核心回归；完整核心回归冻结版 41 passed, 0 failed（上一批 40，新增套件 +1），原始日志见审核包。
- 未验证: 生产/CF/真机/真实1h/上线采样（未授权）。
- 回滚: 未推送；纯代码搬移无 schema 变更，旧数据完全兼容。

## 关联异常传播+计数严格校验本地候选（进行中）— 2027-01-02
- commit: 未推送。
- 做了什么: punishment 异常向外传播回滚（link 读/写/删/改名迁移不再 catch 吞错）；改名显式清理残留 link 并 RETURNING 校验迁移影响行数=1；owner_client_id PRAGMA 校验（存在且 TEXT）后才升 schema 20270116，非重复列错误不吞、失败不升版本。legacy-exit pending 计数仅合法非负整数为证据，null/空串/false 等未知一律 unavailable+incomplete+exitReady=false。计量文案同步：无归档 +4 语句/+2 adapter rowsWritten，归档路径另计，adapter 口径与 CF 计费（索引维护）分开。顺带演练/身份种子 schema 同步。
- 测试实测: mute-dual-write 84 断言（冲突读/写/删/迁移失败回滚、残留 link、列校验、归档计量对照）；legacy-exit 50 项（坏计数/抛错/合法零对照）；完整回归见审核包。
- 未验证: 生产存量/CF 计费行写/真机/真实1h/上线采样。
- 回滚: 未推送；schema additive，旧代码忽略新表/新列。

## 可证关联+pending异常阻断本地候选（进行中）— 2027-01-02
- commit: 未推送。
- 做了什么: isProvableLegacy 改为可靠同主体写入关联+值一致：新增 legacy_punishment_link（schema 20270115，PK(source_table,name) 无二级索引）与每次已验证双写同事务记录；仅 link.client_id=本人且 link/legacy/canonical 三值一致才可覆盖/删除/迁移，历史无关联行保守隔离（pending，记 owner_client_id 可追溯）；可证行被覆盖/解禁/改名冲突处置时原样归档 quarantine state='archived'。legacy-exit pending 查询异常/缺表/坏计数不再默认 0，quarantinedPending=null+unavailable+incomplete 阻 exitReady。顺带文档/演练 schema 同步。
- 测试实测: mute-dual-write 65 断言（不同主体同 until/同 cnt+ts、无关联同值、同一主体正常双写、解禁/改名/覆盖归档追溯、pending 缺表/零/有）；完整回归见审核包。
- 未验证: 生产存量/CF/真机/真实1h/上线采样。
- 回滚: 未推送；新表/新列 additive 旧代码忽略；无关联旧行隔离不回填。

## 旧处罚隔离保留本地候选（进行中）— 2027-01-02
- commit: 未推送。
- 做了什么: 归属不明 legacy 处罚行（值≠本人 canonical）覆盖/删除/改名前原样隔离进 legacy_punishment_quarantine（schema 20270114，pending 阻 exitReady），同事务；可证归属双写行保留原双写。覆盖机器人首次违规、管理员禁言/解禁、再次改名；新用户独立计数、原用户 canonical 重连正确。顺带发布演练/身份种子 schema 同步。
- 测试实测: qa/mute-dual-write-test.mjs 新增隔离断言（旧 cnt/ts/until 原样 pending、计量输出）；完整回归见审核包日志。
- 未验证: 生产存量有效旧处罚规模、CF 用量、真机、上线采样。
- 回滚: 未推送；隔离表 additive，旧代码忽略；隔离行不自动回填。

## 禁言继承转换修订本地候选（进行中）— 2027-01-02
- commit: 未推送。
- 做了什么: 已验证身份处罚读取改 canonical-only（mutes/bot_strikes legacy 兜底仅访客）；归属不明旧处罚行不因当前昵称唯一而作用新持名人，保留原始行只读对账。顺带发布清单/文档同步。停双写/DROP/采样/回填未做。
- 测试实测: 存量同名种子真实 WS 三种转换（同名变唯一、改入旧处罚名、同名解禁再变唯一，含重连）B/D/E 正常发言、首次违规仅警告；完整回归见审核包日志。
- 未验证: 生产计量/存量、真机、上线采样。
- 回滚: 未推送；无 schema 变更，旧行未删。

## 禁言双写独立验证 + canonicalMissing 分类本地候选（进行中）— 2027-01-02
- commit: 未推送。
- 做了什么: 处罚双写抽 src/core/punishment.js，管理员禁言/解禁与机器人 strikes（含 cnt===2 禁言）canonical+legacy 同一事务（第二写失败整体回滚无单边）；legacy 腿仅昵称唯一归属时写/删（修 bot_strikes 同名覆盖旧表）；legacy 兜底读同名不触发；改名（含管理员释放昵称）同事务迁移/清理旧名 legacy 处罚行，旧昵称再用不继承；canonicalMissing 只读分类（missingClasses + canonicalMissingClasses 汇总，零行写不回填）。
- 测试实测: qa/mute-dual-write-test.mjs 30 断言（唯一/同名/改名/解禁/失败回滚/计量 +1 语句 +1 行写区分/分类零写）；完整核心回归见审核包日志。
- 未验证: 生产计量/存量、真机、上线采样。
- 回滚: 未推送；旧代码读 legacy 表兼容（双写同 until），停双写/DROP/回填未做。

## GPT WS 六表证据修订 + 回滚补强本地候选（进行中）— 2027-01-01
- commit: 未推送；基线候选累计指纹 9a902df1…。
- 做了什么: 同一 DO 真实路径预置 legacy 六表（头像/签名/拍一拍、擂台战绩、机器人违规 strikes、管理员禁言）唯一归属匹配值，单次管理员 legacy_reconcile WS 请求逐表断言 rows/unique/valueMatch>0、无截断/incomplete/unverified，输出逐表 returnedRows 与请求计量差值（纠正上包仅资料三表非空的 WS 证据）。为此补已验证用户禁言双写旧表 mutes（管理员+机器人，同 until，重名不写防误伤；回滚旧代码按昵称读不丢禁言，行写 +1/次禁言低频）。顺带：回滚期新增数据重升级演练（旧代码新用户六表+资产写入后重升级全可读，对账暴露 canonicalMissing、exitReady=false 不静默丢失），发布清单完善。停双写/DROP/上线采样/存档口令实施未做。
- 测试实测: legacy-ws 35 项（六表逐表证据行见审核包）；release-rehearsal 15 项；完整回归见审核包日志。
- 未验证: 生产计量/存量迁移、CF 用量、上线采样（待授权）、真机。未部署。
- 回滚: 放弃增量 patch；无 schema 变更，禁言双写旧表为 additive。

## GPT orderby 修订 + 发布演练本地候选（进行中）— 2027-01-01
- commit: 未推送；基线候选累计指纹 988434aa…。
- 做了什么: legacy-exit lookupOwners 移除 ORDER BY（idx_users_name 只覆盖 name，ORDER BY name,client_id 逼出 TEMP B-TREE；旧表 keyset 翻页 ORDER BY name 保留，溢出保守分类与唯一归属限制不变）；对账结果新增 returnedRows（返回行口径，与 DO 游标引擎行读分开）；资料/战绩/处罚全部对账查询计划复核无 TEMP B-TREE/SCAN；高重名 5/501/5001 对照工作量受 cap 限。顺带：发布前清单演练（存量夹具迁移 20270108→20270113 幂等+回滚兼容+重升级，docs/RELEASE-REHEARSAL-2027-01-01.md）。存档口令未实施；停双写/DROP/上线采样未做。
- 测试实测: legacy-exit 单测扩至 33 项、release-rehearsal 12 项、legacy-ws 补完整管理员请求计量差值；完整回归见审核包日志。load 50 三次非零退出原始 stderr 未保留（重跑覆盖），已知首因同 IP 限频，见审核包说明，未重复负载测试。
- 未验证: 生产计量/存量迁移、CF 用量、上线采样（待授权）、真机。未部署。
- 回滚: 放弃增量 patch；无 schema 变更（演练仅本地夹具）。

## GPT fix3 + 下一批本地候选（进行中）— 2027-01-01
- commit: 未推送；基线候选累计指纹 84ae1806…。
- 做了什么: GPT 3 项——legacy 对账 users(name IN) 硬上限 LIMIT 2n+1 溢出探测（溢出页 0/1 次出现不作唯一/孤儿、记 unverified+incomplete、exitReady=false，仅证明唯一者查 by_client 战绩/处罚值）；浏览器同名 A 删除后改选 B 发送证据（仅 B uid、pos 正确、B 高亮 A 不高亮）；load-bench 改分阶段计量（入房/开启挂机/持续分开）+ 每人真实成功竿跨 12 竿批量落库周期 + 结算回执断言（缺回执即失败），1h 仅线性外推标注。顺带：处罚类 mutes/bot_strikes 对账 dry-run（管理员报表 punishment 段，不停双写）、存档口令方案细化（未实施）。停双写/DROP/上线采样未做。
- 测试实测: legacy-exit 单测 15 项（501 同名扇出溢出/边界/处罚对账/EXPLAIN/零行写）；浏览器 9 检查全过（截图审核包）；负载 10/50 人见审核包 load-*.json；完整回归见审核包日志。
- 未验证: 真实 1h 持续负载、生产计量/存量迁移、上线采样（待授权）、存档口令实施。未部署。
- 回滚: 放弃增量 patch；无 schema 变更。

## GPT fix4 + 下一批本地候选（进行中）— 2027-01-01
- commit: 未推送；基线候选累计指纹 48dd1761…。
- 做了什么: GPT 4 点——verifyMentions 解析前限规模（候选>20 整组纯文本、字段长度预检、去重含未命中缓存、解析预算≤5 冷点查）；reconcileProfileLegacy 改 keyset 分页+批量 IN 查询并核头像/签名/拍一拍实际值（空值/改名规则写明，差异或未核完 exitReady=false）；补齐浏览器证据映射。顺带：战绩类 profile_stats 对账（dry-run 不停写）、10/50 人本地负载实测、积分榜弹窗右上 ×、擂台 Esc 关闭、会员面板打开不自动建单（选档/渠道后生成）。存档口令未实施；停双写/DROP/上线采样未做。
- 测试实测: mentions 单测扩至 56 项（5000 行对账 114 查询/行读 10000 本地实测，EXPLAIN SEARCH）；浏览器 23 检查全过（桌面1280+手机390，截图审核包）；负载 10 人/50 人窗口实测见审核包，1h 为外推估算已标注；完整回归见审核包日志。
- 未验证: 真实 1h 持续负载、生产计量/存量迁移、上线采样（待授权）。未部署。
- 回滚: 放弃增量 patch；无 schema 变更。

## @ mentions fix5 + 合并批本地候选（进行中）— 2027-01-01
- commit: 未推送；上一候选累计指纹 980cbd46…，本批增量见审核包。
- 做了什么: GPT CHANGES REQUESTED 5 项——mentions 服务端验证绑定（uid 唯一行+当前名=snapshot+pos token 边界，失配只留文本，持久存 clientId 关联出站剥离）；老客户端取消昵称提醒/高亮兜底，选择器同名 #uid 区分、pending pos 编辑跟踪、按 pos 渲染；撤回/管理员软删同事务清 mentions + 读时兜底；历史页身份批量解析 IN≤90（冷 250 人 3 SQL/热 0 实测，EXPLAIN 索引）；skipVotes {uid} 身份隔离、旧昵称条目不阻断已验证者。合并：头像看大图 256px lightbox、legacy 资料类退出准备（dry-run 开关+管理员对账，不停双写）、存档口令仅方案评估未实施、浏览器两尺寸/主站隔离/神话专项验收补齐。详见 docs/AT-MENTIONS-FIX5-2027-01-01.md。
- 测试实测: mentions-fix5 单测 42 项、legacy-ws 扩撤回/管理员删/翻页/对账权限、浏览器桌面1280+手机390 共 14 检查全过（截图审核包）、broadcast 神话专项全过；完整 full 回归见审核包日志。
- 未验证: 10/50 人与 1h 性能、生产计量/存量迁移、上线采样 14 天（待授权）、存档口令实施。未部署。
- 回滚: 放弃增量 patch；旧版忽略 mentions 新字段，无数据丢失。

## legacy 观测修正 + @ UID 化合并批本地候选（进行中）— 2027-01-01
- commit: 未推送；基线 20a028d + P0/P1 + legacy 观测累计候选；用户要求合并多项降低送审频率，本批 A+B+C 一次送审。
- 做了什么: A 修 ChatGPT CHANGES REQUESTED 三处——观测关→开重置窗口计数并记 gapMs/enabledMs、重复同状态不重置；reactions 游客写 RETURNING 核实（冲突 hits=0）、游客取消改 delete_guest 路径；legacy_observation 移除 QA_METRICS 旁路仅管理员。B @ UID 化——messages.mentions 存 uid+昵称快照（schema 20270113 加列无索引），展示按常驻身份目录解析当前用户名，改名只刷对应 client 缓存条目，提醒按 uid，历史无 mentions 昵称兜底，老客户端唯一在线 @昵称解析。C 改名五表投影/多 tab 同步补断言证据，skipVotes 改存 uid（旧条目仍防重投）。详见 docs/LEGACY-FIX-AT-UID-2027-01-01.md。停双写/DROP/上线采样/12h 启用未做。
- 估算更正: @ 行写增量为 0（同行加列无新索引，结构推导非生产实测）；历史解析冷查为 users.uid 索引点查、按页去重，缓存命中 0 SQL 为单测实测；存储/广播增量为估算（见设计文档表），生产数值未实测。
- 测试实测: legacy-observation 单测扩至 33 项、mentions 单测 27 项、新增 legacy-ws-test（权限/窗口/路径计数/@改名历史）登记核心回归；完整 full 回归结果见审核包日志。
- 未验证: 浏览器两尺寸（@ 选择器/高亮未浏览器实测）、主站隔离、神话专项、10/50 人与 1h 性能、生产计量与存量迁移、上线采样。未部署。
- 回滚: 放弃增量 patch；已部署回滚旧版忽略 mentions 列、@ 退回昵称判定，观测开关 env/管理员可关，无数据丢失。

## 接管 legacy 双轨观测机制本地候选（进行中）— 2027-01-01
- commit: 未推送；基线 20a028d + P0/P1 累计候选（核心回归 34/0，ChatGPT 审核 PASS 仅本地门禁）；本批为独立增量，v283 草稿冻结未合并。
- 做了什么: ChatGPT 批准顺序第一批。内存只计数观测（9 表×7 路径白名单：legacy 六表 + reactions 旧表 + messages/song_log 历史 NULL 兜底），不记昵称/clientId/内容；env LEGACY_OBSERVATION=0 与管理员消息双开关；报表并入管理员 metrics。不改变读写/权限；reactions 继续双读不回填不 DROP、访客仍写旧表；feedback 不预建索引；12h 默认 4h 不启用；@ UID 化不在本批。详见 docs/LEGACY-OBSERVATION-2027-01-01.md。
- 估算更正: 原方案「10min 攒批落表」作废（审核约束禁新建周期持久写），实际行写/行读增量 0（单测实测 1000 次计数+报表 SQL 不变）；reactions 历史双读扫描与历史页 reaction 量成正比、与旧表存量无关，生产数值未实测；presence calls 按需兜底人数计非 SQL 条数。
- 测试实测: 新增 qa/legacy-observation-test.mjs 21 项全过并登记核心回归 unit 列表；完整 full 回归结果见审核包日志。
- 未验证: 上线采样（须所有者独立授权、建议 14 自然日）、跨 DO 回收累计、浏览器两尺寸、生产计量。计数实例本地、回收即丢为已知取舍。未部署。
- 回滚: 放弃增量 patch；已部署可 env 关闭或管理员消息关闭，无迁移无兼容问题。

## 接管 P1 表情与反馈身份归属本地候选（进行中）— 2027-01-01
- commit: 未推送；基线 20a028d7fe09c3ad51849b7b9ea437525db55226；累计交接补丁 chat-P1-reactions-feedback-candidate.patch；v283 草稿冻结。
- 做了什么: schema 20270112，真实身份表情改用 (msg_id,client_id,emoji) 主键新表；旧表双读、不回填，旧有效身份取消按 clientId，NULL/legacy 不归给真实身份；游客保留旧兼容。消息存在校验；撤回/硬删/裁剪两表同步事务，管理员重复系统消息清理单次90条、hasMore；feedback 可空 client_id 从已验证 attachment 获取，旧反馈保持 NULL，不公开原始 ID。详见 docs/IDENTITY-REACTIONS-FEEDBACK-P1-2027-01-01.md。
- 测试实测: 最终新增模型43项全过，含迁移/清理故障回滚、索引 EXPLAIN；首轮完整门禁 33通过1失败（fish-count-sync WS 超时，运行中改 cleanup 疑热重载）。2027-01-01 接手后冻结源码复跑：fish-count-sync 通过；首跑 29通过5失败（4个脚本 python 命令不存在、v267 blessing 清冷却未覆盖），修 qa 脚本 python3 与 v267 分支断言后完整 full 34/34 通过、退出码0，日志见审核包。
- 未验证: 真实存量 schema 升级夹具最终日志、生产实际计量/完整站点隔离/浏览器两尺寸/性能专项（10/50人、1h 按所有者暂缓）。未部署。
- 回滚: 当前放弃补丁即可；未来上线后旧版读不到新表，回退必须保留双读兼容，不删存量数据。未允许生产迁移。

## 接管 P1 身份目录与核心功能回归门禁本地候选（版本待定）— 2027-01-01
- commit: 未推送；基线 20a028d7fe09c3ad51849b7b9ea437525db55226；累计交接补丁 chat-P1-identity-core-regression-candidate.patch；冻结 v283 未合并。
- 做了什么: 稳定 clientId/uid/name 1000 条有界目录，按索引回源、精确更新；UID 不回退昵称、存量同名隔离、会员积分不按名继承；普通/管理员改名 users+五张展示表事务，跨标签完整状态同步；修复擂台回放 ID 被战绩 INSERT 覆盖、音乐广播/历史隔离内部投票 clientId。核心回归入口 qa/run-core-regression.sh 和独立无生产绑定 QA 配置；AGENTS/CHECKLIST 明确每次改版全测。详见 docs/IDENTITY-DIRECTORY-P1-2027-01-01.md。
- 测试实测: 首轮31/31；新增社交后第二轮31通过1失败（回放）；修复后最终33/33套件，退出码0（19静态/模型、10普通WS、4独立夹具）；身份目录41、存量身份54、smoke17、安全25、社交22；真实62秒挂机、离线聚合25/待领取8+8、在线重启5+11+4，通过持久资产一致性检查。前述本地适配器与workerd结果非CF生产计费。最终测试配置无远程AI绑定，音乐鉴权用未知端点404验证，不请求真实上游。
- 未验证: 安全测试主页域隔离专项明确跳过（部分快照）；确定性神话与近期冷缓存专项、浏览器两尺寸、生产额度、真实存量迁移、10/50人及1h性能延后，GitHub Actions尚未配置；feedback/clientId、reactions物理主键、legacy归属路径、其他业务资产事务待继续；未修存量错误回放ID。未发布。
- 回滚: 本轮无新增DDL，仅本地候选。可放弃补丁。P0已接受凭证的生产回滚必须遵循上轮结清/兼容规则，不重建稀疏明细，不回退到新用户补钓漏洞版本；不删除持久资产。

## 接管 P0 在线耐久合并结算本地候选（版本待定）— 2027-01-01
- commit: 未推送；基线 20a028d7fe09c3ad51849b7b9ea437525db55226；累计补丁 chat-P0-online-batch-candidate.patch；冻结 v283 未合并。
- 做了什么: 正常5min/12竿、低活跃或额度预警10min/20竿；每身份复用一份v3耐久凭证，恢复原截止时间，普通断线不强制刷盘；统一 alarm 结算与消费前结本人。未知/过多凭证失败关闭涉资产操作，聊天继续；只读商城/装备、榜单/资料读取合并 pending。榜单补齐 SQL 前30外的基础值；不新增 DDL。详见 docs/FISH-ONLINE-BATCH-P0-2027-01-01.md。
- 测试实测: SQLite 模型39+54+28+51项，图鉴22、播报/面板缓存/资料卡/主题静态通过；最终本地真实 workerd 单身份两竿、两次重启 seed5/5、resume11/11、alarm4/4；同一事件原截止时间不变；测试库缩短截止时间30s，实际无人在线 alarm 后 SQLite 证明 settled=1、积分32、鱼获2、图鉴2。非线上计费。
- 未验证: 10/50人、1h、自然长窗、真实额度及极限故障、31名跨榜、消费/跨日跨周联调、完整发版流程、旧协议脚本缺失、WS计数/近期缓存脚本本轮未完成；clientId/缓存统一继续。详见报告。
- 回滚: 当前无生产改动；放弃候选即可。若未来上线，回退前结清 v3 凭证及20270111离线pending或保留兼容恢复，保留历史与聚合资产。不得回退至新用户补钓漏洞版本。

## 接管 P0 待领取收益数据模型本地候选（版本待定）— 2027-01-01
- commit: 未推送；基线 20a028d7fe09c3ad51849b7b9ea437525db55226；累计交接补丁 chat-P0-offline-pending-candidate.patch；冻结 v283 未合并。
- 做了什么: 所有者确认数据结构/缓存 → 服务接口 → UI 优化的顺序；暂缓大规模压测。增量 schema 20270111，fish_offline_pending 按 client_id 主键仅存一份聚合计划；L3 有预算时冻结实际收益，重复读取不重抽；关闭挂机/改名/手钓后原计划仍可发放，时间游标不回退。L4 禁止新冻结但保留已确认计划；额度恢复单事务发放、写凭证、删除 pending。最小 WS 状态与重试适配，未重构 UI。详见 docs/FISH-OFFLINE-PENDING-P0-2027-01-01.md。
- 测试实测: SQLite 聚合/待领取54项、挂机28、额度51、图鉴22及 v268 unit/静态回归通过；本地 workerd 单用户合成13h时间夹具，L3冻结1440、L4保存、关闭挂机、重启后恢复领取，freeze 8/8、verify 8/8；关服后检查凭证1张/待结算0/图鉴计数一致/低品质明细0。未做大规模性能压测。最后调整5min重试、冻结前校验并通过模型/语法测试。
- 未验证: L4 初次未保存收益的后续时间窗、冻结后的新增收益、断线报告补发、在线5/10min耐久攒批和故障恢复、clientId/缓存剩余项、存量迁移、发版完整压测和浏览器验收。
- 回滚: 未部署，停止本地候选即可，不修改生产。若将来上线，旧版无法消费待结算表，回滚前必须结清或保留新恢复路径；聚合数据和旧历史均保留。12h默认未启用。

## 接管 P0 鱼获聚合与离线12h本地候选（版本待定）— 2027-01-01
- commit: 未推送；累计基线 20a028d7fe09c3ad51849b7b9ea437525db55226；交接补丁 chat-P0-fish-aggregate-candidate.patch；冻结 v283 未合并。
- 做了什么: AGENTS.md 纳入用户确认的持久化价值原则；普通/优良/稀有鱼不再逐条写明细，保留史诗+、旧历史及资产凭证；离线抽取与聚合后单笔事务落库，宝藏、积分、图鉴、计数及游标一起提交，过时游标拒绝；12h 服务器配置候选（默认 4h），保留全量明细兼容开关；复用业务表，无新增 schema。设计、成本及测试见 docs/FISH-AGGREGATE-P0-2027-01-01.md。
- 测试实测: SQLite 35 项模型，旧挂机28/额度51/图鉴22及播报、动态、栖息地、缓存、UI、主题、内容同步通过；真实本地 workerd 5人共7200竿（合成13h时间戳 fixture，非实际等待），每组25项通过，首次稀疏2348写、复测2294写；全量开关对照15474写，复测节省85.2%；复测63ms（全量75ms），非生产计费与性能。第三轮2348写/56ms；真实等待62秒挂机WS 17/17，关服检查本地持久化凭证5张及图鉴总数一致、普通/优良/稀有明细零行。随机样本不同，同新算法开关对照并非旧 v282。
- 未验证: 待领取窗口冻结、断线补发汇总、5/10min在线耐久攒批/恢复故障、10/50人峰值、1h连续挂机、跨日与经济平衡、存量迁移和发版全套。12h不立即启用生产。
- 回滚: 未部署，放弃本地变更即可；向前应急可设 FISH_LEGACY_DETAILS=1 / FISH_OFFLINE_HOURS=4。聚合表和 agg_v1/v2 标记必须保留；已省略明细无法凭空回填，不得从稀疏明细重建资产。不得回到存在新用户补钓漏洞的旧版本。

## 接管 P0 本地候选（版本待定）— 2027-01-01
- commit: 未推送；基线 20a028d7fe09c3ad51849b7b9ea437525db55226，隔离目录 dev-quota，生产 v282；候选独立 patch 见交接文件。冻结 v283 草稿未合并。
- 做了什么: 前轮计量事件结束检查点、今日 UTC 分账、补钓预算门禁；本轮服务端挂机 opt-in（fishers.auto_since，单独增量 schema 20270110）、真实鱼获资格与时间边界、每块持久结算游标、客户端挂机状态依 server ACK、身份分键、跨标签同身份同步、旧测试去掉伪造领取正例；完整 DB/cache 二次审计（docs/DB-CACHE-ARCHITECTURE-2027-01-01.md）及 QA 复现脚本。
- 测试实测: 本地 SQLite 模型28项挂机+51项额度通过；workerd 17项真实挂机断线62秒集成通过（schema 20270110 最终候选重新验证）；计数同步10项通过；v268 降级恢复真实 workerd 通过（schema 编号修正前）；图鉴22项、播报、缓存、UI、动态、资料卡、主题、内联脚本静态通过。数据库审计实际37表51个索引；10k/100k合成压力及排名31 pending bug 复现。非 CF 生产账单。
- 未验证: 未部署；正式版本号未分配；完整发版协议检查/1h负载/最新桌面手机实测/真实 CF 行写基线/故障注入；神话/近期缓存确定性配置集成及 security 全套未跑。计量候选仍有额外写与 pending 差额；恢复/榜单/缓存问题尚待分阶段修改。
- 回滚: 本地补丁放弃即可；新列兼容旧字段，但旧版补钓漏洞会重新出现、不得当作安全发布回退；冻结 v283 原 schema 20270109 不可在新版本后直接部署，必须重新编排其增量迁移。已记账资产不得回收。无远端更改。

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
