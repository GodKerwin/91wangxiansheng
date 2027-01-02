# 聊天室核心功能回归入口

每次改版必跑：`bash qa/run-core-regression.sh`，默认全套核心功能，不需要生产凭据。不执行部署。环境需要 Node 22.5+（建议 Node 24）、Python 3.11+、bash、curl、timeout、setsid、wrangler 4.177.0（npx 安装；已有缓存可设 WRANGLER_OFFLINE=1）。`--unit` 仅用于快速迭代，非发版结果。不要使用真实生产 token、账户、persist 或真实用户数据。

专用 qa/wrangler.local.toml 无生产路由、AI 或远程绑定，local-config-check.py 校验运行时/migration 与项目配置一致；QA 机器人调用缺失绑定走现有 catch 降级，不调用真实模型。每个普通 WS 套件独立临时 SQLite，服务只绑定 127.0.0.1:8799，离线聚合/待领取使用 8810、在线耐久批次使用 8811、存量身份/社交夹具使用 8812；相应脚本自己启动并重启真实 local workerd。占用端口时拒绝启动。每个套件有超时，任一失败总退出码非零；每个套件都记录结果，不因前一个断言失败而隐去后续。建议保存 stdout/stderr（`set -o pipefail; bash qa/run-core-regression.sh 2>&1 | tee /tmp/chat-core-regression.log`）。

| 模块 | 测试文件/场景 |
|---|---|
| 用户身份 | identity-directory-test：索引、两向缓存、改名、重名、UID冲突、淘汰、冷启；identity-test：真实绑定、昵称冲突、资料/找回码、管理 |
| 聊天 | smoke：双人消息、身份、撤回权限、改名跨标签与挂机状态、签到幂等；v267：重连与历史；social-core-test：表情反应、音乐队列/权限/切歌投票幂等及公开快照身份隐私、擂台邀战/回放/战绩（仅本地元数据，不播放音乐） |
| 投票签到积分会员 | poll-test / member-test / identity-test；仅本地模拟支付 |
| 安全 | security-test：未join、绑定、媒体、令牌、离线补钓反例。生产域隔离是额外发布门禁，需完整主页源码快照和独立非LOCAL_DEV实例 |
| 钓鱼 | fish-test/fish-count-sync-test/fish-auto-ws-test；fish-auto-test/fish-detail-test/fish-aggregate-test/fish-online-batch-test；内容配置、图鉴、面板、播报静态/模型 |
| 额度与恢复 | quota-event-test/v268-test；离线合成时间夹具实际五人聚合，单人待领取冻结/领取重启，在线凭证重启与实际 alarm；非压力/生产计费 |
| 静态 | protocol-check.py 是**字面请求 dispatch 抽查**，不是完整协议 schema；响应字段、动态请求由 WS 断言覆盖；theme-check、内容同步、服务端语法 |

另有专项：recent-cache-test 需确定性史诗种子/重启夹具；identity-test 的 IDENTITY_SEED=1 已集成到 run-identity-local.sh（独立库重启、同名身份积分与会员隔离、旧表情兼容、新表物理键及反馈归属落库）；播报神话概率专项、桌面/手机浏览器截图、完整主站隔离、音乐外部真实服务以及大规模性能测试依发布清单执行。不能将未运行专项标记通过。种田/鱼缸上线前必须追加新的测试套件并加入入口。新增功能测试要覆盖成功、失败、重放、身份隔离、持久恢复、额度保护（相关项）；新增/更新协议需同步静态和真实 WS 测试。
