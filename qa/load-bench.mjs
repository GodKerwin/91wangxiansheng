// Local load bench (GPT fix3 #3): N clients, phased metering with
// verified join / auto-on ack / real successful reels across at least
// one online-batch settlement cycle (12 reels = maxReels flush, or the
// 5min window), settlement receipt checked per client. Any missing
// ack/cast/metric FAILS the bench (assert), never silently passes.
// Usage: LOAD_N=10|50 node qa/load-bench.mjs (server 127.0.0.1:8799,
// QA_METRICS=1, fresh persist). LOAD_CASTS must be >=12 so the batch
// flushes inside the reel handler before the settlement receipt.
// 1h figures are linear extrapolation from measured per-cast cost,
// labeled estimate — not a 1h run.
import assert from "node:assert/strict";
const N = Number(process.env.LOAD_N || 10);
const CASTS = Number(process.env.LOAD_CASTS || 12);
assert.ok([10, 50].includes(N) || process.env.LOAD_ANY_N === "1", "LOAD_N 10|50");
assert.ok(CASTS >= 12, "LOAD_CASTS >=12 to cross one batch cycle");
const base = "http://127.0.0.1:8799";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function metrics() {
  const r = await fetch(base + "/chat/metrics", { method: "POST",
    headers: { "content-type": "application/json" }, body: "{}" });
  assert.equal(r.status, 200, "metrics endpoint");
  const m = await r.json();
  assert.ok(m.quota && Number.isFinite(m.quota.rowsRead) &&
    Number.isFinite(m.quota.rowsWritten), "quota metrics present");
  // quota counters are persisted; instance sqlCount resets on DO
  // recycle (observed negative delta) so it is not reported.
  return { rowsRead: m.quota.rowsRead, rowsWritten: m.quota.rowsWritten };
}
const delta = (a, b) => ({ rowsRead: b.rowsRead - a.rowsRead,
  rowsWritten: b.rowsWritten - a.rowsWritten });


// Minimal WS client so each bench client can present a distinct
// CF-Connecting-IP (production: set/overwritten by Cloudflare edge,
// not client-forgeable; local direct connection honors the header).
// Without this, 50 same-IP clients hit the per-IP rate bucket
// (limit*3/min) at client 37 — real behavior, wrong bench topology.
import net from "node:net";
import crypto from "node:crypto";
class MiniWS {
  constructor(ip) { this.ip = ip; this.buf = Buffer.alloc(0); this.frag = []; }
  connect() {
    return new Promise((res, rej) => {
      const key = crypto.randomBytes(16).toString("base64");
      this.sock = net.connect(8799, "127.0.0.1", () => {
        this.sock.write("GET /chat/ws HTTP/1.1\r\nHost: 127.0.0.1:8799\r\n" +
          "Upgrade: websocket\r\nConnection: Upgrade\r\n" +
          `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n` +
          `CF-Connecting-IP: ${this.ip}\r\n\r\n`);
      });
      let hs = Buffer.alloc(0), done = false;
      this.sock.on("data", (d) => {
        if (!done) {
          hs = Buffer.concat([hs, d]);
          const idx = hs.indexOf("\r\n\r\n");
          if (idx < 0) return;
          if (!hs.slice(0, idx).includes("101")) return rej(Error("ws handshake " + hs.slice(0, 80)));
          done = true; res();
          d = hs.slice(idx + 4);
          if (!d.length) return;
        }
        this.buf = Buffer.concat([this.buf, d]);
        this.drain();
      });
      this.sock.on("error", rej);
    });
  }
  drain() {
    for (;;) {
      if (this.buf.length < 2) return;
      const b0 = this.buf[0], b1 = this.buf[1];
      const fin = b0 & 0x80, op = b0 & 0x0f;
      let len = b1 & 0x7f, off = 2;
      if (len === 126) { if (this.buf.length < 4) return; len = this.buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (this.buf.length < 10) return; len = Number(this.buf.readBigUInt64BE(2)); off = 10; }
      if (this.buf.length < off + len) return;
      const payload = this.buf.slice(off, off + len);
      this.buf = this.buf.slice(off + len);
      if (op === 9) { this.frame(0x8a, payload); continue; }
      if (op === 8) continue;
      this.frag.push(payload);
      if (fin) {
        const text = Buffer.concat(this.frag).toString("utf8");
        this.frag = [];
        this.onmessage?.({ data: text });
      }
    }
  }
  frame(op, payload) {
    const mask = crypto.randomBytes(4);
    const len = payload.length;
    let head;
    if (len < 126) head = Buffer.from([op, 0x80 | len]);
    else if (len < 65536) { head = Buffer.alloc(4); head[0] = op; head[1] = 0x80 | 126; head.writeUInt16BE(len, 2); }
    else { head = Buffer.alloc(10); head[0] = op; head[1] = 0x80 | 127; head.writeBigUInt64BE(BigInt(len), 2); }
    const masked = Buffer.from(payload.map((b, i) => b ^ mask[i % 4]));
    this.sock.write(Buffer.concat([head, mask, masked]));
  }
  send(text) { this.frame(0x81, Buffer.from(text)); }
  close() { try { this.frame(0x88, Buffer.alloc(0)); this.sock.end(); } catch {} }
}

