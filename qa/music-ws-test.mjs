// Batch3 real-WS metering: music empty/add/vote/reconnect snapshot
// (normal + admin identical, no voter identity/token leak) and profile
// cold vs hot SQL delta via admin metrics totals. Local only.
import assert from "node:assert/strict";
const url = new URL(process.env.CHAT_WS || "ws://127.0.0.1:8799/chat/ws");
assert.equal(url.hostname, "127.0.0.1");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), sockets = [];
let checks = 0;
const eq = (l, a, b) => { assert.deepEqual(a, b, l); checks++; console.log("PASS", l); };
async function peer(id, name, key = "") {
  const ws = new WebSocket(url), inbox = []; sockets.push(ws);
  ws.onmessage = (e) => inbox.push(JSON.parse(e.data));
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  const mark = () => inbox.length, send = (o) => ws.send(JSON.stringify(o));
  async function wait(from, pred, ms = 10000) {
    const until = Date.now() + ms;
    while (Date.now() < until) { const m = inbox.slice(from).find(pred); if (m) return m; await sleep(15); }
    throw Error("timeout waiting");
  }
  async function call(o, type) { const from = mark(); send(o); return wait(from, (m) => m.type === type); }
  const you = await call({ type: "join", clientId: id, name, identityKey: key }, "you");
  const history = await wait(0, (m) => m.type === "history");
  return { ws, inbox, send, wait, mark, call, you, history,
    key: inbox.find((m) => m.type === "identity_key")?.key || key, id };
}
try {
  const a = await peer("qa-music-a", "音乐甲"), b = await peer("qa-music-b", "音乐乙");
  // empty queue snapshot on join, no votes/token fields
  eq("empty queue snapshot", [a.history.music.current, a.history.music.queue, a.history.music.skipVoteCount],
    [null, [], 0]);
  eq("empty snapshot privacy", ["skipVotes" in a.history.music, "musicToken" in a.history.music], [false, false]);
  // add song: broadcast snapshot to both, count 0
  let m = b.mark();
  a.send({ type: "music_add", song: { id: "qa-song-1", title: "测试歌", artist: "测试歌手", duration: 600 } });
  const added = await b.wait(m, (x) => x.type === "music");
  eq("add broadcast snapshot", [added.music.current.id, added.music.current.byUid === a.you.myUid, added.music.skipVoteCount],
    ["qa-song-1", true, 0]);
  // b votes skip (2 online, 1 vote not > half): count 1, voter uid absent
  m = a.mark();
  b.send({ type: "music_skip" });
  const voted = await a.wait(m, (x) => x.type === "music" && x.music.skipVoteCount === 1);
  eq("vote count broadcast", voted.music.skipVoteCount, 1);
  eq("voter identity not leaked",
    ["skipVotes" in voted.music, JSON.stringify(voted.music).includes(b.you.myUid)], [false, false]);
  // duplicate vote rejected, count unchanged
  const dup = await b.call({ type: "music_skip" }, "error");
  eq("duplicate vote rejected", /已经投过/.test(dup.text), true);
  // admin sees identical public snapshot on reconnect history
  await a.call({ type: "admin_login", token: "qa-local-only" }, "admin_ok");
  const c = await peer("qa-music-c", "音乐丙");
  eq("reconnect snapshot vote count", [c.history.music.current.id, c.history.music.skipVoteCount], ["qa-song-1", 1]);
  eq("reconnect snapshot privacy", ["skipVotes" in c.history.music, "musicToken" in c.history.music], [false, false]);
  // same-identity reconnect + admin: public snapshot field-for-field
  // identical to a normal peer's, constrained field set, no extra
  // privilege/voter fields for admin either
  const a2 = await peer("qa-music-a", "音乐甲", a.key);
  eq("same identity reconnect uid", a2.you.myUid, a.you.myUid);
  await a2.call({ type: "admin_login", token: "qa-local-only" }, "admin_ok");
  const fields = (mu) => Object.keys(mu).sort();
  // a2.history arrived BEFORE admin_login: this is a same-identity
  // join snapshot, not an admin measurement (batch5-fix P2 rename).
  eq("same-identity join snapshot fields constrained", fields(a2.history.music), fields(c.history.music));
  eq("same-identity join snapshot equals peer", a2.history.music, c.history.music);
  eq("join snapshot no voter/token/raw id",
    ["skipVotes" in a2.history.music, "musicToken" in a2.history.music,
     JSON.stringify(a2.history.music).includes(b.you.myUid),
     JSON.stringify(a2.history.music).includes("qa-music-a")], [false, false, false, false]);
  // Admin measurement: admin_ok already received above; trigger a NEW
  // broadcast and compare the post-login packets on both clients by
  // event position (marks taken before the trigger).
  const adminMark = a2.mark(), peerMark = c.mark();
  c.send({ type: "music_add", song: { id: "qa-song-2", title: "测试歌二", artist: "测试歌手", duration: 600 } });
  const adminMusic = await a2.wait(adminMark, (x) => x.type === "music");
  const peerMusic = await c.wait(peerMark, (x) => x.type === "music");
  eq("post-admin broadcast queue", [adminMusic.music.current.id,
    adminMusic.music.queue.map((q) => q.id), adminMusic.music.skipVoteCount],
    ["qa-song-1", ["qa-song-2"], 1]);
  eq("post-admin snapshot fields constrained", fields(adminMusic.music), fields(peerMusic.music));
  eq("post-admin snapshot equals peer", adminMusic.music, peerMusic.music);
  eq("post-admin no voter/token/raw id",
    ["skipVotes" in adminMusic.music, "musicToken" in adminMusic.music,
     JSON.stringify(adminMusic.music).includes(b.you.myUid),
     JSON.stringify(adminMusic.music).includes("qa-music-a")], [false, false, false, false]);
  // profile cold vs hot real-WS metering (metrics totals include the
  // metrics calls themselves; compare cold delta > hot delta, hot cached)
  const met = async () => (await a.call({ type: "metrics" }, "metrics")).report.totals;
  const t0 = await met();
  const cold = await b.call({ type: "profile", targetUid: a.you.myUid }, "profile");
  const t1 = await met();
  const hot = await b.call({ type: "profile", targetUid: a.you.myUid }, "profile");
  const t2 = await met();
  const coldSql = t1.sqlCount - t0.sqlCount, hotSql = t2.sqlCount - t1.sqlCount;
  console.log(`profile ws metering: coldSqlDelta=${coldSql} hotSqlDelta=${hotSql} coldRowsRead=${t1.rowsRead - t0.rowsRead} hotRowsRead=${t2.rowsRead - t1.rowsRead} (metrics calls included)`);
  eq("profile cold songs from history", cold.songs.includes("测试歌"), true);
  eq("profile hot cached", hot.cached, true);
  eq("profile hot sql below cold", hotSql < coldSql, true);
  console.log("ALL PASS", checks);
} finally { for (const ws of sockets) if (ws.readyState < 2) ws.close(); }
