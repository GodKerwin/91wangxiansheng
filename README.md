# 91wangxiansheng

www.91wangjian.com 的静态主页。

- `index.html`：当前线上主页（打烊页 / 跳舞舞台页，二选一，见提交记录）
- 部署：推到 `main` 分支后，Cloudflare Worker `91wangjian` 自动部署（Workers Git 集成）
- 自定义域名：`91wangjian.com`、`www.91wangjian.com`

自动部署：已接通 Cloudflare Workers Git 集成，推 main 分支即自动部署（2026-12-11 验证）。
重连测试：2026-12-11 10:55 断开后重新接上 Git，验证 push 是否触发构建。
