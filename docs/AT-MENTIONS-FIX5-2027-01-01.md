# @ mentions fix5 + 合并批（2027-01-01）

用户指令：每次多做点、降低送审频率。本批 = GPT CHANGES REQUESTED
5 项修订 + 未覆盖验收补齐 + v283 低风险项择优 + legacy 资料类退出
准备，一次送审。未推送/未部署/不动生产。停双写/DROP/上线采样/12h
启用不做。

## 5 项修订

1. **绑定校验**：选择器发 `{uid,name,pos}`；服务端验 uid 唯一行、
   当前名 === snapshot、正文 pos 处恰为 `@snapshot` 且 token 边界
   （前非词字符、后非名字延续字符，`@小王子` 不绑「小王」）。失配/
   未知/同位置多目标/重叠 = 只留文本。持久层存已验证 clientId 关联
   `[{clientId,uid,snapshot,pos}]`，出站剥离 clientId。改名竞态
   （选后改名）snapshot 与当前名不符即丢弃——与伪造绑定不可区分，
   拒绝是唯一安全解。
2. **老客户端**：取消昵称解析提醒与前端 `!mentions` 高亮兜底；
   无可信关联只展示原文。选择器同名显示 `#uid前4` 区分；pending
   带 pos，编辑 diff 平移/重叠失效，删后重选不沿用旧绑定；展示
   按 pos 降序改写，不连续 replace。
3. **撤回/管理员软删**：同 UPDATE 清 `mentions=NULL`（原事务内）；
   `_historyRows` 读时对 recalled/deleted 兜底不输出 mentions。
4. **历史页批量解析**：整页去重后 cache-first、miss 分 IN≤90 索引
   查询（client_id PK / idx_users_uid），碰撞 uid 解析 null。
   实测（单测）：冷 250 人 = 3 条 SQL，热 = 0；旧口径冷最高
   50 条×5 = 250 次单点。EXPLAIN 见定向断言日志。
5. **skipVotes**：新条目 `{uid}`/`{guest:name}`；旧字符串过渡——
   16hex 按 uid、原始 clientId 经 uidOf 匹配、纯昵称不可归属不
   阻断已验证投票者（同名不误伤），仅计入当前歌曲票数，切歌
   `advanceQueue` 清空。

## 合并新增范围

- 头像看大图：资料卡头像点击开现有 lightbox（存量 256px 原图，
  默认字母头像无操作）。零行读/行写/广播。
- legacy 资料类退出准备：`LEGACY_EXIT_PROFILE` 开关解析（dry-run
  只报告，active 恒空）+ 管理员 `legacy_reconcile` 对账（avatars/
  signatures/poke_texts 唯一/重名/孤儿/canonical 缺失计数，
  exitReady 判定）。不改变任何读写行为。
- feedback client_id 已在候选（schema 20270112），查缺无新增；
  改名即时同步已做。本批不重复。
- 存档口令：仅方案评估，见 SAVE-PASSWORD-PROPOSAL-2027-01-01.md，
  身份接管面大，未实施，待方案审核。
- 验收补齐：浏览器桌面+390px 截图（@ 选择器同名区分/高亮/浮层）、
  主站隔离检查、神话播报专项复跑（broadcast-test 已含，日志留档）。

## 性能风险（实测/估算分开）

| 项 | 行读 | 行写 | 存储/广播/渲染 |
|---|---|---|---|
| mentions 校验 | 实测结构：目录命中 0 SQL，冷 uid 1 次索引点查/人（≤5） | 0 增量（同行加列无索引，结构推导） | 广播 +uid/name/snapshot/pos 有界（估算 ≤200B/人） |
| 历史批量解析 | 实测冷 250 人 3 SQL、热 0（单测） | 0 | 渲染 pos 改写 O(mentions) |
| 撤回清 mentions | 0 | 同 UPDATE 0 增量（结构推导） | — |
| skipVotes | 0 | 同 saveMusic 行 0 增量 | 数组条目略大（估算） |
| 头像大图 | 0（已有图片 URL） | 0 | lightbox 复用 |
| legacy 对账 | 管理员触发，估算 = legacy 行数 + 逐行索引查（cap 5000） | 0 | 仅管理员回包计数 |

生产计量未实测，不冒充。

## 回滚

放弃增量 patch；已部署回滚旧版忽略 mentions 新字段（clientId/pos
旧版不读）、@ 退回上一候选口径，无数据丢失。legacy 开关/对账
只读，env 不设即无提案。
