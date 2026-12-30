# 全局复扫 + 官方规范落实核查（2026-12-30，生产 v265）

对象：生产包 `~/workspace/91wangxiansheng-chat-v265`（src 1882 行）；staging 差异见 §5。
官方规范为 2026-12-30 联网复核一手文档（链接 §2），非只用旧 QUOTA-NORMS.md。

## 1. 头号风险：schema 版本门可能跳过索引瘦身
v265 门控 `version>=20261231` 整段 return（src:39），写回同值。若生产 DB 已是 20261231，DROP 6 个 fish 索引/建 song_log 复合索引全部跳过，每竿明细写仍 8 而非 2。榜单已重开说明 agg 表已建（版本曾 <20261231），但**必须核生产 schema_meta + sqlite_master 索引清单**。本地已 bump 到 20270102 并删 14 个无用索引（未推送）。

## 2. 官方规范（链接+要点）→ 落实
| 规范 | 官方链接 | 原文要点 | 落实 |
|---|---|---|---|
| 免费额度/超限停服 | https://developers.cloudflare.com/durable-objects/platform/pricing | 行读500万/天、行写10万/天、请求10万/天、时长13000GB-s、00:00UTC重置；行读/写超限账户级 DO 无法启动，连不访问存储也失败 | 部分：监控已设，余量靠优化 |
| WS 计费 | 同上 | 建连1请求、出站免费、入站20:1、协议ping免费、autoResponse不计duration | 部分：typing节流4s；无autoResponse（无应用心跳，暂无需求） |
| setAlarm/删除计写 | 同上 | 每次setAlarm计1行写；DELETE计行写；KV方法走隐藏表计行 | 已落实：统一scheduleAlarm去重(src:296-304)；prune每小时 |
| 行读=扫描 | https://developers.cloudflare.com/d1/platform/pricing | 按扫过行数计不按返回；行大小/列数不影响；DDL混合读写；索引写多1行/索引 | 部分：高频已索引/LIMIT，无rowsRead埋点实测 |
| 索引最佳实践 | https://developers.cloudflare.com:2053/d1/build-with-d1/use-indexes/ | 只给最常查过滤列建；EXPLAIN看SCAN vs SEARCH；每请求重跑CREATE INDEX按行重复付费，迁移只跑一次；大账单多来自少数高频多扫查询 | 部分：29索引中15无用/冗余，本地已删14 |
| SQLite存储API | https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/?cf_page=sqlite-in-durable-objects%2F | cursor.rowsRead/rowsWritten最终值即计费；transactionSync回调须同步、抛错回滚；索引每行更新额外计行 | 部分：transactionSync仅3处；rowsRead零埋点 |
| Hibernation | https://developers.cloudflare.com/durable-objects/best-practices/websockets/ | 推荐Hibernation API；休眠不断连、不计duration、内存清零、constructor重跑须最小化；attachment恢复；协议ping自动pong不唤醒；小消息批量合并 | 已落实主体：acceptWebSocket+attachment+无定时器；constructor版本门1行 |
| Alarm | https://developers.cloudflare.com/durable-objects/api/alarms | 单DO一个alarm、setAlarm覆盖；至少一次、指数退避2s起最多6重试、handler须幂等；多事件存表由handler处理再重设 | 已落实：统一调度取较早者；内存去重态回收后会多set一次 |
| Rules of DO | https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/ | SQLite后端推荐；alarm只在有活时设、忌秒级唤醒；内存vs持久区分 | 部分：_fishBatch丢失窗口≤10min已注释 |
| DO Limits | https://developers.cloudflare.com/durable-objects/platform/limits | 单DO免费1GB/付费10GB、账户5GB免费；SQL语句≤100KB；单DO软限1000请求/秒；CPU默认30s | 已落实：存储远低于；IN占位presence无上限守卫(>100报错风险) |
| Workers Limits | https://developers.cloudflare.com/workers/platform/limits/ | 免费请求10万/天、CPU10ms、内存128MB、子请求50/请求、Cache API 50次/请求512MB | 部分：静态走assets；音乐代理子请求低频 |
| 静态_headers | https://developers.cloudflare.com/workers/static-assets/headers/?cf_page=zh-tw%2Ffull-stack-development-on-cloudflare-workers%2F | 默认max-age=0 must-revalidate+ETag；_headers覆盖、≤100规则/行≤2000字；指纹文件可immutable一年；Worker生成响应不适用_headers | 未落实→本地已加public/_headers（仅pond/shop-banner immutable，HTML/JSON不长缓存） |
| SQLite EQP | https://www2.sqlite.org/draft/matrix/eqp.html | EXPLAIN QUERY PLAN看SCAN/SEARCH/USING COVERING INDEX；格式供调试勿依赖 | 部分：未系统跑EXPLAIN，索引靠人工核查询 |
| SQLite ANALYZE | https://SQLite.ORG/lang_analyze.html | ANALYZE收集统计助规划器；推荐PRAGMA optimize定期跑、analysis_limit限范围 | 未落实：DO内无ANALYZE/optimize（注：ANALYZE本身扫表计行读，须低频/迁移时跑，不可每唤醒） |
| WAL | SQLite官方pragma文档 | WAL是文件型DB日志模式 | 不适用DO：DO SQLite由平台托管，无文件/WAL/synchronous可调，勿写PRAGMA journal_mode |

