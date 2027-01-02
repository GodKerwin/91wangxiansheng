#!/usr/bin/env python3
"""Conservative literal request coverage; WS tests verify actual payload contracts."""
import pathlib,re,sys
root=pathlib.Path(__file__).resolve().parent.parent
html=(root/'public/chat/index.html').read_text()
src=(root/'src/index.js').read_text()
requests=set(re.findall(r'\bsend\(\s*\{\s*type:\s*["\']([^"\']+)["\']',html))
handlers=set(re.findall(r'msg\.type\s*===\s*["\']([^"\']+)["\']',src))
# Require a nontrivial number to prevent a regex/parser change returning green on empty input.
if re.search(r'if \(msg\.type !== "msg"\) return;',src): handlers.add("msg")
missing=requests-handlers
if missing or len(requests)<30:
    print("FAIL literal requests",sorted(missing),"count",len(requests));sys.exit(1)
print("PASS literal request dispatch",len(requests),"types; dynamic requests and response schemas covered by WS tests")
