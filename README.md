# 91wangxiansheng — 主页 + 王者万象棋攻略站 + 聊天室

同一 Cloudflare Worker 承载四个域名（`wrangler.toml` routes，`run_worker_first = true`）：

| 域名 | 内容 |
|---|---|
| `91wangjian.com` / `www.91wangjian.com` | 个人主页（哆啦A梦主题） |
| `wxq.91wangjian.com` | 《王者万象棋》攻略站 |
| `chat.91wangjian.com` | 聊天室（本仓库主要迭代对象） |

> ⚠️ **接手开发先读根目录 [`AGENTS.md`](AGENTS.md)**——聊天室长期开发规范（额度预算、数据库、缓存、测试验收、用户需求全同步）。需求与排期见 [`REQUIREMENTS.md`](REQUIREMENTS.md) / [`ROADMAP.md`](ROADMAP.md)，协作流程见 [`CONTRIBUTING.md`](CONTRIBUTING.md)。

## 聊天室架构

- **运行时**：Cloudflare Workers + 单 Durable Object 实例 `ChatRoom`（`idFromName("main")`）+ 内置 SQLite + WebSocket（Hibernation API）。聊天、积分、钓鱼、音乐、会员、擂台共享同一 DO 与同一份免费额度。
- **服务端**：`src/index.js`（入口/路由/业务）+ `src/core/`（`database.js` 计量数据访问层、`metrics.js` 额度统计、`settle.js` 结算事件、`backfill.js` 增量回填）。
- **前端**：`public/chat/index.html` 单文件；美术 `public/chat/art-data.js`（约 1.6MB，懒加载拆分待 P3）；钓鱼内容单一数据源 `content/fish-content.json`，经 `scripts/sync-fish-content.mjs` 同步到 `public/chat/fish-content.json`。
- **身份**：昵称进屋免登录；资料按昵称、资产按浏览器 `clientId`（localStorage）。存档口令恢复在功能分支，未上线。
- **功能**：文字/图片/视频/语音、表情回应、引用、@补全、在线列表、戳一戳、投票、签到积分、积分商城、一起听歌（OpenSubsonic 后端代理）、邀战擂台、9 套主题、机器人「哆啦A梦」（Workers AI）、礼物、会员（模拟扫码，不真扣费）、钓鱼（图鉴/六榜/挂机/季节/宝物）、管理员模式。
- **额度**：只用 Cloudflare 免费额度，超限停服不扣费。行读 500 万/天、行写 10 万/天是硬墙，详见 `AGENTS.md` §1 与 `docs/QUOTA-NORMS.md`。2026-12-29 曾因行读打满断连，复盘见 `docs/RETRO-2026-12-29-quota.md`。

## 本地开发

```bash
npx -y wrangler@4 dev --local --port 8799 --persist-to /tmp/chat-qa-state
# 打开 http://127.0.0.1:8799/chat/ （生产根路径 / 也须验证资源路径）
```

测试（每次发版必跑，详见 `qa/CHECKLIST.md`）：

```bash
python3 qa/protocol-check.py && python3 qa/theme-check.py
node qa/smoke.mjs        # 及 member/poll/fish/agg 等对应功能脚本，新鲜 persist
node scripts/sync-fish-content.mjs --check
```

改动必须浏览器验证对应位置：桌面 1280 + 手机 390 点击截图亲眼看（见 `AGENTS.md` §7）。

## 部署

- 推 `main` 分支 → Cloudflare Git 直连自动部署（`npx wrangler deploy`），约 1 分钟生效。**推送/部署前必须经仓库所有者确认**（见 `CONTRIBUTING.md`）。
- 密钥只走 Worker secret / 环境变量（如音乐 `MUSIC_TOKEN`），**禁止入库**；管理员口令、公告 token 同理。
- 版本同步：服务端 `VERSION`、前端引用、`sw.js?v=`、SW cache 名四处一致 bump。

## 文档索引

| 文件 | 内容 |
|---|---|
| `AGENTS.md` | 长期开发规范（必读） |
| `REQUIREMENTS.md` | 用户需求全同步（产品/体验/美术/顺序） |
| `ROADMAP.md` | 排期与状态 |
| `CONTRIBUTING.md` | 其他 AI/协作者加入维护流程 |
| `docs/QUOTA-NORMS.md` | Cloudflare 官方口径 + 额度红线 |
| `docs/QUOTA-AUDIT.md` / `docs/QUOTA-RESCAN-2026-12-30.md` | SQL 审计与复扫 |
| `docs/OPTIMIZATION-PLAN.md` | 优化排期 P0–P3 |
| `docs/FISHING-EXPANSION.md` / `docs/FISHING-PLAN.md` | 钓鱼扩展方案 |
| `docs/FARM-AQUARIUM-DESIGN.md` | 种田+鱼缸设计（功能分支） |
| `docs/research/` | 调研区：素材台账/调研项目/样图索引/待调研清单（接着调研入口） |
| `docs/ASSET-SOURCING.md` | 免费美术资源调研（完整报告） |
| `docs/IDLE-RESEARCH.md` | 挂机玩法调研（完整报告） |
| `docs/BACKUP.md` | 数据库备份/恢复（功能分支） |
| `qa/CHECKLIST.md` | 发版检查清单 |
