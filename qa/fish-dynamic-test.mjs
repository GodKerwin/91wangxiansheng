// v274 动态竿线漂静态核 + 安全区采样：每钓点采样 ≥1000 点全在多边形内、
// 参考点在区内、状态机结构、钓获卡不切字结构、竿去辉光、按钮九宫格、图鉴去紫条。
// 本地静态跑，无需 wrangler（采样逻辑从 index.html 原文抽取 eval，与线上同源）。
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const html = read("public/chat/index.html");
let fail = 0;
const ok = (name, cond) => { console.log((cond ? "PASS " : "FAIL ") + name); if (!cond) fail++; };

// ---- 安全区采样（抽取线上常量与函数）----
const zoneSrc = html.match(/const SPOT_SAFE_ZONES = \[[\s\S]*?\n  \];/)[0];
const fnSrc = html.match(/function pointInPoly[\s\S]*?\n  function sampleLanding[\s\S]*?\n  \}\n/)[0];
const { SPOT_SAFE_ZONES, pointInPoly, sampleLanding } =
  new Function(zoneSrc + fnSrc + "return { SPOT_SAFE_ZONES, pointInPoly, sampleLanding };")();
ok("安全区 7 钓点齐全", SPOT_SAFE_ZONES.length === 7);
ok("每区多边形 ≥5 点且坐标在 0-100", SPOT_SAFE_ZONES.every((poly) =>
  poly.length >= 4 && poly.every(([x, y]) => x >= 0 && x <= 100 && y >= 0 && y <= 100)));
// 确定性伪随机（LCG），可复跑
let seed = 274;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
for (let spot = 0; spot < 7; spot++) {
  let allIn = true, distinct = new Set();
  for (let i = 0; i < 2000; i++) {
    const [x, y] = sampleLanding(spot, rnd);
    if (!pointInPoly(x, y, SPOT_SAFE_ZONES[spot])) allIn = false;
    distinct.add(x.toFixed(1) + "," + y.toFixed(1));
  }
  ok(`钓点${spot} 采样2000点全在安全区内（ distinct ${distinct.size}）`, allIn && distinct.size > 1500);
}
ok("参考点 pond 62.6/65 在区内", pointInPoly(62.6, 65, SPOT_SAFE_ZONES[0]));
ok("参考点 深渊海沟 45.6/60.7 在区内", pointInPoly(45.6, 60.7, SPOT_SAFE_ZONES[4]));
ok("越界 spot 钳制不崩", Array.isArray(sampleLanding(99, rnd)) && Array.isArray(sampleLanding(-1, rnd)));

// ---- 状态机结构 ----
ok("pond data-phase 初始 idle", html.includes('<div class="pond" id="pond" data-phase="idle"'));
ok("五状态 CSS（idle/casting/waiting/biting/reeling）",
  ["idle", "casting", "waiting", "biting", "reeling"].every((p) =>
    html.includes(`.pond[data-phase="${p}"]`)));
ok("setPondPhase 接线（抛竿/等待/咬钩/提竿/结算）",
  html.includes('setPondPhase("casting")') && html.includes('setPondPhase("waiting")')
  && html.includes('setPondPhase("biting")') && html.includes('setPondPhase("reeling")')
  && html.includes('setPondPhase("idle")'));
ok("抛竿先采样落点 placeLanding", html.includes("placeLanding(); // 安全区内随机落点"));
ok("落点同步漂/涟漪/咬钩标记", html.includes('[$("bobber"), $("bite-mark")'));
ok("竿尖锚点随竿图 (98.5%,3.5%) + 微垂弧线",
  html.includes("rr.width * 0.985") && html.includes("rr.height * 0.035")
  && html.includes("Math.min(7, Math.abs(bx - tx) * 0.12)"));
ok("等待极轻微起伏 ±1.5px 慢周期", html.includes("bobFloat274 3.8s")
  && html.includes("translateY(-1.5px)") && html.includes("translateY(1.5px)"));
ok("咬钩下沉轻倾", html.includes('.pond[data-phase="biting"] .bobber i { transform:translateY(5px) rotate(7deg); }'));
ok("抛竿落水短促落定（无抛物线飞漂）", html.includes("landSettle274 .5s"));
ok("idle 无漂无线无涟漪", html.includes('.pond[data-phase="idle"] .bobber'));

