// v273 资料卡管理员操作按钮竖排修复静态核（本地静态跑，无需 wrangler）。
// 根因：#profile-card 宽 min(300px,86vw)、padding 20px，内宽 260px；
// 管理员区原与主操作行共用 .p-actions（flex 单行、button flex:1、无 nowrap），
// 5 钮每钮 (260-4*8)/5≈45.6px，文字区 ≈25.6px 装不下 2 个 14px 汉字，
// 「开通会员/撤销会员」逐字竖排，align-items:stretch 把五钮全拉成竖长胶囊。
import { readFileSync } from "node:fs";
const html = readFileSync(new URL("../public/chat/index.html", import.meta.url), "utf8");
let fail = 0;
const ok = (name, cond) => { console.log((cond ? "PASS " : "FAIL ") + name); if (!cond) fail++; };

// 结构：管理员区独立网格类，5 钮齐全且顺序不变（JS 按 id 绑定）
const aStart = html.indexOf('<div id="pc-admin"');
const admin = aStart >= 0 ? html.slice(aStart, html.indexOf("</div>\n</div>", aStart)) : "";
ok("管理员区存在", !!admin);
ok("管理员区用 pc-admin-actions 网格", admin.includes('class="p-actions pc-admin-actions"'));
const ids = [...admin.matchAll(/<button[^>]* id="(pc-[a-z-]+)"/g)].map((m) => m[1]);
ok("六钮 id/顺序（v280 加释放昵称）", JSON.stringify(ids) ===
  JSON.stringify(["pc-mute", "pc-unmute", "pc-kick", "pc-grant-member", "pc-revoke-member", "pc-release-name"]));
ok("踢出 danger 类且无内联样式", /id="pc-kick"/.test(html) &&
  /<button type="button" class="danger" id="pc-kick">踢出<\/button>/.test(html));

// CSS：网格 6 列、前三 span2、后二 span3、nowrap、正常高度、hover/active 反馈、踢出红
ok("6 列网格", html.includes("grid-template-columns: repeat(6, minmax(0, 1fr))"));
ok("六钮两行各三 span2（v280）",
  html.includes("#profile-card .pc-admin-actions button { grid-column: span 2; }") &&
  !html.includes("button:nth-child(n+4) { grid-column: span 3; }"));
ok("资料卡按钮 nowrap + min-height 40",
  /#profile-card \.p-actions button \{[^}]*white-space: nowrap;/.test(html) &&
  /#profile-card \.p-actions button \{[^}]*min-height: 40px;/.test(html));
ok("hover/active 反馈",
  html.includes("#profile-card .p-actions button:hover") &&
  html.includes("#profile-card .p-actions button:active { transform: scale(.96); }") &&
  html.includes("#profile-card .p-actions button.ghost:hover"));
ok("踢出红色 + hover 深红",
  html.includes("#profile-card .pc-admin-actions button.danger { background: #d33;") &&
  html.includes("#profile-card .pc-admin-actions button.danger:hover { background: #b91c1c;"));

// 同类排查固化：主操作行（加「改签名」变 4 钮）可换行、basis 收窄；
// 礼物选择/me-actions/admin-bar/在线管理员钮 nowrap 防收缩竖排
ok("主操作行 flex-wrap + basis 56",
  html.includes("#profile-card .p-actions { display: flex; flex-wrap: wrap;") &&
  /#profile-card \.p-actions button \{\s*\n\s*flex: 1 1 56px;/.test(html));
ok("gift-picker/me-actions/admin-bar/o-admin nowrap",
  /#gift-picker button \{[^}]*white-space:nowrap; flex:none;/.test(html) &&
  html.includes(".me-actions button, .me-edit-avatar button { white-space:nowrap; flex:none; }") &&
  /#admin-bar button \{[^}]*white-space: nowrap; flex: none;/.test(html) &&
  /\.online-row \.o-admin button \{[^}]*white-space: nowrap; flex: none;/.test(html));

// 宽度数学：桌面 1280 卡宽 300（内宽 260）；手机 390 卡宽 94vw=366.6（内宽 326.6，
// ≤820px 媒体查询 width:94vw !important）。gap 8、按钮横向 padding 6+6、字号 14。
for (const [label, inner] of [["桌面1280", 260], ["手机390", 326.6]]) {
  const col = (inner - 5 * 8) / 6;
  const row1 = 2 * col + 8;          // 禁言/解禁/踢出（2 字）
  const row2 = 2 * col + 8;          // 开通会员/撤销会员/释放昵称（4 字）
  ok(`${label} 管理员行1钮宽 ${row1.toFixed(1)}px 文字区 ${(row1 - 12).toFixed(1)} ≥ 2字28`,
    row1 - 12 >= 28 && 3 * row1 + 2 * 8 <= inner + 0.01);
  ok(`${label} 管理员行2钮宽 ${row2.toFixed(1)}px 文字区 ${(row2 - 12).toFixed(1)} ≥ 4字56`,
    row2 - 12 >= 56 && 3 * row2 + 2 * 8 <= inner + 0.01);
  // 主操作行 4 钮（戳一戳/@ 他/送礼物/改签名，最长 3 字）
  const main4 = (inner - 3 * 8) / 4;
  ok(`${label} 主操作4钮每钮 ${main4.toFixed(1)}px 文字区 ${(main4 - 12).toFixed(1)} ≥ 3字42`,
    main4 - 12 >= 42);
  ok(`${label} 卡宽不溢出视口`, inner + 40 <= (label === "桌面1280" ? 1280 : 390));
}

// v279 头像正圆防拉伸：p-head flex:1 只给文字区，头像固定52正圆
ok("p-head flex:1 排除头像", html.includes("#profile-card .p-head > div:not(.p-avatar) { min-width:0; flex:1; }") && !html.includes("#profile-card .p-head > div { min-width:0; flex:1; }"));
ok("资料卡头像52正圆", html.includes("#profile-card .p-avatar { width:52px; height:52px; flex:none; aspect-ratio:1;"));
ok("全站头像 flex:none aspect-ratio", html.includes(".avatar, .o-avatar, .p-avatar, #me-avatar, #me-edit-preview { flex:none; aspect-ratio:1; }"));
console.log(fail ? `\n${fail} FAIL` : "\nALL PASS");
process.exit(fail ? 1 : 0);
