// v280 身份统一：clientId 是唯一主键，昵称纯展示。
// 公开 uid = SHA-256(clientId) 截断 16 hex（不可逆，绝不广播原始 clientId）。
// DO 内需要同步算（history/presence 组装是同步路径），WebCrypto 只有异步，
// 故内置同步 SHA-256（标准实现）+ 内存缓存；qa/identity-test 与 crypto.subtle 对照校验。

const K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

export function sha256HexSync(text) {
  const bytes = new TextEncoder().encode(String(text ?? ""));
  const bitLen = bytes.length * 8;
  const padded = new Uint8Array(((bytes.length + 9 + 63) >> 6) << 6);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const dv = new DataView(padded.buffer);
  dv.setUint32(padded.length - 4, bitLen >>> 0);
  dv.setUint32(padded.length - 8, Math.floor(bitLen / 4294967296));
  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7].map((x) => x.toString(16).padStart(8, "0")).join("");
}

const _uidCache = new Map();
export function uidOf(clientId) {
  if (!clientId || typeof clientId !== "string") return null;
  if (clientId.startsWith("legacy:")) return null;
  let uid = _uidCache.get(clientId);
  if (!uid) {
    uid = sha256HexSync(clientId).slice(0, 16);
    if (_uidCache.size > 2000) _uidCache.clear();
    _uidCache.set(clientId, uid);
  }
  return uid;
}

// ---- v280 存量回填（分批 + schema_meta 进度标记，幂等可重跑）----
// 阶段 1 clients：从 points/fishers/members/cosmetics/identity_keys 合并 client 集合进 users。
//   昵称优先级 members > points > cosmetics > fishers（join 时同步更新 members/points，最新）；
//   identity_keys 无昵称（name=NULL）。存量重名全部保留（grandfather），仅新占用拒绝。
// 阶段 2 legacy：avatars/signatures/poke_texts/profile_stats/mutes/bot_strikes 按昵称迁入，
//   仅当昵称在 users 中唯一对应一个 client_id 才迁；重名保留旧表、不归属（读路径旧表兜底）。
// 每批 200 行、批内事务 + 进度标记同事务提交，崩溃从标记续跑不重复累计。
const CLIENT_SOURCES = [
  // [表, 是否带昵称, 昵称优先级] 优先级数字小者优先，处理顺序低优先先写、高优先覆盖
  ["fishers", true, 4],
  ["cosmetics", true, 3],
  ["points", true, 2],
  ["members", true, 1],
  ["identity_keys", false, 9],
];
const LEGACY_SOURCES = ["avatars", "signatures", "poke_texts", "profile_stats", "mutes", "bot_strikes"];

function metaGet(db, key) {
  const r = db.queryOne("schema", "meta_get", "SELECT value FROM schema_meta WHERE key = ?", key);
  return r ? r.value : null;
}
function metaSet(db, key, value) {
  db.execute("schema", "meta_set",
    "INSERT OR REPLACE INTO schema_meta (key, value) VALUES (?, ?)", key, String(value));
}

