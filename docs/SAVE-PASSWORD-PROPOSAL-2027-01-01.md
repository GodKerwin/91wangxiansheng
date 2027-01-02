# 存档口令方案评估（未实施，待方案审核）

背景：v283 草稿含存档口令（清缓存后凭口令恢复 clientId 资产）。
本批只评估不实施：这是身份接管面，属重大调整，须先方案审核。

## 风险判断

- 口令等价于 clientId 本体：泄露 = 资产/身份全失，且与 identityKey
  绑定校验叠加后恢复路径必须同时轮换 identityKey，否则旧设备仍可
  冒领。分支实现（feature-branch）与 farm/aquarium 混杂，未按现
  候选 users/identity_keys 模型复核，不能直接摘入。
- 服务端只能存哈希（慢哈希在 DO 10ms CPU 免费档需实测预算），
  限速/锁定须服务端且不耗行写（内存限频重启清零的取舍要明示）。
- 恢复成功 = 换绑 clientId：presence/多 tab/钓鱼攒批/会员等
  clientId 键状态的在途一致性需专项测试。

## 建议方案（待审）

1. 口令自动生成高熵（≥80bit）默认，用户可改但强制强度下限；
   服务端存 SHA-256(salt+口令) + 独立 salt 列，查表走口令哈希索引
   唯一行，失败统一文案防枚举。
2. 恢复事务：验口令 → 轮换 identityKey → 下发 clientId+新 key →
   旧连接踢下线；全程审计计数（不记口令/clientId 明文日志）。
3. 限速：IP+口令哈希双维度内存限频 + 失败计数落库攒批，
   行写预算单独估算后定。
4. 验收：恢复后资产/榜单/资料一致、旧 key 失效、爆破锁定、
   改口令旧口令失效、清缓存全流程浏览器两尺寸。

结论：风险可控但不可低风险并入普通批次；请 GPT 按重大调整审
方案后再排期实施。

## 细化设计（2027-01-01 fix3 批，未实施，待审）

### 数据模型
- 新表 `save_keys (key_hash TEXT PRIMARY KEY, client_id TEXT NOT NULL, salt TEXT NOT NULL, created INTEGER, rotated INTEGER)` + 索引 `idx_save_keys_client(client_id)`；schema 版本 bump。key_hash = SHA-256(salt || 口令规范化串)；口令自动生成 16 字节随机 → Crockford Base32 分组展示（128bit），用户自改下限 12 字符且不得等于昵称/clientId。
- 一 clientId 至多一有效口令：改口令同事务删旧行插新行；恢复不换口令（可提示轮换），换绑只轮换 identityKey。

### 协议
- `save_key_create`（已 join 且 identityKey 校验通过）→ 仅回一次明文；`save_key_rotate` 同上；`save_key_recover {code}`（未 join 连接）→ 验哈希唯一行 → 事务轮换 identity_keys → 回 `{clientId, identityKey}` 并踢旧连接。失败统一 `code_invalid`，不区分不存在/错误。
- 明文不进日志/metrics/广播；服务端只存哈希，管理员报表只计数。

### 限速与额度（估算，实施前实测）
- 内存限频：每连接+每 IP 哈希桶，失败 5 次/15min 锁定该桶；DO 回收清零是已知取舍（攻击者需持续触发新实例，成本不对称有限），失败计数攒批落 `save_key_attempts` 每小时一行聚合，行写估算 <100/天。
- 恢复单次：索引点查 1 行读 + identity_keys 更新 1-2 行写；创建：1 行写+索引 1。SHA-256 在 DO 内同步计算，10ms CPU 档下单次微秒级（实施时实测）。

### 一致性与验收（实施批必测）
- 恢复后资产/榜单/资料/会员与恢复前一致；旧 identityKey 立即失效；旧连接被踢且钓鱼攒批不丢不重；改口令旧口令失效；爆破锁定与统一文案；重名/改名不影响恢复；浏览器两尺寸清缓存全流程；完整核心回归新增 save-key 套件登记入口。
- 回滚：关开关 `SAVE_KEY_ENABLED=0` 即停创建/恢复，已发口令行保留不清表；旧代码忽略新表。

结论不变：重大调整，方案审核通过后再排实施批，不与普通批次混发。
