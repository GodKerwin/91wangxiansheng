# Legacy 双轨观测机制（2027-01-01 本地候选，未推送）

ChatGPT 审核批准批次：先本地实现可开关、按表/路径、只计数的 legacy
观测，不改变现有读写/权限行为；上线采样须所有者独立授权，建议连续
观测 14 个自然日。本批按所有者「每批适当多一点」扩大范围：六表 +
reactions 旧表 + messages/song_log 历史 NULL 兜底全覆盖、估算更正、
CHANGELOG 补记、单测补齐并登记核心回归。@ UID 化不在本批。

## 设计

- `src/core/legacy-observation.js`：内存 Map 计数，表名/路径白名单
  （9 表 × 7 路径），只记 calls/hits/hitsUnknown，不记昵称/clientId/
  uid/内容，报表字段经单测锁定。
- 路径分类：read_fallback（canonical 缺失才读旧表）、read_dual（双读）、
  write_dual（双写镜像）、write_guest（无 verified clientId 写旧表）、
  delete_dual、delete_cleanup（保留期/管理员清理，hitsUnknown）、
  import_read（join/rename 一次性导入读）。
- 开关：env `LEGACY_OBSERVATION="0"` 部署期关闭；管理员消息
  `legacy_observation {enabled}` 运行时切换（内存态，回收后回 env 默认）。
  报表并入既有管理员 metrics 报表 `legacyObservation` 字段，无新广播。
- 插桩点：presence 批量兜底、join/rename 导入、poke/profile 兜底、
  禁言检查兜底、bot strikes 兜底、资料三表双写/删除、战绩双写、
  管理员禁言/解禁、bot 禁言、reactions 双读/存在性检查/游客写/
  删除/清理、profile 历史消息与点歌 NULL 兜底。未插桩：一次性
  identity backfill 迁移读（schema 阶段、非运行时双轨，命中不代表
  存量依赖）、reactions client_id 标记回填（同理）。

## 性能风险（实测/估算分开）

| 维度 | 增量 | 依据 |
|---|---|---|
| 行写 | **0** | 实测：单测 1000 次 count + report，SQL 计数不变；无表/storage/alarm/flush |
| 行读 | **0** | 同上；报表只读内存 |
| 存储 | 内存 ≤63 个计数槽（9×7 白名单上限） | 代码上限，估算 <10KB |
| 广播 | 0 | 报表仅管理员 metrics 响应内嵌，估算 +<2KB/次管理员查询 |
| 渲染 | 0 | 前端未改 |
| CPU | 每双轨操作一次 Map 自增 | 估算纳秒级；关闭时单分支 |

取舍：计数实例本地、DO 休眠/回收即丢。ChatGPT 约束禁止新建周期
持久写，故本批接受窗口丢失；采样须在实例温热时由管理员读报表。
若 14 天观测需要跨回收累计，下一批须单独审核「搭车既有 checkpoint
快照」的行写与 schema 代价，不在本批预埋。

## 估算更正（相对 NEXT-BATCH-PROPOSAL 原稿）

1. 原稿「10min 攒批落表、日增行写 ≤kind 数行」已作废：审核约束
   不新建每 10min 持久写，实际实现行写增量为 0（实测）。
2. reactions 历史双读行读：每次 history 加载对两表各一条
   `msg_id IN (...) GROUP BY`，走主键前缀，扫描行 ≈ 两表在该批
   消息上的 reaction 行数（非全表）；原稿未量化此项，现更正为
   「与历史页 reaction 总量成正比、与旧表存量总量无关」，停读
   节省的是旧表那一份扫描。本地 adapter 计量非 CF 计费，生产
   数值未实测。
3. presence 兜底 calls 按「需兜底人数」计、hits 按返回行计；
   sig/avatar 两表对同一批人各查一次，calls 不等于 SQL 条数
   （批量 IN），解读时勿与 metrics sqlCount 混同。

## 守约束清单

- reactions 旧表继续双读、不回填、不 DROP；访客仍写旧表（观测
  write_guest 单独计数）。
- feedback.client_id 不预建索引、NULL 不猜归属（本批未触碰）。
- 12h 离线默认 4h 不启用（本批未触碰）。
- 重名未知归属隔离保留，不自动认领/释放（本批只计数）。
- 不推送、不部署、不改生产库/主页/攻略站。

## 回滚

放弃增量 patch 即可；已部署场景下 env `LEGACY_OBSERVATION="0"`
或管理员消息关闭，计数清零、无数据迁移、无兼容问题。