export function runIdentityBackfill(db, opts = {}) {
  const batchSize = opts.batchSize || 200;
  const maxBatches = opts.maxBatches == null ? Infinity : opts.maxBatches;
  if (metaGet(db, "identity_v1") === "done") return { done: true, batches: 0 };
  let progress = null;
  try { progress = JSON.parse(metaGet(db, "identity_progress") || "null"); } catch (e) {}
  if (!progress || typeof progress !== "object") progress = { phase: "clients", src: 0, last: "" };
  const now = Date.now();
  let batches = 0;

  while (batches < maxBatches) {
    if (progress.phase === "clients") {
      const [table, hasName] = CLIENT_SOURCES[progress.src];
      const rows = db.queryAll("schema", "identity_backfill_clients",
        "SELECT client_id" + (hasName ? ", name" : "") + " FROM " + table +
        " WHERE client_id > ? ORDER BY client_id LIMIT ?", progress.last, batchSize);
      if (!rows.length) {
        progress = progress.src + 1 < CLIENT_SOURCES.length
          ? { phase: "clients", src: progress.src + 1, last: "" }
          : { phase: "legacy", src: 0, last: "" };
        metaSet(db, "identity_progress", JSON.stringify(progress));
        continue;
      }
      const next = { ...progress, last: rows[rows.length - 1].client_id };
      db.transaction("schema", "identity_backfill_batch", () => {
        for (const r of rows) {
          if (!r.client_id) continue;
          // 高优先源后处理覆盖 name；无昵称源不覆盖已有 name。
          db.execute("schema", "identity_backfill_user",
            "INSERT INTO users (client_id, uid, name, created, last_seen) VALUES (?, ?, ?, ?, 0) " +
            "ON CONFLICT(client_id) DO UPDATE SET uid = excluded.uid, " +
            "name = COALESCE(excluded.name, users.name)",
            r.client_id, uidOf(r.client_id), hasName ? (r.name || null) : null, now);
        }
        metaSet(db, "identity_progress", JSON.stringify(next));
      });
      progress = next;
      batches += 1;
    } else if (progress.phase === "legacy") {
      const table = LEGACY_SOURCES[progress.src];
      const rows = db.queryAll("schema", "identity_backfill_legacy",
        "SELECT * FROM " + table + " WHERE name > ? ORDER BY name LIMIT ?", progress.last, batchSize);
      if (!rows.length) {
        if (progress.src + 1 < LEGACY_SOURCES.length) {
          progress = { phase: "legacy", src: progress.src + 1, last: "" };
          metaSet(db, "identity_progress", JSON.stringify(progress));
          continue;
        }
        db.transaction("schema", "identity_backfill_done", () => {
          metaSet(db, "identity_v1", "done");
          db.execute("schema", "identity_progress_clear",
            "DELETE FROM schema_meta WHERE key = 'identity_progress'");
        });
        return { done: true, batches };
      }
      const next = { ...progress, last: rows[rows.length - 1].name };
      db.transaction("schema", "identity_backfill_legacy_batch", () => {
        for (const r of rows) {
          // 唯一对应才迁：idx_users_name 点查 LIMIT 2，重名/无对应保留旧表不归属。
          const owners = db.queryAll("schema", "identity_backfill_owner",
            "SELECT client_id FROM users WHERE name = ? LIMIT 2", r.name);
          if (owners.length !== 1) continue;
          const cid = owners[0].client_id;
          if (table === "avatars")
            db.execute("schema", "identity_backfill_avatar",
              "UPDATE users SET avatar_image_id = ? WHERE client_id = ? AND avatar_image_id IS NULL",
              r.image_id, cid);
          else if (table === "signatures")
            db.execute("schema", "identity_backfill_sig",
              "UPDATE users SET sig = ? WHERE client_id = ? AND sig IS NULL", r.sig, cid);
          else if (table === "poke_texts")
            db.execute("schema", "identity_backfill_poke",
              "UPDATE users SET poke_txt = ? WHERE client_id = ? AND poke_txt IS NULL", r.txt, cid);
          else if (table === "profile_stats")
            db.execute("schema", "identity_backfill_stats",
              "INSERT INTO profile_stats_by_client (client_id, wins, losses) VALUES (?, ?, ?) " +
              "ON CONFLICT(client_id) DO NOTHING", cid, r.wins || 0, r.losses || 0);
          else if (table === "mutes")
            db.execute("schema", "identity_backfill_mute",
              "INSERT INTO mutes_by_client (client_id, name, until) VALUES (?, ?, ?) " +
              "ON CONFLICT(client_id) DO UPDATE SET until = MAX(until, excluded.until)",
              cid, r.name, r.until);
          else if (table === "bot_strikes")
            db.execute("schema", "identity_backfill_strikes",
              "INSERT INTO bot_strikes_by_client (client_id, cnt, ts) VALUES (?, ?, ?) " +
              "ON CONFLICT(client_id) DO NOTHING", cid, r.cnt || 0, r.ts || 0);
        }
        metaSet(db, "identity_progress", JSON.stringify(next));
      });
      progress = next;
      batches += 1;
    } else {
      break;
    }
  }
  return { done: false, batches, progress };
}
