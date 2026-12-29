#!/usr/bin/env python3
"""主题/对比度静态审计：拦住三类已发生过的回归。
1. 未定义 CSS 变量（邀战卡背景透明）
2. 写死白底的卡片在深色主题下没有深底覆盖（导览白底浅字）
3. prefers-color-scheme 覆盖用户所选主题（系统深色污染浅色主题）
4. 弹窗默认不隐藏（误删样式后裸露在页面顶部）
用法: python3 qa/theme-check.py [path/to/index.html]
"""
import re
import sys

path = sys.argv[1] if len(sys.argv) > 1 else "public/chat/index.html"
html = open(path, encoding="utf-8").read()
style = re.search(r"<style>(.*?)</style>", html, re.S).group(1)
errors = []

# 1. 未定义变量
defined = set(re.findall(r"(--[\w-]+)\s*:", style))
used = set(re.findall(r"var\((--[\w-]+)", style))
for v in sorted(used - defined):
    errors.append(f"未定义 CSS 变量 {v}")

# 2. 系统深色覆盖
if "@media (prefers-color-scheme" in style:
    errors.append("存在 prefers-color-scheme 覆盖，会污染用户所选主题（跟随系统走 auto 主题）")

# 3. 写死白底的 id 选择器必须有 night 覆盖
white_ids = set()
for m in re.finditer(r"([^{}]+)\{([^}]*)\}", style):
    sel, body = m.group(1), m.group(2)
    if re.search(r"background\s*:\s*(#fff\b|#ffffff\b|white\b)", body):
        for idm in re.finditer(r"#([\w-]+)", sel):
            if "data-theme" not in sel:
                white_ids.add(idm.group(1))
for idname in sorted(white_ids - {"member-qr"}):  # 二维码必须白底
    if not re.search(r'data-theme="night"\]\s*#' + re.escape(idname) + r"\b", style):
        errors.append(f"#{idname} 写死白底但深夜黑主题无深底覆盖")

# 4. 弹窗默认隐藏
for name in ["theme-pop", "me-editor", "fb-modal", "member-modal", "help-modal",
             "invite-modal", "battle-history", "emoji-panel",
             "member-mask", "me-mask", "fb-mask", "profile-mask", "img-confirm-mask",
             "poll-modal", "board-modal", "fish-modal", "shop-modal", "apps-panel"]:
    rules = [m.group(2) for m in re.finditer(r"([^{}]+)\{([^}]*)\}", style) if re.search(r"#" + re.escape(name) + r"\b", m.group(1)) and "data-theme" not in m.group(1)]
    if not rules:
        errors.append(f"#{name} 无基础样式规则")
    elif not any("display:none" in r.replace(" ", "") or "opacity:0" in r.replace(" ", "")
                 for r in rules):
        errors.append(f"#{name} 默认不隐藏，会裸露在页面上")

# 5. CSS 括号平衡（误删整段样式的信号）
if style.count("{") != style.count("}"):
    errors.append(f"CSS 括号不平衡 {style.count('{')} vs {style.count('}')}")

if errors:
    print("THEME CHECK FAIL")
    for e in errors:
        print(" -", e)
    sys.exit(1)
print("theme OK")
