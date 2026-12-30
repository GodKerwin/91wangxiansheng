# 素材来源台账

> 规则：预算 ¥0，只用免费可商用；下载前核页面许可证、下载后核包内 LICENSE 并回填本表；付费/无授权/禁再分发只记链接不入仓；CC-BY 必须署名并逐件记录作者。
> 状态口径：`未下载` / `已下载已核LICENSE` / `已入仓` / `已上线` / `仅参考` / `排除`。没核实写「未核实」，不要把页面宣传当 LICENSE 原文。
> 来源：`../ASSET-SOURCING.md` 两轮调研（2026-12-30）。价格/促销为核查时点。
> 更新：2026-12-30。**当前第三方素材基本均未下载**；CraftPix 免费账号已注册并验证 freebies 可下载（未绑卡、未买会员、未下载素材）。

## 自有素材（已入仓/本地）

| 名称 | 来源 | 授权 | 用途 | 状态 |
|---|---|---|---|---|
| 美术样图 5 张（草莓阶段/农场场景/作物表/鱼缸/锦鲤关羽卡） | 本项目 AI 生成（2026-12-30） | 自有 | 画风下限锚点，见 `SAMPLES.md` | 已入仓 `assets/`（压缩版）；原图本地 `art-src/` 未入仓（51MB） |
| 鱼图联系表（30 鱼居中修复后） | 本项目 | 自有 | 切图/居中验收标准 | 已入仓 `assets/fish-contact-fixed.webp.b64` |
| 种田/鱼缸桌面截图 | 本地实现截图 | 自有 | 功能分支效果记录 | 已入仓 `assets/farm-aquarium-desktop-*.webp.b64` |
| 种田/鱼缸美术 73 文件约 1.8MB（作物 48/土壤/背景/缸景/装饰） | 本项目 AI 高精细补齐（免费写实整包不存在） | 自有 | 功能分支 `public/chat/farm-art/`，懒加载 | 本地/功能分支，未上线；合并时随代码入仓 |
| 钓鱼 UI 套二/套一切图 10 张（塘景条/皮革按钮×3/金边按钮/青丝带/紫丝带/木质开关×2/宝箱，压缩后合计约 47KB，base64 入仓 63,939B） | 本项目 AI 生成概念图切图（2026-12-30，套二木框田园为主、套一金边仅高光；宝箱/金边/紫丝带经边缘连通去底+碎片清理） | 自有（对外披露口径：AI 生成插画） | v273 钓鱼面板/外出收获/钓获卡/图鉴神话，`public/chat/fish-ui-assets.js?v=273` 懒加载；源切图本地 `ui-preview/assets/` 未入仓；btn-green-gold 半幅、lantern/coin-pouch 未入仓 | 已入仓（v273 分支） |
| 钓点场景图重绘 7 张（pond/spot1-6 无竿无漂无线版，图 key 不变） | 本项目 AI 编辑（2026-12-30，用户定规：原图去竿/去漂/去线重绘，构图不变；竿线漂改前端动态生成，见 v274） | 自有（对外披露口径：AI 生成插画） | v274 动态竿线漂底图，`art-data.js`/`art-expansion.js` 同 key 替换 | 重绘另一路进行中，整合后随 v274 入仓；本分支代码先行（安全区按现构图估算） |
| 现有鱼图 30 种 240×180、钓竿图、钓点背景 | 本项目 AI 生成+切片归一 | 自有 | 已上线钓鱼 | 已上线（`art-data.js` 约 1.6MB，待拆分懒加载） |
| 钓鱼扩展包美术 22 图（20 鱼 240×180 透明 WebP + 冰川湖/火山温泉背景 1280×720，合计约 367KB） | 本项目 AI 生成（2026-12-30，绿幕 sprite sheet 抠图归一，源图 `art-src-expansion/raw/` 不部署） | 自有（对外披露口径：AI 生成插画） | v269 扩展包图鉴/新钓点，清单 `ART-EXPANSION.md` | 本地已嵌入 `public/chat/art-expansion/` + `art-expansion.js?v=269` 懒加载，未上线；合并时随代码入仓 |

## 种田

