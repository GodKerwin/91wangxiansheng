# CONTRIBUTING.md — 其他 AI / 协作者加入维护流程

本仓库由所有者（GodKerwin）+ AI 协作维护。任何接手 AI 动手前必读：`AGENTS.md`（规范红线）→ `REQUIREMENTS.md`（用户需求）→ `ROADMAP.md`（排期顺序）→ `qa/CHECKLIST.md`（发版清单）。

## 加入方式

1. 所有者在 GitHub 仓库 Settings → Collaborators 邀请协作者账号（或 AI 所用账号）；只读审查无需邀请，公开仓库可直接 clone/提 Issue。
2. Clone 后本地跑通：`npx -y wrangler@4 dev --local --port 8799 --persist-to /tmp/chat-qa-state`，打开 `http://127.0.0.1:8799/chat/`。
3. 先跑一遍基线测试确认环境无误：`python3 qa/protocol-check.py && python3 qa/theme-check.py && node qa/smoke.mjs`（新鲜 persist）。

## 分支与 PR

- **禁止直接推 `main`**（推 main 即自动部署生产）。所有改动走功能分支 `feat/<主题>` / `fix/<主题>`，提 PR 等所有者确认合并。
- 一个 PR 只做一件事；大功能先在 PR/Issue 里给方案（布局/UI/交互/额度评估），所有者选方向后再开发。
- PR 描述必须含：改动文件、影响面、同负载优化前后**实测**数据（估算单独标注）、实际执行的测试、失败与未测项、剩余风险、回滚步骤（格式见 `AGENTS.md` §7.3）。
- 合并前：全回归通过 + 桌面 1280/手机 390 截图验证改动点 + 导览/更新日志同步（大功能）+ `REQUIREMENTS.md`/`ROADMAP.md` 状态同步。
- 版本 bump 四处一致：服务端 `VERSION`、前端引用、`sw.js?v=`、SW cache 名；新表/新列必须 bump schema 版本（见 `AGENTS.md`）。

## 禁止事项

- ❌ 密钥入库：token/口令/密码只走 Worker secret 或环境变量；提交前自查 diff 有无密钥、个人数据、备份文件。
- ❌ 未经所有者确认部署生产、执行破坏性迁移、清空用户数据、升级付费套餐、永久关闭已有功能。
- ❌ 往生产聊天室发测试消息；测试只走本地 wrangler，测试数据删净。
- ❌ 改动主页/攻略站页面与路由（聊天室改动限定聊天室范围，见 `AGENTS.md` §0）。
- ❌ 无界扫描/N+1/未计量直写 SQL 进高频路径；新查询附 EXPLAIN 与实测行数。
- ❌ 瞎编命名（鱼/饵/竿用真实名称）、列表不按品质排序、低质/像素风美术、无 license 素材照搬。
- ❌ 把估算写成实测、没验过报完成、凭转述写数值（公告/官方数据直采原文）。

## 额度红线（摘要）

只用免费额度：行读 500 万/天、行写 10 万/天（北京 08:00 重置），超限账户级停服。正常目标行读 150 万/天、行写 3 万/天；新功能先做开发前评估（`AGENTS.md` §7.1 清单），日增行读 >5% 额度须所有者确认。细则 `docs/QUOTA-NORMS.md`。

## 沟通

- 需求/顺序以 `REQUIREMENTS.md` + `ROADMAP.md` 为准；所有者当次指令优先，落地后回写文档保持同步。
- 有疑问先汇报再动手；未确认项直接列明不上站。
- 给在线用户的公告放聊天室顶部公告栏，不发聊天消息；推送前经所有者确认。
