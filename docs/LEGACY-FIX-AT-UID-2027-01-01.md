# legacy 观测修正 + @ UID 化 + 改名同步（2027-01-01 合并批）

用户指令：每次多做点、降低邮件频率。本批合并 A（ChatGPT CHANGES
REQUESTED 三处）+ B（@ UID 化）+ C（相邻低风险项），只出一次审核材料。
未推送/未部署/不动生产。重大不可逆项不做：停双写、DROP、上线采样、
12h 启用。

## A. 观测口径修正

1. **窗口语义**（`src/core/legacy-observation.js`）：关→开重置计数与
   `since`，`gapMs` 记录此前禁用时长；重复同状态不重置；开→关冻结
   `enabledMs`；初始禁用 `enabledMs=0`；重启（新实例）新窗口。报表新增
   `enabledMs/gapMs`，note 明示：事务内计数为语句执行口径、非已提交行
   数证明；未知/无流量/采样中断不得读作零命中；calls/hits/hitsUnknown
   仅辅助证据、分路径解释。
2. **reactions 游客计数**：游客写 `INSERT OR IGNORE ... RETURNING` 核实
   实际落行，冲突计 calls+1/hits+0；游客取消改记 `delete_guest` 新路径，
   不再混入 `delete_cleanup`（保留期/管理员清理专用）。
3. **开关权限**：`legacy_observation` WS 消息移除 QA_METRICS 旁路，仅
   管理员；WS 测试在 QA_METRICS=1 配置下验证普通用户被拒、管理员
   开关/报表、reactions read_dual/read_fallback 实际触发计数。

## B. @ UID 化（用户 2027-01-01 设计）

- 记录：消息存 `messages.mentions` JSON `[{uid, snapshot}]`（schema
  20270113 加列，无索引——只随消息行读，不按 uid 查询）。协议/存储只用
  公开 uid，永不广播原始 clientId。snapshot 为发送时昵称。
- 发送：前端 @ 选择器记录所选 uid，提交带 `mentions:[{uid,name}]`；
  服务端校验 uid 在身份目录存在、snapshot 与当前名或正文 `@snapshot`
  一致，上限 5、去重、排除自 @。老客户端无 mentions 时，唯一在线
  `@昵称` 解析兜底；同名多人在线跳过（不凭昵称猜身份）。
- 展示：广播/历史服务端按常驻身份目录（client↔用户名映射缓存，1000
  条有界 LRU）把 uid 解析为**当前用户名**，前端把 `@snapshot` 替换为
  `@当前名`。改名只更新 DB（users + 五张展示投影同事务）并刷新该
  client 的目录条目，不全刷（单测以旁观者条目对象同一性证明）。
- 提醒：前端高亮/标题按 `mentions[].uid === myUid` 判定；历史无
  mentions 消息保留昵称文本兜底。改名不断旧 @，同名不误提醒。
- 未知 uid（已注销/未注册）保留 snapshot 展示。

### 性能风险（实测/估算分开）

| 维度 | 影响 | 口径 |
|---|---|---|
| 行写 | 含 @ 消息同行多一列 JSON，行数不变、无新索引 → 每消息行写不变（行+既有 2 索引）；无 @ 消息写 NULL 同行 | 结构推导；本地回归计量未单独拆分，标估算 |
| 行读 | 发送校验：目录缓存命中 0 SQL（单测实测 SQL 数不变），冷 uid 一次 `users.uid` 索引点查；历史页按页内 uid 去重解析，冷查 ≤ 页内不同被 @ 人数（≤40，典型 0–2） | 缓存命中实测；冷查为索引点查估算 |
| 存储 | 每条含 @ 消息 +约 40–200B JSON；消息保留 500 条上限，增量有界（估算 ≤100KB） | 估算 |
| 广播 | 含 @ 消息 payload +mentions 数组（≤5 项）；无 @ 消息零增量（字段省略） | 结构推导 |
| 渲染 | 每条消息 mentions ≤5 次字符串 replace；无 mentions 零开销 | 结构推导 |
| 迁移 | 加一列 + 版本标记，一次性；无回填、无建索引行写 | 本地迁移单测实测幂等 |

风险：mentions JSON 与正文双写一致性靠服务端同一 INSERT；撤回/删除
随消息行走，无孤儿。回滚旧版忽略新列，@ 退回昵称判定，数据不丢。

## C. 相邻低风险项

- 改名即时同步榜单展示名：候选已有（users+points/members/fishers/
  cosmetics/fish_board_agg 同事务投影），本批单测逐表断言补证据。
- 多 tab 改名同步：候选已有（attachment 更新 + you 广播），smoke 套件
  覆盖，本批回归复跑。
- skipVotes uid 化：新票存公开 uid 不再存原始 clientId；旧条目
  （clientId/昵称）仍拦截重复投票，改名不能重投；过渡期一首歌内
  旧票自然清空。music_state JSON 内部字段，publicMusic 已剥离不广播。
- 估算更正补记 CHANGELOG（见本批条目）。

## 未覆盖

浏览器两尺寸截图、主站隔离、神话专项、10/50 人与 1h 性能、生产
计量/存量迁移、上线采样本身。前端 @ 选择器/高亮仅代码审查 + WS
协议测试，未做浏览器实测。