| 名称 | 链接 | 授权（页面口径，下载后核 LICENSE） | 用途 | 状态 |
|---|---|---|---|---|
| The Great Farm (ODDBLOT) | https://oddblotstudios.itch.io/free-the-great-farm-isometric | 免费可商用可修改；禁训练 AI、禁单独转售；未要求署名；明确 No AI | **主力**：16 蔬菜×5 阶段、果树、图标、道具 | 未下载 |
| Cozy Farm HD Isometric FREE | https://dotplays.itch.io/cozy-farm-hd-isometric-farming-tileset | 个人/商用免费；禁转售再分发/训练 AI；AI 工具绘制+手工清理 | 土地/建筑/栅栏（同等距） | 未下载；AI 来源扣分 |
| Cozy Farm Starter (E.S. Wave) | https://es-wave-group.itch.io/cozy-farm-starter-free | 免费商用（以包内 LICENSE 为准）；No AI | 扁平矢量耕地/栅栏/胡萝卜小麦 | 未下载 |
| Cozy Harvest 免费样包 | https://deltacorestudio.itch.io/cozy-harvest-farm-garden-builder | 样包可商用；禁转售再分发/训练 AI | 胡萝卜/番茄/南瓜全阶段+浇水特效 | 未下载 |
| Painted Farm 免费样包 | https://animalsanmore.itch.io/painted-farm-plots-crops | 商用署名可选；AI-assisted | 胡萝卜×5 阶段+干湿土 | 未下载 |
| Isometric Crops (OpenGameArt) | https://opengameart.org/node/107929 | CC-BY 4.0，**必须署名** | 9 作物+36 田地块（老素材） | 未下载，低优先 |
| CraftPix Free Medieval Field | https://craftpix.net/freebies/free-medieval-field-work-2d-tileset-for-platformer/ | CraftPix freebie 无限商用免署名，禁源文件再分发 | 农具农舍装饰（无生长阶段） | 未下载 |
| CraftPix 蔬果矢量图标 | https://craftpix.net/freebies/free-vegetables-vector-icon-pack-for-rpg/ | 同上 | 蔬 48+果 48 图标 256 | 未下载 |
| CraftPix 食物/货币/技能图标多系 | https://craftpix.net/freebies/free-different-food-icons-for-video-game/ | 同上 | 商店/货币/技能图标 512 | 未下载 |
| USDA 果品水彩 7584 幅 | https://commons.wikimedia.org/wiki/File:Pomological_Watercolor_POM00004279.jpg | 美国政府 PD（逐张核标注） | 收获/商店写实水彩图 | 未下载 |
| Köhler 植物图版 | https://commons.wikimedia.org/wiki/File:Brassica_nigra_-_K%C3%B6hler%E2%80%93s_Medizinal-Pflanzen-170.jpg | PD-old（逐张核） | 植物全株彩绘（无阶段） | 未下载 |
| Farming&Gardening 样包 48 | https://sownddddd.itch.io/gardening-game-icon-pack-48-free-game-ui-icons-grayscale | 商用免署名 | 48 图标彩+灰（锁定态现成） | 未下载 |
| Cozy Farm Watercolor 样包 30 | https://crazybom.itch.io/cozy-farm-assets/devlog/1840016/cozy-farm-2d-asset-pack-is-live-200-watercolor-style-assets-free-30-asset-starter-pack | 商用免署名（核 LICENSE）；来源存疑 | 水彩绘本 30 件 | 未下载，慎用 |
| Kenney Animal Remastered / Isometric Miniature Farm | https://kenney.nl/assets/animal-pack-remastered | CC0 | 农场动物/等距小件 | 未下载 |
| Unity Farm Game UI Starter | https://assetstore.unity.com/packages/package/318607 | Unity EULA $0 需账号 | 农场 UI 9-slice | 未下载 |
| Atuk Cozy Farming 100 图标 | https://mardlihabibi.itch.io/cozy-farming-collection | 商用须署名；**AI 辅助** | 100 图标 256 | 未下载，AI 扣分 |
| The Odd Orchard / Cozy Harvest 全包 / Honeybrook | 见 `../ASSET-SOURCING.md` | 付费 $4.99/$2.33/$0.75 | 参考 | 仅参考，不购买；Honeybrook 像素冲突 |

