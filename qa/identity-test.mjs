// v280 身份统一回归：clientId 唯一、昵称纯展示、公开 uid 不泄漏原始 clientId。
// 单元部分（无服务器）：同步 SHA-256 对照、存量回填（重名 grandfather/唯一才迁/分批进度）。
// 集成部分：本地 wrangler 起在 8799（LOCAL_DEV=1，测试 secret 经 --var）后运行
//   CHAT_WS=ws://127.0.0.1:8799/chat/ws ADMIN_TOKEN=<测试口令> node qa/identity-test.mjs
// 存量同名两部分（IDENTITY_SEED=1）：需先在 persist 库种子两个同名 users +
// identity_keys（key 已知）+ 一条 client_id 为 NULL 的历史消息，再重启服务器运行；
// 种子 clientId/key/昵称见下方 SEED 常量（本地测试数据，不入库）。
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { makeSqlite } from "./sqlite-adapter.mjs";
import { Db } from "../src/core/database.js";
import { SqlMetrics } from "../src/core/metrics.js";
import { sha256HexSync, uidOf, runIdentityBackfill } from "../src/core/identity.js";

let pass = 0, fail = 0;
const ok = (n, c, extra = "") => { c ? pass++ : fail++; console.log((c ? "PASS " : "FAIL ") + n + (extra ? " " + extra : "")); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- 单元：uid 同步哈希 ----------
for (const s of ["", "abc", "qa-client-123", "中文client", "x".repeat(200)]) {
  const exp = createHash("sha256").update(s).digest("hex");
  ok("sha256HexSync 对照 " + (s.slice(0, 8) || "(空)"), sha256HexSync(s) === exp);
}
ok("uid 16hex 且不可逆形态", /^[0-9a-f]{16}$/.test(uidOf("some-client-id"))
  && uidOf("some-client-id") === createHash("sha256").update("some-client-id").digest("hex").slice(0, 16));
ok("uid 空/legacy 为 null", uidOf("") === null && uidOf(null) === null && uidOf("legacy:甲") === null);

// ---------- 单元：存量回填 ----------
{
  const { sql, transactionSync } = makeSqlite();
  const db = new Db(sql, new SqlMetrics(), transactionSync);
  const ddl = [
    "CREATE TABLE schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
    "CREATE TABLE users (client_id TEXT PRIMARY KEY, uid TEXT, name TEXT, avatar_image_id INTEGER, sig TEXT, poke_txt TEXT, created INTEGER NOT NULL DEFAULT 0, last_seen INTEGER NOT NULL DEFAULT 0)",
    "CREATE INDEX idx_users_name ON users(name)",
    "CREATE INDEX idx_users_uid ON users(uid)",
    "CREATE TABLE profile_stats_by_client (client_id TEXT PRIMARY KEY, wins INTEGER NOT NULL DEFAULT 0, losses INTEGER NOT NULL DEFAULT 0)",
    "CREATE TABLE mutes_by_client (client_id TEXT PRIMARY KEY, name TEXT, until INTEGER NOT NULL)",
    "CREATE TABLE bot_strikes_by_client (client_id TEXT PRIMARY KEY, cnt INTEGER NOT NULL, ts INTEGER NOT NULL)",
    "CREATE TABLE points (client_id TEXT PRIMARY KEY, name TEXT NOT NULL, points INTEGER NOT NULL DEFAULT 0)",
    "CREATE TABLE fishers (client_id TEXT PRIMARY KEY, name TEXT NOT NULL)",
    "CREATE TABLE members (client_id TEXT PRIMARY KEY, name TEXT NOT NULL)",
    "CREATE TABLE cosmetics (client_id TEXT PRIMARY KEY, name TEXT NOT NULL)",
    "CREATE TABLE identity_keys (client_id TEXT PRIMARY KEY, key_hash TEXT NOT NULL, created INTEGER NOT NULL, authed INTEGER NOT NULL DEFAULT 0)",
    "CREATE TABLE avatars (name TEXT PRIMARY KEY, image_id INTEGER NOT NULL, ts INTEGER NOT NULL)",
    "CREATE TABLE signatures (name TEXT PRIMARY KEY, sig TEXT NOT NULL, ts INTEGER NOT NULL)",
    "CREATE TABLE poke_texts (name TEXT PRIMARY KEY, txt TEXT NOT NULL, ts INTEGER NOT NULL)",
    "CREATE TABLE profile_stats (name TEXT PRIMARY KEY, wins INTEGER NOT NULL DEFAULT 0, losses INTEGER NOT NULL DEFAULT 0)",
    "CREATE TABLE mutes (name TEXT PRIMARY KEY, until INTEGER NOT NULL)",
    "CREATE TABLE bot_strikes (name TEXT PRIMARY KEY, cnt INTEGER NOT NULL, ts INTEGER NOT NULL)",
  ];
  for (const q of ddl) db.execute("schema", "create", q);
  const ins = (q, ...a) => db.execute("seed", "ins", q, ...a);
  // 同名存量两人（grandfather）+ 唯一名一人 + 只有 identity_keys 一人
  ins("INSERT INTO points VALUES ('dup-a', '同名甲', 100)");
  ins("INSERT INTO points VALUES ('dup-b', '同名甲', 200)");
  ins("INSERT INTO fishers VALUES ('solo-c', '独行侠')");
  ins("INSERT INTO members VALUES ('solo-c', '独行侠改名后')"); // members 优先级最高
  ins("INSERT INTO identity_keys VALUES ('keyonly-d', 'h', 1, 1)");
  ins("INSERT INTO avatars VALUES ('同名甲', 11, 1)");       // 重名不迁
  ins("INSERT INTO avatars VALUES ('独行侠改名后', 22, 1)"); // 唯一迁
  ins("INSERT INTO signatures VALUES ('同名甲', '重名签名', 1)");
  ins("INSERT INTO signatures VALUES ('独行侠改名后', '独行签名', 1)");
  ins("INSERT INTO poke_texts VALUES ('独行侠改名后', '的肩膀', 1)");
  ins("INSERT INTO profile_stats VALUES ('同名甲', 9, 9)");  // 重名不迁
  ins("INSERT INTO profile_stats VALUES ('独行侠改名后', 3, 1)");
  ins("INSERT INTO mutes VALUES ('独行侠改名后', 9999999999999)");
  ins("INSERT INTO bot_strikes VALUES ('独行侠改名后', 2, 123)");

  // 分批推进：batchSize=1 + maxBatches 有限，进度标记续跑
  let r = runIdentityBackfill(db, { batchSize: 1, maxBatches: 2 });
  ok("回填分批未完成有进度", r.done === false && !!r.progress);
  r = runIdentityBackfill(db, { batchSize: 1 });
  ok("回填续跑完成", r.done === true);
  const users = db.queryAll("check", "users", "SELECT * FROM users ORDER BY client_id");
  ok("users 合并 4 人", users.length === 4, JSON.stringify(users.map((u) => u.client_id)));
  const byId = Object.fromEntries(users.map((u) => [u.client_id, u]));
  ok("同名两人保留 grandfather", byId["dup-a"].name === "同名甲" && byId["dup-b"].name === "同名甲");
  ok("uid 已填且两人不同", byId["dup-a"].uid === uidOf("dup-a") && byId["dup-b"].uid === uidOf("dup-b")
    && byId["dup-a"].uid !== byId["dup-b"].uid);
  ok("昵称优先级 members 最高", byId["solo-c"].name === "独行侠改名后");
  ok("identity_keys 无昵称 name=NULL", byId["keyonly-d"].name === null && byId["keyonly-d"].uid === uidOf("keyonly-d"));
  ok("重名头像/签名不归属", byId["dup-a"].avatar_image_id === null && byId["dup-b"].sig === null);
  ok("唯一名头像/签名/戳文案迁入", byId["solo-c"].avatar_image_id === 22
    && byId["solo-c"].sig === "独行签名" && byId["solo-c"].poke_txt === "的肩膀");
  const stats = db.queryAll("check", "stats", "SELECT * FROM profile_stats_by_client");
  ok("战绩仅唯一名迁入新表", stats.length === 1 && stats[0].client_id === "solo-c" && stats[0].wins === 3);
  const mute = db.queryOne("check", "mute", "SELECT * FROM mutes_by_client WHERE client_id = 'solo-c'");
  ok("禁言迁 client_id", !!mute && mute.until === 9999999999999);
  const strike = db.queryOne("check", "strike", "SELECT * FROM bot_strikes_by_client WHERE client_id = 'solo-c'");
  ok("机器人 strikes 迁 client_id", !!strike && strike.cnt === 2);
  const again = runIdentityBackfill(db);
  ok("回填幂等（done 标记零重扫）", again.done === true && again.batches === 0);
}

// ---------- 静态：广播出口无原始 clientId ----------
{
  const src = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
  const html = readFileSync(new URL("../public/chat/index.html", import.meta.url), "utf8");
  ok("schema 20270108 + users 表", src.includes("20270108") && src.includes("CREATE TABLE IF NOT EXISTS users"));
  ok("messages client_id 列+索引", src.includes("ADD COLUMN client_id") && src.includes("idx_messages_client"));
  ok("前端 isMine 比 uid", html.includes("const isMineMsg") && html.includes("myUid"));
  ok("图鉴弹窗结构", html.includes('id="fish-detail-modal"') && html.includes("fd-stage-clip")
    && html.includes('id="fd-close"') && html.includes('id="fd-mask"'));
  const leakLines = src.split("\n").filter((l) =>
    /(broadcast|ws\.send)/.test(l) && /\b(clientId|client_id)\s*:/.test(l));
  ok("广播/send 行无原始 clientId", leakLines.length === 0, leakLines.join(" | "));
}

// ---------- 集成 ----------
const URL_ = process.env.CHAT_WS;
if (!URL_) {
  console.log("(CHAT_WS unset: unit only)");
} else {
  const RUN = Date.now().toString(36);
  const identityKeys = new Map();
  const allRaw = [];
  function client(label) {
    const ws = new WebSocket(URL_);
    const waiters = [], inbox = [];
    ws.onmessage = (e) => {
      allRaw.push(String(e.data));
      const m = JSON.parse(e.data);
      inbox.push(m);
      if (m.type === "identity_key" && label.clientId) identityKeys.set(label.clientId, m.key);
      for (let i = waiters.length - 1; i >= 0; i--)
        if (waiters[i].pred(m)) { waiters[i].res(m); waiters.splice(i, 1); }
    };
    const waitFrom = (mark, pred, ms = 8000) => new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error("timeout waiting " + label.name)), ms);
      const check = () => {
        const hit = inbox.slice(mark).find(pred);
        if (hit) { clearTimeout(t); res(hit); }
      };
      check();
      waiters.push({ pred: (m) => { if (pred(m)) { clearTimeout(t); res(m); return true; } return false; }, res });
    });
    return new Promise((res) => {
      ws.onopen = () => res({
        ws, inbox, label,
        mark: () => inbox.length,
        waitFrom,
        wait: (pred, ms) => waitFrom(0, pred, ms),
        send: (o) => ws.send(JSON.stringify({ name: label.name, clientId: label.clientId,
          identityKey: identityKeys.get(label.clientId) || label.key || "", ...o })),
        join: (name) => ws.send(JSON.stringify({ type: "join", name: name || label.name,
          clientId: label.clientId, identityKey: identityKeys.get(label.clientId) || label.key || "" })),
      });
    });
  }

  const nameA = "身份甲" + RUN, nameB = "身份乙" + RUN;
  const A = await client({ name: nameA, clientId: "qa-id-a-" + RUN });
  const B = await client({ name: nameB, clientId: "qa-id-b-" + RUN });
  A.join(); B.join();
  const youA = await A.wait((m) => m.type === "you");
  const youB = await B.wait((m) => m.type === "you");
  ok("join 回包 myUid", /^[0-9a-f]{16}$/.test(youA.myUid || "") && youA.myUid !== youB.myUid);
  ok("myUid = sha256(clientId)[:16]", youA.myUid === uidOf("qa-id-a-" + RUN));

  // 多标签 presence 一人
  const A2 = await client({ name: nameA, clientId: "qa-id-a-" + RUN });
  A2.join();
  await A2.wait((m) => m.type === "you");
  await sleep(300);
  const pres = [...B.inbox].reverse().find((m) => m.type === "presence");
  const rowsA = (pres.users || []).filter((u) => u.uid === youA.myUid);
  ok("多标签 presence 一人一行", rowsA.length === 1, "rows=" + rowsA.length + " count=" + pres.count);

  // 消息 uid 不串 + 历史带 uid
  let mark = B.mark();
  A.send({ type: "msg", text: "甲的消息" + RUN });
  const msgA = await B.waitFrom(mark, (m) => m.type === "msg" && m.text === "甲的消息" + RUN);
  ok("消息广播带 uid 不带 clientId", msgA.uid === youA.myUid && !("clientId" in msgA) && !("client_id" in msgA));

  // 重名改名被拒（B 改成 A 的名字）
  mark = B.mark();
  B.join(nameA);
  const taken = await B.waitFrom(mark, (m) => m.type === "error" && m.code === "name_taken");
  ok("重名改名被拒 name_taken", !!taken && /已被占用/.test(taken.text));
  mark = B.mark();
  B.send({ type: "msg", text: "乙还是乙" + RUN });
  const msgB = await A.wait((m) => m.type === "msg" && m.text === "乙还是乙" + RUN);
  ok("被拒后仍是原名/原 uid", msgB.name === nameB && msgB.uid === youB.myUid);

  // 签到攒资产 -> 改名 -> 资产/排行/资料跟随
  A.send({ type: "checkin" });
  const chk = await A.wait((m) => m.type === "checkin_result");
  ok("签到得积分", chk.points > 0);
  A.send({ type: "set_sig", sig: "甲的签名" + RUN });
  await A.wait((m) => m.type === "sig_ok");
  const nameA2 = "身份甲改" + RUN;
  mark = A.mark();
  A.join(nameA2);
  const youA2 = await A.waitFrom(mark, (m) => m.type === "you" && m.name === nameA2);
  ok("改名成功 uid 不变积分跟随", youA2.myUid === youA.myUid && youA2.points === chk.points);
  A.label.name = nameA2;
  mark = B.mark();
  B.send({ type: "profile", target: nameA2, targetUid: youA.myUid });
  const prof = await B.waitFrom(mark, (m) => m.type === "profile");
  ok("资料跟随改名（签名/积分/uid）", prof.uid === youA.myUid && prof.sig === "甲的签名" + RUN
    && prof.points === chk.points, JSON.stringify({ sig: prof.sig, points: prof.points }));
  mark = B.mark();
  B.send({ type: "points_board" });
  const board = await B.waitFrom(mark, (m) => m.type === "points_board");
  const rowA = (board.rows || []).find((r) => r.uid === youA.myUid);
  ok("积分榜行 uid+新名", !!rowA && rowA.name === nameA2);

  // 戳/礼按 uid 打对人
  mark = A.mark();
  B.send({ type: "poke", target: nameA2, targetUid: youA.myUid });
  const poke = await A.waitFrom(mark, (m) => m.type === "poke");
  ok("戳一戳 toUid 正确", poke.toUid === youA.myUid && poke.fromUid === youB.myUid);
  mark = A.mark();
  B.send({ type: "gift", target: nameA2, targetUid: youA.myUid, gift: "heart" });
  const gift = await A.waitFrom(mark, (m) => m.type === "gift");
  ok("送礼 toUid 正确", gift.toUid === youA.myUid);

  // 管理员禁言后改名仍禁（需 ADMIN_TOKEN 测试口令）
  if (process.env.ADMIN_TOKEN) {
    const adm = await client({ name: "管理员测试" + RUN, clientId: "qa-id-adm-" + RUN });
    adm.join();
    await adm.wait((m) => m.type === "you");
    adm.send({ type: "admin_login", token: process.env.ADMIN_TOKEN });
    await adm.wait((m) => m.type === "admin_ok");
    adm.send({ type: "admin", action: "mute", target: nameB, targetUid: youB.myUid, minutes: 5 });
    await sleep(300);
    const nameB2 = "身份乙改" + RUN;
    mark = B.mark();
    B.join(nameB2);
    await B.waitFrom(mark, (m) => m.type === "you" && m.name === nameB2);
    B.label.name = nameB2;
    mark = B.mark();
    B.send({ type: "msg", text: "禁言中发言" + RUN });
    const muted = await B.waitFrom(mark, (m) => m.type === "error" && /禁言/.test(m.text));
    ok("禁言后改名仍禁", !!muted);
    adm.send({ type: "admin", action: "unmute", target: nameB2, targetUid: youB.myUid });
    await sleep(300);
    mark = B.mark();
    B.send({ type: "msg", text: "解禁后发言" + RUN });
    const after = await B.waitFrom(mark, (m) => m.type === "msg" && m.text === "解禁后发言" + RUN);
    ok("解禁后可发言", !!after);
    // 释放昵称：释放 A 的名字后 B 可占用
    adm.send({ type: "admin", action: "release_name", target: nameA2, targetUid: youA.myUid });
    await sleep(400);
    const youReleased = [...A.inbox].reverse().find((m) => m.type === "you");
    ok("释放昵称后对方改自动名", !!youReleased && youReleased.name !== nameA2, youReleased && youReleased.name);
    A.label.name = youReleased.name;
    mark = B.mark();
    B.join(nameA2);
    const youB2 = await B.waitFrom(mark, (m) => m.type === "you" && m.name === nameA2);
    ok("释放后原名可被他人占用", !!youB2);
    B.label.name = nameA2;
    adm.ws.close();
  } else {
    console.log("(ADMIN_TOKEN unset: 跳过禁言/释放集成)");
  }

  // 找回码换 client 恢复：新连接带原 clientId+key（模拟导入找回码刷新）
  const keyA = identityKeys.get("qa-id-a-" + RUN);
  ok("找回码 key 已下发", !!keyA);
  const A3 = await client({ name: A.label.name, clientId: "qa-id-a-" + RUN, key: keyA });
  A3.join();
  const youA3 = await A3.wait((m) => m.type === "you");
  ok("找回码恢复资产/身份", youA3.myUid === youA.myUid && youA3.points === chk.points);
  mark = A3.mark();
  A3.send({ type: "profile", target: A.label.name, targetUid: youA.myUid });
  const prof3 = await A3.waitFrom(mark, (m) => m.type === "profile");
  ok("找回码恢复资料签名", prof3.sig === "甲的签名" + RUN);
  const hist = [...A3.inbox].reverse().find((m) => m.type === "history");
  const histMsg = (hist.messages || []).find((m) => m.text === "甲的消息" + RUN);
  ok("历史消息带 uid", !!histMsg && histMsg.uid === youA.myUid);

  // 存量同名种子（IDENTITY_SEED=1）
  if (process.env.IDENTITY_SEED === "1") {
    const dupName = "同名存量测试";
    const D1 = await client({ name: dupName, clientId: "qa-dup-a", key: "qa-dup-key-a-0123456789" });
    const D2 = await client({ name: dupName, clientId: "qa-dup-b", key: "qa-dup-key-b-0123456789" });
    D1.join(); D2.join();
    const youD1 = await D1.wait((m) => m.type === "you");
    const youD2 = await D2.wait((m) => m.type === "you");
    ok("存量同名两人可同时进房 uid 不同", youD1.name === dupName && youD2.name === dupName
      && youD1.myUid !== youD2.myUid);
    await sleep(300);
    const presD = [...D1.inbox].reverse().find((m) => m.type === "presence");
    const dupRows = (presD.users || []).filter((u) => u.name === dupName);
    ok("在线列表同名两行可区分", dupRows.length === 2
      && new Set(dupRows.map((u) => u.uid)).size === 2);
    mark = D2.mark();
    D1.send({ type: "msg", text: "同名一号发言" });
    const dm = await D2.waitFrom(mark, (m) => m.type === "msg" && m.text === "同名一号发言");
    ok("同名消息 uid 不串", dm.uid === youD1.myUid && dm.uid !== youD2.myUid);
    mark = D1.mark();
    D2.send({ type: "poke", target: dupName, targetUid: youD1.myUid });
    const dp = await D1.waitFrom(mark, (m) => m.type === "poke");
    ok("同名戳一戳打对人", dp.toUid === youD1.myUid && dp.fromUid === youD2.myUid);
    const histD = [...D1.inbox].reverse().find((m) => m.type === "history");
    const legacy = (histD.messages || []).find((m) => m.text === "历史空身份消息");
    ok("历史 NULL 消息 uid 为空按名兜底", !!legacy && !legacy.uid && legacy.name === dupName);
    D1.ws.close(); D2.ws.close();
  }

  // 全出口无原始 clientId 泄漏（所有收到帧扫描）
  const joined = allRaw.join("\n");
  ok("presence/广播无原始 clientId 泄漏",
    !joined.includes("qa-id-a-" + RUN) && !joined.includes("qa-id-b-" + RUN)
    && !joined.includes("qa-dup-a") && !joined.includes("qa-dup-b"));

  for (const c of [A, B, A2, A3]) try { c.ws.close(); } catch {}
}

console.log(`\nidentity: ${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
