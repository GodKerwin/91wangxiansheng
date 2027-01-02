// Same-DB roundtrip: candidate freeze -> v282 (0a73746) real fish_catchup
// with normal quota -> candidate redeem/replay. Runner swaps server code
// over one persist dir; phases seed/freeze/old/redeem.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
const url = new URL(process.env.CHAT_WS || "ws://127.0.0.1:8811/chat/ws");
assert.equal(url.hostname, "127.0.0.1");
const phase = process.env.PHASE, fixture = process.env.FIXTURE;
assert.ok(fixture && ["seed", "freeze", "old", "redeem"].includes(phase));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ws = new WebSocket(url), inbox = [];
ws.onmessage = e => inbox.push(JSON.parse(e.data));
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
async function call(o, type, timeout = 15000) {
  const mark = inbox.length; ws.send(JSON.stringify(o));
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const v = inbox.slice(mark).find(m => m.type === type); if (v) return v;
    const err = inbox.slice(mark).find(m => m.type === "error");
    if (err) throw new Error(JSON.stringify(err));
    await sleep(15);
  }
  throw new Error("timeout " + type);
}
let count = 0;
const eq = (n, a, b) => { assert.deepEqual(a, b, n); console.log("PASS", n, a); count++; };
const ok = (n, v) => { assert.ok(v, n); console.log("PASS", n, v); count++; };
try {
  const u = phase === "seed"
    ? { id: "qa-rollback-0", name: "回滚测试甲" }
    : JSON.parse(readFileSync(fixture));
  const you = await call({ type: "join", clientId: u.id, name: u.name, identityKey: u.key || "" }, "you");
  const claim = { type: "fish_catchup", since: 1 };
  if (phase === "seed") {
    u.key = inbox.find(m => m.type === "identity_key")?.key;
    await call({ type: "fish_auto_set", enabled: true }, "fish_auto_state");
    const w = await call({ type: "fish_cast", auto: true }, "fish_wait");
    await sleep(w.biteMs + 120);
    const r = await call({ type: "fish_reel", auto: true }, "fish_result");
    assert.ok(r.fish);
    await call({ type: "fish_gear", action: "set_spot", spot: 0 }, "fish_gear");
    u.total = r.total; u.points = r.points;
    writeFileSync(fixture, JSON.stringify(u), { mode: 0o600 });
    console.log("SEED_DONE total", u.total, "points", u.points);
  } else if (phase === "freeze") {
    const q = await call({ type: "admin_quota", simulate: 80, stepDownMs: 1000 }, "quota_state");
    eq("quota L3", q.quota.level, 3);
    const r = await call(claim, "fish_catchup_deferred");
    ok("frozen casts covers backdated 2h", r.casts >= 240 && r.casts <= 242);
    u.frozenCasts = r.casts; u.freezeAt = Date.now();
    const s = await call({ type: "shop_state" }, "shop_state");
    eq("freeze pays nothing", s.points, u.points);
    await call({ type: "admin_quota", simulate: null, stepDownMs: 1000 }, "quota_state");
    let level = 9;
    for (let i = 0; i < 6 && level >= 3; i++) {
      await sleep(1150);
      level = (await call({ type: "metrics" }, "metrics")).report.quota.level;
    }
    ok("quota back to normal before rollback", level < 3);
    writeFileSync(fixture, JSON.stringify(u), { mode: 0o600 });
    console.log("FREEZE_PASS", count, "casts", u.frozenCasts);
  } else if (phase === "old") {
    // v282 has no pending concept; its since=max(last_catchup,last_cast).
    // Frozen interval must already be consumed via the legacy cursor.
    const r = await call(claim, "fish_catchup_result");
    eq("v282 catchup does not re-grant frozen interval", r.casts, 0);
    const s = await call({ type: "shop_state" }, "shop_state");
    eq("v282 balance unchanged", s.points, u.points);
    u.oldCasts = r.casts;
    writeFileSync(fixture, JSON.stringify(u), { mode: 0o600 });
    console.log("OLD_PASS", count);
  } else {
    eq("pending survives roundtrip", you.fishAuto.pending, u.frozenCasts);
    eq("balance before redeem", you.points, u.points);
    const r = await call(claim, "fish_catchup_result");
    eq("redeem frozen casts once", r.casts, u.frozenCasts);
    eq("total after redeem", r.total, u.total + u.frozenCasts);
    const s = await call({ type: "shop_state" }, "shop_state");
    eq("points after redeem", s.points, u.points + r.pts);
    const replay = await call(claim, "fish_catchup_result");
    ok("replay is not a second frozen payout", replay.casts < u.frozenCasts);
    eq("replay total only grows by its own casts", replay.casts ? replay.total : r.total, r.total + replay.casts);
    console.log("REDEEM_PASS", count, "replayCasts", replay.casts);
  }
} finally { ws.close(); }