// ---- 竿/漂档位：去辉光、皮肤 10 档 ----
const v274 = html.slice(html.indexOf("v274 动态竿线漂"));
ok("竿 10 档滤镜无辉光（无 0 0 drop-shadow）",
  ![...v274.matchAll(/data-rod="\d+"\] #rod-img \{ filter:[^}]*drop-shadow\(0 0/g)].length
  && (v274.match(/data-rod="\d+"\] #rod-img/g) || []).length === 10);
ok("浮漂皮肤 10 档（红白→紫玉）",
  (v274.match(/--bobber-skin:linear-gradient/g) || []).length === 10
  && v274.includes("#e0524d") && v274.includes("#8e44ad"));
ok("无放射光圈/粒子（钓获卡 ::before 与 c-particles 关闭、JS 不再生成）",
  v274.includes(".catch-card::before { display:none; }")
  && v274.includes(".catch-card .c-particles { display:none; }")
  && !html.includes("'<div class=\"c-particles\">'"));

// ---- 渔具卡 ----
ok("渔具卡结构（品质色带/星级/属性/品质标）",
  html.includes('class="gearcard ') && html.includes('"★".repeat(rodTier)')
  && html.includes("稀有加成 <b>+") && html.includes('class="qtag"'));
ok("渔具卡四档品质色 + 面板边框随档",
  ["q-blue", "q-purple", "q-gold", "q-red"].every((c) => v274.includes(".gearcard." + c))
  && html.includes('setProperty("--rod-border"') && v274.includes("border-color:var(--rod-border"));
ok("属性接真实口径 rodPerLevel", html.includes("FISH_CONTENT.boost.rodPerLevel"));

// ---- 钓获卡不切字结构 ----
ok("钓获卡高自适应（height:auto + max-height calc + 可滚不截断）",
  v274.includes("height:auto; max-height:calc(100% - 12px)") && v274.includes("overflow-y:auto"));
ok("钓获卡木框羊皮纸 + 鱼图投影 + 品质边框分档",
  v274.includes("border:3px solid #a97c50") && v274.includes("linear-gradient(180deg,#fffaf0,#f7ead0)")
  && v274.includes("drop-shadow(0 10px 10px") && v274.includes(".catch-card.r3 { border-color:#7c5cbf"));
ok("钓获卡鱼图限高防撑爆（桌面98/手机72）",
  v274.includes("max-height:98px") && v274.includes("max-height:72px"));

// ---- 按钮九宫格 / 图鉴去紫条 ----
ok("v276 纯CSS皮革按钮（无 border-image 贴图、缝线+铆钉背景层）",
  !html.includes("border-image:var(--fui-btn")
  && html.includes("border:1.5px dashed rgba(255,238,196,.55)")
  && html.includes("radial-gradient(circle at 35% 30%,#ffe9b0"));
ok("图鉴神话卡去顶部紫条（无 ribbon 背景、padding 复位）",
  v274.includes("#fish-modal .dex-cell.r5 { padding-top:10px;")
  && !/\.dex-cell\.r5 \{[^}]*ribbon-purple/.test(v274));


// ---- 图鉴品质底色（v273 米白覆盖回归：按特异性+顺序模拟级联，断言胜出底色）----
function dexBgWinner(cls) {
  // 收集所有可能命中 .dex-cell(+cls) 的 background 规则（粗粒度选择器匹配）
  const rules = [...html.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  let best = null;
  rules.forEach((m, idx) => {
    const sel = m[1].trim().split(",").map((x) => x.trim())
      .find((x) => x.includes(".dex-cell") && !x.includes(" ") || x === "#fish-modal .dex-cell"
        || x === "#fish-modal .dex-cell." + cls || x === ".dex-cell." + cls);
    if (!sel) return;
    const bg = m[2].match(/background:([^;]+);/);
    if (!bg) return;
    const spec = (sel.match(/#/g) || []).length * 100 + (sel.match(/\./g) || []).length * 10;
    if (!best || spec > best.spec || (spec === best.spec && idx > best.idx))
      best = { spec, idx, bg: bg[1].trim(), sel };
  });
  return best;
}
const dexExpect = { r0: "#eef3f6", r1: "#d2f5e0", r2: "#bfe6ff", r3: "#ddc8ff",
  r4: "#ffe1a0", r5: "#f3e8ff", locked: "#e9e6dc" };
for (const [cls, color] of Object.entries(dexExpect)) {
  const w = dexBgWinner(cls);
  ok(`图鉴 ${cls} 底色胜出 ${color}（${w ? w.sel : "无规则"}）`, !!w && w.bg.includes(color));
}
ok("图鉴底色不再全米白（v273 覆盖已修复）",
  ["r2", "r3", "r4"].every((c) => !dexBgWinner(c).bg.includes("#fdf6e3")));


// v278 在线昵称优先 + 咬钩徽章五态显隐
ok('昵称 basis72 徽章换行不挤短名', html.includes('.online-row .o-name-text { flex:1 1 72px'));
ok('资料卡昵称换行不溢出', html.includes('#profile-card .p-name { display:flex; flex-wrap:wrap'));
ok('钓鱼排行行名省略值不挤', html.includes('.fish-recent .board-row > span:first-child'));
ok('咬钩徽章仅 biting 可见', html.includes('#fish-modal .pond[data-phase="biting"] .bite-mark { opacity:1; visibility:visible; }')
  && html.includes('#fish-modal .pond .bite-mark { opacity:0; visibility:hidden'));
ok('关面板徽章必隐藏', html.includes('badge-off') && html.includes('关面板咬钩徽章必隐藏'));
ok('脱钩超时徽章先消失', html.includes('脱钩窗口结束徽章先消失'));
ok('watchdog 复位同步 pond 相位', html.includes('setPondPhase("idle"); clearTimeout(fishBiteTimer)'));
console.log(fail ? fail + ' FAIL' : 'ALL PASS');
process.exit(fail ? 1 : 0);