## 鱼缸 / 鱼图鉴

| 名称 | 链接 | 授权 | 用途 | 状态 |
|---|---|---|---|---|
| **Bloch《Ichthyologie》216 版** | https://commons.wikimedia.org/wiki/File:Ichthyologie;_ou,_Histoire_naturelle_des_poissons_(Plate_174)_(6918419986).jpg | PD（BHL 来源，逐张核；稳妥署名一行） | **鱼图鉴主体候选**：手绘上色科学插画 2283×1342 | 未下载 |
| CraftPix Free Underwater Objects | https://craftpix.net/freebies/free-underwater-world-2d-game-objects/ | freebie 可商用可改免署名，禁转售/再分发源文件 | 缸景装饰：宝箱珍珠岩石植物锚等 30 件 | 未下载 |
| CraftPix Free Beach Vector Tileset | https://craftpix.net/freebies/free-beach-vector-platformer-tileset/ | 同上 | 背景+岩石珊瑚海草 | 未下载 |
| Kenney Fish Pack | https://gamerankreport.com/assets/kenney-fish-pack | **CC0** | 水草珊瑚气泡贝壳海星 120 精灵 | 未下载 |
| Ukiyo Tide 免费样包 | https://copperfin.itch.io/ukiyo-tide-aquarium | 样包商业/免费游戏可用可改免署名，禁转售/训练 AI；全包 $6.99 仅参考 | 缸体玻璃/底砂等弱风格件 | 未下载；浮世绘风与写实鱼冲突 |
| Paper Tide FREE | https://tekkyyaya.itch.io/paper-tide-free | 个人/商业可用署名可选；AI 辅助披露 | 剪纸视差背景 | 未下载，低匹配 |
| xCookiekin Aquarium Pack | https://xcookiekin.itch.io/aquarium-fishplants-pack | 免费商用可改署名可选，禁转售再分发 | 植物岩石鱼 | 未下载，分辨率未核 |
| Rawpixel 浮世绘鱼 | https://www.rawpixel.com/board/426195/japanese-artists-free-cc0-public-domain-japanese-woodblock-prints | 仅标 PD/CC0 的图可用 | 锦鲤真鲷背景 | 未下载，逐图核 |
| Openclipart mystica 观赏鱼 | https://openclipart.org/share | CC0 全站 | 观赏鱼 SVG 侧面全身 | 未下载 |
| Atuk Cozy Fishing 100 图标 | https://mardlihabibi.itch.io/cozy-fishing-collection | 商用须署名；**AI 辅助** | 鱼/钓具图标 | 未下载，AI 扣分 |
| 2D Fish Sprites (Polyy.AI) | https://polyyai.itch.io/2d-fish-sprites-pack | CC0，来源存疑 | 25 鱼×30 角度 | 未下载，慎用 |
| 爱给 CC 鱼矢量图标 | https://www.aigei.com/icon/vector/fish_12/ | 逐件筛 CC0/CC BY | 鱼/水族馆图标 | 未下载，慎用 |
| Pixel Aquatics / Cloud Aquarium | 见 `../ASSET-SOURCING.md` | 免费版仅个人 / AI 生成付费 | — | 排除 |

## 鱼将养成（咸鱼之王式）

