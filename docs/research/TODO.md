# 待调研清单

> 接着调研从这里领。做完：勾掉 + 结论回填 `PROJECTS.md`/`ASSET-LEDGER.md` + 注明日期与核实方式。核实不了的写「未核实」，不要猜。
> 更新：2026-12-30。完整背景见 `../ASSET-SOURCING.md`、`../IDLE-RESEARCH.md`。

## A. 素材下载与核实（开发种田/鱼缸/鱼将前必做）

- [ ] 下载 The Great Farm（种田主力），核包内 LICENSE，确认 16 蔬菜×5 阶段与现有 12 作物映射、等距图与地块卡片 UI 适配方式；回填台账状态。
- [ ] CraftPix freebies 逐个下载候选（蔬果矢量、食物/货币/技能图标、水下物件、海滩背景），核 LICENSE；账号已注册（免费，勿绑卡勿买会员），下载后回填。
- [ ] Bloch《Ichthyologie》216 版：挑与现有/扩展鱼种对应的版画，核每张 PD 标注，评估与写实插画鱼混排效果（图鉴主体候选）。
- [ ] USDA 果品水彩 / Köhler 植物图版：挑种田收获/商店图，核 PD 标注。
- [ ] 歌川国芳三国浮世绘 + 北斋关羽（Met CC0）+ 清代版画武将：逐张核 PD（避开 British Museum NC-SA 版本），凑鱼将普通/SSR 异画候选集。
- [ ] Owen Jones 中国纹样 100 版：选卡背/框纹可平铺的版。
- [ ] QuietKit 卡框 / sg-game_37 `cards/`（CC0，portraits 禁用）/ game-icons.net（CC-BY 须署名，逐图标记作者）/ Cooked FX / SVG Repo（逐图剔 NC/GPL/Logo）/ 站酷免费商用字体：下载核 LICENSE，署名入口方案（养成页底部/关于弹窗）。
- [ ] xCookiekin Aquarium Pack 分辨率未核；Ukiyo Tide 样包弱风格件（缸体/底砂）实际可用性验证。
- [ ] 爱给 CC 区逐件筛（鱼矢量、蜀国人物 16 张）：逐件核协议+原创性，拆包嫌疑一律不用。

## B. 已确认缺口（免费无解，勿重复搜；有新渠道再开）

- 20–30 个同画风 Q 版三国武将免费成套：三轮渠道全查，不存在。路线：版画/水墨古籍卡，或 AI 高质量补齐。
- 拟人鱼武将成套：不存在，只能生成或版画路线；禁用咸鱼之王原版形象。
- 免费+非像素+写实鱼缸整包：不存在，靠拼凑+降饱和水雾。
- 农作物生长阶段第二套非像素免费：除 Great Farm 外无；USDA/Köhler 只有成熟图。
- 严格非 AI+免费+成套：只有 Great Farm、Kenney、CraftPix 矢量、PD 图版、QuietKit、game-icons、Cooked FX、站酷字体这一小圈。

## C. 项目/玩法待调研

- [ ] 咸鱼式鱼将养成：doupo-idle 处置未定（用户曾说「可以照搬」，助手意见：无许可证只能学设计蓝图、自研代码美术；**未获用户明确接受/否决，开发前先确认**）。数值骨架（升星曲线/爬塔卡关）可参考 yet-another-idle-rpg（MIT）战斗推进、vue-idle-xiuxian（MIT）升阶曲线；先用「深海层数挑战」轻量验证兴趣。
- [ ] 烹饪/小馆：开源空白（无挂机经营骨架，半自研）；菜谱表结构参考 increlements 合成表；排种田之后。
- [ ] 宠物伙伴：yoctopets（MIT，1738 行，2016 老项目依赖腐烂）骨架评估；美术与聊天流融合（冒泡/串门）方案。
- [ ] 鱼市价格模拟：idle-trading-post（MIT）价格波动模型适配；神话鱼交易出口，紧跟钓鱼扩展包。
- [ ] 远征派遣：last-waystation 确定性结算（种子可复算）思路，鱼缸/宠物上线后扩展。
- [ ] 钓鱼扩展包后续：渔业等级、周常/周榜、月赛季、成就+15、称号（P2）；全房事件、赠送、钓鱼擂台（P3）；节日限定鱼（P4）。见 `../FISHING-EXPANSION.md`。
- [ ] 钓鱼数值包 B 待用户决策（catchup 上限、加成封顶、稀有度积分下调等，影响现有玩家，未拍板勿实施）；30 天模拟见 `../SIM-30D-REPORT.md`（若已入仓）/功能分支。
- [ ] art-data.js 约 1.6MB 拆分懒加载（P3 结构优化）；图片 BLOB 外置（R2 免费档）评估。

## D. 排除清单（不要再推荐/使用）

- 付费素材（预算 ¥0）；Freepik/Magnific 免费（个人用途）、PNGTree 免费（口径含糊+索赔风险）、Vecteezy 免费正式版（禁转售游戏）、Rawpixel 非 PD 图。
- 国内平面站免费区：千图/包图/觅元素/摄图/菜鸟/第一 PPT/昵图/UI 中国/模之屋/bilibili 工房/站酷社区（免费≠商用授权）；iconfont 非开源标注；爱给具名拆包（三国无双等标 CC 也不取）。
- 像素包（风格冲突，只兜底参考）：Kenney Tiny Farm、Honeybrook、Pixel Aquatics（且免费版仅个人）、AQUARIUM 像素版、LPC Crops（CC-BY-SA+像素）。
- 无许可证仓库代码照搬：doupo-idle、Deepforge、tamagotchiClone、xianxia-idle-game、Idle-Alchemy 等（只能学设计）。
- GPL 代码抄入：shapez.io、Rising Dawns、Trimps、click 等（只能学设计）。
- 咸鱼之王原版名称/形象/美术；QQ 农场原图等版权不明美术。
- AI 低质素材包冒充现成专业素材（itch.io 2026 大量 AI 包看 AI Disclosure，降级标注）。
