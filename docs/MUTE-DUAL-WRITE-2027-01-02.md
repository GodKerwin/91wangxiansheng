# 禁言双写 + canonicalMissing 分类（2027-01-02 本地候选，未推送）

## 事务边界
管理员 mute/unmute、机器人 strike（含 cnt===2 mute）：canonical *_by_client 与 legacy 旧表在同一 transactionSync 内提交。第二写失败（如旧表缺失）整体回滚，canonical 不留单边状态，调用方收到异常。计量：事务包装本身不产生 SQL（metrics 记 tx 事件 0/0）；legacy 腿口径见文末可证关联节（无归档 +4 语句/+2 adapter rowsWritten，非 CF 计费），低频。

## 同名/改名/解禁
- legacy 腿仅昵称唯一归属目标时写/删；同名只作用 canonical，旧表不覆盖不删除。
- legacy 兜底读（mutes/bot_strikes）仅访客（无 clientId）；已验证身份只认 canonical。无 canonical 的 legacy 行归属不明（同名存量/访客历史），当前昵称唯一不证明归属——同名对方改名变唯一、改入有旧处罚昵称、同名解禁后再变唯一，三种转换均不继承，旧行保留只读对账（exitReady=false），不自动作用新持名人。唯一名存量已由身份回填迁入 canonical，双写后处罚恒有 canonical，故不损失已验证处罚。
- 改名同事务迁移旧名 legacy 处罚行到新名（旧名唯一时）；新名已有 legacy 行则删旧行不覆盖；旧名歧义不动。旧昵称被他人再用不继承处罚（唯一情形）。
- 解禁唯一时两表同删，重连无旧记录重禁；同名解禁只删 canonical，兜底读被同名守卫挡住。

## canonicalMissing 只读分类
reconcile 每表 missingClasses：profile_value_only_in_legacy / stats_no_canonical_row / expired_mute_no_canonical / active_mute_no_canonical / stale_strike_no_canonical / recent_strike_no_canonical；legacy_reconcile 附 canonicalMissingClasses 汇总（复用已算结果，零额外 SQL、零行写、不回填、不处置，exitReady 口径不变）。

## 归属不明旧行隔离保留（2027-01-02 GPT legacy-preserve 修订）
- 可证归属定义：legacy 行值与本人 canonical 当前值完全相等（mutes.until / bot_strikes cnt+ts），才是本人双写行，可覆盖/删除/随改名迁移。当前昵称唯一不证明归属。
- 归属不明行在覆盖（机器人首次违规/管理员禁言）、删除（解禁）、迁移（改名，含再次改名）前，先原样复制进 `legacy_punishment_quarantine`（source_table/name/cnt/ts/until/reason/state='pending'/created，schema 20270114）再从旧表移除，与 canonical+legacy 写同一事务（失败整体回滚，无单边）。新用户独立计数（canonical cnt=1），原用户 canonical 处罚重连仍生效；隔离行不作用任何人、不可仅凭当前唯一认领回填。
- 索引：PK id + 单索引 (state, source_table, name) 供对账 pending 计数与按名追溯。原子性：隔离插入+旧行删除+canonical+新 legacy 同 transactionSync。预算：仅归属不明碰撞时（低频）+2 PK 点查、隔离插入 1 行+1 索引、旧行删除 1 行；无碰撞双写 +1 语句（归属点查）+1 行写。本地实测见 qa/mute-dual-write-test.mjs 输出（adapter 口径，非 CF 计费）。
- 对账：reconcilePunishmentLegacy 附 quarantinedPending，>0 阻 exitReady（旧表本身对平也不放行），处置须人工证据，禁止自动认领/回填/解除。
- 上线前有效旧处罚缺主记录影响核实（本地验证方案，未查生产）：管理员 legacy_reconcile 看 active_mute_no_canonical / recent_strike_no_canonical 计数即影响上限；已验证持名人 canonical-only 不受影响，访客/回滚旧代码按昵称读会作用持名人；逐行处置前以隔离/对账分类为准，不按当前昵称自动回填 canonical。生产存量规模未验证，上线采样未授权。

## 可证关联（2027-01-02 GPT provable 修订）
- 值相等不证明同主体（不同主体可同 until / 同 cnt+ts）。`legacy_punishment_link(source_table,name,client_id,cnt,ts,until,updated)` PK(source_table,name)、无二级索引，每次已验证双写同事务 upsert；改名随迁、解禁/访客写/隔离时删除。
- 可证 = link.client_id=本人 且 link/legacy/canonical 三值一致。历史无关联行一律保守隔离 pending（owner_client_id 记 link 主体或 NULL）。可证行覆盖/解禁/改名冲突时原样归档 quarantine `state='archived'`+owner，原始可追溯、不阻 exitReady。
- 成本（本地 adapter 实测，非 CF 计费）：无归档 legacy 腿 +4 语句（legacy+link PK 点查、legacy+link 写）/+2 adapter rowsWritten；可证归档路径另加 quarantine insert（实测覆盖总 11 语句/4 adapter rowsWritten，隔离表索引条目不在 adapter changes() 内）。CF 计费另计索引维护，须生产 metrics 核对，禁止把 adapter 数等同 CF 行写。link 查询 EXPLAIN SEARCH USING INDEX (PK)。低频处罚路径。
- 异常纪律：link 读/写/删/改名迁移任何失败向外传播、事务整体回滚，不吞异常不留单边；改名显式清理无 legacy 行的残留 link（旧名/目标名），legacy 与 link 迁移用 RETURNING 校验影响行数=1。owner_client_id 先 PRAGMA 校验（存在且 TEXT）再升 schema 20270116，仅 duplicate-column 且复验通过才容忍，非重复列错误传播且不升版本。
- pending 计数严格校验：仅合法非负整数（number/bigint）为证据，null/空串/false/true/字符串/小数/负数/NaN/Infinity/缺行/抛错一律 unavailable+incomplete+exitReady=false，绝不按 0。
- pending 计数：查询异常/缺表/坏值 => quarantinedPending=null、quarantinedPendingUnavailable=true、incomplete=true、exitReady=false，绝不默认 0。
