// Isolation: 8820 chat host, 8821 home host, 8822 wxq host (wrangler --host).
import assert from "node:assert/strict";
import http from "node:http";
let n = 0;
const ok = (label, cond, extra="") => { assert.ok(cond, label+" "+extra); n++; console.log("PASS", label, extra); };
async function get(port, path, host) {
  const r = await fetch(`http://127.0.0.1:${port}${path}`, { headers: host?{host}:{}, redirect:"manual" });
  return { status:r.status, loc:r.headers.get("location")||"", text:await r.text() };
}
function wsUpgrade(port, path, host, origin) {
  return new Promise((resolve) => {
    const req = http.request({ host:"127.0.0.1", port, path, headers:{
      host, connection:"Upgrade", upgrade:"websocket",
      "sec-websocket-key":"dGhlIHNhbXBsZSBub25jZQ==", "sec-websocket-version":"13",
      ...(origin?{origin}:{}) }});
    req.on("upgrade", (res, socket) => { socket.destroy(); resolve(res.statusCode); });
    req.on("response", (res) => { res.resume(); resolve(res.statusCode); });
    req.on("error", () => resolve(0));
    req.end(); setTimeout(()=>{req.destroy(); resolve(-1);}, 5000);
  });
}
// Edge instance B: production-like Host routing, no LOCAL_DEV.
let r = await get(8821, "/", "91wangjian.com");
ok("home static 200", r.status===200 && r.text.includes("哆啦A梦主页"), `status=${r.status}`);
r = await get(8822, "/", "wxq.91wangjian.com");
ok("wxq static 200", r.status===200 && r.text.includes("王者万象棋攻略"), `status=${r.status} len=${r.text.length}`);
r = await get(8821, "/chat/", "91wangjian.com");
ok("home /chat/ redirects to chat domain", r.status===302 && r.loc==="https://chat.91wangjian.com/", `${r.status} ${r.loc}`);
r = await get(8821, "/chat/ws", "91wangjian.com");
ok("home /chat/ws 404 no DO", r.status===404, `status=${r.status}`);
r = await get(8822, "/chat/", "wxq.91wangjian.com");
ok("wxq /chat/ redirects", r.status===302, `status=${r.status}`);
r = await get(8820, "/", "chat.91wangjian.com");
ok("chat domain serves chat page v283 refs", r.status===200 && r.text.includes("sw.js?v=283"), `status=${r.status}`);
r = await get(8820, "/sw.js", "chat.91wangjian.com");
ok("chat sw v119", r.status===200 && r.text.includes("chat-cache-v119"), `status=${r.status}`);
ok("home-host WS upgrade rejected 404", await wsUpgrade(8821,"/chat/ws","91wangjian.com")==404);
ok("wxq-host WS upgrade rejected 404", await wsUpgrade(8822,"/chat/ws","wxq.91wangjian.com")==404);
ok("chat-host WS upgrade 101", await wsUpgrade(8820,"/ws","chat.91wangjian.com","http://chat.91wangjian.com")==101);
ok("chat-host foreign Origin 403", await wsUpgrade(8820,"/ws","chat.91wangjian.com","http://evil.example")==403);
console.log("ISOLATION ALL PASS", n);
