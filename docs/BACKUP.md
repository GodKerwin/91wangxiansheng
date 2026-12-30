# 聊天室数据库备份与恢复

## 备份（每周一次，存本机）
- 脚本：`scripts/backup.mjs`，产物 `~/workspace/91wangxiansheng-chat-backups/YYYY-MM-DD.json`（权限 600），保留最近 8 份。
- 管理员 token 不进仓库：放环境变量 `CHAT_ADMIN_TOKEN`，或 `~/.config/chat-backup/token`（chmod 600）。
- 默认含图片 base64（完整备份，图片分页 10 条/页）；`--no-images` 只导图片元数据（体积小，但恢复后图片为空）。
- 导出走管理员接口分页（普通表 500 行/页、图片 10 行/页），每周一次，对免费额度影响可忽略（全表行数约数千级）。
- 备份文件含口令哈希与全部用户数据，视为私密文件，不要上传公开仓库/网盘公开链接。
- 外部 cron 每周调用示例（推送上线后再建）：
  `0 4 * * 1 cd ~/workspace/91wangxiansheng-chat && node scripts/backup.mjs >> ~/workspace/91wangxiansheng-chat-backups/backup.log 2>&1`

## 恢复
- 脚本：`scripts/restore.mjs --file <备份> --base http://127.0.0.1:8799 --wipe --yes`
- 默认拒绝非本地地址；恢复到生产必须显式 `--allow-remote` 并再次确认，`--wipe` 会先清空每张表。
- 服务端恢复接口需管理员 token + `confirm:"RESTORE"`，表名/列名走白名单校验。

## 存档口令
- 首次进房自动生成 4 组 4 位唯一口令，明文只回本人一次并存本机 localStorage；设置里可复制/修改（至少 8 位、全局唯一）。
- 服务端 `save_keys` 表只存哈希：`lookup_hash`（唯一索引定位）+ 随机盐 `salt` + `verify_hash`（加盐 SHA-256 校验），无明文。
- 换设备在设置里输入口令恢复原 clientId（积分/会员/钓鱼/农场/鱼缸资产随之恢复）；同 IP 连续错 5 次锁定 15 分钟。