| 名称 | 链接 | 授权 | 用途 | 状态 |
|---|---|---|---|---|
| Wikimedia 清代《三国演义》肖像 | https://commons.wikimedia.org/wiki/File:ZhouYu.jpg （逐张） | 公有领域 PD（逐张核） | 普通武将版画，凑 20–30 | 未下载 |
| **歌川国芳《通俗三国志英雄上壹人》** | https://commons.wikimedia.org/wiki/Category:L%C3%BC_Bu | PD-Art（只选只标 PD，避 BM 的 NC-SA） | SSR 异画浮世绘约 1117×1600 | 未下载 |
| 北斋《关羽》立轴 | https://www.artheonmuseum.org/artwork/guan-yu-chinese-god-of-war-45813 | Met CC0 | 封面/关羽全身 | 未下载 |
| **Owen Jones 中国纹样 100 版** | https://commons.wikimedia.org/wiki/File:Owen_Jones_-_Examples_of_Chinese_Ornament_-_1867_-_plate_046.png | PD-Art | 卡背/框纹平铺 | 未下载 |
| Ancient Chinese Pack 1 | https://nessava.itch.io/ancient-chinese-character-pack-1 | CC0（OGA 版） | Q 版古风小人 8 角色（原型） | 未下载 |
| Ink Wash Portraits / Battle Units 样包 | https://gamecharworkshop.itch.io/ink-wash-portraits-three-kingdoms | 商用可改署名可选禁转售源图；全包付费仅参考 | 水墨半身像样包 3 张 | 未下载 |
| **QuietKit Deckbuilder UI Kit Free** | https://quietkit.itch.io/deckbuilder-ui-kit-free | 免费商用可改署名可选 | **卡框主力**：羊皮纸 3 档卡框 300×420 | 未下载 |
| sg-game_37 `cards/` | http://github.com:443/zongxiang070103-eng/sg-game_37 | `cards/` CC0；**portraits 禁用** | 60 武将深色鎏金卡框 | 未下载 |
| Deckbuilder Sampler (SwarmPulse) | https://swarmpulsestudio.itch.io/deckbuilder-card-game-ui-kit-free-sampler | Royalty-free 商用 | 4 稀有度卡框+卡背 | 未下载 |
| Kenney UI Pack | https://tmhsdigital.github.io/Free-Game-Dev-Assets/entry/kenney-ui-pack/ | CC0 | 按钮面板滑杆 430 | 未下载 |
| **game-icons.net** | https://tmhsdigital.github.io/Free-Game-Dev-Assets/entry/game-icons-net/ | **CC-BY 3.0 必须署名，逐图记作者** | 4000+ 技能/装备/状态 SVG | 未下载 |
| CraftPix Free 50 Skill Icons | https://craftpix.net/freebies/free-50-rpg-aeromancer-skill-icons/ | freebie 商用免署名 | 彩色技能图标 512 | 未下载 |
| **Cooked FX 40 Free** | https://the-cooked-works.itch.io/cooked-fx | 无限商用免署名 | level up/star/confetti/coin/glow 特效 | 未下载 |
| SVG Repo | https://www.svgrepo.com/page/licensing | 默认免署名可商用，逐图剔 NC/GPL/Logo | SVG 图标库 | 未下载，逐图核 |
| Flaticon 免费 | https://support.flaticon.com/s/article/Apps-and-games-FI?language=en_US | 可商用含游戏，须逐作者署名 | 彩色成套图标 PNG | 未下载 |
| 站酷免费商用字体 8 款 | https://www.zcool.com.cn/assets/7285916528359271437.html?project&imgid=4770 | 免费商用全社会 | 标题字（快乐体/黄油体/仓耳渔阳体等） | 未下载 |
| 爱给 CC 区蜀国人物 16 张 | https://www.aigei.com/cc-game/ | 逐件核协议+原创性 | 唯一免费三国人物线索 | 未下载，慎用 |
| Xianxia Ornate Cards 样包 | https://hoantdz.itch.io/xianxia-ornate-cards-uigui-live-card-maker | 商用；**AI 辅助** | 卡框/卡背样包 | 未下载，AI 扣分 |
| Ink Wash 344 肖像等付费包 | 见 `../ASSET-SOURCING.md` | 付费 | 参考 | 仅参考，不购买 |

## 排除（勿用，理由见 TODO.md D 节）

Freepik/Magnific 免费、PNGTree、Vecteezy 免费正式版、国内平面站免费区（千图/包图/觅元素/摄图/菜鸟/第一 PPT/昵图/UI 中国/模之屋/bilibili 工房/站酷社区）、iconfont 非开源标注、爱给具名拆包、OGA GPL/SA、像素包（风格冲突）、咸鱼之王原版形象、QQ 农场原图。

## 下载回填模板

新素材下载后在本表对应行更新状态，并补：下载日期 / 包内 LICENSE 文件名与关键条款 / 署名要求与署名文案 / 实际使用位置（文件路径）/ 是否入仓及体积。禁止再分发源文件的素材不入仓、只记链接。