const runId = Date.now().toString(36);
const clients = [];
async function join(i) {
  const ws = new MiniWS(`10.0.${Math.floor(i / 250)}.${i % 250 + 1}`);
  const inbox = [];
  ws.onmessage = (e) => inbox.push(JSON.parse(e.data));
  await ws.connect();
  const wait = async (from, pred, label, ms = 60000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const m = inbox.slice(from).find(pred);
      if (m) return m;
      await sleep(20);
    }
    throw Error(`client ${i} timeout: ${label}; last=${JSON.stringify(inbox.slice(-3))}`);
  };
  const call = async (o, type, label = type) => {
    const from = inbox.length;
    ws.send(JSON.stringify(o));
    return wait(from, (m) => m.type === type, label);
  };
  const you = await call({ type: "join", clientId: `load-${runId}-${i}`,
    name: "负载" + i }, "you", "join ack");
  assert.ok(you.myUid, `client ${i} join uid`);
  return { ws, inbox, call, i, casts: 0, gain: 0, pts: 0, escapes: 0 };
}

const t0 = Date.now();
const m0 = await metrics();
for (let i = 0; i < N; i++) clients.push(await join(i));
await sleep(500);
const mJoin = await metrics();
for (const c of clients) {
  const ack = await c.call({ type: "fish_auto_set", enabled: true },
    "fish_auto_state", "auto-on ack");
  assert.equal(ack.enabled, true, `client ${c.i} auto enabled`);
  assert.ok(ack.enabledAt > 0, `client ${c.i} auto enabledAt`);
}
const mAuto = await metrics();

// Real casts in parallel; 30s server cooldown paces each client.
// Escaped reels retry after their 10s cooldown and do not count.
async function fish(c) {
  while (c.casts < CASTS) {
    const w = await c.call({ type: "fish_cast", auto: true }, "fish_wait", "cast wait")
      .catch(async (e) => {
        // cooldown reply instead of fish_wait: wait it out once
        const cd = c.inbox.filter((m) => m.type === "fish_result" && m.cooldown && !m.fish).pop();
        if (!cd) throw e;
        await sleep(cd.cooldown * 1000 + 300);
        return c.call({ type: "fish_cast", auto: true }, "fish_wait", "cast wait retry");
      });
    assert.ok(w.biteMs > 0, `client ${c.i} biteMs`);
    await sleep(w.biteMs + 120);
    const r = await c.call({ type: "fish_reel", auto: true }, "fish_result", "reel result");
    if (r.escaped) { c.escapes++; await sleep(10300); continue; }
    assert.ok(r.fish && r.total > 0, `client ${c.i} reel success receipt`);
    c.casts++; c.gain += r.gain || 1; c.pts += r.pts || 0;
    if (c.casts < CASTS && r.cooldown > 0) await sleep(r.cooldown * 1000 + 300);
  }
}
await Promise.all(clients.map(fish));
const mCasts = await metrics();
// Settlement receipt: shop_state flushes any pending batch first; points
// and gear total must equal the sum of reel receipts exactly.
for (const c of clients) {
  const shop = await c.call({ type: "shop_state" }, "shop_state", "settlement receipt");
  assert.equal(shop.points, c.pts, `client ${c.i} settled points == reel pts sum`);
  const gear = await c.call({ type: "fish_gear" }, "fish_gear", "gear receipt");
  assert.equal(gear.gear.total, c.gain, `client ${c.i} settled total == reel gain sum`);
}
await sleep(500);
const mSettled = await metrics();
for (const c of clients) c.ws.close();

const joinCost = delta(m0, mJoin), autoCost = delta(mJoin, mAuto);
const sustained = delta(mAuto, mSettled); // casts + batch flush + receipts
const totalCasts = clients.reduce((a, c) => a + c.casts, 0);
assert.equal(totalCasts, N * CASTS, "actual cast count");
const perCast = { rowsRead: +(sustained.rowsRead / totalCasts).toFixed(2),
  rowsWritten: +(sustained.rowsWritten / totalCasts).toFixed(2) };
const out = {
  clients: N, castsPerClient: CASTS, totalCasts,
  escapes: clients.reduce((a, c) => a + c.escapes, 0),
  batchCycleCrossed: CASTS >= 12,
  wallSeconds: +((Date.now() - t0) / 1000).toFixed(1),
  joinCost, autoOnCost: autoCost, sustainedCost: sustained,
  perClientJoin: { rowsRead: +(joinCost.rowsRead / N).toFixed(1),
    rowsWritten: +(joinCost.rowsWritten / N).toFixed(1) },
  perCast,
  estimate1h: {
    rowsRead: Math.round(perCast.rowsRead * 120 * N),
    rowsWritten: Math.round(perCast.rowsWritten * 120 * N),
    note: "estimate: measured per-cast x120 casts/h/client; join/auto one-off excluded; not a 1h run",
  },
};
console.log(JSON.stringify(out, null, 1));
console.log("LOAD BENCH PASS", N, "clients x", CASTS, "casts");
