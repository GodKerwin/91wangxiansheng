// v273/v276 钓鱼 UI 静态核：版本四处同步、素材体积/懒加载、chips 三态、播报条靠右、
// 钓获卡分档、套一高光限定三处、木框素材不出钓鱼面板。本地静态跑，无需 wrangler。
import { readFileSync, statSync } from "node:fs";
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const html = read("public/chat/index.html");
const src = read("src/index.js");
const sw = read("public/chat/sw.js");
const headers = read("public/_headers");
let fail = 0;
const ok = (name, cond) => { console.log((cond ? "PASS " : "FAIL ") + name); if (!cond) fail++; };

ok("VERSION v282", src.includes('const VERSION = "2026-12-31.282";'));
ok("前端引用 ?v=282 x5", (html.match(/\?v=282/g) || []).length === 5);
ok("无残留 ?v=273", !html.includes("?v=273"));
ok("SW cache v118", sw.includes('"chat-cache-v118"'));
const assetsBytes = statSync(new URL("../public/chat/fish-ui-assets.js", import.meta.url)).size;
ok("fish-ui-assets.js ≤70KB（实测 " + assetsBytes + "B）", assetsBytes <= 70 * 1024);
ok("素材懒加载（loadFishUi + 面板点击触发）",
  html.includes("function loadFishUi()") && html.includes('sc.src = "/chat/fish-ui-assets.js?v=282"')
  && html.includes('$("rail-fish").addEventListener("click", loadFishUi)'));
ok("素材长缓存头", headers.includes("/chat/fish-ui-assets.js"));
ok("chips 三态 CSS（v276 纯CSS皮革选中/已购浅绿/未选米白金边，无贴图）",
  html.includes("#fish-modal .gear-chip.on") && html.includes("linear-gradient(180deg,#1b8a7d,#0f6b5e 55%,#0b574c)")
  && html.includes("#fish-modal .gear-chip.owned") && html.includes("linear-gradient(180deg,#e9f5ec,#d8edde)")
  && html.includes("linear-gradient(180deg,#fffdf4,#f7ecd2)")
  && !html.includes("--fui-btn"));
ok("chips owned 类下发（鱼饵/竿型）", html.includes('ownedB ? " owned"') && html.includes('has ? " owned"'));
ok("标签网格对齐（gear-row 64px+1fr + gear-chips 包裹）",
  html.includes("grid-template-columns:64px 1fr") && html.includes('class="gear-chips"'));
ok("挂机开关两态切图 + 文字同步",
  html.includes("var(--fui-switch-on") && html.includes("var(--fui-switch-off")
  && html.includes(':has(#fish-auto.on) #fish-auto-state'));
ok("播报条列表靠右（tk-x 不共用 margin）",
  html.includes('x.className="tk-x"') && html.includes("#fish-modal #fish-ticker .tk-x { margin-left:0;"));
ok("钓获卡防溢出（min 百分比 + 自适应高）",
  html.includes("width:min(252px,80%)") && html.includes("height:auto; max-height:calc(100% - 12px)"));
ok("钓获卡分档（无放射光/粒子、品质边框、传说神话金边带）",
  html.includes(".catch-card::before { display:none; }") && html.includes("c-band")
  && html.includes("m.rarity >= 4"));
ok("外出收获丝带 + 本段最佳金边",
  html.includes('class="cu-ribbon"') && html.includes("var(--fui-ribbon-teal")
  && html.includes(".catchup-popup .catchup-best") && html.includes("border:3px solid #c9a227"));
ok("图鉴神话卡去顶部紫条（金边浅紫底、无 ribbon 背景）",
  html.includes("#fish-modal .dex-cell.r5 { padding-top:10px;"));
ok("木框/皮革变量不出钓鱼面板（CSS 变量引用均在 #fish-modal/.catchup-popup 作用域）",
  [...html.matchAll(/([^{}]+)\{[^}]*var\(--fui-/g)].every((m) =>
    m[1].includes("#fish-modal") || m[1].includes(".catchup-popup")));
ok("鱼竿融入（羽化 mask + 接触阴影）",
  html.includes("mask-image:radial-gradient") && html.includes("#fish-modal .pond::before"));

ok("播报条固定布局（文字 flex:1 单行截断/列表 flex:none 贴右）",
  html.includes("#fish-modal #fish-ticker .tk-item { flex:1 1 auto; min-width:0; white-space:nowrap;")
  && html.includes("text-overflow:ellipsis; }")
  && html.includes("#fish-modal #fish-ticker .tk-more { margin-left:auto;")
  && html.includes("flex:none; white-space:nowrap; }")
  && html.includes("tk.append(lab, it, more, x)"));
ok("在线钓鱼中文字标签（胶囊/主题色/昵称优先徽章换行）",
  html.includes('fs.textContent = "🎣 钓鱼中"')
  && html.includes(".online-row .o-fishing { flex:none; white-space:nowrap;")
  && html.includes(".online-row .o-name-text { flex:1 1 72px; min-width:0; }"));
// ---- v276 纯CSS皮革按钮 + 咬钩小徽章 + 身份找回 ----
ok("v276 页签木托盘分段（托盘渐变+选中整段深青皮革+铆钉背景层）",
  html.includes("#fish-modal .fs-tabs { display:flex; gap:6px; background:linear-gradient(180deg,#e6cf9e,#d9ba7c);")
  && html.includes("radial-gradient(circle at 35% 30%,#ffe9b0,#c9962e 55%,#7a5510)"));
ok("v276 宽按钮四态（抛竿深青/等待冷却棕/reel红）",
  html.includes("#fish-modal #fish-cast.fish-cast-btn:disabled, #fish-modal #fish-cast.waiting")
  && html.includes("linear-gradient(180deg,#a9743f,#8a5a2b 55%,#71481f)")
  && html.includes("#fish-modal #fish-cast.reel") && html.includes("linear-gradient(180deg,#e2543e,#c93a26 55%,#a82c1a)")
  && html.includes('btn.classList.add("waiting")'));
ok("v276 缝线虚线 + hover/active 反馈",
  html.includes("border:1.5px dashed rgba(255,238,196,.55)")
  && html.includes("#fish-modal .fish-cast-btn:hover:not(:disabled) { filter:brightness(1.07); }")
  && html.includes("#fish-modal .gear-chip:active"));
ok("v276 无按钮贴图 border-image 残留", !html.includes("border-image:var(--fui-btn"));
ok("v276 咬钩A版小徽章（橙胶囊+白圆感叹号+咬钩了）",
  html.includes('<span class="bang">!</span>咬钩了')
  && html.includes("#fish-modal .pond .bite-mark .bang")
  && html.includes("biteBadgePop276"));
ok("v276 身份找回码（查看复制/导入迁移/失败引导）",
  html.includes('id="me-recovery-code"') && html.includes('id="me-recovery-apply"')
  && html.includes('localStorage.setItem("chat-identity-key", m[2])')
  && html.includes('m.text.startsWith("身份验证失败")'));
ok("v276 服务端未authed重绑 + authed锁定（schema 20270108）",
  src.includes("20270108") && src.includes("identityRebind") && src.includes("bound.authed"));
console.log(fail ? fail + " FAIL" : "ALL PASS");
process.exit(fail ? 1 : 0);
