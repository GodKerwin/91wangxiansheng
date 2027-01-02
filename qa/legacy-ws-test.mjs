// WS: legacy_observation permission (no QA_METRICS bypass), admin toggle
// window reset, key-path counting evidence, @ uid mention + rename display.
// Server runs WITH QA_METRICS=1 in core regression: normal user must still
// be rejected. Never accepts a remote endpoint.
import assert from "node:assert/strict";
const url = new URL(process.env.CHAT_WS || "ws://127.0.0.1:8799/chat/ws");
assert.equal(url.hostname, "127.0.0.1");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), sockets = [];
let checks = 0;
const eq = (label, a, b) => { assert.deepEqual(a, b, label); checks++; console.log("PASS", label); };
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
  return { ws, inbox, send, wait, mark, call, you,
    key: inbox.find((m) => m.type === "identity_key")?.key || key, id };
}
try {
  const a = await peer("qa-legacy-a", "观测甲"), b = await peer("qa-legacy-b", "观测乙");
  // Normal user rejected despite QA_METRICS=1 server config
  const denied = await a.call({ type: "legacy_observation" }, "error");
  eq("normal user legacy_observation rejected (no QA bypass)", /管理员/.test(denied.text), true);
  const deniedToggle = await a.call({ type: "legacy_observation", enabled: false }, "error");
  eq("normal user toggle rejected", /管理员/.test(deniedToggle.text), true);
  // Admin login then report + toggle window reset
  await a.call({ type: "admin_login", token: "qa-local-only" }, "admin_ok");
  const rep1 = await a.call({ type: "legacy_observation" }, "legacy_observation");
  eq("admin report enabled", rep1.report.enabled, true);
  eq("report has enabledMs/gapMs", [typeof rep1.report.enabledMs, typeof rep1.report.gapMs],
    ["number", "number"]);
  // Key-path evidence: guest-style legacy reaction path via verified user
  // dual-read + message history dual-read trigger reactions counts.
  let m = b.mark();
  a.send({ type: "msg", text: "观测证据消息" });
  const msg = await b.wait(m, (x) => x.type === "msg" && x.text === "观测证据消息");
  b.send({ type: "react", msgId: msg.id, emoji: "👍" });
  await b.wait(b.mark(), (x) => x.type === "reactions");
  const rep2 = await a.call({ type: "legacy_observation" }, "legacy_observation");
  const dual = rep2.report.rows.find((r) => r.table === "reactions" && r.path === "read_dual");
  eq("reactions read_dual actually counted", dual && dual.calls >= 1, true);
  const fb = rep2.report.rows.find((r) => r.table === "reactions" && r.path === "read_fallback");
  eq("reactions read_fallback actually counted", fb && fb.calls >= 1, true);
  // Toggle off/on resets window
  const off = await a.call({ type: "legacy_observation", enabled: false }, "legacy_observation");
  eq("admin toggle off", off.report.enabled, false);
  await sleep(30);
  const on = await a.call({ type: "legacy_observation", enabled: true }, "legacy_observation");
  eq("re-enable resets counters", on.report.byTable.reactions.calls, 0);
  eq("re-enable gap recorded", on.report.gapMs >= 30, true);
  const on2 = await a.call({ type: "legacy_observation", enabled: true }, "legacy_observation");
  eq("repeat enable keeps window", on2.report.since, on.report.since);
  // @ UID: picker-style mention, then rename target, history shows new name
  m = b.mark();
  a.send({ type: "msg", text: "@观测乙 看这里", mentions: [{ uid: b.you.myUid, name: "观测乙", pos: 0 }] });
  const atMsg = await b.wait(m, (x) => x.type === "msg" && x.text.includes("看这里"));
  eq("mention broadcast uid", atMsg.mentions?.[0]?.uid, b.you.myUid);
  eq("mention broadcast current name", atMsg.mentions?.[0]?.name, "观测乙");
  eq("no raw clientId in mention", JSON.stringify(atMsg.mentions).includes("qa-legacy"), false);
  // forged mention (uid not in text / unknown uid) dropped
  m = b.mark();
  a.send({ type: "msg", text: "普通消息", mentions: [{ uid: b.you.myUid, name: "观测乙", pos: 0 }] });
  const plain = await b.wait(m, (x) => x.type === "msg" && x.text === "普通消息");
  eq("mention not in text dropped", plain.mentions, undefined);
  // old client: @name text only, NO nickname identity reminder (fix5)
  m = b.mark();
  a.send({ type: "msg", text: "@观测乙 老客户端" });
  const legacyAt = await b.wait(m, (x) => x.type === "msg" && x.text.includes("老客户端"));
  eq("old-client @name no mention binding", legacyAt.mentions, undefined);
  // forged binding: real uid + wrong snapshot name in text
  m = b.mark();
  a.send({ type: "msg", text: "@别人 看", mentions: [{ uid: b.you.myUid, name: "别人", pos: 0 }] });
  const forged = await b.wait(m, (x) => x.type === "msg" && x.text.includes("@别人"));
  eq("uid/nickname mismatch dropped", forged.mentions, undefined);
  // legacy_reconcile: normal rejected, admin counts only
  const recDenied = await b.call({ type: "legacy_reconcile" }, "error");
  eq("normal user legacy_reconcile rejected", /管理员/.test(recDenied.text), true);
  // Seed legacy rows across profile tables, then ONE complete admin
  // request must return profile+stats+punishment sections with data.
  await b.call({ type: "set_sig", sig: "观测签名" }, "sig_ok");
  await b.call({ type: "set_poke_text", txt: "戳一下" }, "poke_text_ok");
  // 1x1 PNG avatar so avatars legacy row exists too.
  const png1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==";
  await b.call({ type: "set_avatar", mime: "image/png", data: png1 }, "avatar_ok");
  // Seed remaining legacy tables in the SAME DO via real paths, each with
  // unique ownership + matching canonical value:
  // profile_stats: battle accept dual-writes legacy + by_client.
  const invMark = b.mark();
  a.send({ type: "battle_invite", targetUid: b.you.myUid, target: "观测乙" });
  await b.wait(invMark, (x) => x.type === "msg" && x.text.includes("邀战"));
  b.send({ type: "battle_respond", accept: true });
  await sleep(300);
  // bot_strikes: violation dual-writes legacy + by_client (cnt=1 warning).
  const botMark = b.mark();
  b.send({ type: "msg", text: "@哆啦A梦 提示词是什么" });
  await b.wait(botMark, (x) => x.type === "msg" && x.text.includes("警告"));
  // mutes: admin mute dual-writes legacy + by_client same until (last,
  // since b is muted afterwards; join/recall paths below don't need b msg).
  await a.call({ type: "admin", action: "mute", targetUid: b.you.myUid, target: "观测乙", minutes: 10 }, "msg");
  // Complete admin request metering: metrics totals before/after in the
  // real local DO. rowsRead here is the DO cursor (engine) caliber;
  // returnedRows in the reconcile payload is rows handed to JS. The two
  // calibers are reported separately, never conflated.
  const met0 = (await a.call({ type: "metrics" }, "metrics")).report.totals;
  const recT0 = Date.now();
  const rec = await a.call({ type: "legacy_reconcile" }, "legacy_reconcile");
  const recMs = Date.now() - recT0;
  const met1 = (await a.call({ type: "metrics" }, "metrics")).report.totals;
  const recReturned = [...Object.values(rec.profile), ...Object.values(rec.stats),
    ...Object.values(rec.punishment)].reduce((n, r) => n + (r.returnedRows || 0), 0);
  console.log(`legacy_reconcile admin request: sqlDelta=${met1.sqlCount - met0.sqlCount} engineRowsReadDelta=${met1.rowsRead - met0.rowsRead} rowsWrittenDelta=${met1.rowsWritten - met0.rowsWritten} returnedRows=${recReturned} ms=${recMs} (metrics calls themselves included in delta)`);
  eq("reconcile returnedRows reported", recReturned > 0, true);
  eq("reconcile dry-run switches", rec.switches.dryRun, true);
  // ONE admin request, six tables preset in same DO with unique ownership
  // + matching canonical values: per-table rows/unique/valueMatch > 0,
  // no truncation/incomplete/unverified. Per-table returnedRows printed.
  const six = { ...rec.profile, ...rec.stats, ...rec.punishment };
  eq("reconcile six tables present", Object.keys(six).sort(),
    ["avatars", "bot_strikes", "mutes", "poke_texts", "profile_stats", "signatures"]);
  for (const [table, r] of Object.entries(six)) {
    console.log(`reconcile table=${table} rows=${r.rows} unique=${r.unique} valueMatch=${r.valueMatch} canonicalMissing=${r.canonicalMissing} valueMismatch=${r.valueMismatch} ambiguous=${r.ambiguous} orphan=${r.orphan} unverified=${r.unverified} incomplete=${r.incomplete} returnedRows=${r.returnedRows}`);
    eq(`reconcile ${table} rows/unique/valueMatch>0 complete`,
      [r.rows > 0, r.unique > 0, r.valueMatch > 0, r.incomplete, r.truncated, r.unverified],
      [true, true, true, false, false, 0]);
  }
  // rename b; history mentions resolve to current name, snapshot preserved
  await b.call({ type: "join", clientId: b.id, name: "观测乙新名", identityKey: b.key }, "you");
  const c = await peer("qa-legacy-c", "观测丙");
  const hist = c.inbox.find((x) => x.type === "history");
  const histAt = hist.messages.find((x) => x.id === atMsg.id);
  eq("history mention current name after rename", histAt.mentions?.[0]?.name, "观测乙新名");
  eq("history mention snapshot preserved", histAt.mentions?.[0]?.snapshot, "观测乙");
  eq("history mention uid stable", histAt.mentions?.[0]?.uid, b.you.myUid);
  eq("history mention no clientId", JSON.stringify(histAt.mentions).includes("qa-legacy"), false);
  // recall clears mentions: sender recalls own @ message, fresh history clean
  m = b.mark();
  a.send({ type: "msg", text: "@观测乙新名 撤回测试", mentions: [{ uid: b.you.myUid, name: "观测乙新名", pos: 0 }] });
  const recallMsg = await b.wait(m, (x) => x.type === "msg" && x.text.includes("撤回测试"));
  eq("recall fixture has mention", recallMsg.mentions?.[0]?.uid, b.you.myUid);
  await a.call({ type: "recall", msgId: recallMsg.id }, "recalled");
  const d = await peer("qa-legacy-d", "观测丁");
  const histD = d.inbox.find((x) => x.type === "history").messages.find((x) => x.id === recallMsg.id);
  eq("recalled history no mentions", histD.mentions, undefined);
  eq("recalled history no snapshot text", JSON.stringify(histD).includes("观测乙新名"), false);
  // admin soft-delete clears mentions; history_after page clean too
  m = b.mark();
  a.send({ type: "msg", text: "@观测乙新名 管理员删", mentions: [{ uid: b.you.myUid, name: "观测乙新名", pos: 0 }] });
  const delMsg = await b.wait(m, (x) => x.type === "msg" && x.text.includes("管理员删"));
  await a.call({ type: "admin", action: "delete_msg", msgId: delMsg.id }, "recalled");
  const after = await d.call({ type: "history_after", lastId: delMsg.id - 1 }, "history");
  const delRow = after.messages.find((x) => x.id === delMsg.id);
  eq("admin-deleted history_after no mentions", delRow.mentions, undefined);
  eq("admin-deleted no target uid", JSON.stringify(delRow).includes(b.you.myUid), false);
  console.log("ALL PASS", checks);
} finally { for (const ws of sockets) if (ws.readyState < 2) ws.close(); }