补充遗漏（旧12链接外）：Workers Limits、D1索引页新版、SQLite EQP/ANALYZE、spending limit（付费才有，免费靠自查）。

## 3. 规范落实表（项目红线）
已落实7：单表索引≤6（agg正好6）、alarm≥60s、批量≤10min、零JOIN、schema版本门、DO禁定时器、hibernation。
部分12：单查询/进屋≤500/开面板≤200（推算达标无实测）、transactionSync、setAlarm去重、合并update、攒批（明细未攒）、新表索引靠主键、IN≤90无守卫、LIMIT≤200部分无LIMIT、autoResponse、attachment recentTexts最坏~12KB。
未落实4：presence缓存TTL600s>120s红线（且新用户10min缺头像、2处失效遗漏）、_headers（本地已加）、art-data 1.6MB未拆仅懒加载、rowsRead埋点零。

## 4. 剩余大户（生产v265，217 exec调用点 vs 基线337，差主要是农场等11表不在生产）
每竿：fishers查2-3次+pointsRow查（攒批可免）；脱钩直写不进攒批有覆盖风险；catchup 480条逐条INSERT不在事务≈960写（索引未瘦身则3840）。
每消息：mute1+memberLevel1+rowid1读、messages写3（删索引后2）；react写3→1。
presence：members IN每次广播查≤N未缓存，13触发点，进屋2次。
music/battle：单例大JSON无缓存整行读写；music_ended/battle_finish全员上报各N读。
poll：双snapshot 5查、votes全扫2遍、无限流、history每投票消息2查N+1。
profile 9查（members/points双MAX可合一）；join同行两查+名字无条件UPDATE；addPoints预读绝对写；battle_list读15行大JSON取名字；images无保留期无限增长；fish_catches/battles/song_log无保留期。
场景：5人开面板挂机8h≈行读30-50万、行写1.5万（索引瘦身生效前提），距额度有余量；剩余读大户是fish_board每60秒整面板重拉。

## 5. staging差异（合并前必修）
staging 2598行/40表/331 exec，不是v265超集：prune回退NOT IN全扫、shop/checkin flush被删、set_spot未合并攒批——合并保留v265版勿整文件覆盖。农场/鱼缸大户：farmState/aquaState读也写每动作2-5写、farmBoard全量50-90读/动作、aquaBoard每动作全带+每竿aquaBuff查、推荐/馆墙全扫+N+1、备份OFFSET分页O(N²)行读、冗余索引、日志无保留期、aquaSettle覆盖对方name为空串。schema staging 20270101，本地v265已bump 20270102，合并须≥20270103或以更高为准。

## 6. 本地已修（未推送）
v265包：schema bump 20270102、删14无用索引（CREATE移除+DROP迁移）、buy_bait两UPDATE合并、新增public/_headers；CHECKLIST存储预警统一700MB。node --check过。未做浏览器/回归，推送前须全回归+截图+核生产索引清单。

## 7. 建议顺序
1. 先核生产schema_meta/索引清单（决定瘦身是否生效）→ 推本地索引瘦身包。
2. 单例缓存 music/battle/announcement + mute/memberLevel attachment（每消息读3→1、全员上报归零）。
3. poll内存计数+限流、presence members入缓存+TTL改120s+缺失补查、join/profile合一查。
4. fish_board共享缓存30-60s+collection拆分；rowsRead埋点采样。
5. images/fish_catches/battles/song_log保留期；art-data拆分。
6. 农场/鱼缸按§5修完再合并上线。
关闭建议：无新增需关功能；battle_list大JSON、feedback全量等低频保留。
